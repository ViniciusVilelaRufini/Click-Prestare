import * as fs from 'fs';
import * as path from 'path';

/** Raiz do repo click-cond-web (a partir de apps/api/src/app/diagnostico). */
const RAIZ = path.resolve(__dirname, '../../../../..');
const SCHEMA = fs.readFileSync(path.join(RAIZ, 'prisma/schema.prisma'), 'utf8');
const SQL = fs.readFileSync(
  path.join(RAIZ, 'prisma/sql/2026-12-16-diagnostico.sql'),
  'utf8',
);

/** Bloco `model <nome> { ... }` do schema.prisma. */
function bloco_model(nome: string): string {
  const m = SCHEMA.match(new RegExp(`model ${nome} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${nome} não encontrado no schema.prisma`);
  return m[1];
}

/** Bloco `CREATE TABLE IF NOT EXISTS \`<tabela>\` ( ... ) ENGINE=...` do SQL. */
function bloco_create(tabela: string): string {
  const m = SQL.match(
    new RegExp(
      `CREATE TABLE IF NOT EXISTS \`${tabela}\` \\(([\\s\\S]*?)\\)\\s*ENGINE`,
    ),
  );
  if (!m) throw new Error(`CREATE TABLE IF NOT EXISTS ${tabela} não encontrado`);
  return m[1];
}

/** Linha de campo do model: `  nome   Tipo ...` (o nome é a primeira palavra). */
function campo_model(bloco: string, nome: string): string {
  const linha = bloco
    .split('\n')
    .find((l) => new RegExp(`^\\s+${nome}\\s+\\S`).test(l));
  if (!linha) throw new Error(`campo ${nome} ausente no model`);
  return linha.trim().replace(/\s+/g, ' ');
}

/** Linha de coluna do CREATE TABLE: `  \`nome\`  TIPO ...`. */
function coluna_sql(bloco: string, nome: string): string {
  const linha = bloco
    .split('\n')
    .find((l) => new RegExp(`^\\s+\`${nome}\`\\s+\\S`).test(l));
  if (!linha) throw new Error(`coluna ${nome} ausente no CREATE TABLE`);
  return linha.trim().replace(/\s+/g, ' ');
}

describe('Tabelas do diagnóstico (schema.prisma e SQL)', () => {
  describe('diagnostico_execucoes', () => {
    const colunas: Array<[string, string, string]> = [
      // [nome, tipo SQL esperado, tipo Prisma esperado (linha do model)]
      ['id', 'VARCHAR(32) NOT NULL', 'String @id @db.VarChar(32)'],
      ['id_condominio', 'INT NOT NULL', 'Int'],
      ['ficha', 'VARCHAR(24) NOT NULL', 'String @db.VarChar(24)'],
      ['alvo_tipo', 'VARCHAR(24) NOT NULL', 'String @db.VarChar(24)'],
      ['alvo_id', 'INT NULL', 'Int?'],
      ['alvo_rotulo', 'VARCHAR(160) NOT NULL', 'String @db.VarChar(160)'],
      ['solicitante_tipo', 'VARCHAR(16) NOT NULL', 'String @db.VarChar(16)'],
      ['solicitante_id', 'INT NULL', 'Int?'],
      ['id_conversa', 'INT NULL', 'Int?'],
      ['verificacoes', 'TEXT NOT NULL', 'String @db.Text'],
      ['achados', 'TEXT NOT NULL', 'String @db.Text'],
      ['correcoes', 'TEXT NOT NULL', 'String @db.Text'],
      ['resolveu', 'TINYINT NULL', 'Int? @db.TinyInt'],
      ['duracao_ms', 'INT NOT NULL', 'Int'],
      [
        'criada_em',
        'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)',
        'DateTime @default(now()) @db.DateTime(3)',
      ],
    ];

    it('o model tem @@map("diagnostico_execucoes") e todas as colunas com o tipo certo', () => {
      const bloco = bloco_model('Diagnostico_Execucoes');
      expect(bloco).toContain('@@map("diagnostico_execucoes")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(bloco, nome)).toContain(tipoPrisma);
      }
    });

    it('o model tem os índices (id_condominio, criada_em) e (alvo_tipo, alvo_id)', () => {
      const bloco = bloco_model('Diagnostico_Execucoes');
      expect(bloco).toMatch(
        /@@index\(\[id_condominio, criada_em\][^\n]*\)/,
      );
      expect(bloco).toMatch(/@@index\(\[alvo_tipo, alvo_id\][^\n]*\)/);
    });

    it('o SQL cria a tabela com IF NOT EXISTS, todas as colunas e os índices', () => {
      expect(SQL).toContain('CREATE TABLE IF NOT EXISTS `diagnostico_execucoes`');
      const bloco = bloco_create('diagnostico_execucoes');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(bloco, nome)).toContain(tipoSql);
      }
      expect(bloco).toMatch(/PRIMARY KEY \(`id`\)/);
      expect(bloco).toMatch(/KEY `\w+` \(`id_condominio`, `criada_em`\)/);
      expect(bloco).toMatch(/KEY `\w+` \(`alvo_tipo`, `alvo_id`\)/);
    });
  });

  describe('fotos_avaliacao', () => {
    const colunas: Array<[string, string, string]> = [
      ['hash', 'CHAR(64) NOT NULL', 'String @id @db.Char(64)'],
      ['ok', 'TINYINT NOT NULL', 'Int @db.TinyInt'],
      ['motivo', 'VARCHAR(20) NULL', 'String? @db.VarChar(20)'],
      ['avaliada_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
    ];

    it('o model tem @@map("fotos_avaliacao") e as colunas com o tipo certo', () => {
      const bloco = bloco_model('Fotos_Avaliacao');
      expect(bloco).toContain('@@map("fotos_avaliacao")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(bloco, nome)).toContain(tipoPrisma);
      }
    });

    it('o SQL cria a tabela com IF NOT EXISTS, hash como PK e as colunas certas', () => {
      expect(SQL).toContain('CREATE TABLE IF NOT EXISTS `fotos_avaliacao`');
      const bloco = bloco_create('fotos_avaliacao');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(bloco, nome)).toContain(tipoSql);
      }
      expect(bloco).toMatch(/PRIMARY KEY \(`hash`\)/);
    });
  });
});
