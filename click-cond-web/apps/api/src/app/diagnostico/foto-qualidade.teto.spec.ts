import { Logger } from '@nestjs/common';
import { DICA_FOTO_NA_HORA, FotoQualidadeService, TETOS_REKOGNITION, TEXTO_MOTIVO_FOTO } from './foto-qualidade.service';

// 16/12 às 02:30 em Brasília = 05:30 UTC (o dia da chave é o de Brasília).
const AGORA = new Date('2026-12-16T05:30:00.000Z');
const DIA = '2026-12-16';

let sharp: any;
async function jpegReal(): Promise<Buffer> {
  sharp ??= ((m: any) => m.default ?? m)(await import('sharp'));
  return sharp({ create: { width: 200, height: 200, channels: 3, background: '#888' } }).jpeg().toBuffer();
}

/** Estado compartilhado falso: contadores em memória, com tetos conferidos como o real. */
function estadoFalso(iniciais: Record<string, number> = {}) {
  const valores = new Map<string, number>(Object.entries(iniciais));
  return {
    valores,
    incrementarSeAbaixo: jest.fn(async (chave: string, limite: number) => {
      const usado = valores.get(chave) ?? 0;
      if (usado >= limite) return false;
      valores.set(chave, usado + 1);
      return true;
    }),
    decrementar: jest.fn(async (chave: string) => {
      const usado = valores.get(chave) ?? 0;
      if (usado > 0) valores.set(chave, usado - 1);
    }),
    somar: jest.fn(async (chave: string, delta: number) => {
      const total = (valores.get(chave) ?? 0) + delta;
      valores.set(chave, total);
      return total;
    }),
    listarPorPrefixo: jest.fn(async (prefixo: string) =>
      [...valores.entries()]
        .filter(([k]) => k.startsWith(prefixo))
        .map(([chave, valor]) => ({ chave, valor, expiraEm: new Date(AGORA.getTime() + 1e9), consumidoEm: null })),
    ),
  };
}

async function montar(opts: { cache?: any; detectar?: jest.Mock; estado?: ReturnType<typeof estadoFalso> } = {}) {
  const bytes = await jpegReal();
  const tabela = { findUnique: jest.fn(async () => opts.cache ?? null), upsert: jest.fn(async () => ({})) };
  const prisma: any = { fotos_Avaliacao: tabela };
  const storage: any = { lerArquivoBytes: jest.fn(async () => bytes) };
  const svc = new FotoQualidadeService(prisma, storage);
  const detectar = opts.detectar ?? jest.fn(async () => []);
  svc.detector = { detectar };
  const estado = opts.estado ?? estadoFalso();
  (svc as any).estado = estado;
  return { svc, detectar, estado, tabela };
}

const LIMITE = 'limite de conferências do dia atingido; tente amanhã';

