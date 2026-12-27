import { ForbiddenException } from '@nestjs/common';
import { lerMolde } from './molde';
import { Molde3dController } from './molde3d.controller';
import { Molde3dService } from './molde3d.service';

const camera = { foco: 900, distorcao: 0, posicao: [0, 1, 0], giro: 0, inclinacao: 0, rolagem: 0 };
const jpeg = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString('base64')}`;
const corpo = (nome = 'Portaria') => ({
  cena: { nome, sala: { min: [0, 0, 0], max: [3, 3, 3] }, caixas: [], cameras: { facial: camera, webcam: camera } },
  malha: { pos: Array(9).fill(0), nor: Array(9).fill(0), uv: Array(6).fill(0), dono: Array(12).fill(0), idx: [0, 1, 2] },
  textura: jpeg,
});
const porteiro = { sub: 9, tipo_sub: 'funcionario_portaria', id_condominio: 5 } as any;
const morador = { sub: 3, id_condominio: 5, typeAccess: 'morador' } as any;
const ator = { nome: 'Admin' };

describe('Molde 3D por condomínio', () => {
  let bucket: Map<string, Buffer>;
  let falharEm: string | null;
  let ligados: Record<number, number>;
  let s: Molde3dService;
  let c: Molde3dController;
  const registrar = jest.fn();

  beforeEach(() => {
    bucket = new Map();
    falharEm = null;
    ligados = { 5: 1, 6: 0 };
    registrar.mockClear();
    const storage = {
      gravarObjeto: async (k: string, b: Buffer) => {
        if (falharEm && k.endsWith(falharEm)) throw new Error('S3 fora');
        bucket.set(k, b);
      },
      lerObjetoTexto: async (k: string) => bucket.get(k)?.toString() ?? null,
      lerArquivoBytes: async (k: string) => bucket.get(k) ?? null,
      listarObjetos: async (p: string) => ({ objetos: [...bucket.keys()].filter((k) => k.startsWith(p)).map((chave) => ({ chave, modificado: null })) }),
      apagarChave: async (k: string, ps: string[]) => ps.some((p) => k.startsWith(p)) && bucket.delete(k),
    };
    const prisma = {
      condominios: {
        findUnique: async ({ where }: any) => (where.id in ligados ? { id: where.id, monitoramento_3d: ligados[where.id] } : null),
        findMany: async () => Object.entries(ligados).map(([id, v]) => ({ id: Number(id), nome: `C${id}`, monitoramento_3d: v })),
        update: async ({ where, data }: any) => (ligados[where.id] = data.monitoramento_3d),
      },
    };
    s = new Molde3dService(prisma as any, storage as any, { registrar } as any);
    c = new Molde3dController(s);
  });

  const resposta = () => ({ setHeader: jest.fn(), send: jest.fn() }) as any;

  it('só a portaria e o síndico do próprio condomínio abrem', async () => {
    await s.salvar(5, corpo(), ator);
    const { versao } = await c.abrir(5, porteiro);
    for (const [id, quem] of [[5, morador], [6, porteiro]] as const) {
      await expect(c.abrir(id, quem)).rejects.toThrow(ForbiddenException);
      const r = resposta();
      await expect(c.arquivo(id, versao!, 'malha', quem, r)).rejects.toThrow(ForbiddenException);
      expect(r.send).not.toHaveBeenCalled();
    }
    const r = resposta();
    await c.arquivo(5, versao!, 'textura', porteiro, r);
    expect(r.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(r.send.mock.calls[0][0][0]).toBe(0xff);
  });

  it('sem o módulo, não diz que existe molde nem entrega o arquivo; religar traz de volta', async () => {
    await s.salvar(5, corpo(), ator);
    const { versao } = await s.abrir(5);
    await s.definirContratado(5, false, ator);
    expect(await s.abrir(5)).toEqual({ contratado: false, versao: null, cena: null });
    await expect(s.arquivo(5, versao!, 'malha')).rejects.toThrow('não encontrado');
    await s.definirContratado(5, true, ator);
    expect((await s.abrir(5)).cena?.nome).toBe('Portaria');
    await expect(s.definirContratado(5, 'sim', ator)).rejects.toThrow('true ou false');
  });

  it('contratado e ainda sem molde', async () => {
    expect(await s.abrir(5)).toEqual({ contratado: true, versao: null, cena: null });
  });

  it.each(['malha.json', 'textura.jpg', 'atual.json'])('envio que falha em %s deixa o anterior valendo, sem sobras', async (onde) => {
    await s.salvar(5, corpo('Antigo'), ator);
    const antes = [...bucket.keys()].sort();
    falharEm = onde;
    await expect(s.salvar(5, corpo('Novo'), ator)).rejects.toThrow('anterior continua valendo');
    const a = await s.abrir(5);
    expect(a.cena?.nome).toBe('Antigo');
    expect(await s.arquivo(5, a.versao!, 'malha')).toBeTruthy();
    expect([...bucket.keys()].sort()).toEqual(antes);
  });

  it('trocar o molde apaga o antigo; remover apaga tudo e só do condomínio', async () => {
    await s.salvar(5, corpo('A'), ator);
    await s.salvar(6, corpo('Vizinho'), ator);
    bucket.set('moldes-3d/55/atual.json', Buffer.from('{}'));
    await s.salvar(5, corpo('B'), ator);
    expect([...bucket.keys()].filter((k) => k.startsWith('moldes-3d/5/'))).toHaveLength(3);
    await s.remover(5, ator);
    expect([...bucket.keys()].filter((k) => k.startsWith('moldes-3d/5/'))).toEqual([]);
    expect(bucket.has('moldes-3d/55/atual.json')).toBe(true);
    expect(await s.clientes()).toEqual([
      { id: 5, nome: 'C5', contratado: true, molde: null },
      { id: 6, nome: 'C6', contratado: false, molde: 'Vizinho' },
    ]);
  });

  it('caminho torto não escapa da pasta', async () => {
    await s.salvar(5, corpo(), ator);
    await expect(s.arquivo(5, '../6', 'malha')).rejects.toThrow('não encontrado');
    await expect(c.arquivo(5, 'a'.repeat(16), 'constructor', porteiro, resposta())).rejects.toThrow('não encontrado');
  });

  it.each([
    ['nada', () => undefined],
    ['sem câmera', () => { const m: any = corpo(); delete m.cena.cameras.webcam; return m; }],
    ['número infinito', () => { const m = corpo(); m.cena.sala.max[0] = Infinity; return m; }],
    ['índice fora da malha', () => { const m = corpo(); m.malha.idx = [0, 1, 3]; return m; }],
    ['malha incompleta', () => { const m = corpo(); m.malha.uv = [0]; return m; }],
    ['imagem que não é JPEG', () => ({ ...corpo(), textura: 'data:image/svg+xml;base64,PHN2Zz4=' })],
  ])('recusa %s e não grava', async (_, m) => {
    expect(() => lerMolde(m())).toThrow('não é um molde válido');
    await expect(s.salvar(5, m(), ator)).rejects.toThrow('não é um molde válido');
    expect(bucket.size).toBe(0);
  });
});
