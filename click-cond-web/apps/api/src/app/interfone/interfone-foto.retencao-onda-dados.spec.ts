import { InterfoneFotoService, PREFIXOS_FOTO_INTERFONE } from './interfone-foto.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Onda DADOS item 7 (R-lgpd) — retenção do interfone:
 *  - tickFotos zera também `Interfone_Pedidos.foto` (a cópia da foto no pedido ficava para sempre);
 *  - foto de chamada SEM visita vinculada sai em 24 h (com visita: os 90 dias de sempre);
 *  - `ia_transcricao` no máximo 30 dias (resumo e métricas seguem 90).
 */
const AGORA = Date.UTC(2026, 10, 30, 17, 0, 0);
const DIA = 86_400_000;
const HORA = 3_600_000;

function montar(dados: Record<string, any[]>) {
  const banco = criarBancoFalso({ interfone_Chamadas: [], interfone_Pedidos: [], acessos_Facial: [], ...dados });
  const storage = { uploadDataUrl: jest.fn(), deleteUrl: jest.fn(async () => true) };
  const svc = new InterfoneFotoService(banco.prisma, undefined, storage as any);
  svc.agora = () => AGORA;
  return { ...banco, storage, svc };
}

const chamada = (id: number, criadaHa: number, foto: string | null, extra: Record<string, unknown> = {}) => ({
  id, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - criadaHa), foto, ...extra,
});
const pedido = (id: number, idChamada: number, criadoHa: number, foto: string | null, extra: Record<string, unknown> = {}) => ({
  id, id_chamada: idChamada, id_condominio: 1, id_apartamento: 100, nome_falado: 'Rodrigo', tipo: 'visita', origem: 'ia',
  estado: 'autorizado', cadastrar: 1, created_at: new Date(AGORA - criadoHa), foto, ...extra,
});

describe('InterfoneFotoService.tickFotos — foto do pedido', () => {
  it('com mais de 90 dias: zera e apaga também a foto do pedido', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 91 * DIA, 'https://b/interfone/a.jpg')],
      interfone_Pedidos: [pedido(10, 1, 91 * DIA, 'https://b/interfone/p.jpg', { id_visita: 5 }), pedido(11, 1, 10 * DIA, null)],
    });
    await m.svc.tickFotos();
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBeNull();
    expect(m.tabelas['interfone_Pedidos'][0].foto).toBeNull();
    expect(m.storage.deleteUrl).toHaveBeenCalledWith('https://b/interfone/p.jpg', PREFIXOS_FOTO_INTERFONE);
  });
});

