import sharp from 'sharp';
import { InterfoneFotoService, PREFIXOS_FOTO_INTERFONE } from './interfone-foto.service';
import { DetectorRekognition } from './foto-rosto';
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

/** Rosto bom (de frente, no centro, claro, nítido) como o Rekognition devolve. */
const ROSTO_BOM = {
  Confidence: 99.8,
  BoundingBox: { Left: 0.35, Top: 0.3, Width: 0.3, Height: 0.35 },
  Pose: { Yaw: 2, Pitch: -3, Roll: 0 },
  Quality: { Brightness: 70, Sharpness: 80 },
};

async function jpegBase64(largura = 640, altura = 480): Promise<string> {
  const b = await sharp({ create: { width: largura, height: altura, channels: 3, background: { r: 90, g: 90, b: 90 } } }).jpeg().toBuffer();
  return b.toString('base64');
}

const ROSTO_URL = 'https://bucket.s3/interfone/rosto/1-r.jpg';
const SNAPSHOT_URL = 'https://bucket.s3/interfone/1-x.jpg';

async function montarRosto(o: { foto?: string | null; fabricante?: string | null; idFacial?: number | null } = {}) {
  const banco = criarBancoFalso({
    facial_Devices: [{ id: 12, id_condominio: 1, nome: 'Portão', fabricante: o.fabricante === undefined ? 'intelbras' : o.fabricante }],
    interfone_Chamadas: [
      {
        id: 1,
        id_condominio: 1,
        tipo: 'facial_unidade',
        estado: 'ia',
        id_facial: o.idFacial === undefined ? 12 : o.idFacial,
        foto: o.foto === undefined ? SNAPSHOT_URL : o.foto,
        created_at: new Date(AGORA),
      },
    ],
    interfone_Pedidos: [
      { id: 5, id_chamada: 1, id_condominio: 1, id_apartamento: 100, nome_falado: 'Ana', tipo: 'visita', origem: 'ia', foto: o.foto === undefined ? SNAPSHOT_URL : o.foto, estado: 'pendente' },
    ],
  });
  const imagem = await jpegBase64();
  const agent = { enqueue: jest.fn(async (..._a: any[]): Promise<any> => ({ ok: true, imageBase64: imagem })) };
  const storage = {
    uploadDataUrl: jest.fn(async (..._a: any[]): Promise<any> => ROSTO_URL),
    deleteUrl: jest.fn(async (..._a: any[]) => true),
  };
  const svc = new InterfoneFotoService(banco.prisma, agent as any, storage as any);
  svc.agora = () => AGORA;
  const detector = { detectar: jest.fn(async (..._a: any[]): Promise<any[]> => [ROSTO_BOM]) };
  svc.detector = detector;
  return { ...banco, agent, storage, svc, detector };
}

