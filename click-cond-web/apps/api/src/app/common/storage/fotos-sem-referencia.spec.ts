import { StorageService } from './storage.service';
import {
  COLUNAS_COM_ARQUIVO,
  FOTO_ORFA_FRACAO_MAXIMA,
  PREFIXOS_VARREDURA_FOTOS,
  VarreduraFotosOrfasService,
  apagarFotosSemReferencia,
  arquivoAindaReferenciado,
  fracaoMaximaFotosOrfas,
  modoVarreduraFotosOrfas,
} from './fotos-sem-referencia';

/**
 * C10 (12/12): excluir conta, morador, pessoa ou prestador, trocar a foto ou purgar o condomínio
 * deixava o rosto no bucket para sempre. O arquivo sai junto — só quando nenhuma outra linha ainda
 * aponta para ele (a mesma URL é copiada entre Pessoa, Visitantes, convite e pedido do interfone).
 */

function storageDeTeste() {
  const OLD = { ...process.env };
  process.env.R2_ACCESS_KEY_ID = 'k';
  process.env.R2_SECRET_ACCESS_KEY = 's';
  process.env.R2_BUCKET = 'bkt';
  process.env.R2_PUBLIC_URL = 'https://pub.example.com';
  const svc: any = new StorageService();
  process.env = OLD;
  svc.client = { send: jest.fn().mockResolvedValue({}) };
  return svc as StorageService & { client: { send: jest.Mock } };
}

/** Prisma com todas as colunas de arquivo; `refs` = valores gravados em cada uma. */
function prismaComRefs(refs: Record<string, string[]> = {}) {
  const prisma: any = { isConnected: true };
  for (const [modelo, campos] of COLUNAS_COM_ARQUIVO) {
    prisma[modelo] = {
      count: jest.fn(async ({ where }: any) => {
        const valores = refs[modelo] ?? [];
        const termos: string[] = where.OR.map((c: any) => Object.values(c)[0] as any).map((f: any) => f.contains);
        return valores.filter((v) => termos.some((t) => v.includes(t))).length;
      }),
      findMany: jest.fn(async ({ select }: any) => {
        const campo = Object.keys(select)[0];
        return (refs[modelo] ?? []).map((v) => ({ [campo]: v }));
      }),
    };
    void campos;
  }
  return prisma;
}

const chavesApagadas = (s: { client: { send: jest.Mock } }) =>
  s.client.send.mock.calls.map((c: any) => c[0]?.input?.Key).filter(Boolean);

describe('apagarFotosSemReferencia', () => {
  it('apaga a foto que mais nada referencia', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.apagadas).toBe(1);
    expect(chavesApagadas(storage)).toEqual(['visitantes/1-a.jpg']);
  });

  it('nunca apaga a foto ainda referenciada por outra linha (Visitantes copiou a URL da Pessoa)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs({ visitantes: ['https://pub.example.com/visitantes/1-a.jpg'] });
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r).toMatchObject({ apagadas: 0, mantidas: 1 });
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('referência pela URL assinada ou por outro host do bucket também segura o arquivo (busca pela chave)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs({ interfone_Pedidos: ['https://bkt.s3.sa-east-1.amazonaws.com/interfone/9-z.jpg?X-Amz=1'] });
    await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/interfone/9-z.jpg'], ['interfone/']);
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('fora do prefixo do dono, data URL, nulo e URL de outro host: não apaga nada', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    await apagarFotosSemReferencia(
      prisma,
      storage,
      ['https://pub.example.com/documentos/ata.pdf', 'data:image/jpeg;base64,AAAA', null, undefined, '', 'https://outro.com/visitantes/x.jpg'],
      ['visitantes/'],
    );
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('a mesma URL repetida vira uma exclusão só', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    const u = 'https://pub.example.com/moradores/1-a.jpg';
    await apagarFotosSemReferencia(prisma, storage, [u, u], ['moradores/']);
    expect(chavesApagadas(storage)).toEqual(['moradores/1-a.jpg']);
  });

  it('falha ao conferir as referências: na dúvida, mantém (e nunca lança)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    prisma.pessoas.count.mockRejectedValueOnce(new Error('banco fora'));
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.falhas).toBe(1);
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('modelo faltando no cliente do banco conta como referenciado (nunca apaga às cegas)', async () => {
    const prisma = prismaComRefs();
    delete prisma.interfone_Chamadas;
    await expect(arquivoAindaReferenciado(prisma, 'interfone/1.jpg')).rejects.toThrow();
  });

  it('storage desligado: não faz nada', async () => {
    const prisma = prismaComRefs();
    const r = await apagarFotosSemReferencia(prisma, { enabled: false } as any, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.apagadas).toBe(0);
    expect(prisma.pessoas.count).not.toHaveBeenCalled();
  });
});