describe('InterfoneFotoService.tickFotosSemVisita (24 h)', () => {
  it('chamada sem visita vinculada, com mais de 24 h: foto apagada (e a do pedido sem visita)', async () => {
    const m = montar({
      interfone_Chamadas: [
        chamada(1, 25 * HORA, 'https://b/interfone/sem-visita.jpg'),
        // Pedido com visita: fica pelos 90 dias.
        chamada(2, 25 * HORA, 'https://b/interfone/pedido-com-visita.jpg'),
        // Abertura do morador/porteiro com a Pessoa vinculada: fica.
        chamada(3, 25 * HORA, 'https://b/interfone/morador.jpg'),
        // Menos de 24 h: fica.
        chamada(4, 23 * HORA, 'https://b/interfone/recente.jpg'),
      ],
      interfone_Pedidos: [pedido(20, 1, 25 * HORA, 'https://b/interfone/sem-visita.jpg'), pedido(21, 2, 25 * HORA, 'https://b/interfone/pedido-com-visita.jpg', { id_visita: 9 })],
      acessos_Facial: [{ id: 1, id_condominio: 1, face_id: 'interfone:morador:3', id_pessoa: 7, evento: 'acionado_auto', timestamp: new Date(AGORA - 25 * HORA) }],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual([
      null,
      'https://b/interfone/pedido-com-visita.jpg',
      'https://b/interfone/morador.jpg',
      'https://b/interfone/recente.jpg',
    ]);
    expect(m.tabelas['interfone_Pedidos'][0].foto).toBeNull();
    expect(m.tabelas['interfone_Pedidos'][1].foto).toBe('https://b/interfone/pedido-com-visita.jpg');
    expect(m.storage.deleteUrl).toHaveBeenCalledWith('https://b/interfone/sem-visita.jpg', PREFIXOS_FOTO_INTERFONE);
  });

  it('arquivo que não apagou fica para a próxima passada', async () => {
    const m = montar({ interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/x.jpg')] });
    m.storage.deleteUrl.mockResolvedValueOnce(false);
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(0);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe('https://b/interfone/x.jpg');
  });
});

/**
 * Ruling revisto (30/11): só perde a foto em 24 h a chamada que NÃO abriu o portão. A que abriu
 * (abertura direta, entregador, morador, portaria, pedido) mantém a foto pela retenção normal — o
 * dono quer vê-la no evento depois.
 */
describe('InterfoneFotoService.tickFotosSemVisita — chamada que abriu o portão mantém a foto', () => {
  it('abertura direta (porta_aberta_em), entregador pelo pedido e morador sem Pessoa: mantêm; sem abertura e sem visita: perde', async () => {
    const m = montar({
      interfone_Chamadas: [
        chamada(1, 30 * HORA, 'https://b/interfone/direta.jpg', { porta_aberta_em: new Date(AGORA - 30 * HORA) }),
        chamada(2, 30 * HORA, 'https://b/interfone/entrega.jpg'),
        chamada(3, 30 * HORA, 'https://b/interfone/morador-sem-pessoa.jpg'),
        chamada(4, 30 * HORA, 'https://b/interfone/nada.jpg'),
      ],
      interfone_Pedidos: [pedido(30, 2, 30 * HORA, null, { tipo: 'entrega' })],
      acessos_Facial: [
        { id: 1, id_condominio: 1, face_id: 'interfone:pedido:30', id_pessoa: null, evento: 'acionado_auto', timestamp: new Date(AGORA - 30 * HORA) },
        { id: 2, id_condominio: 1, face_id: 'interfone:morador:3', id_pessoa: null, evento: 'acionado_auto', timestamp: new Date(AGORA - 30 * HORA) },
      ],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual([
      'https://b/interfone/direta.jpg',
      'https://b/interfone/entrega.jpg',
      'https://b/interfone/morador-sem-pessoa.jpg',
      null,
    ]);
  });
});

describe('InterfoneFotoService.tickFotosSemVisita — colunas tipadas do evento', () => {
  const ev = (id: number, extra: Record<string, unknown>) => ({
    id, id_condominio: 1, id_pessoa: null, evento: 'acionado_auto', timestamp: new Date(AGORA - 30 * HORA), ...extra,
  });

  it('retenção mantém a foto da chamada com evento id_chamada mesmo com face_id sem marcador', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/a.jpg'), chamada(2, 30 * HORA, 'https://b/interfone/b.jpg')],
      acessos_Facial: [ev(1, { origem: 'interfone_morador', id_chamada: 1, face_id: 'qualquer-coisa' })],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual(['https://b/interfone/a.jpg', null]);
  });

  it('retenção mantém a foto da chamada cujo pedido tem evento com id_pedido', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/a.jpg'), chamada(2, 30 * HORA, 'https://b/interfone/b.jpg')],
      interfone_Pedidos: [pedido(30, 1, 30 * HORA, null, { tipo: 'entrega' })],
      acessos_Facial: [ev(1, { origem: 'interfone_pedido', id_pedido: 30, face_id: 'outro' })],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual(['https://b/interfone/a.jpg', null]);
  });

  it('retenção continua aceitando o marcador em linha antiga (origem null)', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/a.jpg'), chamada(2, 30 * HORA, 'https://b/interfone/b.jpg')],
      acessos_Facial: [ev(1, { origem: null, face_id: 'interfone:portaria:1' })],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual(['https://b/interfone/a.jpg', null]);
  });

  it('falha_acionamento com id_chamada NÃO protege a foto (o portão não abriu)', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/a.jpg')],
      acessos_Facial: [ev(1, { origem: 'interfone_direto', evento: 'falha_acionamento', id_chamada: 1, face_id: 'interfone' })],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBeNull();
  });

  it('linha regravada após P2003 (origem presente, sem id_chamada) mantém a foto pelo marcador', async () => {
    const m = montar({
      interfone_Chamadas: [chamada(1, 30 * HORA, 'https://b/interfone/a.jpg'), chamada(2, 30 * HORA, 'https://b/interfone/b.jpg')],
      acessos_Facial: [ev(1, { origem: 'portaria_interfone', id_chamada: null, face_id: 'interfone:portaria:1' })],
    });
    await expect(m.svc.tickFotosSemVisita()).resolves.toBe(1);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual(['https://b/interfone/a.jpg', null]);
  });
});

describe('InterfoneFotoService.tickTranscricao (30 dias)', () => {
  it('apaga só a transcrição com mais de 30 dias; resumo e métricas ficam para os 90', async () => {
    const m = montar({
      interfone_Chamadas: [
        chamada(1, 31 * DIA, null, { ia_transcricao: '[{"papel":"visitante"}]', ia_resumo: 'r', ia_metricas: '{}' }),
        chamada(2, 29 * DIA, null, { ia_transcricao: '[{"papel":"visitante"}]', ia_resumo: 'r', ia_metricas: '{}' }),
      ],
    });
    await expect(m.svc.tickTranscricao()).resolves.toBe(1);
    const [c1, c2] = m.tabelas['interfone_Chamadas'];
    expect(c1).toMatchObject({ ia_transcricao: null, ia_resumo: 'r', ia_metricas: '{}' });
    expect(c2.ia_transcricao).not.toBeNull();
  });

  it('tickRetencao roda as quatro passadas', async () => {
    const m = montar({});
    const spies = ['tickFotos', 'tickFotosSemVisita', 'tickIa', 'tickTranscricao'].map((n) => jest.spyOn(m.svc as any, n));
    await m.svc.tickRetencao();
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1);
  });
});