describe('InterfoneFotoService.fotoDoRosto (tirar_foto da portaria virtual)', () => {
  it('auditoria M2: a foto do pedido fica congelada — a aprovada depois vira só a da chamada, e a do pedido não é apagada', async () => {
    const A = 'https://bucket.s3/interfone/rosto/A.jpg';
    const m = await montarRosto({ foto: A });
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: true });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    expect(m.tabelas['interfone_Pedidos'][0].foto).toBe(A);
    expect(m.storage.deleteUrl).not.toHaveBeenCalledWith(A, expect.anything());
  });

  it('rosto aprovado: sobe o recorte em interfone/rosto e vira a foto da chamada; a antiga sem pedido é apagada', async () => {
    const m = await montarRosto();
    m.tabelas['interfone_Pedidos'].length = 0;
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: true });
    expect(m.agent.enqueue).toHaveBeenCalledWith(12, { type: 'snapshot' });
    expect(m.detector.detectar).toHaveBeenCalledTimes(1);
    const [dataUrl, pasta] = m.storage.uploadDataUrl.mock.calls[0];
    expect(pasta).toBe('interfone/rosto');
    expect(dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    // O recorte (não a imagem inteira): 0,3 × 2,2 = 66% da largura.
    const recorte = await sharp(Buffer.from(dataUrl.split(',')[1], 'base64')).metadata();
    expect(recorte.width).toBe(422);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    expect(m.storage.deleteUrl).toHaveBeenCalledWith(SNAPSHOT_URL, PREFIXOS_FOTO_INTERFONE);
  });

  it('rosto reprovado: só o motivo, nada sobe e a foto da chamada fica', async () => {
    const m = await montarRosto();
    m.detector.detectar.mockResolvedValueOnce([{ ...ROSTO_BOM, BoundingBox: { Left: 0.8, Top: 0.75, Width: 0.1, Height: 0.15 } }]);
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: false, motivo: 'rosto_pequeno' });
    m.detector.detectar.mockResolvedValueOnce([]);
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: false, motivo: 'sem_rosto' });
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.storage.deleteUrl).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(SNAPSHOT_URL);
  });

  it('sem câmera: facial sem câmera no registro, chamada sem facial ou sem o agente', async () => {
    expect(await (await montarRosto({ fabricante: 'control_id' })).svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'sem_camera' });
    expect(await (await montarRosto({ idFacial: null })).svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'sem_camera' });
    const m = await montarRosto();
    const semAgente = new InterfoneFotoService(m.prisma, undefined, m.storage as any);
    expect(await semAgente.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'sem_camera' });
  });

  it('falhou: snapshot sem imagem, detector com erro, storage sem bucket ou exceção — sem detalhes', async () => {
    const m = await montarRosto();
    m.agent.enqueue.mockResolvedValueOnce({ ok: false, error: 'Agente local não está conectado' });
    expect(await m.svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'falhou' });
    m.detector.detectar.mockRejectedValueOnce(new Error('AccessDeniedException: rekognition:DetectFaces'));
    expect(await m.svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'falhou' });
    m.storage.uploadDataUrl.mockResolvedValueOnce('data:image/jpeg;base64,AAAA');
    expect(await m.svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'falhou' });
    m.agent.enqueue.mockRejectedValueOnce(new Error('boom'));
    expect(await m.svc.fotoDoRosto(1)).toEqual({ ok: false, motivo: 'falhou' });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(SNAPSHOT_URL);
  });

  it('segunda foto aprovada (antes do pedido) substitui a primeira (a melhor é a última aprovada) e apaga a anterior', async () => {
    const m = await montarRosto({ foto: ROSTO_URL });
    m.tabelas['interfone_Pedidos'].length = 0;
    m.storage.uploadDataUrl.mockResolvedValueOnce('https://bucket.s3/interfone/rosto/2-r.jpg');
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: true });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe('https://bucket.s3/interfone/rosto/2-r.jpg');
    expect(m.storage.deleteUrl).toHaveBeenCalledWith(ROSTO_URL, PREFIXOS_FOTO_INTERFONE);
  });

  it('sem foto antes: grava e não tenta apagar nada', async () => {
    const m = await montarRosto({ foto: null });
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: true });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    expect(m.storage.deleteUrl).not.toHaveBeenCalled();
  });
});

