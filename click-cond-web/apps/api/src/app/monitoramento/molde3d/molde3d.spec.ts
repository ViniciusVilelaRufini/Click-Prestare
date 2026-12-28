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
      monitoramento_Cameras: { findMany: async () => [{ id: 12 }] },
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
    expect(await s.abrir(5)).toEqual({ contratado: false, versao: null, cena: null, desenho: null });
    await expect(s.arquivo(5, versao!, 'malha')).rejects.toThrow('não encontrado');
    await s.definirContratado(5, true, ator);
    expect((await s.abrir(5)).cena?.nome).toBe('Portaria');
    await expect(s.definirContratado(5, 'sim', ator)).rejects.toThrow('true ou false');
  });

  it('contratado e ainda sem molde', async () => {
    expect(await s.abrir(5)).toEqual({ contratado: true, versao: null, cena: null, desenho: null });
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

  describe('portas que abrem', () => {
    const porta = (m: object = {}) => ({ nome: 'Entrada', partes: [0], dobradica: [1, 2], abre: -1.5, ...m });
    /** Quatro triângulos; o último é da cadeira. */
    const com = (portas: unknown) => {
      const m: any = corpo();
      Object.assign(m.malha, { idx: Array(4).fill([0, 1, 2]).flat(), cadeira: { de: 9, centro: [0, 0], giro: 0 }, portas });
      return m;
    };
    const ler = (portas: unknown) => JSON.parse(lerMolde(com(portas)).malha.toString());

    it('guarda e entrega as portas, só com os campos conferidos', async () => {
      const portas = [porta({ nome: ' Entrada ', extra: 1 }), porta({ nome: 'Portão', partes: [1, 2], abre: Math.PI })];
      await s.salvar(5, com(portas), ator);
      const { versao } = await s.abrir(5);
      expect(JSON.parse((await s.arquivo(5, versao!, 'malha')).toString()).portas).toEqual([porta(), porta({ nome: 'Portão', partes: [1, 2], abre: Math.PI })]);
    });

    it('sem portas, a malha sai como antes', () => {
      expect(lerMolde(corpo()).malha.toString()).toBe(JSON.stringify(corpo().malha));
      expect(ler(undefined)).not.toHaveProperty('portas');
    });

    it('janela de correr: aceita quanto a folha anda; parada, longe demais ou que também gira, não', () => {
      expect(ler([porta({ abre: 0, corre: [0.8, 0] })]).portas).toEqual([porta({ abre: 0, corre: [0.8, 0] })]);
      for (const ruim of [{ abre: 0 }, { abre: 0, corre: [0, 0] }, { abre: 0, corre: [50, 0] }, { abre: 0, corre: [1] }, { abre: 0, corre: ['1', 0] }, { abre: 1, corre: [1, 0] }])
        expect(() => ler([porta(ruim)])).toThrow('as portas estão erradas');
    });

    it('sem cadeira, a porta pode usar o último triângulo; o seguinte não existe', () => {
      const m = (parte: number) => { const c = com([porta({ partes: [parte] })]); delete c.malha.cadeira; return c; };
      expect(() => lerMolde(m(3))).not.toThrow();
      expect(() => lerMolde(m(4))).toThrow('as portas estão erradas');
    });

    it('aceita 40 portas e 5000 triângulos por porta, não mais', () => {
      const grande = (portas: number, cada: number) => {
        const m: any = corpo();
        m.malha.idx = Array(portas * cada).fill([0, 1, 2]).flat();
        m.malha.portas = Array.from({ length: portas }, (_, p) => porta({ partes: Array.from({ length: cada }, (_x, i) => p * cada + i) }));
        return m;
      };
      expect(() => lerMolde(grande(40, 1))).not.toThrow();
      expect(() => lerMolde(grande(41, 1))).toThrow('as portas estão erradas');
      expect(() => lerMolde(grande(1, 5000))).not.toThrow();
      expect(() => lerMolde(grande(1, 5001))).toThrow('as portas estão erradas');
    });

    it.each([
      ['que não é lista', {}],
      ['nula', [null]],
      ['sem nome', [porta({ nome: ' ' })]],
      ['sem triângulos', [porta({ partes: [] })]],
      ['com triângulo quebrado', [porta({ partes: [0.5] })]],
      ['com triângulo negativo', [porta({ partes: [-1] })]],
      ['com triângulo da cadeira', [porta({ partes: [3] })]],
      ['com triângulo repetido', [porta({ partes: [0, 0] })]],
      ['com triângulo de outra porta', [porta(), porta({ nome: 'Portão' })]],
      ['com dobradiça incompleta', [porta({ dobradica: [1] })]],
      ['que não abre', [porta({ abre: 0 })]],
      ['que gira demais', [porta({ abre: 3.2 })]],
      ['com giro que não é número', [porta({ abre: '1' })]],
    ])('recusa porta %s', (_, portas) => {
      expect(() => ler(portas)).toThrow('não é um molde válido: as portas estão erradas');
    });
  });

  describe('desenho feito no console', () => {
    const sindico = { sub: 3, nome: 'Rita', id_condominio: 5, typeAccess: 'sindico' } as any;
    const encaixe = { andar: 0, pontos: Array(4).fill({ naImagem: [0.1, 0.2], noChao: [1, 2] }), camera: { ...camera, posicao: [1, 3, 1], alto: 720 } };
    const desenho = (m: object = {}) => ({ revisao: 0, andares: [{ nome: 'Térreo', planta: null }], areas: [{ id: 'a1', nome: 'Portaria', andar: 0, x: 0, z: 0, larg: 4, fundo: 3 }], encaixes: { 12: encaixe, 99: encaixe, facial: encaixe }, ...m });

    it('o síndico monta; o porteiro só vê; câmera fora do cadastro sai', async () => {
      await expect(c.salvarDesenho(5, desenho(), porteiro)).rejects.toThrow(ForbiddenException);
      await expect(c.salvarDesenho(6, desenho(), sindico)).rejects.toThrow(ForbiddenException);
      const r = await s.salvarDesenho(5, desenho(), ator);
      expect(r.revisao).toBe(1);
      expect(Object.keys(r.encaixes).sort()).toEqual(['12', 'facial']);
      expect((await c.abrir(5, porteiro)).desenho).toEqual(r);
      await expect(s.salvarDesenho(6, desenho(), ator)).rejects.toThrow('não tem o Monitoramento 3D');
    });

    it('quem salva por cima do que não viu é avisado, e nada se perde', async () => {
      await s.salvarDesenho(5, desenho(), ator);
      await expect(s.salvarDesenho(5, desenho({ areas: [] }), ator)).rejects.toThrow('outro computador');
      expect((await s.abrir(5)).desenho?.areas).toHaveLength(1);
    });

    it('planta: guarda, entrega só com acesso e apaga a que saiu do desenho', async () => {
      const [a, b] = [await s.salvarPlanta(5, jpeg), await s.salvarPlanta(5, jpeg)];
      const com = (id: string, revisao: number) => desenho({ revisao, andares: [{ nome: 'T', planta: { id, larg: 30, alto: 20 } }] });
      await s.salvarDesenho(5, com(a.id, 0), ator);
      await expect(s.planta(5, b.id)).rejects.toThrow('não encontrada');
      expect((await s.planta(5, a.id))[0]).toBe(0xff);
      await expect(c.planta(6, a.id, porteiro, resposta())).rejects.toThrow(ForbiddenException);
      await expect(s.salvarPlanta(5, 'data:image/png;base64,AAAA')).rejects.toThrow('imagem');
    });

    it('mexer no molde do CRM não toca no desenho; excluir o condomínio leva tudo', async () => {
      await s.salvarDesenho(5, desenho(), ator);
      await s.salvar(5, corpo('A'), ator);
      await s.salvar(5, corpo('B'), ator);
      await s.remover(5, ator);
      const r = await s.abrir(5);
      expect([r.cena, r.desenho?.areas.length]).toEqual([null, 1]);
      expect(await s.apagarDoCondominio(5)).toBe(true);
      expect(bucket.size).toBe(0);
    });

    it.each([
      ['sem andar', { andares: [] }, 'precisa de um andar'],
      ['área sem nome', { areas: [{ id: 'a', nome: ' ', andar: 0, x: 0, z: 0, larg: 1, fundo: 1 }] }, 'nome'],
      ['área em andar que não existe', { areas: [{ id: 'a', nome: 'A', andar: 3, x: 0, z: 0, larg: 1, fundo: 1 }] }, 'Andar'],
      ['medida infinita', { areas: [{ id: 'a', nome: 'A', andar: 0, x: Infinity, z: 0, larg: 1, fundo: 1 }] }, 'medida'],
      ['chave de câmera torta', { encaixes: { __proto__x: encaixe } }, 'Câmera'],
      ['poucos pontos', { encaixes: { 12: { ...encaixe, pontos: [] } } }, '4 pontos'],
    ])('recusa %s', async (_, m, erro) => {
      await expect(s.salvarDesenho(5, desenho(m), ator)).rejects.toThrow(erro);
      expect(bucket.size).toBe(0);
    });
  });
});
