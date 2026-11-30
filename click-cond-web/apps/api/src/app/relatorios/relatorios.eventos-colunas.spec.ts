import { RelatoriosService } from './relatorios.service';
import { montarSqlEspinha } from './eventos-espinha';

/**
 * Log de Eventos pelas colunas tipadas de `Acessos_Facial` (design 30/11): o SQL REAL da espinha roda num
 * SQLite em memória (como em relatorios.eventos-paginacao.spec.ts) — prova a lógica da deduplicação e da
 * hidratação, não a sintaxe do MySQL.
 */
let DatabaseSync: any;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch {
  DatabaseSync = undefined;
}
const describeSql = DatabaseSync ? describe : describe.skip;

const AGORA = new Date('2026-11-10T15:00:00.000Z');
const txt = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
const MIN = 60_000;
const atras = (ms: number) => new Date(AGORA.getTime() - ms);

function paraSqlite(sql: { sql: string; values: unknown[] }) {
  return {
    texto: sql.sql.replace(/\(([\w.]+) ([-+]) INTERVAL (\d+) SECOND\)/g, (_m, col, sinal, n) => `datetime(${col}, '${sinal}${n} seconds')`),
    valores: sql.values.map((v) => (v instanceof Date ? txt(v) : v)),
  };
}

function criarBanco() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE pessoas (id INTEGER PRIMARY KEY, id_condominio INT, nome TEXT, doc_identificacao TEXT);
    CREATE TABLE visitas (id INTEGER PRIMARY KEY, id_pessoa INT, id_condominio INT, data_entrada TEXT, data_saida TEXT, is_prestador INT NOT NULL DEFAULT 0);
    CREATE TABLE Visitantes (id INTEGER PRIMARY KEY, id_condominio INT, nome TEXT, doc_identificacao TEXT, data_entrada TEXT, data_saida TEXT, is_prestador INT NOT NULL DEFAULT 0);
    CREATE TABLE Encomendas (id INTEGER PRIMARY KEY, id_condominio INT, descricao TEXT, destinatario_apto TEXT, recebido_de TEXT, recebido_em TEXT);
    CREATE TABLE Ocorrencias (id INTEGER PRIMARY KEY, id_condominio INT, descricao TEXT, created_at TEXT);
    CREATE TABLE audit_logs (id INTEGER PRIMARY KEY, id_condominio INT, modulo TEXT, descricao TEXT, created_at TEXT);
    CREATE TABLE Acessos_Facial (id INTEGER PRIMARY KEY, id_condominio INT, id_pessoa INT, tipo_pessoa TEXT, nome_pessoa TEXT, evento TEXT, timestamp TEXT, face_id TEXT, origem TEXT, id_visita INT, id_pessoa_ref INT, id_visitante INT);
  `);
  const t = { pessoas: [] as any[], visitas: [] as any[], visitantes: [] as any[], acessos: [] as any[], moradores: [] as any[], prestadores: [] as any[] };
  const ins = (sql: string, ...v: unknown[]) => db.prepare(sql).run(...(v as any[]));

  const banco = {
    pessoa(id: number, nome: string) {
      t.pessoas.push({ id, nome, doc_identificacao: null, foto_pessoa: 'rosto.jpg', tipo_pessoa: 'visitante' });
      ins('INSERT INTO pessoas VALUES (?,?,?,?)', id, 1, nome, null);
    },
    visita(id: number, idPessoa: number, entrada: Date, prestador = false) {
      t.visitas.push({
        id, id_pessoa: idPessoa, id_condominio: 1, is_prestador: prestador ? 1 : 0, categorias: null, data_entrada: entrada, data_saida: null,
        apartamento: { apto: '101', bloco: 'A' }, criadoPor: { name: 'Morador' }, pessoa: t.pessoas.find((p) => p.id === idPessoa),
      });
      ins('INSERT INTO visitas VALUES (?,?,?,?,?,?)', id, idPessoa, 1, txt(entrada), null, prestador ? 1 : 0);
    },
    visitante(id: number, nome: string, entrada: Date) {
      t.visitantes.push({
        id, id_condominio: 1, nome, doc_identificacao: null, is_prestador: 0, data_entrada: entrada, data_saida: null, foto_pessoa: 'v.jpg',
        apartamento: { apto: '202', bloco: 'B' }, criadoPor: { name: 'Morador' },
      });
      ins('INSERT INTO Visitantes VALUES (?,?,?,?,?,?,?)', id, 1, nome, null, txt(entrada), null, 0);
    },
    morador(id: number, bloco: string, apartamento: string) {
      t.moradores.push({ id, foto_pessoa: 'm.jpg', bloco, apartamento, user: null });
    },
    facial(a: {
      id: number; quando: Date; idPessoa?: number | null; tipo?: string; evento?: string; nome?: string; faceId?: string | null;
      origem?: string; idVisita?: number; idPessoaRef?: number; idVisitante?: number; idMorador?: number;
    }) {
      t.acessos.push({
        id: a.id, id_condominio: 1, id_pessoa: a.idPessoa ?? null, tipo_pessoa: a.tipo ?? 'visitante', nome_pessoa: a.nome ?? 'Fulano',
        evento: a.evento ?? 'entrada', timestamp: a.quando, tipo_dispositivo: 'facial', confianca: 0.9, id_device: 1, face_id: a.faceId ?? null,
        origem: a.origem ?? null, id_chamada: null, id_pedido: null, id_visita: a.idVisita ?? null, id_pessoa_ref: a.idPessoaRef ?? null,
        id_visitante: a.idVisitante ?? null, id_morador: a.idMorador ?? null, id_prestador: null,
      });
      ins('INSERT INTO Acessos_Facial VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', a.id, 1, a.idPessoa ?? null, a.tipo ?? 'visitante', a.nome ?? 'Fulano',
        a.evento ?? 'entrada', txt(a.quando), a.faceId ?? null, a.origem ?? null, a.idVisita ?? null, a.idPessoaRef ?? null, a.idVisitante ?? null);
    },
  };

  const porId = (linhas: any[]) =>
    jest.fn(async (args: any) => {
      const ids: number[] | undefined = args?.where?.id?.in;
      return ids ? linhas.filter((l) => ids.includes(l.id)) : [...linhas];
    });
  const prisma: any = {
    isConnected: true,
    $queryRaw: jest.fn(async (sql: any) => {
      const { texto, valores } = paraSqlite(sql);
      return db.prepare(texto).all(...valores) as any[];
    }),
    visitas: { findMany: porId(t.visitas) },
    pessoas: { findMany: porId(t.pessoas) },
    visitantes: { findMany: porId(t.visitantes) },
    encomendas: { findMany: jest.fn(async () => []) },
    ocorrencias: { findMany: jest.fn(async () => []) },
    auditLog: { findMany: jest.fn(async () => []) },
    acessos_Facial: { findMany: porId(t.acessos) },
    moradores: { findMany: porId(t.moradores) },
    prestadores_servico: { findMany: porId(t.prestadores) },
    facial_Devices: { findMany: jest.fn(async () => [{ id: 1, nome: 'Portão', ip: '10.0.0.9' }]) },
  };
  return { banco, prisma, svc: new RelatoriosService(prisma) };
}

describeSql('Log de Eventos — colunas tipadas de Acessos_Facial', () => {
  const flagOriginal = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    jest.useFakeTimers({
      now: AGORA,
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'performance', 'hrtime'],
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    if (flagOriginal === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = flagOriginal;
  });

  const eventos = async (b: ReturnType<typeof criarBanco>) => ((await b.svc.getEventos(1, undefined, undefined, 1, 50)) as any).items as any[];
  const ids = (items: any[]) => items.map((i) => i.id);

  it('entrada manual some quando há facial com id_visita = v.id (id_pessoa legado diferente)', async () => {
    const b = criarBanco();
    const q = atras(10 * MIN);
    b.banco.pessoa(7, 'Rodrigo');
    b.banco.visita(300, 7, q);
    // id_pessoa legado aponta para outro número; só a coluna tipada liga o facial à visita.
    b.banco.facial({ id: 1, quando: q, idPessoa: 99999, tipo: 'visitante', idVisita: 300, idPessoaRef: 7, nome: 'Rodrigo' });
    expect(ids(await eventos(b))).toEqual(['facial-access-1']);
  });

  it('entrada manual some quando há abertura origem portaria_interfone com id_visita, mesmo com face_id sem marcador', async () => {
    const b = criarBanco();
    const q = atras(10 * MIN);
    b.banco.pessoa(7, 'Rodrigo');
    b.banco.visita(300, 7, q);
    b.banco.facial({
      id: 1, quando: new Date(q.getTime() - 40_000), idPessoa: 12345, tipo: 'visitante', evento: 'acionado_auto',
      origem: 'portaria_interfone', idVisita: 300, faceId: null, nome: 'Rodrigo',
    });
    expect(ids(await eventos(b))).toEqual(['facial-access-1']);
  });

  it('linha antiga sem colunas continua deduplicando pelo id_pessoa', async () => {
    const b = criarBanco();
    const q = atras(10 * MIN);
    b.banco.pessoa(7, 'Rodrigo');
    b.banco.visita(300, 7, q);
    // entrada facial antiga: id_pessoa = Visitas.id, sem coluna nova.
    b.banco.facial({ id: 1, quando: q, idPessoa: 300, tipo: 'visitante', nome: 'Rodrigo' });
    // abertura antiga do interfone: marcador no face_id, id_pessoa = Pessoa.
    const q2 = atras(30 * MIN);
    b.banco.visita(301, 7, q2);
    b.banco.facial({ id: 2, quando: new Date(q2.getTime() - 40_000), idPessoa: 7, evento: 'acionado_auto', faceId: 'interfone:morador:64', nome: 'Rodrigo' });
    expect(ids(await eventos(b)).sort()).toEqual(['facial-access-1', 'facial-access-2']);
  });

  it('legado: entrada de Visitantes some pelo id_visitante da coluna', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const b = criarBanco();
    const q = atras(10 * MIN);
    b.banco.visitante(5, 'Maria', q);
    b.banco.facial({ id: 1, quando: q, idPessoa: 777, tipo: 'visitante', idVisitante: 5, nome: 'Maria' });
    expect(ids(await eventos(b))).toEqual(['facial-access-1']);
  });

  it('hidratação: funcionario com id_morador sai com o apto do morador', async () => {
    const b = criarBanco();
    b.banco.morador(40, 'C', '33');
    b.banco.facial({ id: 1, quando: atras(5 * MIN), idPessoa: 9, tipo: 'funcionario', idMorador: 40, nome: 'Moradora' });
    const items = await eventos(b);
    expect(items[0].detalhes.blocoApto).toContain('33');
    expect(items[0].detalhes.fotoPessoa).toBe('m.jpg');
  });

  it('hidratação: visitante pela coluna id_visita traz o apto da visita', async () => {
    const b = criarBanco();
    b.banco.pessoa(7, 'Rodrigo');
    b.banco.visita(300, 7, atras(60 * MIN));
    b.banco.facial({ id: 1, quando: atras(5 * MIN), idPessoa: 424242, tipo: 'visitante', idVisita: 300, nome: 'Rodrigo' });
    const items = await eventos(b);
    expect(items.find((i) => i.id === 'facial-access-1').detalhes.blocoApto).toContain('101');
  });

  it('SQL da espinha usa as colunas tipadas', () => {
    const sql = montarSqlEspinha({ idCondominio: 1, inicio: null, fimExclusivo: null, migrado: true, limit: 10, offset: 0 }).sql;
    expect(sql).toContain('af.id_visita = v.id');
    expect(sql).toContain('af.origem IN');
  });
});
