import { InterfoneFotoService, PREFIXOS_FOTO_INTERFONE } from './interfone-foto.service';
import { criarBancoFalso } from './banco-falso.spec';

const AGORA = Date.UTC(2026, 10, 27, 17, 0, 0);
const DIA = 86_400_000;

function montar(chamadas: any[] = [{ id: 1, id_condominio: 1, tipo: 'facial_unidade', estado: 'chamando', created_at: new Date(AGORA) }]) {
  const banco = criarBancoFalso({ interfone_Chamadas: chamadas });
  const agent = { enqueue: jest.fn(async () => ({ ok: true, imageBase64: 'AAAA' })) };
  const storage = {
    uploadDataUrl: jest.fn(async () => 'https://bucket.s3/interfone/1-x.jpg'),
    deleteUrl: jest.fn(async () => true),
  };
  const svc = new InterfoneFotoService(banco.prisma, agent as any, storage as any);
  svc.agora = () => AGORA;
  return { ...banco, agent, storage, svc };
}

describe('InterfoneFotoService.capturar', () => {
  it('snapshot ok grava a foto da chamada (prefixo interfone)', async () => {
    const m = montar();
    await m.svc.capturar(1, { id: 12, fabricante: 'intelbras' });
    expect(m.agent.enqueue).toHaveBeenCalledWith(12, { type: 'snapshot' });
    expect(m.storage.uploadDataUrl).toHaveBeenCalledWith('data:image/jpeg;base64,AAAA', 'interfone');
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe('https://bucket.s3/interfone/1-x.jpg');
  });

  it('fabricante sem câmera no registro não pede snapshot', async () => {
    const m = montar();
    await m.svc.capturar(1, { id: 12, fabricante: 'control_id' });
    await m.svc.capturar(1, { id: 12, fabricante: null });
    expect(m.agent.enqueue).not.toHaveBeenCalled();
  });

  it('agente offline (ok:false) não lança nem grava', async () => {
    const m = montar();
    m.agent.enqueue.mockResolvedValueOnce({ ok: false, error: 'Agente local não está conectado' } as any);
    await expect(m.svc.capturar(1, { id: 12, fabricante: 'dahua' })).resolves.toBeUndefined();
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBeNull();
  });

  it('storage sem bucket (devolve o data URL) não grava base64 na coluna', async () => {
    const m = montar();
    m.storage.uploadDataUrl.mockResolvedValueOnce('data:image/jpeg;base64,AAAA');
    await m.svc.capturar(1, { id: 12, fabricante: 'intelbras' });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBeNull();
  });

  it('erro em qualquer passo não lança', async () => {
    const m = montar();
    m.agent.enqueue.mockRejectedValueOnce(new Error('boom'));
    await expect(m.svc.capturar(1, { id: 12, fabricante: 'intelbras' })).resolves.toBeUndefined();
  });
});

describe('InterfoneFotoService.tickFotos', () => {
  it('apaga só as fotos de chamadas com mais de 90 dias', async () => {
    const m = montar([
      { id: 1, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - 91 * DIA), foto: 'https://b/interfone/a.jpg' },
      { id: 2, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - 89 * DIA), foto: 'https://b/interfone/b.jpg' },
      { id: 3, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - 200 * DIA), foto: null },
    ]);
    await expect(m.svc.tickFotos()).resolves.toBe(1);
    expect(m.storage.deleteUrl).toHaveBeenCalledTimes(1);
    expect(m.storage.deleteUrl).toHaveBeenCalledWith('https://b/interfone/a.jpg', PREFIXOS_FOTO_INTERFONE);
    expect(m.tabelas['interfone_Chamadas'].map((c: any) => c.foto)).toEqual([null, 'https://b/interfone/b.jpg', null]);
  });

  it('arquivo que não apagou fica para a próxima passada', async () => {
    const m = montar([
      { id: 1, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - 91 * DIA), foto: 'https://b/interfone/a.jpg' },
    ]);
    m.storage.deleteUrl.mockResolvedValueOnce(false);
    await expect(m.svc.tickFotos()).resolves.toBe(0);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe('https://b/interfone/a.jpg');
  });
});