describe('InterfoneFotoService.capturar depois de uma foto aprovada', () => {
  it('o snapshot do começo que chega atrasado não troca a foto aprovada (e é apagado)', async () => {
    const m = await montarRosto({ foto: ROSTO_URL });
    m.storage.uploadDataUrl.mockResolvedValueOnce(SNAPSHOT_URL);
    await m.svc.capturar(1, { id: 12, fabricante: 'intelbras' });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    expect(m.storage.deleteUrl).toHaveBeenCalledWith(SNAPSHOT_URL, PREFIXOS_FOTO_INTERFONE);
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

  // C07/C12 (12/12): além de documento e empresa, saem motivo e recado e o nome vira iniciais (ver
  // interfone-foto.retencao-pedidos.spec.ts); toda linha passada do prazo passa uma vez, qualquer estado.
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
    await expect(svc.tickIa()).resolves.toBe(4);
    const [p1, p2, p3, p4, p5] = banco.tabelas['interfone_Pedidos'];
    for (const [p, a] of [[p1, antes[0]], [p2, antes[1]], [p3, antes[2]], [p5, antes[4]]]) {
      expect(p).toEqual({
        ...a,
        documento: null,
        empresa: null,
        motivo: null,
        mensagem: null,
        nome_falado: 'C. S.',
        nome_ouvido: null,
        consentimento_prova: null,
        anonimizado_em: new Date(AGORA),
      });
    }
    expect(p1.id_visita).toBe(9);
    expect(p4).toEqual(antes[3]);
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

describe('InterfoneFotoService.fotoDoRosto — Rodada 1 (fotos órfãs, prazo, log)', () => {
  /** Tudo o que subiu ao bucket menos o que ficou na coluna tem de ter sido apagado. */
  function semOrfaos(m: any, subidas: string[]) {
    const naColuna = m.tabelas['interfone_Chamadas'][0].foto;
    const apagadas = m.storage.deleteUrl.mock.calls.map((c: any[]) => c[0]);
    for (const u of subidas) if (u !== naColuna) expect(apagadas).toContain(u);
    expect(apagadas).not.toContain(naColuna);
  }

  it('o capturar do começo termina DURANTE o tirar_foto: a aprovada fica e o snapshot é apagado', async () => {
    const m = await montarRosto({ foto: null });
    m.tabelas['interfone_Pedidos'][0].foto = null;
    // O snapshot do começo chega enquanto o recorte sobe (depois de o tirar_foto ter lido a coluna).
    m.storage.uploadDataUrl.mockImplementationOnce(async () => {
      m.tabelas['interfone_Chamadas'][0].foto = SNAPSHOT_URL;
      return ROSTO_URL;
    });
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: true });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    semOrfaos(m, [SNAPSHOT_URL, ROSTO_URL]);
  });

  it('o capturar que termina DEPOIS do tirar_foto não troca a aprovada e apaga o próprio snapshot', async () => {
    const m = await montarRosto({ foto: null });
    await m.svc.fotoDoRosto(1);
    m.storage.uploadDataUrl.mockResolvedValueOnce(SNAPSHOT_URL);
    await m.svc.capturar(1, { id: 12, fabricante: 'intelbras' });
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
    semOrfaos(m, [SNAPSHOT_URL, ROSTO_URL]);
  });

  it('dois tirar_foto concorrentes: uma foto na coluna, as outras (e o snapshot) apagadas', async () => {
    const m = await montarRosto();
    const urls = ['https://bucket.s3/interfone/rosto/a.jpg', 'https://bucket.s3/interfone/rosto/b.jpg'];
    let i = 0;
    m.storage.uploadDataUrl.mockImplementation(async () => urls[i++]);
    const r = await Promise.all([m.svc.fotoDoRosto(1), m.svc.fotoDoRosto(1)]);
    expect(r).toEqual([{ ok: true }, { ok: true }]);
    expect(urls).toContain(m.tabelas['interfone_Chamadas'][0].foto);
    // O snapshot ainda é a foto do pedido (auditoria M2): fica no bucket até a retenção do pedido.
    semOrfaos(m, urls);
    expect(m.storage.deleteUrl).not.toHaveBeenCalledWith(SNAPSHOT_URL, expect.anything());
    // Auditoria M2: o pedido nunca acompanha a foto da coluna (fica com a que o morador recebeu).
    expect(m.tabelas['interfone_Pedidos'][0].foto).toBe(SNAPSHOT_URL);
  });

  it('URL com mais de 255 caracteres: falhou e o objeto que subiu é apagado', async () => {
    const m = await montarRosto();
    const longa = `https://bucket.s3/interfone/rosto/${'x'.repeat(260)}.jpg`;
    m.storage.uploadDataUrl.mockResolvedValueOnce(longa);
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: false, motivo: 'falhou' });
    expect(m.storage.deleteUrl).toHaveBeenCalledWith(longa, PREFIXOS_FOTO_INTERFONE);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(SNAPSHOT_URL);
  });

  it('Rekognition que estoura o prazo: falhou, nada sobe nem é gravado', async () => {
    const m = await montarRosto();
    m.svc.detector = new DetectorRekognition({ send: () => new Promise(() => undefined) } as any, 20);
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: false, motivo: 'falhou' });
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(SNAPSHOT_URL);
  });

  it('erro do Rekognition: o log leva o name do erro, nunca a imagem', async () => {
    const m = await montarRosto();
    const avisos: string[] = [];
    (m.svc as any).logger = { warn: (t: string) => avisos.push(t), debug: () => undefined, log: () => undefined };
    m.detector.detectar.mockRejectedValueOnce(Object.assign(new Error('not authorized'), { name: 'AccessDeniedException' }));
    await expect(m.svc.fotoDoRosto(1)).resolves.toEqual({ ok: false, motivo: 'falhou' });
    expect(avisos.join('\n')).toMatch(/AccessDeniedException/);
    const imagem = (await m.agent.enqueue.mock.results[0].value).imageBase64;
    expect(avisos.join('\n')).not.toContain(imagem.slice(0, 40));
  });
});