describe('VarreduraFotosOrfasService (rede de segurança: órfãos antigos e exclusões que falharam)', () => {
  const DIA = 24 * 3_600_000;
  const agora = Date.UTC(2026, 11, 12, 12);

  function montar(objetos: Record<string, Array<{ Key: string; LastModified: Date }>>, refs: Record<string, string[]> = {}) {
    const storage = storageDeTeste();
    storage.client.send.mockImplementation(async (cmd: any) => {
      if (cmd?.input?.Prefix !== undefined) {
        return { Contents: objetos[cmd.input.Prefix] ?? [], IsTruncated: false };
      }
      return {};
    });
    const prisma = prismaComRefs(refs);
    const svc = new VarreduraFotosOrfasService(prisma, storage);
    svc.agora = () => agora;
    return { svc, storage, prisma };
  }

  /** `n` objetos velhos em uso na pasta, todos referenciados por `pessoas` (para a proporção de órfãos ficar baixa). */
  function emUso(prefixo: string, n: number) {
    const objetos = Array.from({ length: n }, (_, i) => ({ Key: `${prefixo}em-uso-${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const refs = objetos.map((o) => `https://pub.example.com/${o.Key}`);
    return { objetos, refs };
  }

  it('apaga só o objeto velho e sem referência; o recente (upload em curso) e o referenciado ficam', async () => {
    const uso = emUso('visitantes/', 8);
    const { svc, storage } = montar(
      {
        'visitantes/': [
          { Key: 'visitantes/velho-orfao.jpg', LastModified: new Date(agora - 30 * DIA) },
          { Key: 'visitantes/recente.jpg', LastModified: new Date(agora - 3_600_000) },
          ...uso.objetos,
        ],
      },
      { pessoas: uso.refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual(['visitantes/velho-orfao.jpg']);
    expect(r.apagados).toBe(1);
  });

  it('varre as pastas de biometria (moradores, visitantes, convites, interfone, prestadores)', async () => {
    const { svc, storage } = montar({});
    await svc.varrer();
    const prefixos = storage.client.send.mock.calls.map((c: any) => c[0]?.input?.Prefix).filter((p: any) => p !== undefined);
    expect(prefixos).toEqual([...PREFIXOS_VARREDURA_FOTOS]);
  });

  it('respeita o teto do lote por passada', async () => {
    const uso = emUso('moradores/', 60);
    const orfaos = Array.from({ length: 10 }, (_, i) => ({ Key: `moradores/${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const { svc, storage } = montar({ 'moradores/': [...orfaos, ...uso.objetos] }, { moradores: uso.refs });
    svc.lote = 3;
    await svc.varrer();
    expect(chavesApagadas(storage)).toHaveLength(3);
  });

  /** `n` objetos velhos e sem referência na pasta. */
  function orfaos(prefixo: string, n: number) {
    return Array.from({ length: n }, (_, i) => ({ Key: `${prefixo}orfao-${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
  }

  // 12/12 (revisão da integração): a varredura apaga o que o banco DESTE processo não referencia. Um
  // processo ligado a outro banco (API local contra o RDS com outro bucket, restauração de backup,
  // staging) veria quase tudo como órfão. As travas abortam a passada inteira, antes de apagar qualquer coisa.
  it('trava de sanidade: pasta com objetos e NENHUMA referência no banco aborta a passada inteira', async () => {
    const uso = emUso('moradores/', 59);
    const { svc, storage } = montar(
      {
        'moradores/': [...orfaos('moradores/', 1), ...uso.objetos],
        'visitantes/': orfaos('visitantes/', 50),
      },
      { moradores: uso.refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r).toMatchObject({ apagados: 0, abortada: expect.stringContaining('visitantes/') });
  });

  it('trava de sanidade: mais de 20% dos objetos da pasta como candidatos a órfão aborta a passada', async () => {
    const uso = emUso('visitantes/', 39);
    const { svc, storage } = montar({ 'visitantes/': [...orfaos('visitantes/', 11), ...uso.objetos] }, { pessoas: uso.refs });
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r).toMatchObject({ apagados: 0, abortada: expect.stringContaining('visitantes/') });
  });

  it('exatamente 20% de candidatos ainda passa (o limite é "mais de")', async () => {
    const uso = emUso('visitantes/', 40);
    const { svc, storage } = montar({ 'visitantes/': [...orfaos('visitantes/', 10), ...uso.objetos] }, { pessoas: uso.refs });
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toHaveLength(10);
    expect(r.abortada).toBeUndefined();
  });

  it('a trava olha a pasta toda antes de apagar: o problema numa pasta posterior não deixa apagar nada na anterior', async () => {
    const usoM = emUso('moradores/', 59);
    const usoV = emUso('visitantes/', 30);
    const { svc, storage } = montar(
      {
        'moradores/': [...orfaos('moradores/', 1), ...usoM.objetos],
        'visitantes/': [...orfaos('visitantes/', 20), ...usoV.objetos],
      },
      { moradores: usoM.refs, pessoas: usoV.refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r.abortada).toContain('visitantes/');
  });

  // 12/12 (revisão da integração, 2ª rodada): as travas por pasta só valem a partir de 50 objetos. Uma
  // pasta pequena (prestadores/ com 1 de 3 órfão, ou com todos os prestadores excluídos) parava a
  // passada inteira todo dia, e a limpeza das outras pastas nunca acontecia.
  it('pasta pequena com 1 órfão em 3 não aborta a passada (abaixo do mínimo da trava)', async () => {
    const usoM = emUso('moradores/', 60);
    const usoP = emUso('prestadores/', 2);
    const { svc, storage } = montar(
      { 'moradores/': usoM.objetos, 'prestadores/': [...orfaos('prestadores/', 1), ...usoP.objetos] },
      { moradores: usoM.refs, prestadores_servico: usoP.refs },
    );
    const r = await svc.varrer();
    expect(r.abortada).toBeUndefined();
    expect(chavesApagadas(storage)).toEqual(['prestadores/orfao-0.jpg']);
  });

  it('pasta pequena sem nenhuma referência (todos os prestadores excluídos) não aborta a passada', async () => {
    const usoM = emUso('moradores/', 60);
    const { svc, storage } = montar(
      { 'moradores/': usoM.objetos, 'prestadores/': orfaos('prestadores/', 3) },
      { moradores: usoM.refs },
    );
    const r = await svc.varrer();
    expect(r.abortada).toBeUndefined();
    expect(chavesApagadas(storage)).toHaveLength(3);
  });

  it('pastas pequenas somadas ainda passam pela trava do total (banco errado com várias pastas pequenas)', async () => {
    const { svc, storage } = montar(
      {
        'moradores/': orfaos('moradores/', 40),
        'visitantes/': orfaos('visitantes/', 40),
        'prestadores/': emUso('prestadores/', 1).objetos,
      },
      { prestadores_servico: emUso('prestadores/', 1).refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r.abortada).toBeDefined();
  });

  it('liberação explícita da fração (FOTOS_ORFAS_FRACAO_MAXIMA=1) deixa a limpeza do estoque antigo passar', async () => {
    const uso = emUso('visitantes/', 20);
    const { svc, storage } = montar({ 'visitantes/': [...orfaos('visitantes/', 40), ...uso.objetos] }, { pessoas: uso.refs });
    svc.fracaoMaxima = fracaoMaximaFotosOrfas({ FOTOS_ORFAS_FRACAO_MAXIMA: '1' } as any);
    const r = await svc.varrer();
    expect(r.abortada).toBeUndefined();
    expect(chavesApagadas(storage)).toHaveLength(40);
  });

  it('a liberação da fração não libera a pasta grande sem NENHUMA referência (sinal de banco errado)', async () => {
    const { svc, storage } = montar({ 'visitantes/': orfaos('visitantes/', 60) }, { moradores: ['https://pub.example.com/moradores/x.jpg'] });
    svc.fracaoMaxima = 1;
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r.abortada).toContain('visitantes/');
  });

  it('modo ensaio: só conta por pasta, não apaga nada e não registra nome de arquivo', async () => {
    const uso = emUso('visitantes/', 20);
    const { svc, storage } = montar({ 'visitantes/': [...orfaos('visitantes/', 40), ...uso.objetos] }, { pessoas: uso.refs });
    svc.ensaio = true;
    const log = jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined);
    const erro = jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined);
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r.apagados).toBe(0);
    expect(r.ensaio).toEqual(expect.arrayContaining([expect.stringMatching(/visitantes\/: 60 objeto\(s\).*40 candidato\(s\).*trava/)]));
    const tudo = [...log.mock.calls, ...erro.mock.calls].map((c) => String(c[0])).join('\n');
    expect(tudo).toContain('visitantes/: 60 objeto(s)');
    expect(tudo).not.toContain('orfao-');
    expect(tudo).not.toContain('em-uso-');
  });

  it('sem permissão de listar o bucket: registra e não apaga nada (nunca lança)', async () => {
    const { svc, storage } = montar({});
    storage.client.send.mockRejectedValue(Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }));
    await expect(svc.varrer()).resolves.toMatchObject({ apagados: 0 });
  });
});

describe('VarreduraFotosOrfasService — só liga com FOTOS_ORFAS_VARREDURA=on (opt-in, 12/12)', () => {
  const OLD = process.env['FOTOS_ORFAS_VARREDURA'];
  afterEach(() => {
    if (OLD === undefined) delete process.env['FOTOS_ORFAS_VARREDURA'];
    else process.env['FOTOS_ORFAS_VARREDURA'] = OLD;
    jest.restoreAllMocks();
  });

  function iniciar(valor: string | undefined) {
    if (valor === undefined) delete process.env['FOTOS_ORFAS_VARREDURA'];
    else process.env['FOTOS_ORFAS_VARREDURA'] = valor;
    const intervalo = jest.spyOn(global, 'setInterval');
    const svc = new VarreduraFotosOrfasService({} as any, { enabled: true } as any);
    svc.onModuleInit();
    svc.onModuleDestroy();
    return { intervalo, svc };
  }

  it.each([undefined, '', 'off', 'true', '1'])('variável %p: não agenda nada (API local, staging, restauração)', (valor) => {
    expect(iniciar(valor).intervalo).not.toHaveBeenCalled();
  });

  it.each(['on', 'ON', ' on '])('variável %p: agenda a passada diária', (valor) => {
    const { intervalo, svc } = iniciar(valor);
    expect(intervalo).toHaveBeenCalledTimes(1);
    expect(svc.ensaio).toBe(false);
  });

  it.each(['ensaio', ' Ensaio '])('variável %p: agenda a passada em modo ensaio (só conta, não apaga)', (valor) => {
    const { intervalo, svc } = iniciar(valor);
    expect(intervalo).toHaveBeenCalledTimes(1);
    expect(svc.ensaio).toBe(true);
  });

  it('modoVarreduraFotosOrfas lê on, ensaio e desligada', () => {
    expect(modoVarreduraFotosOrfas({ FOTOS_ORFAS_VARREDURA: 'on' } as any)).toBe('on');
    expect(modoVarreduraFotosOrfas({ FOTOS_ORFAS_VARREDURA: 'ensaio' } as any)).toBe('ensaio');
    expect(modoVarreduraFotosOrfas({} as any)).toBe('desligada');
  });
});

describe('fracaoMaximaFotosOrfas — liberação explícita da trava (FOTOS_ORFAS_FRACAO_MAXIMA, 12/12)', () => {
  it.each([
    [undefined, FOTO_ORFA_FRACAO_MAXIMA],
    ['', FOTO_ORFA_FRACAO_MAXIMA],
    ['abc', FOTO_ORFA_FRACAO_MAXIMA],
    ['0', FOTO_ORFA_FRACAO_MAXIMA],
    ['-1', FOTO_ORFA_FRACAO_MAXIMA],
    ['0.5', 0.5],
    ['1', 1],
    ['5', 1],
  ])('valor %p vira %p (limitado a 1; inválido volta ao padrão)', (valor, esperado) => {
    const env: any = valor === undefined ? {} : { FOTOS_ORFAS_FRACAO_MAXIMA: valor };
    expect(fracaoMaximaFotosOrfas(env)).toBe(esperado);
  });

  it('o serviço lê a liberação do ambiente (SSM vira env no boot)', () => {
    const OLD = process.env['FOTOS_ORFAS_FRACAO_MAXIMA'];
    process.env['FOTOS_ORFAS_FRACAO_MAXIMA'] = '0.6';
    try {
      expect(new VarreduraFotosOrfasService({} as any, undefined).fracaoMaxima).toBe(0.6);
    } finally {
      if (OLD === undefined) delete process.env['FOTOS_ORFAS_FRACAO_MAXIMA'];
      else process.env['FOTOS_ORFAS_FRACAO_MAXIMA'] = OLD;
    }
  });
});