describe('InterfoneFotoService.tickIa (LGPD: conversa da IA por 90 dias)', () => {
  /** Chamada que passou pela IA, com tudo preenchido. */
  const comIa = (id: number, diasAtras: number, extra: Record<string, unknown> = {}) => ({
    id,
    id_condominio: 1,
    tipo: 'facial_portaria',
    estado: 'encerrada',
    resultado: 'atendida_ia',
    atendida_por_tipo: 'ia',
    atendida_por_nome: 'Portaria virtual',
    created_at: new Date(AGORA - diasAtras * DIA),
    ia_iniciada_em: new Date(AGORA - diasAtras * DIA + 30_000),
    ia_classificacao: 'suspeita',
    ia_resumo: 'Entregador do iFood para o 106.',
    ia_transcricao: '[{"papel":"visitante","texto":"Entrega do iFood","t_s":1.2}]',
    ia_metricas: '{"duracao_s":42,"custo_usd":0.03}',
    foto: 'https://b/interfone/x.jpg',
    ...extra,
  });

  it('apaga só o que tem mais de 90 dias e não mexe nas outras colunas', async () => {
    const m = montar([
      comIa(1, 91),
      comIa(2, 89),
      // Só as métricas sobraram: também saem.
      comIa(3, 200, { ia_resumo: null, ia_transcricao: null }),
      // Sem nada da IA: não conta.
      { id: 4, id_condominio: 1, tipo: 'facial_unidade', estado: 'encerrada', created_at: new Date(AGORA - 120 * DIA) },
    ]);
    const antes = m.tabelas['interfone_Chamadas'].map((c: any) => ({ ...c }));
    await expect(m.svc.tickIa()).resolves.toBe(2);
    const [c1, c2, c3, c4] = m.tabelas['interfone_Chamadas'];
    for (const c of [c1, c3]) expect(c).toMatchObject({ ia_resumo: null, ia_transcricao: null, ia_metricas: null });
    // Tudo o mais fica: classificação, marca da IA, resultado, quem atendeu, foto (essa tem rotina própria).
    const semConversa = (c: any) => {
      const { ia_resumo, ia_transcricao, ia_metricas, ...resto } = c;
      return resto;
    };
    expect(semConversa(c1)).toEqual(semConversa(antes[0]));
    expect(semConversa(c3)).toEqual(semConversa(antes[2]));
    expect(c2).toEqual(antes[1]);
    expect(c4).toEqual(antes[3]);
    // Segunda passada: nada a fazer.
    await expect(m.svc.tickIa()).resolves.toBe(0);
  });

  it('roda sem storage (não depende do bucket das fotos)', async () => {
    const banco = criarBancoFalso({ interfone_Chamadas: [comIa(1, 91)] });
    const svc = new InterfoneFotoService(banco.prisma);
    svc.agora = () => AGORA;
    await expect(svc.tickIa()).resolves.toBe(1);
    expect(banco.tabelas['interfone_Chamadas'][0].ia_transcricao).toBeNull();
  });

  it('respeita o prazo pedido e trabalha em lotes de 500', async () => {
    const m = montar(Array.from({ length: 1201 }, (_, i) => comIa(i + 1, 31)));
    await expect(m.svc.tickIa(90)).resolves.toBe(0);
    await expect(m.svc.tickIa(30)).resolves.toBe(1201);
    const buscas = m.prisma.interfone_Chamadas.findMany.mock.calls.map((c: any[]) => c[0]);
    expect(buscas.length).toBeGreaterThanOrEqual(3);
    for (const b of buscas) expect(b.take).toBe(500);
    expect(m.tabelas['interfone_Chamadas'].every((c: any) => c.ia_resumo === null && c.ia_transcricao === null && c.ia_metricas === null)).toBe(true);
  });
});

describe('InterfoneFotoService.tickIa — documento e empresa ditos ao interfone (I3)', () => {
  const pedido = (id: number, diasAtras: number, estado: string, extra: Record<string, unknown> = {}) => ({
    id,
    id_chamada: 1,
    id_condominio: 1,
    id_apartamento: 100,
    nome_falado: 'Carlos Souza',
    tipo: 'visita',
    origem: 'ia',
    estado,
    documento: '529.982.247-25',
    empresa: 'Fibra Net',
    cadastrar: 1,
    created_at: new Date(AGORA - diasAtras * DIA),
    ...extra,
  });

  it('pedidos com mais de 90 dias (qualquer estado) perdem documento e empresa; o resto fica', async () => {
    const banco = criarBancoFalso({
      interfone_Chamadas: [],
      interfone_Pedidos: [
        pedido(1, 91, 'autorizado', { id_visita: 9 }),
        pedido(2, 120, 'negado'),
        pedido(3, 95, 'expirado', { empresa: null }),
        pedido(4, 89, 'autorizado'),
        pedido(5, 200, 'pendente', { documento: null, empresa: null }),
      ],
    });
    const svc = new InterfoneFotoService(banco.prisma);
    svc.agora = () => AGORA;
    const antes = banco.tabelas['interfone_Pedidos'].map((p: any) => ({ ...p }));
    await expect(svc.tickIa()).resolves.toBe(3);
    const [p1, p2, p3, p4, p5] = banco.tabelas['interfone_Pedidos'];
    for (const [p, a] of [[p1, antes[0]], [p2, antes[1]], [p3, antes[2]]]) {
      expect(p).toEqual({ ...a, documento: null, empresa: null });
    }
    expect(p4).toEqual(antes[3]);
    expect(p5).toEqual(antes[4]);
    await expect(svc.tickIa()).resolves.toBe(0);
  });
});

describe('InterfoneFotoService.tickRetencao (rotina diária, mesmo lock das fotos)', () => {
  it('roda as fotos e a conversa da IA', async () => {
    const m = montar();
    const fotos = jest.spyOn(m.svc, 'tickFotos');
    const ia = jest.spyOn(m.svc, 'tickIa');
    await m.svc.tickRetencao();
    expect(fotos).toHaveBeenCalledTimes(1);
    expect(ia).toHaveBeenCalledTimes(1);
  });

  it('falha nas fotos não impede a IA, e a falha sobe (o lock não marca a passada)', async () => {
    const m = montar();
    jest.spyOn(m.svc, 'tickFotos').mockRejectedValueOnce(new Error('bucket fora'));
    const ia = jest.spyOn(m.svc, 'tickIa');
    await expect(m.svc.tickRetencao()).rejects.toThrow('bucket fora');
    expect(ia).toHaveBeenCalledTimes(1);
  });
});