describe('InterfoneFotoService — caça do rosto durante a escuta (30/11)', () => {
  /** Chamada atendida (a caça só roda com a escuta ligada, isto é, chamada atendida). */
  async function montarCaca(o: { foto?: string | null; estado?: string; fabricante?: string | null } = {}) {
    const m = await montarRosto({ foto: o.foto, fabricante: o.fabricante });
    m.tabelas['interfone_Chamadas'][0].estado = o.estado ?? 'atendida';
    // O StorageService de verdade diz a chave do arquivo no bucket (ehFotoDeRosto).
    (m.storage as any).chaveDoArquivo = (u: unknown) =>
      typeof u === 'string' && u.startsWith('https://bucket.s3/') ? u.slice('https://bucket.s3/'.length) : null;
    return m;
  }

  afterEach(() => jest.useRealTimers());

  it('sem caça: status null', async () => {
    const m = await montarCaca();
    expect(await m.svc.statusDoRosto(1)).toBeNull();
  });

  it('acha o rosto (fotoDoRosto de verdade): encontrado e a foto aprovada vira a da chamada', async () => {
    const m = await montarCaca();
    m.svc.iniciarCacaDoRosto(1);
    expect(await m.svc.statusDoRosto(1)).toBe('procurando');
    for (let i = 0; i < 100 && (await m.svc.statusDoRosto(1)) === 'procurando'; i++) await new Promise((r) => setTimeout(r, 20));
    expect(await m.svc.statusDoRosto(1)).toBe('encontrado');
    expect(m.detector.detectar).toHaveBeenCalledTimes(1);
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
  });

  it('rosto reprovado: tenta de novo a cada 3 s, no máximo 10; depois sem_rosto', async () => {
    jest.useFakeTimers();
    const m = await montarCaca();
    const foto = jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'sem_rosto' });
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(foto).toHaveBeenCalledTimes(10);
    expect(await m.svc.statusDoRosto(1)).toBe('sem_rosto');
  });

  it('chamada que já tem a foto aprovada (IA ou porteiro tirou): encontrado sem snapshot nem Rekognition', async () => {
    jest.useFakeTimers();
    const m = await montarCaca({ foto: ROSTO_URL });
    const foto = jest.spyOn(m.svc, 'fotoDoRosto');
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(0);
    expect(await m.svc.statusDoRosto(1)).toBe('encontrado');
    expect(foto).not.toHaveBeenCalled();
  });

  it('chamada encerrada ou facial sem câmera: para na hora (sem_rosto)', async () => {
    jest.useFakeTimers();
    const encerrada = await montarCaca({ estado: 'encerrada' });
    const f1 = jest.spyOn(encerrada.svc, 'fotoDoRosto');
    encerrada.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(f1).not.toHaveBeenCalled();
    expect(await encerrada.svc.statusDoRosto(1)).toBe('sem_rosto');

    const semCamera = await montarCaca({ fabricante: 'control_id' });
    const f2 = jest.spyOn(semCamera.svc, 'fotoDoRosto');
    semCamera.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(f2).toHaveBeenCalledTimes(1);
    expect(await semCamera.svc.statusDoRosto(1)).toBe('sem_rosto');
    expect(semCamera.agent.enqueue).not.toHaveBeenCalled();
  });

  it('pararCacaDoRosto (fim da escuta): nenhuma tentativa nova', async () => {
    jest.useFakeTimers();
    const m = await montarCaca();
    const foto = jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'de_lado' });
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(0);
    m.svc.pararCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(foto).toHaveBeenCalledTimes(1);
    expect(await m.svc.statusDoRosto(1)).toBe('sem_rosto');
  });
});