describe('FotoQualidadeService: teto e contagem do Rekognition', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => {
    jest.useRealTimers();
    delete process.env['REKOGNITION_TETO_DIA'];
    delete process.env['REKOGNITION_TETO_NA_HORA'];
    delete process.env['REKOGNITION_TETO_VARREDURA'];
    delete process.env['REKOGNITION_TETO_SALVAR'];
  });

  it('tetos padrão e lidos do env', () => {
    expect(TETOS_REKOGNITION).toMatchObject({ dia: 3000, naHoraPorCondominio: 300, varreduraDia: 1500 });
    process.env['REKOGNITION_TETO_DIA'] = '10';
    process.env['REKOGNITION_TETO_NA_HORA'] = '2';
    process.env['REKOGNITION_TETO_VARREDURA'] = 'lixo';
    expect(TETOS_REKOGNITION.dia).toBe(10);
    expect(TETOS_REKOGNITION.naHoraPorCondominio).toBe(2);
    expect(TETOS_REKOGNITION.varreduraDia).toBe(1500);
  });

  it('cache acertado não consome teto nem conta uso', async () => {
    const { svc, detectar, estado } = await montar({ cache: { ok: 0, motivo: 'de_lado' } });
    const v = await svc.avaliar('https://x/f.jpg', { origem: 'na_hora', idCondominio: 7 });
    expect(v).toMatchObject({ estado: 'ruim', motivo: 'de_lado', doCache: true });
    expect(v.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(detectar).not.toHaveBeenCalled();
    expect(estado.incrementarSeAbaixo).not.toHaveBeenCalled();
    expect(estado.somar).not.toHaveBeenCalled();
  });

  it('chamada real devolve hash e doCache=false, consome os tetos e conta uso', async () => {
    const { svc, estado } = await montar();
    const v = await svc.avaliar('k', { origem: 'na_hora', idCondominio: 7 });
    expect(v).toMatchObject({ estado: 'ruim', motivo: 'sem_rosto', doCache: false });
    expect(v.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(estado.valores.get(`rekognition:teto:${DIA}:na_hora:7`)).toBe(1);
    expect(estado.valores.get(`rekognition:teto:${DIA}`)).toBe(1);
    expect(estado.valores.get(`rekognition:uso:${DIA}:na_hora`)).toBe(1);
    const [, , ttl] = estado.somar.mock.calls[0] as any[];
    expect(ttl).toBe(100 * 86_400_000);
  });

  it('teto na_hora do condomínio estourado → nao_verificado sem chamar detector', async () => {
    const estado = estadoFalso({ [`rekognition:teto:${DIA}:na_hora:7`]: 300 });
    const { svc, detectar } = await montar({ estado });
    const v = await svc.avaliar('k', { origem: 'na_hora', idCondominio: 7 });
    expect(v).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(detectar).not.toHaveBeenCalled();
    expect(estado.valores.get(`rekognition:teto:${DIA}`)).toBeUndefined();
    expect(estado.somar).not.toHaveBeenCalled();
    // Outro condomínio segue com a cota própria.
    const outro = await svc.avaliar('k', { origem: 'na_hora', idCondominio: 8 });
    expect(outro.estado).toBe('ruim');
  });

  it('teto global estourado vale para ficha também (e devolve a cota da origem)', async () => {
    const estado = estadoFalso({ [`rekognition:teto:${DIA}`]: 3000 });
    const { svc, detectar } = await montar({ estado });
    expect(await svc.avaliar('k')).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(await svc.avaliar('k', { origem: 'ficha', idCondominio: 1 })).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(await svc.avaliar('k', { origem: 'na_hora', idCondominio: 7 })).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(detectar).not.toHaveBeenCalled();
    expect(estado.valores.get(`rekognition:teto:${DIA}:na_hora:7`)).toBe(0);
  });

  it('varredura conta no teto da noite e no global', async () => {
    const { svc, estado } = await montar();
    await svc.avaliar('k', { origem: 'varredura', idCondominio: 3 });
    expect(estado.valores.get(`rekognition:teto:${DIA}:varredura`)).toBe(1);
    expect(estado.valores.get(`rekognition:teto:${DIA}`)).toBe(1);
    expect(estado.valores.get(`rekognition:uso:${DIA}:varredura`)).toBe(1);
  });

  it('teto da varredura estourado → nao_verificado sem chamar detector', async () => {
    const estado = estadoFalso({ [`rekognition:teto:${DIA}:varredura`]: 1500 });
    const { svc, detectar } = await montar({ estado });
    expect(await svc.avaliar('k', { origem: 'varredura', idCondominio: 3 })).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(detectar).not.toHaveBeenCalled();
  });

  it('chamada que falha conta uso (custo houve) e devolve nao_verificado', async () => {
    const { svc, estado, tabela } = await montar({ detectar: jest.fn(async () => { throw new Error('boom'); }) });
    const v = await svc.avaliar('k', { origem: 'varredura', idCondominio: 3 });
    expect(v.estado).toBe('nao_verificado');
    expect(estado.valores.get(`rekognition:uso:${DIA}:varredura`)).toBe(1);
    expect(tabela.upsert).not.toHaveBeenCalled();
  });

  it('sem opções (chamadas antigas) = origem ficha', async () => {
    const { svc, estado } = await montar();
    await svc.avaliar('k');
    expect(estado.valores.get(`rekognition:uso:${DIA}:ficha`)).toBe(1);
    expect(estado.valores.get(`rekognition:teto:${DIA}`)).toBe(1);
    expect([...estado.valores.keys()].filter((k) => k.includes(':na_hora') || k.includes(':varredura'))).toEqual([]);
  });

  it('falha ao contar o uso não muda o veredito', async () => {
    const { svc, estado } = await montar();
    estado.somar.mockRejectedValueOnce(new Error('banco'));
    expect((await svc.avaliar('k')).estado).toBe('ruim');
  });

  it('usoPorDia agrega as chaves rekognition:uso', async () => {
    const estado = estadoFalso({
      'rekognition:uso:2026-12-16:na_hora': 4,
      'rekognition:uso:2026-12-16:varredura': 120,
      'rekognition:uso:2026-12-15:ficha': 2,
      'rekognition:uso:2026-12-01:ficha': 9, // fora dos 7 dias
      'rekognition:uso:lixo': 1,
      'rekognition:teto:2026-12-16': 126,
    });
    const { svc } = await montar({ estado });
    await expect(svc.usoPorDia(7)).resolves.toEqual([
      { dia: '2026-12-15', origem: 'ficha', imagens: 2 },
      { dia: '2026-12-16', origem: 'na_hora', imagens: 4 },
      { dia: '2026-12-16', origem: 'varredura', imagens: 120 },
    ]);
  });

  // Entrega A (17/12): a origem `salvar` tem teto próprio por condomínio e conta no global.
  it('salvar conta no teto do condomínio e no global', async () => {
    const { svc, estado } = await montar();
    await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 });
    expect(estado.incrementarSeAbaixo.mock.calls.map((c: any[]) => [c[0], c[1]])).toEqual([
      [`rekognition:teto:${DIA}:salvar:7`, 300],
      [`rekognition:teto:${DIA}`, 3000],
    ]);
    expect(estado.valores.get(`rekognition:uso:${DIA}:salvar`)).toBe(1);
  });

  it('teto salvar estourado → nao_verificado sem chamar o detector', async () => {
    const estado = estadoFalso({ [`rekognition:teto:${DIA}:salvar:7`]: 300 });
    const { svc, detectar } = await montar({ estado });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(detectar).not.toHaveBeenCalled();
    expect(estado.valores.get(`rekognition:teto:${DIA}`)).toBeUndefined();
    // Outro condomínio segue com a cota própria.
    expect((await svc.avaliar('k', { origem: 'salvar', idCondominio: 8 })).estado).toBe('ruim');
  });

  it('teto global estourado devolve a cota do salvar', async () => {
    const estado = estadoFalso({ [`rekognition:teto:${DIA}`]: 3000 });
    const { svc } = await montar({ estado });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'nao_verificado', motivo: LIMITE });
    expect(estado.valores.get(`rekognition:teto:${DIA}:salvar:7`)).toBe(0);
  });

  it('REKOGNITION_TETO_SALVAR=5 → salvarPorCondominio 5; vazio → 300', () => {
    expect(TETOS_REKOGNITION.salvarPorCondominio).toBe(300);
    process.env['REKOGNITION_TETO_SALVAR'] = '5';
    expect(TETOS_REKOGNITION.salvarPorCondominio).toBe(5);
    process.env['REKOGNITION_TETO_SALVAR'] = '';
    expect(TETOS_REKOGNITION.salvarPorCondominio).toBe(300);
  });

  it('usoPorDia aceita a origem salvar', async () => {
    const estado = estadoFalso({ 'rekognition:uso:2026-12-16:salvar': 11 });
    const { svc } = await montar({ estado });
    await expect(svc.usoPorDia(7)).resolves.toEqual([{ dia: '2026-12-16', origem: 'salvar', imagens: 11 }]);
  });

  it('DICA_FOTO_NA_HORA tem texto para todo motivo, boa e nao_verificado', () => {
    for (const m of Object.keys(TEXTO_MOTIVO_FOTO)) expect((DICA_FOTO_NA_HORA as any)[m]).toMatch(/\.$/);
    expect(DICA_FOTO_NA_HORA.boa).toBe('Foto boa para o reconhecimento facial.');
    expect(DICA_FOTO_NA_HORA.nao_verificado).toBe('Não deu para conferir a foto agora; pode salvar assim mesmo.');
    expect(DICA_FOTO_NA_HORA.de_lado).toBe('Rosto de lado: peça para olhar para a câmera e tire de novo.');
  });
});
