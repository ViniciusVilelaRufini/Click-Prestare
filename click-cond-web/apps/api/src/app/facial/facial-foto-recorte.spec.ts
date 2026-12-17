import sharp from 'sharp';

// Foto por URL (bucket): sem DNS nem rede no teste — o download devolve os bytes brutos do arquivo.
const mockAxiosGet = jest.fn();
jest.mock('axios', () => ({ __esModule: true, default: { get: (...a: any[]) => mockAxiosGet(...a) } }));
jest.mock('../common/url-segura.util', () => ({
  ...jest.requireActual('../common/url-segura.util'),
  urlExternaSegura: jest.fn(async () => true),
  agentesSemRedeInterna: jest.fn(() => ({})),
}));
import { REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { MARCA_TERMO_RESPONSAVEL } from '../common/idade.util';
import { normalizarFotoParaTerminal } from './foto-terminal.util';

/**
 * Entrega A (17/12): a cópia que vai ao terminal só LÊ a caixa do rosto no cache (nunca chama o Rekognition);
 * a avaliação acontece quando a foto é salva, antes do sync, com teto de espera de ESPERA_AVALIACAO_SYNC_MS.
 */
let FacialService: any;
let ESPERA_AVALIACAO_SYNC_MS: number;

beforeAll(() => {
  process.env.FACIAL_INTEGRATION_ENABLED = 'true';
  jest.isolateModules(() => {
    const mod = require('./facial.service');
    FacialService = mod.FacialService;
    ESPERA_AVALIACAO_SYNC_MS = mod.ESPERA_AVALIACAO_SYNC_MS;
  });
});

afterEach(() => {
  jest.useRealTimers();
});

const ADULTO = new Date('1990-01-01T00:00:00Z');
const MENOR = new Date(Date.now() - 10 * 365 * 86_400_000);
const CAIXA = { esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.2, brilho: 60 };

function montar(opts: { semFotoQualidade?: boolean } = {}) {
  const prisma: any = {
    moradores: { findUnique: jest.fn(async () => null) },
    visitantes: { findUnique: jest.fn(async () => null) },
    pessoas: { findUnique: jest.fn(async () => null) },
    prestadores_servico: { findUnique: jest.fn(async () => null) },
    isConnected: true,
  };
  const consentimentos = { autorizouBiometria: jest.fn(async () => true) };
  const consentimentosTerceiros = { autorizouBiometria: jest.fn(async () => true) };
  const fotoQualidade = {
    recorteDoCache: jest.fn(async () => CAIXA as any),
    avaliar: jest.fn(async () => ({ estado: 'boa' })),
  };
  const svc = new FacialService(
    prisma,
    {} as any, // client
    {} as any, // notifications
    {} as any, // enrollSessions
    {} as any, // auditoria
    {} as any, // accessState
    {} as any, // agent
    {} as any, // tenant
    consentimentos,
    consentimentosTerceiros,
    undefined, // storage
    undefined, // cardAoVivo
    undefined, // credenciais
    undefined, // alertaPlantao
    undefined, // realtimeGw
    ...(opts.semFotoQualidade ? [] : [fotoQualidade]),
  );
  return { svc, prisma, consentimentos, consentimentosTerceiros, fotoQualidade };
}

async function jpegComRuido(largura: number, altura: number): Promise<Buffer> {
  const pixels = Buffer.alloc(largura * altura * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 2654435761) % 251;
  return sharp(pixels, { raw: { width: largura, height: altura, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

describe('foto ao terminal só lê o cache', () => {
  let bytesOriginais: Buffer;
  let dataUrl: string;
  let semRecorte: string;

  beforeAll(async () => {
    bytesOriginais = await jpegComRuido(1200, 1600);
    dataUrl = `data:image/jpeg;base64,${bytesOriginais.toString('base64')}`;
    semRecorte = await normalizarFotoParaTerminal(bytesOriginais.toString('base64'));
  });

  it('recorteDoCache recebe os bytes exatos da foto (data URL) e o rosto chega ao normalizar', async () => {
    const { svc, fotoQualidade } = montar();
    const saida: string = await (svc as any).fetchPhotoAsBase64(dataUrl);

    expect(fotoQualidade.recorteDoCache).toHaveBeenCalledTimes(1);
    expect((fotoQualidade.recorteDoCache.mock.calls[0] as any[])[0].equals(bytesOriginais)).toBe(true);
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();

    const meta = await sharp(Buffer.from(saida, 'base64')).metadata();
    expect(meta.width!).toBeLessThanOrEqual(600);
    expect(meta.height!).toBeLessThanOrEqual(800);
    expect(saida).toBe(await normalizarFotoParaTerminal(bytesOriginais.toString('base64'), CAIXA));
    expect(saida).not.toBe(semRecorte);
  });

  it('cache sem recorte (null) ou recorteDoCache lançando → mesma saída de hoje', async () => {
    const a = montar();
    a.fotoQualidade.recorteDoCache.mockResolvedValueOnce(null);
    expect(await (a.svc as any).fetchPhotoAsBase64(dataUrl)).toBe(semRecorte);

    const b = montar();
    b.fotoQualidade.recorteDoCache.mockRejectedValueOnce(new Error('banco fora'));
    expect(await (b.svc as any).fetchPhotoAsBase64(dataUrl)).toBe(semRecorte);
    expect(b.fotoQualidade.avaliar).not.toHaveBeenCalled();
  });

  it('URL do bucket: recorteDoCache recebe os bytes brutos baixados (os mesmos que o avaliar hasheia)', async () => {
    const { svc, fotoQualidade } = montar();
    mockAxiosGet.mockResolvedValueOnce({ data: bytesOriginais });
    const saida: string = await (svc as any).fetchPhotoAsBase64('https://bucket.s3.amazonaws.com/moradores/5.jpg');
    expect(mockAxiosGet).toHaveBeenCalledWith('https://bucket.s3.amazonaws.com/moradores/5.jpg', expect.objectContaining({ responseType: 'arraybuffer' }));
    expect((fotoQualidade.recorteDoCache.mock.calls[0] as any[])[0].equals(bytesOriginais)).toBe(true);
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
    expect(saida).toBe(await normalizarFotoParaTerminal(bytesOriginais.toString('base64'), CAIXA));
  });

  it('sem FotoQualidadeService injetado (specs antigos) → como hoje', async () => {
    const { svc } = montar({ semFotoQualidade: true });
    expect(await (svc as any).fetchPhotoAsBase64(dataUrl)).toBe(semRecorte);
  });
});

describe('avaliarFotoAoSalvar', () => {
  const morador = (extra: Record<string, unknown> = {}) => ({
    id: 5,
    id_user: 50,
    id_condominio: 7,
    foto_pessoa: 'moradores/5.jpg',
    face_sync_error: null,
    data_nascimento: ADULTO,
    extra2: null,
    ...extra,
  });

  it('morador sem aceite → sem_base, avaliar não chamado', async () => {
    const { svc, prisma, consentimentos, fotoQualidade } = montar();
    prisma.moradores.findUnique.mockResolvedValue(morador());
    consentimentos.autorizouBiometria.mockResolvedValue(false);
    await expect(svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('sem_base');
    expect(consentimentos.autorizouBiometria).toHaveBeenCalledWith(50);
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });

  it('morador revogado pelo operador → sem_base', async () => {
    const { svc, prisma, fotoQualidade } = montar();
    prisma.moradores.findUnique.mockResolvedValue(morador({ face_sync_error: REVOGADO_PELO_OPERADOR }));
    await expect(svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('sem_base');
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });

  it('menor sem termo → sem_base; menor com termo e aceite → avaliar(foto, { origem: "salvar", idCondominio })', async () => {
    const a = montar();
    a.prisma.moradores.findUnique.mockResolvedValue(morador({ data_nascimento: MENOR, extra2: null }));
    await expect(a.svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('sem_base');
    expect(a.fotoQualidade.avaliar).not.toHaveBeenCalled();

    const b = montar();
    b.prisma.moradores.findUnique.mockResolvedValue(morador({ data_nascimento: MENOR, extra2: `x ${MARCA_TERMO_RESPONSAVEL}` }));
    await expect(b.svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('avaliada');
    expect(b.fotoQualidade.avaliar).toHaveBeenCalledWith('moradores/5.jpg', { origem: 'salvar', idCondominio: 7 });
  });

  it('pessoa com foto só de registro → sem_base', async () => {
    const { svc, prisma, fotoQualidade } = montar();
    prisma.pessoas.findUnique.mockResolvedValue({
      id: 3, id_condominio: 7, foto_pessoa: 'visitantes/registro/abc.jpg', bloqueado: 0, tipo_pessoa: 'visitante', doc_identificacao: null,
    });
    await expect(svc.avaliarFotoAoSalvar('pessoa', 3)).resolves.toBe('sem_base');
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });

  it('pessoa bloqueada → sem_base; pessoa com foto e declaração (sem visita ativa) → avaliada', async () => {
    const a = montar();
    a.prisma.pessoas.findUnique.mockResolvedValue({
      id: 3, id_condominio: 7, foto_pessoa: 'pessoas/3.jpg', bloqueado: 1, tipo_pessoa: 'visitante', doc_identificacao: null,
    });
    await expect(a.svc.avaliarFotoAoSalvar('pessoa', 3)).resolves.toBe('sem_base');

    const b = montar();
    b.prisma.pessoas.findUnique.mockResolvedValue({
      id: 3, id_condominio: 7, foto_pessoa: 'pessoas/3.jpg', bloqueado: 0, tipo_pessoa: 'prestador', doc_identificacao: '123', visitas: [],
    });
    await expect(b.svc.avaliarFotoAoSalvar('pessoa', 3)).resolves.toBe('avaliada');
    expect(b.consentimentosTerceiros.autorizouBiometria).toHaveBeenCalledWith({
      idCondominio: 7, tipoPessoa: 'prestador', idPessoa: 3, doc: '123',
    });
    expect(b.fotoQualidade.avaliar).toHaveBeenCalledWith('pessoas/3.jpg', { origem: 'salvar', idCondominio: 7 });
  });

  it('visitante com declaração fora da janela da visita → avaliada', async () => {
    const { svc, prisma, consentimentosTerceiros, fotoQualidade } = montar();
    prisma.visitantes.findUnique.mockResolvedValue({
      id: 8, id_condominio: 7, foto_pessoa: 'visitantes/8.jpg', is_prestador: 1, doc_identificacao: '999',
      liberado: 0, bloqueado: 0, data_inicio: new Date('2020-01-01'), data_fim: new Date('2020-01-02'),
    });
    await expect(svc.avaliarFotoAoSalvar('visitante', 8)).resolves.toBe('avaliada');
    expect(consentimentosTerceiros.autorizouBiometria).toHaveBeenCalledWith({
      idCondominio: 7, tipoPessoa: 'prestador', idPessoa: 8, doc: '999',
    });
    expect(fotoQualidade.avaliar).toHaveBeenCalledWith('visitantes/8.jpg', { origem: 'salvar', idCondominio: 7 });
  });

  it('prestador: declaração ("prestador", doc null), sem o dia autorizado', async () => {
    const { svc, prisma, consentimentosTerceiros, fotoQualidade } = montar();
    prisma.prestadores_servico.findUnique.mockResolvedValue({
      id: 9, id_condominio: 7, foto_pessoa: 'prestadores/9.jpg', dias_semana: '',
    });
    await expect(svc.avaliarFotoAoSalvar('prestador', 9)).resolves.toBe('avaliada');
    expect(consentimentosTerceiros.autorizouBiometria).toHaveBeenCalledWith({
      idCondominio: 7, tipoPessoa: 'prestador', idPessoa: 9, doc: null,
    });
    expect(fotoQualidade.avaliar).toHaveBeenCalledWith('prestadores/9.jpg', { origem: 'salvar', idCondominio: 7 });
  });

  it('avaliar lançando → falhou (não propaga)', async () => {
    const { svc, prisma, fotoQualidade } = montar();
    prisma.moradores.findUnique.mockResolvedValue(morador());
    fotoQualidade.avaliar.mockRejectedValueOnce(new Error('rekognition fora'));
    await expect(svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('falhou');
  });

  it('banco lançando na leitura → falhou (não propaga)', async () => {
    const { svc, prisma } = montar();
    prisma.moradores.findUnique.mockRejectedValueOnce(new Error('banco fora'));
    await expect(svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('falhou');
  });

  it('sem foto → sem_foto', async () => {
    const { svc, prisma, fotoQualidade } = montar();
    prisma.moradores.findUnique.mockResolvedValue(morador({ foto_pessoa: null }));
    await expect(svc.avaliarFotoAoSalvar('morador', 5)).resolves.toBe('sem_foto');
    prisma.prestadores_servico.findUnique.mockResolvedValue({ id: 9, id_condominio: 7, foto_pessoa: '' });
    await expect(svc.avaliarFotoAoSalvar('prestador', 9)).resolves.toBe('sem_foto');
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });
});

describe('syncDepoisDeFotoNova', () => {
  it('ESPERA_AVALIACAO_SYNC_MS é 3 s', () => {
    expect(ESPERA_AVALIACAO_SYNC_MS).toBe(3000);
  });

  it('avalia antes de sincronizar', async () => {
    const { svc, prisma, fotoQualidade } = montar();
    prisma.moradores.findUnique.mockResolvedValue({
      id: 5, id_user: 50, id_condominio: 7, foto_pessoa: 'm.jpg', face_sync_error: null, data_nascimento: ADULTO, extra2: null,
    });
    const syncMoradorSpy = jest.spyOn(svc, 'syncMorador').mockResolvedValue({ ok: true });
    await expect(svc.syncDepoisDeFotoNova('morador', 5)).resolves.toEqual({ ok: true });
    expect(syncMoradorSpy).toHaveBeenCalledWith(5);
    expect(fotoQualidade.avaliar.mock.invocationCallOrder[0]).toBeLessThan(syncMoradorSpy.mock.invocationCallOrder[0]);
  });

  it('avaliação que nunca termina não segura o sync além de ESPERA_AVALIACAO_SYNC_MS (3 s)', async () => {
    jest.useFakeTimers();
    const { svc, prisma, fotoQualidade } = montar();
    prisma.prestadores_servico.findUnique.mockResolvedValue({ id: 9, id_condominio: 7, foto_pessoa: 'p.jpg' });
    fotoQualidade.avaliar.mockImplementation(() => new Promise(() => undefined));
    const syncPrestadorSpy = jest.spyOn(svc, 'syncPrestadorServico').mockResolvedValue({ ok: true });
    const p = svc.syncDepoisDeFotoNova('prestador', 9);
    await jest.advanceTimersByTimeAsync(ESPERA_AVALIACAO_SYNC_MS - 1);
    expect(syncPrestadorSpy).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await p;
    expect(syncPrestadorSpy).toHaveBeenCalledWith(9);
  });

  it('com a integração desligada (FACIAL_DISABLED) vai direto ao sync, sem avaliar', async () => {
    const antes = process.env.FACIAL_INTEGRATION_ENABLED;
    let Desligado: any;
    process.env.FACIAL_INTEGRATION_ENABLED = 'false';
    jest.isolateModules(() => {
      Desligado = require('./facial.service').FacialService;
    });
    process.env.FACIAL_INTEGRATION_ENABLED = antes;
    const fotoQualidade = { recorteDoCache: jest.fn(), avaliar: jest.fn() };
    const prisma: any = { moradores: { findUnique: jest.fn() }, isConnected: true };
    const svc = new Desligado(
      prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      { autorizouBiometria: jest.fn(async () => true) }, { autorizouBiometria: jest.fn(async () => true) },
      undefined, undefined, undefined, undefined, undefined, fotoQualidade,
    );
    const sync = jest.spyOn(svc, 'syncMorador').mockResolvedValue({ skipped: true, reason: 'integration_disabled' });
    await expect(svc.syncDepoisDeFotoNova('morador', 5)).resolves.toEqual({ skipped: true, reason: 'integration_disabled' });
    expect(sync).toHaveBeenCalledWith(5);
    expect(prisma.moradores.findUnique).not.toHaveBeenCalled();
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });

  it.each([
    ['visitante', 'syncVisitante'],
    ['pessoa', 'syncPessoa'],
  ])('%s → %s', async (tipo, metodo) => {
    const { svc } = montar();
    const spy = jest.spyOn(svc, metodo as any).mockResolvedValue({ ok: true } as any);
    await svc.syncDepoisDeFotoNova(tipo, 11);
    expect(spy).toHaveBeenCalledWith(11);
  });
});