describe('InterfoneFotoService.tirarFotoAgora (botão "Tirar foto agora" do morador, 30/11)', () => {
  async function montarBotao() {
    const m = await montarRosto();
    m.tabelas['interfone_Chamadas'][0].estado = 'atendida';
    (m.storage as any).chaveDoArquivo = (u: unknown) =>
      typeof u === 'string' && u.startsWith('https://bucket.s3/') ? u.slice('https://bucket.s3/'.length) : null;
    let agora = AGORA;
    m.svc.agora = () => agora;
    return { ...m, passar: (ms: number) => (agora += ms) };
  }

  afterEach(() => jest.useRealTimers());

  it('rosto aprovado: ok e a caça para (encontrado)', async () => {
    const m = await montarBotao();
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: true });
    expect(await m.svc.statusDoRosto(1)).toBe('encontrado');
    expect(m.tabelas['interfone_Chamadas'][0].foto).toBe(ROSTO_URL);
  });

  it('reprovado: o motivo de fotoDoRosto', async () => {
    const m = await montarBotao();
    m.detector.detectar.mockResolvedValueOnce([]);
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'sem_rosto' });
  });

  it('espera de 2 s entre dois toques: aguarde, sem snapshot novo', async () => {
    const m = await montarBotao();
    m.detector.detectar.mockResolvedValue([]);
    await m.svc.tirarFotoAgora(1);
    m.passar(1_999);
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
    expect(m.agent.enqueue).toHaveBeenCalledTimes(1);
    m.passar(1);
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'sem_rosto' });
    expect(m.agent.enqueue).toHaveBeenCalledTimes(2);
  });

  it('teto de fotos pelo botão por chamada: limite', async () => {
    const m = await montarBotao();
    const foto = jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'escuro' });
    for (let i = 0; i < 10; i++) {
      await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'escuro' });
      m.passar(2_000);
    }
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'limite' });
    expect(foto).toHaveBeenCalledTimes(10);
  });

  it('nunca sobrepõe a tentativa da caça em curso: o toque espera a mesma tentativa', async () => {
    jest.useFakeTimers();
    const m = await montarBotao();
    let soltar: (v: any) => void = () => undefined;
    const foto = jest.spyOn(m.svc, 'fotoDoRosto').mockImplementation(() => new Promise((r) => (soltar = r)));
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(0);
    expect(foto).toHaveBeenCalledTimes(1);
    const toque = m.svc.tirarFotoAgora(1);
    await jest.advanceTimersByTimeAsync(0);
    expect(foto).toHaveBeenCalledTimes(1);
    soltar({ ok: true });
    await expect(toque).resolves.toEqual({ ok: true });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(foto).toHaveBeenCalledTimes(1);
    expect(await m.svc.statusDoRosto(1)).toBe('encontrado');
  });

  it('nunca lança', async () => {
    const m = await montarBotao();
    jest.spyOn(m.svc, 'fotoDoRosto').mockRejectedValue(new Error('boom'));
    await expect(m.svc.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'falhou' });
  });
});

describe('caça e botão entre duas instâncias (frente INFRA, 30/11)', () => {
  /** Segunda instância sobre o mesmo banco e o mesmo estado compartilhado (a tabela). */
  async function duas() {
    const m = await montarRosto();
    m.tabelas['interfone_Chamadas'][0].estado = 'atendida';
    const { EstadoCompartilhado } = await import('../common/estado-compartilhado');
    const estado = new EstadoCompartilhado(null);
    const b = new InterfoneFotoService(m.prisma, m.agent as any, m.storage as any);
    b.agora = () => AGORA;
    (m.svc as any)._estadoComp = estado;
    (b as any)._estadoComp = estado;
    return { ...m, b };
  }

  afterEach(() => jest.useRealTimers());

  it('a caça rodando em A aparece como "procurando" para o app que consulta B', async () => {
    jest.useFakeTimers();
    const m = await duas();
    jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'de_lado' });
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(0);
    expect(await m.b.statusDoRosto(1)).toBe('procurando');
  });

  it('o parar que chega em B faz A desistir antes da próxima tentativa', async () => {
    jest.useFakeTimers();
    const m = await duas();
    const foto = jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'de_lado' });
    m.svc.iniciarCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(0);
    m.b.pararCacaDoRosto(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(foto.mock.calls.length).toBeLessThanOrEqual(1); // a tentativa em curso pode ainda ver o parar
    expect(await m.svc.statusDoRosto(1)).toBe('sem_rosto');
    expect(await m.b.statusDoRosto(1)).toBe('sem_rosto');
  });

  it('toques no "Tirar foto agora" contam somados entre as instâncias', async () => {
    const m = await duas();
    jest.spyOn(m.svc, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'de_lado' });
    jest.spyOn(m.b, 'fotoDoRosto').mockResolvedValue({ ok: false, motivo: 'de_lado' });
    await m.svc.tirarFotoAgora(1);
    await expect(m.b.tirarFotoAgora(1)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
  });
});
