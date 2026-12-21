import { Logger } from '@nestjs/common';
import { ATRASO_CONFERIR_MS, RESERVA_VENCE_MS, RostosColecaoService } from './rostos-colecao.service';
import { chavePar } from './vinculo-cadastros';
import { refFoto } from '../envios.service';
import { REVOGADO_PELO_OPERADOR } from '../../consentimentos/consentimentos.service';
import { PASTA_FOTO_REGISTRO } from '../../common/foto-registro.util';
import { ComparadorColecao } from './colecao-rekognition';
import { reiniciarAvisoAmbiente } from './ambiente-colecao';

const FOTO = (n: number | string) => `https://arquivos/cadastro/${n}.jpg`;
const PEDIDO_FOTO = (n: number | string) => `https://arquivos/interfone/rosto/${n}.jpg`;
const adulto = new Date('1980-01-01');
const ONTEM = new Date(Date.now() - 24 * 3_600_000);
const AMANHA = new Date(Date.now() + 24 * 3_600_000);

/** Avalia o `where` do Prisma nos operadores que o serviço usa. */
function casa(linha: any, where: any): boolean {
  for (const [k, cond] of Object.entries(where ?? {})) {
    if (k === 'OR') {
      if (!(cond as any[]).some((w) => casa(linha, w))) return false;
      continue;
    }
    if (k === 'AND') {
      if (!(cond as any[]).every((w) => casa(linha, w))) return false;
      continue;
    }
    const v = linha[k];
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (cond instanceof Date) {
      if (!(v instanceof Date) || v.getTime() !== cond.getTime()) return false;
    } else if (typeof cond === 'object') {
      const c: any = cond;
      if ('in' in c && !c.in.includes(v)) return false;
      if ('gte' in c && !(v != null && v >= c.gte)) return false;
      if ('lt' in c && !(v != null && v < c.lt)) return false;
      if ('contains' in c && !(typeof v === 'string' && v.includes(c.contains))) return false;
      if ('not' in c && (c.not === null ? v === null || v === undefined : v === c.not)) return false;
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

function tabela(linhas: any[]) {
  let seq = 1000;
  const ordenar = (ls: any[], orderBy: any) => {
    const dir = orderBy?.id;
    if (dir === 'desc') return [...ls].sort((a, b) => b.id - a.id);
    if (dir === 'asc') return [...ls].sort((a, b) => a.id - b.id);
    return ls;
  };
  return {
    linhas,
    findMany: jest.fn(async (a: any = {}) => {
      const ls = ordenar(linhas.filter((l) => casa(l, a.where)), a.orderBy);
      return (a.take ? ls.slice(0, a.take) : ls).map((l) => ({ ...l }));
    }),
    findFirst: jest.fn(async (a: any = {}) => {
      const l = ordenar(linhas.filter((x) => casa(x, a.where)), a.orderBy)[0];
      return l ? { ...l } : null;
    }),
    count: jest.fn(async (a: any = {}) => linhas.filter((l) => casa(l, a.where)).length),
    create: jest.fn(async ({ data }: any) => {
      const l = { id: seq++, ...data };
      linhas.push(l);
      return { ...l };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const l = linhas.find((x) => casa(x, where));
      if (!l) throw Object.assign(new Error('não achou'), { code: 'P2025' });
      Object.assign(l, data);
      return { ...l };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const l of linhas) {
        if (casa(l, where)) {
          Object.assign(l, data);
          count++;
        }
      }
      return { count };
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      let count = 0;
      for (let i = linhas.length - 1; i >= 0; i--) {
        if (casa(linhas[i], where)) {
          linhas.splice(i, 1);
          count++;
        }
      }
      return { count };
    }),
  };
}

const morador = (id: number, extra: any = {}) => ({
  id, id_condominio: 1, id_user: 1000 + id, nome: `Morador ${id}`, documento: null, foto_pessoa: FOTO(`m${id}`),
  face_sync_error: null, data_nascimento: adulto, extra2: null, bloco: 'A', apartamento: String(100 + id), ...extra,
});
const aceite = (idUser: number, aceito = 1) => ({ id: idUser, id_user: idUser, tipo: 'biometria', aceito, registrado_em: new Date() });
const pessoa = (id: number, extra: any = {}) => ({
  id, id_condominio: 1, nome: `Pessoa ${id}`, doc_identificacao: null, foto_pessoa: FOTO(`p${id}`), tipo_pessoa: 'visitante', bloqueado: 0, ...extra,
});
const visita = (idPessoa: number, extra: any = {}) => ({
  id: 500 + idPessoa, id_pessoa: idPessoa, id_condominio: 1, bloqueado: 0, data_saida: null, data_hora_termino: null, ...extra,
});
const vinculo = (tipo: string, id: number, faceId: string, ref: string, extra: any = {}) => ({
  id: Math.floor(Math.random() * 1e6) + 10, id_condominio: 1, pessoa_tipo: tipo, pessoa_id: id, face_id: faceId, ref,
  indexado_em: new Date(), apagar: 0, comparado_pedido_id: null, ...extra,
});

function montar(d: Partial<Record<string, any[]>> = {}) {
  const prisma: any = {
    moradores: tabela(d.moradores ?? []),
    pessoas: tabela(d.pessoas ?? []),
    visitas: tabela(d.visitas ?? []),
    prestadores_servico: tabela(d.prestadores_servico ?? []),
    visitantes: tabela(d.visitantes ?? []),
    consentimentos: tabela(d.consentimentos ?? []),
    condominios: tabela(d.condominios ?? [{ id: 1, ativo: 1, saude_varredura: 1 }]),
    rostos_Colecao: tabela(d.rostos_Colecao ?? []),
    rostos_Achados: tabela(d.rostos_Achados ?? []),
    interfone_Pedidos: tabela(d.interfone_Pedidos ?? []),
    // I1b: só entra na coleção condomínio com facial ativo (o mesmo filtro da varredura).
    facial_Devices: tabela(d.facial_Devices ?? [
      { id: 1, id_condominio: 1, ativo: 1, tipo: 'facial' },
      { id: 2, id_condominio: 2, ativo: 1, tipo: 'facial' },
    ]),
  };
  // Relação `rostosColecao: { some: {} }` avaliada à mão.
  const findManyCond = prisma.condominios.findMany.getMockImplementation();
  prisma.condominios.findMany.mockImplementation(async (a: any = {}) => {
    const { rostosColecao, ...resto } = a.where ?? {};
    const ls = await findManyCond({ ...a, where: resto });
    return rostosColecao ? ls.filter((c: any) => prisma.rostos_Colecao.linhas.some((r: any) => r.id_condominio === c.id)) : ls;
  });
  let n = 0;
  const cliente = {
    garantirColecao: jest.fn(async () => undefined),
    buscar: jest.fn(async (): Promise<any[]> => []),
    indexar: jest.fn(async (): Promise<string | null> => `face-novo-${++n}`),
    apagarRostos: jest.fn(async () => undefined),
    apagarColecao: jest.fn(async () => undefined),
    listarRostos: jest.fn(async (): Promise<string[]> => []),
    listarColecoes: jest.fn(async (): Promise<string[]> => []),
  };
  const comparador = { semelhanca: jest.fn(async () => 99) };
  const fotos: any = {
    reservarColecao: jest.fn(async () => true),
    temTetoColecao: jest.fn(async () => true),
    contarUso: jest.fn(async () => undefined),
    lerJpeg: jest.fn(async (f: string) => Buffer.from(`bytes:${f}`)),
  };
  const terceiros: any = { autorizouBiometria: jest.fn(async () => true) };
  const svc = new RostosColecaoService(prisma, fotos, terceiros);
  svc.cliente = cliente;
  svc.comparador = comparador;
  return { svc, prisma, cliente, comparador, fotos, terceiros };
}

/** 17/12 ("tirar a foto"): tabelas das referências de arquivo + facial, storage e auditoria falsos. */
function montarComTudo(d: Partial<Record<string, any[]>> = {}) {
  const extras = [
    'users', 'sindicos_Condominios', 'funcionarios', 'apartamentos_Users', 'convites_Visita', 'interfone_Chamadas',
    'encomendas', 'deliveryEntregadores', 'deliveryPedidosPortao',
  ];
  const base = montar(d);
  for (const t of extras) base.prisma[t] = tabela(d[t] ?? []);
  const facial: any = {
    syncMorador: jest.fn(async () => ({ ok: true, removed: true })),
    syncPessoa: jest.fn(async () => ({ ok: true, syncState: 'revoked' })),
    syncPrestadorServico: jest.fn(async () => ({ ok: true, removed: true })),
    syncVisitante: jest.fn(async () => ({ ok: true, removed: true })),
    aoMudarPessoa: jest.fn(),
  };
  const storage: any = {
    enabled: true,
    chaveDoArquivo: (u: string) => String(u).replace('https://arquivos/', ''),
    deleteUrl: jest.fn(async () => true),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const svc = new RostosColecaoService(base.prisma, base.fotos, base.terceiros, storage, facial, auditoria);
  svc.cliente = base.cliente;
  svc.comparador = base.comparador;
  return { ...base, svc, facial, storage, auditoria };
}

const linhasDe = (prisma: any, tipo: string, id: number) =>
  prisma.rostos_Colecao.linhas.filter((l: any) => l.pessoa_tipo === tipo && l.pessoa_id === id);

describe('RostosColecaoService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  // C1 + I4: o lado Amazon só roda em produção (--xray ou PRESTARE_AMBIENTE=producao); os testes simulam produção.
  beforeEach(() => {
    process.env['PRESTARE_AMBIENTE'] = 'producao';
  });
  afterEach(() => {
    jest.useRealTimers();
    delete process.env['PRESTARE_AMBIENTE'];
    reiniciarAvisoAmbiente();
  });

  describe('conferirPessoa — coleção e duplicado', () => {
    it('morador com aceite e foto nova: busca ANTES de indexar, grava vínculo com a ref, conta buscar 1 e indexar 1 → "indexada"', async () => {
      const { svc, prisma, cliente, fotos } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(fotos.reservarColecao).toHaveBeenCalledWith(2);
      expect(cliente.garantirColecao).toHaveBeenCalledWith('prestare-cond-1');
      expect(cliente.buscar.mock.invocationCallOrder[0]).toBeLessThan(cliente.indexar.mock.invocationCallOrder[0]);
      expect(cliente.indexar).toHaveBeenCalledWith('prestare-cond-1', expect.any(Buffer), 'morador:1');
      expect(fotos.contarUso).toHaveBeenCalledWith('buscar', 1);
      expect(fotos.contarUso).toHaveBeenCalledWith('indexar', 1);
      expect(fotos.contarUso).toHaveBeenCalledTimes(2);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([
        expect.objectContaining({ id_condominio: 1, face_id: 'face-novo-1', ref: refFoto(FOTO('m1')), apagar: 0 }),
      ]);
    });

    it('mesma ref já indexada → "igual" sem chamar a Amazon nem reservar teto', async () => {
      const { svc, cliente, fotos } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)],
        rostos_Colecao: [vinculo('morador', 1, 'face-a', refFoto(FOTO('m1')))],
      });
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('igual');
      expect(fotos.reservarColecao).not.toHaveBeenCalled();
      expect(fotos.lerJpeg).not.toHaveBeenCalled();
      for (const f of Object.values(cliente)) expect(f).not.toHaveBeenCalled();
    });

    it('busca acha o FaceId antigo da própria pessoa → nenhum achado; FaceId antigo apagado na Amazon e no banco', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)],
        rostos_Colecao: [vinculo('morador', 1, 'face-antigo', refFoto('foto velha'))],
      });
      cliente.buscar.mockResolvedValue([{ faceId: 'face-antigo', idExterno: 'morador:1', semelhanca: 99.5 }]);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(prisma.rostos_Achados.linhas).toEqual([]);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-antigo']);
      expect(linhasDe(prisma, 'morador', 1).map((l: any) => l.face_id)).toEqual(['face-novo-1']);
    });

    it('busca acha outro cadastro sem vínculo (nomes diferentes) com 97 → achado duplicado aberto, a = conferido, b = o outro', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1), morador(2)], consentimentos: [aceite(1001), aceite(1002)],
        rostos_Colecao: [vinculo('morador', 2, 'face-2', 'r2'.padEnd(64, '0'))],
      });
      cliente.buscar.mockResolvedValue([{ faceId: 'face-2', idExterno: 'morador:2', semelhanca: 97 }]);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(prisma.rostos_Achados.linhas).toEqual([
        expect.objectContaining({
          id_condominio: 1, tipo: 'duplicado', par: chavePar({ tipo: 'morador', id: 1 }, { tipo: 'morador', id: 2 }),
          a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 2, semelhanca: 97,
          ref_a: refFoto(FOTO('m1')), ref_b: 'r2'.padEnd(64, '0'), estado: 'aberto',
        }),
      ]);
    });

    it('busca acha FaceId órfão (sem linha) ou com apagar = 1 → ignorado', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1), morador(2)], consentimentos: [aceite(1001), aceite(1002)],
        rostos_Colecao: [vinculo('morador', 2, 'face-2', 'r2', { apagar: 1 })],
      });
      cliente.buscar.mockResolvedValue([
        { faceId: 'face-orfa', idExterno: 'morador:9', semelhanca: 99 },
        { faceId: 'face-2', idExterno: 'morador:2', semelhanca: 99 },
      ]);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });

    it('mesmo par achado de novo pelo outro lado → continua 1 linha (par igual)', async () => {
      const { svc, prisma, cliente } = montar({ moradores: [morador(1), morador(2)], consentimentos: [aceite(1001), aceite(1002)] });
      cliente.buscar.mockResolvedValueOnce([]);
      await svc.conferirPessoa('morador', 1);
      const face1 = linhasDe(prisma, 'morador', 1)[0].face_id;
      cliente.buscar.mockResolvedValueOnce([{ faceId: face1, idExterno: 'morador:1', semelhanca: 98 }]);
      await svc.conferirPessoa('morador', 2);
      expect(prisma.rostos_Achados.linhas).toHaveLength(1);
      // Morador 1 troca a foto e acha o 2: o mesmo par, agora com a = 1.
      prisma.moradores.linhas[0].foto_pessoa = FOTO('m1-nova');
      const face2 = linhasDe(prisma, 'morador', 2)[0].face_id;
      cliente.buscar.mockResolvedValueOnce([{ faceId: face2, idExterno: 'morador:2', semelhanca: 96 }]);
      await svc.conferirPessoa('morador', 1);
      expect(prisma.rostos_Achados.linhas).toHaveLength(1);
      expect(prisma.rostos_Achados.linhas[0]).toMatchObject({ a_tipo: 'morador', a_id: 1, b_id: 2, semelhanca: 96, estado: 'aberto' });
    });

    it('par descartado com as mesmas refs continua descartado; foto nova de um dos lados reabre', async () => {
      const r1 = refFoto(FOTO('m1'));
      const par = chavePar({ tipo: 'morador', id: 1 }, { tipo: 'morador', id: 2 });
      // O achado foi criado pelo lado 2 (a = 2): as refs ficam nos lados certos.
      const achado = {
        id: 7, id_condominio: 1, tipo: 'duplicado', par, a_tipo: 'morador', a_id: 2, b_tipo: 'morador', b_id: 1,
        semelhanca: 97, ref_a: 'r2', ref_b: r1, estado: 'descartado', criado_em: new Date(), atualizado_em: new Date(), descartado_em: new Date(),
      };
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1), morador(2)], consentimentos: [aceite(1001), aceite(1002)],
        rostos_Colecao: [vinculo('morador', 2, 'face-2', 'r2'), vinculo('morador', 1, 'face-1', 'outra-ref-antiga')],
        rostos_Achados: [achado],
      });
      cliente.buscar.mockResolvedValue([{ faceId: 'face-2', idExterno: 'morador:2', semelhanca: 97 }]);
      await svc.conferirPessoa('morador', 1); // a ref indexada agora é r1 (a mesma do descarte)
      expect(prisma.rostos_Achados.linhas).toHaveLength(1);
      expect(prisma.rostos_Achados.linhas[0].estado).toBe('descartado');

      prisma.moradores.linhas[0].foto_pessoa = FOTO('m1-nova');
      await svc.conferirPessoa('morador', 1);
      expect(prisma.rostos_Achados.linhas).toHaveLength(1);
      expect(prisma.rostos_Achados.linhas[0]).toMatchObject({ estado: 'aberto', a_id: 1, b_id: 2, ref_a: refFoto(FOTO('m1-nova')), ref_b: 'r2', descartado_em: null });
    });

    it('Review Focus 1: morador em duas unidades (mesmo id_user), visitantes legados com mesmo nome e prestador × pessoa com mesmo nome → nenhum achado', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1, { nome: 'Ana Paula' }), morador(2, { nome: 'Ana P. Souza', id_user: 1001, bloco: 'B', apartamento: '9' })],
        consentimentos: [aceite(1001)],
        visitantes: [
          { id: 1, id_condominio: 1, nome: 'João Lima', doc_identificacao: null, foto_pessoa: FOTO('v1'), bloqueado: 0, data_hora_termino: AMANHA, data_saida: null, is_prestador: 0 },
          { id: 2, id_condominio: 1, nome: 'joão  lima', doc_identificacao: null, foto_pessoa: FOTO('v2'), bloqueado: 0, data_hora_termino: AMANHA, data_saida: null, is_prestador: 0 },
        ],
        prestadores_servico: [{ id: 4, id_condominio: 1, nome: 'Carlos Eletricista', foto_pessoa: FOTO('s4'), bloqueado: 0, data_hora_termino: null }],
        pessoas: [pessoa(3, { nome: 'Carlos Eletricista', tipo_pessoa: 'prestador' })],
        visitas: [visita(3)],
        rostos_Colecao: [
          vinculo('morador', 2, 'face-m2', 'rm2'),
          vinculo('visitante', 2, 'face-v2', 'rv2'),
          vinculo('prestador', 4, 'face-s4', 'rs4'),
        ],
      });
      cliente.buscar.mockResolvedValueOnce([{ faceId: 'face-m2', idExterno: 'morador:2', semelhanca: 99 }]);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      cliente.buscar.mockResolvedValueOnce([{ faceId: 'face-v2', idExterno: 'visitante:2', semelhanca: 99 }]);
      await expect(svc.conferirPessoa('visitante', 1)).resolves.toBe('indexada');
      cliente.buscar.mockResolvedValueOnce([{ faceId: 'face-s4', idExterno: 'prestador:4', semelhanca: 99 }]);
      await expect(svc.conferirPessoa('pessoa', 3)).resolves.toBe('indexada');
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });

    it('foto sem rosto (indexar → null) → "sem_rosto", vínculo antigo removido, sem achado', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1), morador(2)], consentimentos: [aceite(1001), aceite(1002)],
        rostos_Colecao: [vinculo('morador', 1, 'face-velho', 'ref-velha'), vinculo('morador', 2, 'face-2', 'r2')],
      });
      cliente.buscar.mockResolvedValue([{ faceId: 'face-2', idExterno: 'morador:2', semelhanca: 99 }]);
      cliente.indexar.mockResolvedValue(null);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-velho']);
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });
  });

  describe('conferirPessoa — quem não entra', () => {
    const casos: Array<[string, any, 'morador' | 'pessoa']> = [
      ['menor sem termo', { moradores: [morador(1, { data_nascimento: new Date(Date.now() - 10 * 365 * 86_400_000) })], consentimentos: [aceite(1001)] }, 'morador'],
      ['aceite revogado', { moradores: [morador(1)], consentimentos: [aceite(1001, 0)] }, 'morador'],
      ['marca do operador', { moradores: [morador(1, { face_sync_error: REVOGADO_PELO_OPERADOR })], consentimentos: [aceite(1001)] }, 'morador'],
      ['foto só de registro', { moradores: [morador(1, { foto_pessoa: `https://arquivos/${PASTA_FOTO_REGISTRO}/x.jpg` })], consentimentos: [aceite(1001)] }, 'morador'],
      ['visita vencida', { pessoas: [pessoa(1)], visitas: [visita(1, { data_hora_termino: ONTEM })] }, 'pessoa'],
      // M4: a tabela Moradores também guarda funcionário (tipo = 'funcionario'); funcionário nunca entra.
      ['morador com tipo funcionario', { moradores: [morador(1, { tipo: 'funcionario' })], consentimentos: [aceite(1001)] }, 'morador'],
      ['morador com tipo Funcionario (caixa)', { moradores: [morador(1, { tipo: ' Funcionario ' })], consentimentos: [aceite(1001)] }, 'morador'],
    ];
    it.each(casos)('%s → nunca indexa; com vínculo → remove', async (_nome, dados, tipo) => {
      const sem = montar(dados);
      await expect(sem.svc.conferirPessoa(tipo, 1)).resolves.toBe('removida');
      expect(sem.cliente.indexar).not.toHaveBeenCalled();
      expect(sem.cliente.buscar).not.toHaveBeenCalled();

      const com = montar({ ...dados, rostos_Colecao: [vinculo(tipo, 1, 'face-1', 'r1')] });
      await expect(com.svc.conferirPessoa(tipo, 1)).resolves.toBe('removida');
      expect(com.cliente.indexar).not.toHaveBeenCalled();
      expect(com.cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-1']);
      expect(linhasDe(com.prisma, tipo, 1)).toEqual([]);
    });

    it('funcionário → nunca indexa nem lê cadastro', async () => {
      const { svc, prisma, cliente } = montar();
      await expect(svc.conferirPessoa('funcionario' as any, 1)).resolves.toBe('fora');
      expect(cliente.indexar).not.toHaveBeenCalled();
      expect(prisma.rostos_Colecao.findMany).not.toHaveBeenCalled();
    });

    it('consulta da declaração do terceiro estoura 4 s → "nao_verificada", nada muda', async () => {
      jest.useFakeTimers();
      const { svc, prisma, cliente, terceiros } = montar({
        pessoas: [pessoa(1)], visitas: [visita(1)], rostos_Colecao: [vinculo('pessoa', 1, 'face-1', 'r1')],
      });
      terceiros.autorizouBiometria.mockImplementation(() => new Promise(() => undefined));
      const p = svc.conferirPessoa('pessoa', 1);
      await jest.advanceTimersByTimeAsync(4_000);
      await expect(p).resolves.toBe('nao_verificada');
      expect(linhasDe(prisma, 'pessoa', 1)).toHaveLength(1);
      expect(cliente.apagarRostos).not.toHaveBeenCalled();
      expect(cliente.indexar).not.toHaveBeenCalled();
    });

    it('condomínio com saude_varredura = 0 → "fora" sem tocar a Amazon', async () => {
      const { svc, cliente, fotos } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)], condominios: [{ id: 1, ativo: 1, saude_varredura: 0 }],
      });
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('fora');
      expect(fotos.reservarColecao).not.toHaveBeenCalled();
      for (const f of Object.values(cliente)) expect(f).not.toHaveBeenCalled();
    });

    it('reservarColecao false → "teto"; sem achados e vínculo antigo intacto', async () => {
      const { svc, prisma, cliente, fotos } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)], rostos_Colecao: [vinculo('morador', 1, 'face-velho', 'ref-velha')],
      });
      fotos.reservarColecao.mockResolvedValue(false);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('teto');
      expect(cliente.buscar).not.toHaveBeenCalled();
      expect(linhasDe(prisma, 'morador', 1)).toEqual([expect.objectContaining({ face_id: 'face-velho', apagar: 0 })]);
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });
  });

  describe('Rekognition fora', () => {
    it('Review Focus 3: buscar lança AccessDeniedException → "falhou", sem achado; log só com o name do erro', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)], rostos_Colecao: [vinculo('morador', 1, 'face-velho', 'ref-velha')],
      });
      const aviso = jest.spyOn((svc as any).logger, 'warn');
      cliente.buscar.mockRejectedValue(Object.assign(new Error('segredo face-velho'), { name: 'AccessDeniedException' }));
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(cliente.indexar).not.toHaveBeenCalled();
      expect(prisma.rostos_Achados.linhas).toEqual([]);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([expect.objectContaining({ face_id: 'face-velho', apagar: 0 })]);
      const logs = aviso.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logs).toContain('AccessDeniedException');
      expect(logs).not.toContain('segredo');
      expect(logs).not.toContain('face-velho');
    });

    it('Review Focus 3: remover com apagarRostos lançando → linhas ficam apagar = 1; tickPendentes depois apaga', async () => {
      const { svc, prisma, cliente } = montar({ rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1')] });
      cliente.apagarRostos.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ThrottlingException' }));
      await svc.remover('morador', 1);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([expect.objectContaining({ face_id: 'face-1', apagar: 1 })]);
      await svc.tickPendentes();
      expect(cliente.apagarRostos).toHaveBeenLastCalledWith('prestare-cond-1', ['face-1']);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
      // O tick filtra sempre pelo condomínio.
      for (const c of prisma.rostos_Colecao.findMany.mock.calls) {
        if (c[0]?.where?.apagar === 1) expect(c[0].where.id_condominio).toBe(1);
      }
    });

    it('tickPendentes: condomínio com linhas e saude_varredura = 0 → apaga a coleção inteira', async () => {
      const { svc, prisma, cliente } = montar({
        condominios: [{ id: 1, ativo: 1, saude_varredura: 0 }, { id: 2, ativo: 1, saude_varredura: 1 }],
        rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1'), vinculo('morador', 5, 'face-5', 'r5', { id_condominio: 2 })],
      });
      await svc.tickPendentes();
      expect(cliente.apagarColecao).toHaveBeenCalledWith('prestare-cond-1');
      expect(cliente.apagarColecao).toHaveBeenCalledTimes(1);
      expect(prisma.rostos_Colecao.linhas.map((l: any) => l.face_id)).toEqual(['face-5']);
    });
  });

  describe('aoMudar', () => {
    it('Review Focus 2: aoMudar com excluido remove na hora, sem ler o cadastro; sem excluido confere uma vez depois de 5 s, juntando 3 eventos da mesma pessoa', async () => {
      jest.useFakeTimers();
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)], rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1')],
      });
      svc.aoMudar({ tipo: 'morador', id: 1, excluido: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-1']);
      expect(prisma.moradores.findFirst).not.toHaveBeenCalled();
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);

      const conferir = jest.spyOn(svc, 'conferirPessoa').mockResolvedValue('igual');
      svc.aoMudar({ tipo: 'morador', id: 1 });
      await jest.advanceTimersByTimeAsync(1_000);
      svc.aoMudar({ tipo: 'morador', id: 1 });
      svc.aoMudar({ tipo: 'morador', id: 1 });
      await jest.advanceTimersByTimeAsync(ATRASO_CONFERIR_MS - 1_001);
      expect(conferir).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(conferir).toHaveBeenCalledTimes(1);
      expect(conferir).toHaveBeenCalledWith('morador', 1);
      expect(ATRASO_CONFERIR_MS).toBe(5_000);
    });

    it('aoMudar nunca lança (evento inválido ou conferência que lança)', async () => {
      jest.useFakeTimers();
      const { svc } = montar();
      jest.spyOn(svc, 'conferirPessoa').mockRejectedValue(new Error('x'));
      jest.spyOn(svc, 'remover').mockRejectedValue(new Error('x'));
      expect(() => svc.aoMudar(null as any)).not.toThrow();
      expect(() => svc.aoMudar({ tipo: 'funcionario' as any, id: 1 })).not.toThrow();
      expect(() => svc.aoMudar({ tipo: 'morador', id: 1, excluido: true })).not.toThrow();
      expect(() => svc.aoMudar({ tipo: 'morador', id: 2 })).not.toThrow();
      await jest.advanceTimersByTimeAsync(ATRASO_CONFERIR_MS);
    });
  });

  describe('trocado', () => {
    const base = (extra: any = {}) => ({
      pessoas: [pessoa(1)], visitas: [visita(1)],
      interfone_Pedidos: [
        { id: 30, id_condominio: 1, consentimento_rosto: 1, id_visita: 501, foto: PEDIDO_FOTO('antigo') },
        { id: 31, id_condominio: 1, consentimento_rosto: 1, id_visita: 501, foto: PEDIDO_FOTO('novo') },
        { id: 32, id_condominio: 1, consentimento_rosto: 0, id_visita: 501, foto: PEDIDO_FOTO('sem-aceite') },
        { id: 33, id_condominio: 1, consentimento_rosto: 1, id_visita: 999, foto: PEDIDO_FOTO('de-outro') },
      ],
      ...extra,
    });

    it('trocado: foto da pessoa difere da aprovada no pedido e semelhança 40 → achado trocado; 95 → nada; bytes iguais → não chama o comparador', async () => {
      const a = montar(base());
      a.comparador.semelhanca.mockResolvedValue(40);
      await expect(a.svc.conferirPessoa('pessoa', 1)).resolves.toBe('indexada');
      expect(a.fotos.lerJpeg).toHaveBeenCalledWith(PEDIDO_FOTO('novo'));
      expect(a.fotos.reservarColecao).toHaveBeenCalledWith(1);
      expect(a.fotos.contarUso).toHaveBeenCalledWith('comparar', 1);
      expect(a.prisma.rostos_Achados.linhas).toEqual([
        expect.objectContaining({
          tipo: 'trocado', par: chavePar({ tipo: 'pessoa', id: 1 }, { tipo: 'pedido', id: 31 }),
          a_tipo: 'pessoa', a_id: 1, b_tipo: 'pedido', b_id: 31, semelhanca: 40, ref_a: refFoto(FOTO('p1')), estado: 'aberto',
        }),
      ]);
      expect(linhasDe(a.prisma, 'pessoa', 1)[0].comparado_pedido_id).toBe(31);

      const b = montar(base());
      b.comparador.semelhanca.mockResolvedValue(95);
      await b.svc.conferirPessoa('pessoa', 1);
      expect(b.prisma.rostos_Achados.linhas).toEqual([]);
      expect(linhasDe(b.prisma, 'pessoa', 1)[0].comparado_pedido_id).toBe(31);

      // A ficha nasceu da foto aprovada: os bytes são iguais.
      const c = montar(base({ pessoas: [pessoa(1, { foto_pessoa: PEDIDO_FOTO('novo') })] }));
      await c.svc.conferirPessoa('pessoa', 1);
      expect(c.comparador.semelhanca).not.toHaveBeenCalled();
      expect(c.prisma.rostos_Achados.linhas).toEqual([]);
      expect(linhasDe(c.prisma, 'pessoa', 1)[0].comparado_pedido_id).toBe(31);
    });

    it('trocado: semelhança 95 depois de um trocado aberto → o trocado sai', async () => {
      const par = chavePar({ tipo: 'pessoa', id: 1 }, { tipo: 'pedido', id: 30 });
      const t = montar(base({
        rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')), { comparado_pedido_id: 30 })],
        rostos_Achados: [{ id: 3, id_condominio: 1, tipo: 'trocado', par, a_tipo: 'pessoa', a_id: 1, b_tipo: 'pedido', b_id: 30, semelhanca: 20, ref_a: refFoto(FOTO('p1')), ref_b: null, estado: 'aberto', criado_em: new Date(), atualizado_em: new Date(), descartado_em: null }],
      }));
      t.comparador.semelhanca.mockResolvedValue(95);
      await expect(t.svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      expect(t.prisma.rostos_Achados.linhas).toEqual([]);
    });

    it('trocado: mesmo comparado_pedido_id → não compara de novo; erro de prazo não grava a marca', async () => {
      const a = montar(base({ rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')), { comparado_pedido_id: 31 })] }));
      await expect(a.svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      expect(a.comparador.semelhanca).not.toHaveBeenCalled();

      const b = montar(base({ rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')))] }));
      b.comparador.semelhanca.mockRejectedValue(Object.assign(new Error('x'), { name: 'PrazoRekognition' }));
      await expect(b.svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      expect(linhasDe(b.prisma, 'pessoa', 1)[0].comparado_pedido_id).toBeNull();
      expect(b.prisma.rostos_Achados.linhas).toEqual([]);

      // Sem rosto numa das fotos: grava a marca (não adianta tentar de novo) e não vira achado.
      const c = montar(base({ rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')))] }));
      c.comparador.semelhanca.mockRejectedValue(Object.assign(new Error('x'), { name: 'InvalidParameterException' }));
      await c.svc.conferirPessoa('pessoa', 1);
      expect(linhasDe(c.prisma, 'pessoa', 1)[0].comparado_pedido_id).toBe(31);
      expect(c.prisma.rostos_Achados.linhas).toEqual([]);
    });
  });

  describe('apagarColecao, reconciliar, achadosValidos e descartarAchado', () => {
    const achado = (id: number, extra: any) => ({
      id, id_condominio: 1, tipo: 'duplicado', semelhanca: 97, estado: 'aberto', criado_em: new Date('2026-12-17T10:00:00Z'),
      atualizado_em: new Date(), descartado_em: null, ref_b: null, ...extra,
    });

    it('apagarColecao: DeleteCollection ok → linhas e achados do condomínio apagados; falha → linhas apagar = 1 e false', async () => {
      const dados = () => ({
        rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1'), vinculo('morador', 5, 'face-5', 'r5', { id_condominio: 2 })],
        rostos_Achados: [achado(1, { par: 'x', a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 2, ref_a: 'r1' }), achado(2, { id_condominio: 2, par: 'y', a_tipo: 'morador', a_id: 5, b_tipo: 'morador', b_id: 6, ref_a: 'r5' })],
      });
      const ok = montar(dados());
      await expect(ok.svc.apagarColecao(1)).resolves.toBe(true);
      expect(ok.cliente.apagarColecao).toHaveBeenCalledWith('prestare-cond-1');
      expect(ok.prisma.rostos_Colecao.linhas.map((l: any) => l.id_condominio)).toEqual([2]);
      expect(ok.prisma.rostos_Achados.linhas.map((l: any) => l.id_condominio)).toEqual([2]);

      const falha = montar(dados());
      falha.cliente.apagarColecao.mockRejectedValue(Object.assign(new Error('x'), { name: 'AccessDeniedException' }));
      await expect(falha.svc.apagarColecao(1)).resolves.toBe(false);
      expect(falha.prisma.rostos_Colecao.linhas.find((l: any) => l.id_condominio === 1)).toMatchObject({ apagar: 1 });
      expect(falha.prisma.rostos_Colecao.linhas.find((l: any) => l.id_condominio === 2)).toMatchObject({ apagar: 0 });
    });

    it('reconciliar: vínculo de cadastro apagado sai; FaceId listado sem linha vai para apagarRostos', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)],
        rostos_Colecao: [vinculo('morador', 1, 'face-1', refFoto(FOTO('m1'))), vinculo('morador', 2, 'face-2', 'r2')],
      });
      cliente.listarRostos.mockResolvedValue(['face-1', 'face-orfa']);
      await expect(svc.reconciliar(1)).resolves.toEqual({ removidas: 1, orfas: 1 });
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-2']);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-orfa']);
      expect(prisma.rostos_Colecao.linhas.map((l: any) => l.face_id)).toEqual(['face-1']);
      expect(cliente.indexar).not.toHaveBeenCalled();
      expect(cliente.buscar).not.toHaveBeenCalled();
    });

    it('achadosValidos: some quando um lado perdeu o vínculo, quando a ref mudou ou quando os dois passaram a ter o mesmo CPF', async () => {
      const par = (a: number, b: number) => chavePar({ tipo: 'morador', id: a }, { tipo: 'morador', id: b });
      const { svc, prisma } = montar({
        moradores: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => morador(i)),
        rostos_Colecao: [
          vinculo('morador', 1, 'f1', 'r1'), vinculo('morador', 2, 'f2', 'r2'),
          vinculo('morador', 3, 'f3', 'r3'), // 4 sem vínculo
          vinculo('morador', 5, 'f5', 'r5-nova'), vinculo('morador', 6, 'f6', 'r6'),
          vinculo('morador', 7, 'f7', 'r7'), vinculo('morador', 8, 'f8', 'r8'),
        ],
        rostos_Achados: [
          achado(1, { par: par(1, 2), a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 2, ref_a: 'r1', ref_b: 'r2' }),
          achado(2, { par: par(3, 4), a_tipo: 'morador', a_id: 3, b_tipo: 'morador', b_id: 4, ref_a: 'r3', ref_b: 'r4' }),
          achado(3, { par: par(5, 6), a_tipo: 'morador', a_id: 5, b_tipo: 'morador', b_id: 6, ref_a: 'r5', ref_b: 'r6' }),
          achado(4, { par: par(7, 8), a_tipo: 'morador', a_id: 7, b_tipo: 'morador', b_id: 8, ref_a: 'r7', ref_b: 'r8' }),
          achado(5, { par: par(1, 6), a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 6, ref_a: 'r1', ref_b: 'r6', estado: 'descartado' }),
        ],
      });
      prisma.moradores.linhas[6].documento = '453.466.488-53';
      prisma.moradores.linhas[7].documento = '45346648853';
      const v = await svc.achadosValidos(1);
      expect(v.map((x) => x.id)).toEqual([1]);
      expect(v[0]).toMatchObject({ tipo: 'duplicado', semelhanca: 97, a: { tipo: 'morador', id: 1, nome: 'Morador 1' }, b: { tipo: 'morador', id: 2 } });
      expect(v[0].criadoEm).toEqual(new Date('2026-12-17T10:00:00Z'));
      // O documento nunca sai do serviço.
      expect(JSON.stringify(v)).not.toContain('doc');
      // Com alvo: só os achados em que ele é a ou b.
      await expect(svc.achadosValidos(1, { tipo: 'morador', id: 2 })).resolves.toHaveLength(1);
      await expect(svc.achadosValidos(1, { tipo: 'morador', id: 3 })).resolves.toEqual([]);
    });

    it('achadosValidos: trocado vale com o vínculo da pessoa na ref_a (b = null)', async () => {
      const { svc } = montar({
        pessoas: [pessoa(1)],
        rostos_Colecao: [vinculo('pessoa', 1, 'f1', 'r1')],
        rostos_Achados: [
          { id: 9, id_condominio: 1, tipo: 'trocado', par: 'p', a_tipo: 'pessoa', a_id: 1, b_tipo: 'pedido', b_id: 31, semelhanca: 40, ref_a: 'r1', ref_b: 'rp', estado: 'aberto', criado_em: new Date(), atualizado_em: new Date(), descartado_em: null },
          { id: 10, id_condominio: 1, tipo: 'trocado', par: 'q', a_tipo: 'pessoa', a_id: 1, b_tipo: 'pedido', b_id: 30, semelhanca: 40, ref_a: 'r-velha', ref_b: 'rp', estado: 'aberto', criado_em: new Date(), atualizado_em: new Date(), descartado_em: null },
        ],
      });
      const v = await svc.achadosValidos(1);
      expect(v).toEqual([expect.objectContaining({ id: 9, tipo: 'trocado', b: null, semelhanca: 40, a: expect.objectContaining({ tipo: 'pessoa', id: 1 }) })]);
    });

    it('descartarAchado de outro condomínio → ok false', async () => {
      const { svc, prisma } = montar({
        rostos_Achados: [achado(1, { par: 'x', a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 2, ref_a: 'r1' })],
      });
      await expect(svc.descartarAchado(2, 1)).resolves.toEqual({ ok: false, texto: 'Esse aviso já tinha saído.' });
      expect(prisma.rostos_Achados.linhas[0].estado).toBe('aberto');
      await expect(svc.descartarAchado(1, 1)).resolves.toEqual({ ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' });
      expect(prisma.rostos_Achados.linhas[0]).toMatchObject({ estado: 'descartado', descartado_em: expect.any(Date) });
      await expect(svc.descartarAchado(1, 1)).resolves.toEqual({ ok: false, texto: 'Esse aviso já tinha saído.' });
    });
  });
  describe('onda de correções da revisão T4-5', () => {
    const adiado = <T,>() => {
      let resolver!: (v: T) => void;
      const p = new Promise<T>((r) => (resolver = r));
      return { p, resolver };
    };

    it('I1: foto ilegível (lerJpeg null) → "falhou" sem reservar teto; a mesma ref não é lida de novo; foto nova tenta', async () => {
      const { svc, prisma, fotos } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      fotos.lerJpeg.mockResolvedValue(null);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(fotos.reservarColecao).not.toHaveBeenCalled();
      expect(fotos.lerJpeg).toHaveBeenCalledTimes(1);

      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(fotos.lerJpeg).toHaveBeenCalledTimes(1);
      expect(fotos.reservarColecao).not.toHaveBeenCalled();

      prisma.moradores.linhas[0].foto_pessoa = FOTO('m1-nova');
      fotos.lerJpeg.mockImplementation(async (f: string) => Buffer.from(`bytes:${f}`));
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(fotos.reservarColecao).toHaveBeenCalledTimes(1);
    });

    it('I1: a leitura vem ANTES da reserva do teto', async () => {
      const { svc, fotos } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(fotos.lerJpeg.mock.invocationCallOrder[0]).toBeLessThan(fotos.reservarColecao.mock.invocationCallOrder[0]);
    });

    it('I1: foto sem rosto (indexar null) → "sem_rosto" uma vez; a próxima conferência da mesma ref não reserva nem chama a Amazon', async () => {
      const { svc, prisma, cliente, fotos } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      cliente.indexar.mockResolvedValue(null);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      expect(fotos.reservarColecao).toHaveBeenCalledTimes(1);

      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      expect(fotos.reservarColecao).toHaveBeenCalledTimes(1);
      expect(cliente.buscar).toHaveBeenCalledTimes(1);
      expect(cliente.indexar).toHaveBeenCalledTimes(1);
      expect(fotos.lerJpeg).toHaveBeenCalledTimes(1);

      // Foto nova: tenta de novo.
      prisma.moradores.linhas[0].foto_pessoa = FOTO('m1-nova');
      cliente.indexar.mockResolvedValue('face-ok');
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
      expect(fotos.reservarColecao).toHaveBeenCalledTimes(2);
    });

    it('I1: imagem que a Amazon recusa (InvalidImageFormatException) fica na memória; erro passageiro (Throttling) tenta de novo', async () => {
      const a = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      a.cliente.indexar.mockRejectedValue(Object.assign(new Error('x'), { name: 'InvalidImageFormatException' }));
      await expect(a.svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      await expect(a.svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(a.fotos.reservarColecao).toHaveBeenCalledTimes(1);

      const b = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      b.cliente.buscar.mockRejectedValue(Object.assign(new Error('x'), { name: 'ThrottlingException' }));
      await expect(b.svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      await expect(b.svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(b.fotos.reservarColecao).toHaveBeenCalledTimes(2);
    });

    it('I1: memória de "sem rosto" com vínculo antigo de outra ref → o vínculo antigo sai sem chamar a busca', async () => {
      const { svc, prisma, cliente } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      cliente.indexar.mockResolvedValue(null);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      // Alguém gravou um vínculo de outra ref no meio (ex.: outra instância); a foto atual segue sem rosto.
      prisma.rostos_Colecao.linhas.push(vinculo('morador', 1, 'face-velho', 'ref-velha'));
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('sem_rosto');
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-velho']);
      expect(cliente.buscar).toHaveBeenCalledTimes(1);
    });

    it('I2: conferência que grava vínculo durante o DeleteCollection → a linha nova sobra (apagar = 0) e o tick apaga a coleção de novo', async () => {
      const { svc, prisma, cliente } = montar({
        condominios: [{ id: 1, ativo: 1, saude_varredura: 0 }],
        rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1')],
      });
      cliente.apagarColecao.mockImplementationOnce(async () => {
        // A conferência em voo recria a coleção, indexa e grava o vínculo enquanto o DeleteCollection roda.
        prisma.rostos_Colecao.linhas.push(vinculo('morador', 2, 'face-em-voo', 'r2'));
      });
      await expect(svc.apagarColecao(1)).resolves.toBe(true);
      expect(prisma.rostos_Colecao.linhas.map((l: any) => [l.face_id, l.apagar])).toEqual([['face-em-voo', 0]]);

      await svc.tickPendentes();
      expect(cliente.apagarColecao).toHaveBeenCalledTimes(2);
      expect(prisma.rostos_Colecao.linhas).toEqual([]);
    });

    it('M1: remover durante uma conferência em voo da mesma pessoa espera a conferência e tira o vínculo que ela gravou', async () => {
      const { svc, prisma, cliente } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      const indexacao = adiado<string | null>();
      cliente.indexar.mockImplementationOnce(() => indexacao.p);
      const conferencia = svc.conferirPessoa('morador', 1);
      for (let i = 0; i < 50 && !cliente.indexar.mock.calls.length; i++) await Promise.resolve();
      expect(cliente.indexar).toHaveBeenCalledTimes(1);

      const remocao = svc.remover('morador', 1);
      await Promise.resolve();
      await Promise.resolve();
      expect(cliente.apagarRostos).not.toHaveBeenCalled();
      indexacao.resolver('face-em-voo');
      await expect(conferencia).resolves.toBe('indexada');
      await remocao;
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-em-voo']);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
    });

    it('M1: remover que lança não trava a fila nem vira rejeição solta', async () => {
      const { svc, prisma } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)], rostos_Colecao: [vinculo('morador', 1, 'f', 'r')] });
      prisma.rostos_Colecao.findMany.mockRejectedValueOnce(new Error('banco caiu'));
      await expect(svc.remover('morador', 1)).rejects.toThrow('banco caiu');
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
    });

    it('M2: registrarDuplicados lança depois do vínculo novo → o vínculo fica apagar = 1 (o tick tira da Amazon e a próxima conferência refaz)', async () => {
      const { svc, prisma, cliente } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      prisma.rostos_Achados.findMany.mockRejectedValueOnce(new Error('banco caiu'));
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      expect(linhasDe(prisma, 'morador', 1)).toEqual([expect.objectContaining({ face_id: 'face-novo-1', apagar: 1 })]);

      await svc.tickPendentes();
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-novo-1']);
      expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
    });

    it('M3: remover apaga os achados abertos da pessoa e preserva os descartados (não reabrem quando ela volta com a mesma foto)', async () => {
      const r1 = refFoto(FOTO('p1'));
      const par = chavePar({ tipo: 'pessoa', id: 1 }, { tipo: 'morador', id: 2 });
      const base = { id_condominio: 1, semelhanca: 97, criado_em: new Date(), atualizado_em: new Date() };
      const { svc, prisma, cliente } = montar({
        pessoas: [pessoa(1)], visitas: [visita(1)], moradores: [morador(2)], consentimentos: [aceite(1002)],
        rostos_Colecao: [vinculo('pessoa', 1, 'face-p1', r1), vinculo('morador', 2, 'face-m2', 'rm2')],
        rostos_Achados: [
          { ...base, id: 1, tipo: 'duplicado', par, a_tipo: 'pessoa', a_id: 1, b_tipo: 'morador', b_id: 2, ref_a: r1, ref_b: 'rm2', estado: 'descartado', descartado_em: new Date() },
          { ...base, id: 2, tipo: 'duplicado', par: 'outro', a_tipo: 'morador', a_id: 3, b_tipo: 'pessoa', b_id: 1, ref_a: 'r3', ref_b: r1, estado: 'aberto', descartado_em: null },
        ],
      });
      await svc.remover('pessoa', 1, 1);
      expect(prisma.rostos_Achados.linhas.map((a: any) => [a.id, a.estado])).toEqual([[1, 'descartado']]);

      // A pessoa volta (nova visita) com a mesma foto e acha o mesmo morador: o par segue descartado.
      cliente.buscar.mockResolvedValue([{ faceId: 'face-m2', idExterno: 'morador:2', semelhanca: 97 }]);
      await expect(svc.conferirPessoa('pessoa', 1)).resolves.toBe('indexada');
      expect(prisma.rostos_Achados.linhas).toEqual([expect.objectContaining({ id: 1, estado: 'descartado' })]);
    });

    it('M5: tickColecoesSoltas apaga as coleções prestare-cond-* de condomínio inexistente ou inativo; o resto fica', async () => {
      const { svc, prisma, cliente } = montar({
        condominios: [
          { id: 1, ativo: 1, saude_varredura: 1 },
          { id: 2, ativo: 0, saude_varredura: 1 },
          { id: 4, ativo: 1, saude_varredura: 0 },
        ],
        facial_Devices: [
          { id: 1, id_condominio: 1, ativo: 1, tipo: 'facial' },
          { id: 4, id_condominio: 4, ativo: 1, tipo: 'facial' },
        ],
        rostos_Colecao: [vinculo('morador', 1, 'f1', 'r1'), vinculo('morador', 7, 'f7', 'r7', { id_condominio: 2 })],
        rostos_Achados: [{ id: 1, id_condominio: 2, tipo: 'duplicado', par: 'x', a_tipo: 'morador', a_id: 7, b_tipo: 'morador', b_id: 8, estado: 'aberto' }],
      });
      cliente.listarColecoes.mockResolvedValue(['prestare-cond-1', 'prestare-cond-2', 'prestare-cond-3', 'prestare-cond-4', 'outra-coisa', 'prestare-cond-x']);
      await svc.tickColecoesSoltas();
      expect(cliente.apagarColecao.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['prestare-cond-2', 'prestare-cond-3']);
      expect(prisma.rostos_Colecao.linhas.map((l: any) => l.id_condominio)).toEqual([1]);
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });

    it('tickColecoesSoltas: condomínio ativo SEM facial ativo (sem aparelho, aparelho inativo ou só interfone) perde a coleção e as linhas; com facial nada', async () => {
      const { svc, prisma, cliente } = montar({
        condominios: [1, 2, 3, 4].map((id) => ({ id, ativo: 1, saude_varredura: 1 })),
        facial_Devices: [
          { id: 1, id_condominio: 1, ativo: 1, tipo: 'facial' },
          { id: 2, id_condominio: 2, ativo: 0, tipo: 'facial' },
          { id: 3, id_condominio: 3, ativo: 1, tipo: 'interfone' },
        ],
        rostos_Colecao: [2, 3, 4, 1].map((c) => vinculo('morador', c, `f${c}`, `r${c}`, { id_condominio: c })),
        rostos_Achados: [{ id: 1, id_condominio: 3, tipo: 'duplicado', par: 'x', a_tipo: 'morador', a_id: 7, b_tipo: 'morador', b_id: 8, estado: 'aberto' }],
      });
      cliente.listarColecoes.mockResolvedValue(['prestare-cond-1', 'prestare-cond-2', 'prestare-cond-3', 'prestare-cond-4']);
      await svc.tickColecoesSoltas();
      expect(cliente.apagarColecao.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['prestare-cond-2', 'prestare-cond-3', 'prestare-cond-4']);
      expect(prisma.rostos_Colecao.linhas.map((l: any) => l.id_condominio)).toEqual([1]);
      expect(prisma.rostos_Achados.linhas).toEqual([]);
    });

    it('tickColecoesSoltas: com facial ativo em todos nada é apagado', async () => {
      const { svc, cliente } = montar();
      cliente.listarColecoes.mockResolvedValue(['prestare-cond-1']);
      await svc.tickColecoesSoltas();
      expect(cliente.apagarColecao).not.toHaveBeenCalled();
    });

    it('tickColecoesSoltas: trava de ambiente bloqueada nada lista nem apaga', async () => {
      delete process.env['PRESTARE_AMBIENTE'];
      const { svc, cliente, prisma } = montar({ facial_Devices: [], rostos_Colecao: [vinculo('morador', 1, 'f1', 'r1')] });
      cliente.listarColecoes.mockResolvedValue(['prestare-cond-1']);
      await svc.tickColecoesSoltas();
      expect(cliente.listarColecoes).not.toHaveBeenCalled();
      expect(cliente.apagarColecao).not.toHaveBeenCalled();
      expect(prisma.rostos_Colecao.linhas).toHaveLength(1);
    });

    it('M5: tickColecoesSoltas nunca lança (lista ou banco fora)', async () => {
      const { svc, cliente, prisma } = montar();
      cliente.listarColecoes.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'RegiaoRekognitionProibida' }));
      await expect(svc.tickColecoesSoltas()).resolves.toBeUndefined();
      cliente.listarColecoes.mockResolvedValueOnce(['prestare-cond-1']);
      prisma.condominios.findMany.mockRejectedValueOnce(new Error('banco caiu'));
      await expect(svc.tickColecoesSoltas()).resolves.toBeUndefined();
      expect(cliente.apagarColecao).not.toHaveBeenCalled();
    });

    it('M6: o comparador padrão do trocado é o ComparadorColecao (preso a sa-east-1)', () => {
      const svc = new RostosColecaoService({} as any, {} as any, {} as any);
      expect(svc.comparador).toBeInstanceOf(ComparadorColecao);
    });

    it('M9: reconciliar com o banco falhando para uma pessoa segue com as outras e com os órfãos', async () => {
      const { svc, prisma, cliente } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)],
        rostos_Colecao: [vinculo('morador', 1, 'face-1', refFoto(FOTO('m1'))), vinculo('morador', 2, 'face-2', 'r2')],
      });
      const achar = prisma.moradores.findFirst.getMockImplementation();
      prisma.moradores.findFirst.mockImplementation(async (a: any) => {
        if (a?.where?.id === 1) throw new Error('banco caiu');
        return achar(a);
      });
      cliente.listarRostos.mockResolvedValue(['face-1', 'face-orfa']);
      await expect(svc.reconciliar(1)).resolves.toEqual({ removidas: 1, orfas: 1 });
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-2']);
      expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-orfa']);
      expect(linhasDe(prisma, 'morador', 1)).toHaveLength(1);
    });

    it('M10: trocado com erro que não é "sem rosto" (AccessDenied) não compara de novo a mesma foto com o mesmo pedido; pedido novo compara', async () => {
      const dados = {
        pessoas: [pessoa(1)], visitas: [visita(1)],
        rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')))],
        interfone_Pedidos: [{ id: 31, id_condominio: 1, consentimento_rosto: 1, id_visita: 501, foto: PEDIDO_FOTO('novo') }],
      };
      const { svc, prisma, comparador, fotos } = montar(dados);
      comparador.semelhanca.mockRejectedValue(Object.assign(new Error('x'), { name: 'AccessDeniedException' }));
      await expect(svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      await expect(svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      await expect(svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
      expect(comparador.semelhanca).toHaveBeenCalledTimes(1);
      expect(fotos.reservarColecao).toHaveBeenCalledTimes(1);
      expect(linhasDe(prisma, 'pessoa', 1)[0].comparado_pedido_id).toBeNull();

      prisma.interfone_Pedidos.linhas.push({ id: 40, id_condominio: 1, consentimento_rosto: 1, id_visita: 501, foto: PEDIDO_FOTO('mais-novo') });
      comparador.semelhanca.mockResolvedValue(95);
      await svc.conferirPessoa('pessoa', 1);
      expect(comparador.semelhanca).toHaveBeenCalledTimes(2);
      expect(linhasDe(prisma, 'pessoa', 1)[0].comparado_pedido_id).toBe(40);
    });
  });
  describe('onda final (revisão final da Entrega C)', () => {
    const girar = async (vezes = 5) => {
      for (let i = 0; i < vezes; i++) await new Promise((r) => setImmediate(r));
    };

    it('C1/I4: fora de produção nada vai à Amazon nem é apagado (conferir, trocado, remover, apagarColecao, ticks e reconciliar)', async () => {
      delete process.env['PRESTARE_AMBIENTE'];
      const { svc, prisma, cliente, comparador, fotos } = montar({
        moradores: [morador(1)], consentimentos: [aceite(1001)],
        pessoas: [pessoa(2)], visitas: [visita(2)],
        interfone_Pedidos: [{ id: 31, id_condominio: 1, consentimento_rosto: 1, id_visita: 502, foto: PEDIDO_FOTO('novo') }],
        condominios: [{ id: 1, ativo: 1, saude_varredura: 1 }, { id: 2, ativo: 1, saude_varredura: 0 }],
        rostos_Colecao: [
          vinculo('pessoa', 2, 'face-2', refFoto(FOTO('p2'))),
          vinculo('morador', 9, 'face-9', 'r9'),
          vinculo('morador', 6, 'face-6', 'r6', { apagar: 1 }),
          vinculo('morador', 5, 'face-5', 'r5', { id_condominio: 2 }),
        ],
        rostos_Achados: [{ id: 1, id_condominio: 1, tipo: 'duplicado', par: 'x', a_tipo: 'morador', a_id: 9, b_tipo: 'morador', b_id: 8, estado: 'aberto' }],
      });
      cliente.listarColecoes.mockResolvedValue(['prestare-cond-1', 'prestare-cond-77']);
      const linhas = JSON.stringify(prisma.rostos_Colecao.linhas);
      const achados = JSON.stringify(prisma.rostos_Achados.linhas);

      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
      await expect(svc.conferirPessoa('pessoa', 2)).resolves.toBe('falhou');
      await expect(svc.remover('morador', 9, 1)).resolves.toBeUndefined();
      await expect(svc.apagarColecao(1)).resolves.toBe(false);
      await expect(svc.tickPendentes()).resolves.toBeUndefined();
      await expect(svc.tickColecoesSoltas()).resolves.toBeUndefined();
      await expect(svc.reconciliar(1)).resolves.toEqual({ removidas: 0, orfas: 0 });
      svc.aoMudar({ tipo: 'morador', id: 9, excluido: true });
      await girar();

      for (const f of Object.values(cliente)) expect(f).not.toHaveBeenCalled();
      expect(comparador.semelhanca).not.toHaveBeenCalled();
      expect(fotos.lerJpeg).not.toHaveBeenCalled();
      expect(fotos.reservarColecao).not.toHaveBeenCalled();
      expect(JSON.stringify(prisma.rostos_Colecao.linhas)).toBe(linhas);
      expect(JSON.stringify(prisma.rostos_Achados.linhas)).toBe(achados);
    });

    it('C1/I4: liberado com --xray (sem PRESTARE_AMBIENTE) → confere normalmente', async () => {
      delete process.env['PRESTARE_AMBIENTE'];
      const argv = process.argv;
      process.argv = [...argv, '--xray'];
      try {
        const { svc, cliente } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
        await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('indexada');
        expect(cliente.indexar).toHaveBeenCalledTimes(1);
      } finally {
        process.argv = argv;
      }
    });

    it('I1b: condomínio sem facial ativo → "removida": não indexa e tira o vínculo que houver', async () => {
      const semFacial: any[][] = [
        [],
        [{ id: 1, id_condominio: 1, ativo: 0, tipo: 'facial' }],
        [{ id: 2, id_condominio: 1, ativo: 1, tipo: 'catraca' }],
        [{ id: 3, id_condominio: 2, ativo: 1, tipo: 'facial' }],
      ];
      for (const devices of semFacial) {
        const { svc, prisma, cliente } = montar({
          moradores: [morador(1)], consentimentos: [aceite(1001)], facial_Devices: devices,
          rostos_Colecao: [vinculo('morador', 1, 'face-1', 'r1')],
        });
        await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('removida');
        expect(cliente.buscar).not.toHaveBeenCalled();
        expect(cliente.indexar).not.toHaveBeenCalled();
        expect(cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-1']);
        expect(linhasDe(prisma, 'morador', 1)).toEqual([]);
      }
    });

    it('I2: no máximo 3 conferências ao mesmo tempo; as outras esperam na fila e nenhuma é descartada', async () => {
      const ids = Array.from({ length: 10 }, (_, i) => i + 1);
      const { svc, cliente, fotos } = montar({ moradores: ids.map((i) => morador(i)), consentimentos: ids.map((i) => aceite(1000 + i)) });
      let emVoo = 0;
      let maximo = 0;
      const soltar: Array<() => void> = [];
      fotos.lerJpeg.mockImplementation(async (f: string) => {
        emVoo++;
        maximo = Math.max(maximo, emVoo);
        return Buffer.from(`bytes:${f}`);
      });
      cliente.buscar.mockImplementation(
        () => new Promise((res) => soltar.push(() => {
          emVoo--;
          res([]);
        })),
      );
      const ps = ids.map((i) => svc.conferirPessoa('morador', i));
      await girar();
      expect(soltar).toHaveLength(3);
      expect(fotos.lerJpeg).toHaveBeenCalledTimes(3);
      while (soltar.length) {
        soltar.shift()!();
        await girar();
        expect(emVoo).toBeLessThanOrEqual(3);
      }
      await expect(Promise.all(ps)).resolves.toEqual(ids.map(() => 'indexada'));
      expect(maximo).toBe(3);
      expect(cliente.indexar).toHaveBeenCalledTimes(10);
    });

    it('I2: o limite vale também para os eventos do facial (aoMudar), sem perder nenhum', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
      const ids = [1, 2, 3, 4, 5];
      const { svc, cliente } = montar({ moradores: ids.map((i) => morador(i)), consentimentos: ids.map((i) => aceite(1000 + i)) });
      const soltar: Array<() => void> = [];
      cliente.buscar.mockImplementation(() => new Promise((res) => soltar.push(() => res([]))));
      for (const i of ids) svc.aoMudar({ tipo: 'morador', id: i });
      await jest.advanceTimersByTimeAsync(ATRASO_CONFERIR_MS);
      await girar();
      expect(soltar).toHaveLength(3);
      while (soltar.length) {
        soltar.shift()!();
        await girar();
      }
      expect(cliente.indexar).toHaveBeenCalledTimes(5);
    });

    it('A: REKOGNITION_REGIAO fora de sa-east-1 → nem a conferência nem o trocado reservam teto (nem leem a foto)', async () => {
      const antes = process.env['REKOGNITION_REGIAO'];
      process.env['REKOGNITION_REGIAO'] = 'us-east-1';
      try {
        const t = montar({
          pessoas: [pessoa(1)], visitas: [visita(1)],
          rostos_Colecao: [vinculo('pessoa', 1, 'face-1', refFoto(FOTO('p1')))],
          interfone_Pedidos: [{ id: 31, id_condominio: 1, consentimento_rosto: 1, id_visita: 501, foto: PEDIDO_FOTO('novo') }],
        });
        await expect(t.svc.conferirPessoa('pessoa', 1)).resolves.toBe('igual');
        expect(t.fotos.reservarColecao).not.toHaveBeenCalled();
        expect(t.comparador.semelhanca).not.toHaveBeenCalled();

        const c = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
        await expect(c.svc.conferirPessoa('morador', 1)).resolves.toBe('falhou');
        expect(c.fotos.reservarColecao).not.toHaveBeenCalled();
        expect(c.fotos.lerJpeg).not.toHaveBeenCalled();
        for (const f of Object.values(c.cliente)) expect(f).not.toHaveBeenCalled();
      } finally {
        if (antes === undefined) delete process.env['REKOGNITION_REGIAO'];
        else process.env['REKOGNITION_REGIAO'] = antes;
      }
    });

    it('m3: sem teto do dia (só a leitura do contador) → "teto" sem ler a foto no S3 nem reservar', async () => {
      const { svc, fotos, cliente } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      fotos.temTetoColecao.mockResolvedValue(false);
      await expect(svc.conferirPessoa('morador', 1)).resolves.toBe('teto');
      expect(fotos.temTetoColecao).toHaveBeenCalledWith(2);
      expect(fotos.lerJpeg).not.toHaveBeenCalled();
      expect(fotos.reservarColecao).not.toHaveBeenCalled();
      for (const f of Object.values(cliente)) expect(f).not.toHaveBeenCalled();
    });

    it('T6 Minor 3: descartarAchado que tirou o aviso avisa quem escuta (o painel Saúde) com o condomínio; sem efeito não avisa', async () => {
      const { svc } = montar({
        rostos_Achados: [{ id: 1, id_condominio: 1, tipo: 'duplicado', par: 'x', a_tipo: 'morador', a_id: 1, b_tipo: 'morador', b_id: 2, estado: 'aberto' }],
      });
      const ouvinte = jest.fn();
      const quebrado = jest.fn(() => {
        throw new Error('ouvinte quebrado');
      });
      svc.aoDescartarAchado(quebrado);
      svc.aoDescartarAchado(ouvinte);
      await expect(svc.descartarAchado(2, 1)).resolves.toMatchObject({ ok: false });
      expect(ouvinte).not.toHaveBeenCalled();
      await expect(svc.descartarAchado(1, 1)).resolves.toMatchObject({ ok: true });
      expect(ouvinte).toHaveBeenCalledWith(1);
      expect(quebrado).toHaveBeenCalledWith(1);
    });
  });

  describe('tirarFotoDoAchado (17/12: é a mesma pessoa, tira a foto do cadastro errado)', () => {
    const porteiro = { tipo: 'porteiro' as const, id: 7, nome: 'Zé' };
    const FM = 'https://arquivos/moradores/m1.jpg';
    const FP = 'https://arquivos/visitantes/p2.jpg';
    const RESOLVIDO = 'Esse aviso já foi resolvido ou mudou; peça o diagnóstico de novo.';
    const MUDOU = 'A foto desse cadastro mudou depois do aviso; peça o diagnóstico de novo.';
    const ok = (nome: string) =>
      `Pronto: a foto de ${nome} saiu do cadastro e o rosto saiu dos faciais. O cadastro continua; para entrar pelo rosto de novo, tire uma foto nova.`;
    const pendente = (nome: string) =>
      `A foto de ${nome} saiu do cadastro. Algum facial não respondeu agora; o sistema tira o rosto de lá sozinho. O cadastro continua.`;
    const par = (a: { tipo: string; id: number; ref: string }, b: { tipo: string; id: number; ref: string }, extra: any = {}) => ({
      id: 31, id_condominio: 1, tipo: 'duplicado', par: chavePar(a, b), a_tipo: a.tipo, a_id: a.id, b_tipo: b.tipo, b_id: b.id,
      ref_a: a.ref, ref_b: b.ref, semelhanca: 98, estado: 'aberto', criado_em: new Date(), atualizado_em: new Date(), descartado_em: null, ...extra,
    });
    const cenario = (extra: Partial<Record<string, any[]>> = {}, achado: any = {}) =>
      montarComTudo({
        moradores: [morador(1, { foto_pessoa: FM })],
        pessoas: [pessoa(2, { foto_pessoa: FP })],
        visitas: [visita(2)],
        users: [{ id: 1001, photo: FM, profile_image: FM }],
        rostos_Colecao: [vinculo('morador', 1, 'face-m1', refFoto(FM)), vinculo('pessoa', 2, 'face-p2', refFoto(FP))],
        rostos_Achados: [par({ tipo: 'morador', id: 1, ref: refFoto(FM) }, { tipo: 'pessoa', id: 2, ref: refFoto(FP) }, achado)],
        ...extra,
      });

    it('Pessoa (lado b): só a foto sai; o rosto sai dos faciais pelo sync de sempre e da coleção; o aviso some; o painel é avisado; auditado', async () => {
      const t = cenario();
      const ouvinte = jest.fn();
      t.svc.aoDescartarAchado(ouvinte);
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: true, texto: ok('Pessoa 2') });
      // Só a foto: o cadastro, a visita e o outro lado do par ficam.
      expect(t.prisma.pessoas.linhas[0]).toMatchObject({ id: 2, nome: 'Pessoa 2', foto_pessoa: null });
      expect(t.prisma.visitas.linhas).toHaveLength(1);
      expect(t.prisma.moradores.linhas[0].foto_pessoa).toBe(FM);
      expect(t.prisma.users.linhas[0]).toMatchObject({ photo: FM, profile_image: FM });
      // Faciais: o sync da Pessoa (sem foto, ele tira o rosto e mantém o PIN).
      expect(t.facial.syncPessoa).toHaveBeenCalledWith(2);
      expect(t.facial.syncMorador).not.toHaveBeenCalled();
      // Coleção: o rosto da Pessoa sai (a remoção de sempre); o do morador fica.
      expect(t.cliente.apagarRostos).toHaveBeenCalledWith('prestare-cond-1', ['face-p2']);
      expect(t.prisma.rostos_Colecao.linhas.map((l: any) => l.face_id)).toEqual(['face-m1']);
      expect(t.prisma.rostos_Achados.linhas).toEqual([]);
      expect(ouvinte).toHaveBeenCalledWith(1);
      // O arquivo que ninguém mais usa sai do bucket.
      expect(t.storage.deleteUrl).toHaveBeenCalledWith(FP, expect.any(Array));
      expect(t.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        id_condominio: 1, usuario_nome: 'Zé', acao: 'UPDATE', modulo: 'visitantes', entidade_id: 2,
        detalhes: expect.objectContaining({ achado: 31, cadastro: { tipo: 'pessoa', id: 2 }, pedida_por: 'porteiro' }),
      }));
      // Nenhuma chamada nova à Amazon além da remoção do rosto.
      expect(t.cliente.buscar).not.toHaveBeenCalled();
      expect(t.cliente.indexar).not.toHaveBeenCalled();
    });

    it('morador (lado a): a foto sai do cadastro e da conta do app (mesma URL, conta só daqui); syncMorador tira o rosto', async () => {
      const t = cenario();
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'morador', id: 1 }, porteiro)).resolves.toEqual({ ok: true, texto: ok('Morador 1') });
      expect(t.prisma.moradores.linhas[0].foto_pessoa).toBeNull();
      expect(t.prisma.users.linhas[0]).toMatchObject({ photo: null, profile_image: null });
      expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBe(FP);
      expect(t.facial.syncMorador).toHaveBeenCalledWith(1);
      expect(t.storage.deleteUrl).toHaveBeenCalledWith(FM, expect.any(Array));
      expect(t.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ modulo: 'moradores', entidade_id: 1 }));
    });

    it('morador com a conta também em outro condomínio: a foto do perfil da conta fica (e o arquivo, que ela ainda usa)', async () => {
      const t = cenario({
        moradores: [morador(1, { foto_pessoa: FM }), morador(9, { id_condominio: 2, id_user: 1001, foto_pessoa: null })],
      });
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'morador', id: 1 }, porteiro)).resolves.toMatchObject({ ok: true });
      expect(t.prisma.moradores.linhas[0].foto_pessoa).toBeNull();
      expect(t.prisma.users.linhas[0]).toMatchObject({ photo: FM, profile_image: FM });
      expect(t.storage.deleteUrl).not.toHaveBeenCalled();
    });

    it('funcionário (Prestadores_servico) usa syncPrestadorServico; visitante antigo usa syncVisitante sem a migração', async () => {
      const FS = 'https://arquivos/prestadores/s4.jpg';
      const FV = 'https://arquivos/visitantes/v5.jpg';
      const t = cenario({
        prestadores_servico: [{ id: 4, id_condominio: 1, nome: 'Edu Melo', foto_pessoa: FS, bloqueado: 0, data_hora_termino: null }],
        visitantes: [{ id: 5, id_condominio: 1, nome: 'Vera', foto_pessoa: FV, bloqueado: 0, data_hora_termino: AMANHA, data_saida: null }],
        rostos_Achados: [
          par({ tipo: 'prestador', id: 4, ref: refFoto(FS) }, { tipo: 'pessoa', id: 2, ref: refFoto(FP) }),
          par({ tipo: 'visitante', id: 5, ref: refFoto(FV) }, { tipo: 'pessoa', id: 2, ref: refFoto(FP) }, { id: 32 }),
        ],
      });
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'prestador', id: 4 }, porteiro)).resolves.toEqual({ ok: true, texto: ok('Edu Melo') });
      expect(t.facial.syncPrestadorServico).toHaveBeenCalledWith(4);
      expect(t.prisma.prestadores_servico.linhas[0].foto_pessoa).toBeNull();
      expect(t.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ modulo: 'prestadores', entidade_id: 4 }));
      await expect(t.svc.tirarFotoDoAchado(1, 32, { tipo: 'visitante', id: 5 }, porteiro)).resolves.toEqual({ ok: true, texto: ok('Vera') });
      expect(t.facial.syncVisitante).toHaveBeenCalledWith(5);
      expect(t.prisma.visitantes.linhas[0].foto_pessoa).toBeNull();
    });

    it('visitante antigo com a migração de Pessoas ligada: recusa sem mexer em nada', async () => {
      const FV = 'https://arquivos/visitantes/v5.jpg';
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      try {
        const t = cenario({
          visitantes: [{ id: 5, id_condominio: 1, nome: 'Vera', foto_pessoa: FV }],
          rostos_Achados: [par({ tipo: 'visitante', id: 5, ref: refFoto(FV) }, { tipo: 'pessoa', id: 2, ref: refFoto(FP) })],
        });
        await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'visitante', id: 5 }, porteiro)).resolves.toEqual({
          ok: false, texto: 'Não dá para tirar a foto desse cadastro por aqui; chame um atendente.',
        });
        expect(t.prisma.visitantes.linhas[0].foto_pessoa).toBe(FV);
        expect(t.facial.syncVisitante).not.toHaveBeenCalled();
        expect(t.prisma.rostos_Achados.linhas).toHaveLength(1);
      } finally {
        delete process.env['PESSOAS_MIGRATION_ENABLED'];
      }
    });

    it('revalida na hora: aviso de outro condomínio, descartado, cadastro fora do par ou foto trocada → nada muda', async () => {
      const casos: Array<[ReturnType<typeof cenario>, number, { tipo: any; id: number }, string]> = [
        [cenario(), 2, { tipo: 'pessoa', id: 2 }, RESOLVIDO],
        [cenario({}, { estado: 'descartado' }), 1, { tipo: 'pessoa', id: 2 }, RESOLVIDO],
        [cenario(), 1, { tipo: 'pessoa', id: 99 }, RESOLVIDO],
        [cenario(), 1, { tipo: 'morador', id: 2 }, RESOLVIDO],
        [cenario({ pessoas: [pessoa(2, { foto_pessoa: 'https://arquivos/visitantes/outra.jpg' })] }), 1, { tipo: 'pessoa', id: 2 }, MUDOU],
        [cenario({ pessoas: [pessoa(2, { foto_pessoa: null })] }), 1, { tipo: 'pessoa', id: 2 }, MUDOU],
      ];
      for (const [t, cond, ponta, texto] of casos) {
        const fotoAntes = t.prisma.pessoas.linhas[0].foto_pessoa;
        await expect(t.svc.tirarFotoDoAchado(cond, 31, ponta, porteiro)).resolves.toEqual({ ok: false, texto });
        expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBe(fotoAntes);
        expect(t.prisma.moradores.linhas[0].foto_pessoa).toBe(FM);
        expect(t.facial.syncPessoa).not.toHaveBeenCalled();
        expect(t.facial.syncMorador).not.toHaveBeenCalled();
        expect(t.cliente.apagarRostos).not.toHaveBeenCalled();
        expect(t.auditoria.registrar).not.toHaveBeenCalled();
      }
      await expect(cenario().svc.tirarFotoDoAchado(1, 0, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: false, texto: RESOLVIDO });
    });

    it('a foto trocou entre a leitura e a gravação (escrita condicional): não apaga a foto nova', async () => {
      const t = cenario();
      const real = t.prisma.pessoas.updateMany.getMockImplementation()!;
      t.prisma.pessoas.updateMany.mockImplementationOnce(async (a: any) => {
        t.prisma.pessoas.linhas[0].foto_pessoa = 'https://arquivos/visitantes/nova.jpg';
        return real(a);
      });
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: false, texto: MUDOU });
      expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBe('https://arquivos/visitantes/nova.jpg');
      expect(t.facial.syncPessoa).not.toHaveBeenCalled();
      // M1: a reserva do aviso é desfeita (ele volta a aparecer no painel).
      expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('aberto');
      expect(t.auditoria.registrar).not.toHaveBeenCalled();
    });

    it('M1: os dois botões do mesmo aviso ao mesmo tempo — só um tira a foto; o outro ouve "já está sendo resolvido"', async () => {
      const t = cenario();
      const [ra, rb] = await Promise.all([
        t.svc.tirarFotoDoAchado(1, 31, { tipo: 'morador', id: 1 }, porteiro),
        t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro),
      ]);
      const respostas = [ra, rb];
      expect(respostas.filter((r) => r.ok)).toHaveLength(1);
      expect(respostas.filter((r) => !r.ok).map((r) => r.texto)).toEqual(['Esse aviso já está sendo resolvido.']);
      const fotos = [t.prisma.moradores.linhas[0].foto_pessoa, t.prisma.pessoas.linhas[0].foto_pessoa];
      expect(fotos.filter((f) => f === null)).toHaveLength(1);
      expect(t.facial.syncMorador.mock.calls.length + t.facial.syncPessoa.mock.calls.length).toBe(1);
    });

    it('M1: a reserva troca aberto → resolvendo antes de tocar na foto; erro na escrita da foto devolve o aviso a aberto', async () => {
      const t = cenario();
      t.prisma.pessoas.updateMany.mockImplementationOnce(async () => {
        expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('resolvendo');
        throw new Error('banco caiu');
      });
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).rejects.toThrow('banco caiu');
      expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('aberto');
      expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBe(FP);
      expect(t.facial.syncPessoa).not.toHaveBeenCalled();
    });

    it('M2: a auditoria do cadastro sai logo depois da escrita da foto, antes da coleção, do arquivo e do sync', async () => {
      const t = cenario();
      let liberar!: () => void;
      t.facial.syncPessoa.mockImplementation(() => new Promise((res) => { liberar = () => res({ ok: true, syncState: 'revoked' }); }));
      const p = t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro);
      for (let i = 0; i < 50 && !liberar; i++) await Promise.resolve().then(() => new Promise((r) => setImmediate(r)));
      // O sync ainda não terminou (o processo poderia cair aqui) e a auditoria já está gravada.
      expect(t.auditoria.registrar).toHaveBeenCalledTimes(1);
      expect(t.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        modulo: 'visitantes', entidade_id: 2, detalhes: expect.objectContaining({ faciais: 'em_andamento' }),
      }));
      const ordemAuditoria = t.auditoria.registrar.mock.invocationCallOrder[0];
      expect(ordemAuditoria).toBeLessThan(t.cliente.apagarRostos.mock.invocationCallOrder[0]);
      expect(ordemAuditoria).toBeLessThan(t.storage.deleteUrl.mock.invocationCallOrder[0]);
      expect(ordemAuditoria).toBeLessThan(t.facial.syncPessoa.mock.invocationCallOrder[0]);
      liberar();
      await expect(p).resolves.toMatchObject({ ok: true });
    });

    it('M6: foto compartilhada com outro cadastro — a linha do outro e o arquivo ficam', async () => {
      const t = cenario({
        visitantes: [{ id: 8, id_condominio: 1, nome: 'Carla (cadastro antigo)', foto_pessoa: FP, bloqueado: 0 }],
      });
      await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toMatchObject({ ok: true });
      expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBeNull();
      expect(t.prisma.visitantes.linhas[0].foto_pessoa).toBe(FP);
      expect(t.storage.deleteUrl).not.toHaveBeenCalled();
      expect(t.facial.syncVisitante).not.toHaveBeenCalled();
    });

    it('algum facial não respondeu (remoção pendente, erro ou demora): a foto já saiu e o texto diz que o sistema termina sozinho', async () => {
      for (const sync of [
        async () => ({ ok: false, removed: false, reason: 'remocao_pendente' }),
        async () => ({ ok: false, status: 'pending', reason: 'sync_em_andamento' }),
        async () => { throw new Error('agente fora'); },
      ]) {
        const t = cenario();
        t.facial.syncPessoa.mockImplementation(sync);
        await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: true, texto: pendente('Pessoa 2') });
        expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBeNull();
        expect(t.prisma.rostos_Achados.linhas).toEqual([]);
      }
    });

    describe('N1: reserva "resolvendo" vence em RESERVA_VENCE_MS (a API caiu entre a reserva e a escrita da foto)', () => {
      const recente = () => ({ estado: 'resolvendo', atualizado_em: new Date(Date.now() - 60_000) });
      const velha = () => ({ estado: 'resolvendo', atualizado_em: new Date(Date.now() - RESERVA_VENCE_MS - 60_000) });

      it('RESERVA_VENCE_MS é de 5 min', () => {
        expect(RESERVA_VENCE_MS).toBe(5 * 60_000);
      });

      it('achadosValidos: resolvendo recente fica escondido; resolvendo velho aparece como aberto', async () => {
        await expect(cenario({}, recente()).svc.achadosValidos(1)).resolves.toEqual([]);
        await expect(cenario({}, recente()).svc.achadosValidos(1, { tipo: 'pessoa', id: 2 })).resolves.toEqual([]);
        await expect(cenario({}, velha()).svc.achadosValidos(1)).resolves.toEqual([expect.objectContaining({ id: 31, tipo: 'duplicado' })]);
        await expect(cenario({}, velha()).svc.achadosValidos(1, { tipo: 'pessoa', id: 2 })).resolves.toHaveLength(1);
      });

      it('tirarFotoDoAchado: resolvendo recente é recusado sem mexer em nada; resolvendo velho pode ser reservado e a foto sai', async () => {
        const t = cenario({}, recente());
        await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: false, texto: RESOLVIDO });
        expect(t.prisma.pessoas.linhas[0].foto_pessoa).toBe(FP);
        expect(t.facial.syncPessoa).not.toHaveBeenCalled();
        expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('resolvendo');

        const v = cenario({}, velha());
        await expect(v.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).resolves.toEqual({ ok: true, texto: ok('Pessoa 2') });
        expect(v.prisma.pessoas.linhas[0].foto_pessoa).toBeNull();
        expect(v.facial.syncPessoa).toHaveBeenCalledWith(2);
      });

      it('tirarFotoDoAchado: a reserva de um resolvendo velho renova o atualizado_em (vale de novo por 5 min)', async () => {
        const t = cenario({}, velha());
        t.prisma.pessoas.updateMany.mockImplementationOnce(async () => {
          const a = t.prisma.rostos_Achados.linhas[0];
          expect(a.estado).toBe('resolvendo');
          expect(Date.now() - a.atualizado_em.getTime()).toBeLessThan(RESERVA_VENCE_MS);
          throw new Error('banco caiu');
        });
        await expect(t.svc.tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 2 }, porteiro)).rejects.toThrow('banco caiu');
        expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('aberto');
      });

      it('descartarAchado: resolvendo recente não é descartado; resolvendo velho é', async () => {
        const t = cenario({}, recente());
        await expect(t.svc.descartarAchado(1, 31)).resolves.toEqual({ ok: false, texto: 'Esse aviso já tinha saído.' });
        expect(t.prisma.rostos_Achados.linhas[0].estado).toBe('resolvendo');
        const v = cenario({}, velha());
        await expect(v.svc.descartarAchado(1, 31)).resolves.toEqual({ ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' });
        expect(v.prisma.rostos_Achados.linhas[0].estado).toBe('descartado');
      });
    });
  });
});
