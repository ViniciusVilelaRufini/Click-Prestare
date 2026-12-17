import * as fs from 'fs';
import * as path from 'path';

/** Raiz do repo click-cond-web (a partir de apps/api/src/app/diagnostico/rostos). */
const RAIZ = path.resolve(__dirname, '../../../../../..');
const SCHEMA = fs.readFileSync(path.join(RAIZ, 'prisma/schema.prisma'), 'utf8');
const ARQ_SQL = path.join(RAIZ, 'prisma/sql/2026-12-17-rostos-colecao.sql');
const ARQ_VERIF = path.join(RAIZ, 'prisma/sql/2026-12-17-rostos-colecao-verificacao.sql');
const lerSql = (): string => fs.readFileSync(ARQ_SQL, 'utf8');

/** Bloco `model <nome> { ... }` do schema.prisma. */
function bloco_model(nome: string): string {
  const m = SCHEMA.match(new RegExp(`model ${nome} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${nome} não encontrado no schema.prisma`);
  return m[1];
}

/** Bloco `CREATE TABLE IF NOT EXISTS \`<tabela>\` ( ... ) ENGINE=...` do SQL. */
function bloco_create(tabela: string): string {
  const m = lerSql().match(
    new RegExp(`CREATE TABLE IF NOT EXISTS \`${tabela}\` \\(([\\s\\S]*?)\\)\\s*ENGINE`),
  );
  if (!m) throw new Error(`CREATE TABLE IF NOT EXISTS ${tabela} não encontrado`);
  return m[1];
}

function campo_model(bloco: string, nome: string): string {
  const linha = bloco.split('\n').find((l) => new RegExp(`^\\s+${nome}\\s+\\S`).test(l));
  if (!linha) throw new Error(`campo ${nome} ausente no model`);
  return linha.trim().replace(/\s+/g, ' ');
}

function coluna_sql(bloco: string, nome: string): string {
  const linha = bloco.split('\n').find((l) => new RegExp(`^\\s+\`${nome}\`\\s+\\S`).test(l));
  if (!linha) throw new Error(`coluna ${nome} ausente no CREATE TABLE`);
  return linha.trim().replace(/\s+/g, ' ');
}

const PROIBIDOS = ['nome', 'email', 'telefone', 'foto', 'cpf', 'documento', 'imagem'];

describe('Tabelas da coleção de rostos (Entrega C)', () => {
  describe('rostos_colecao', () => {
    const colunas: Array<[string, string, string]> = [
      ['id', 'INT NOT NULL AUTO_INCREMENT', 'Int @id @default(autoincrement())'],
      ['id_condominio', 'INT NOT NULL', 'Int'],
      ['pessoa_tipo', 'VARCHAR(12) NOT NULL', 'String @db.VarChar(12)'],
      ['pessoa_id', 'INT NOT NULL', 'Int'],
      ['face_id', 'CHAR(36) NOT NULL', 'String @unique(map: "uq_rostocol_face") @db.Char(36)'],
      ['ref', 'CHAR(64) NOT NULL', 'String @db.Char(64)'],
      ['indexado_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
      ['apagar', 'TINYINT NOT NULL DEFAULT 0', 'Int @default(0) @db.TinyInt'],
      ['comparado_pedido_id', 'INT NULL', 'Int?'],
    ];

    it('rostos_colecao: colunas, face_id único e FK em cascata no SQL e no schema', () => {
      const model = bloco_model('Rostos_Colecao');
      expect(model).toContain('@@map("rostos_colecao")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(model, nome)).toContain(tipoPrisma);
      }
      expect(model).toMatch(/@@index\(\[pessoa_tipo, pessoa_id\], map: "idx_rostocol_pessoa"\)/);
      expect(model).toMatch(/@@index\(\[id_condominio, apagar\], map: "idx_rostocol_cond"\)/);
      expect(model).toMatch(/onDelete: Cascade, map: "fk_rostocol_cond"/);
      for (const p of PROIBIDOS) expect(model).not.toMatch(new RegExp(`^\\s+${p}\\s`, 'm'));

      const sql = bloco_create('rostos_colecao');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(sql, nome)).toContain(tipoSql);
      }
      expect(sql).toMatch(/PRIMARY KEY \(`id`\)/);
      expect(sql).toMatch(/UNIQUE KEY `uq_rostocol_face` \(`face_id`\)/);
      expect(sql).toMatch(/KEY `idx_rostocol_pessoa` \(`pessoa_tipo`, `pessoa_id`\)/);
      expect(sql).toMatch(/KEY `idx_rostocol_cond` \(`id_condominio`, `apagar`\)/);
      expect(sql).toMatch(
        /CONSTRAINT `fk_rostocol_cond` FOREIGN KEY \(`id_condominio`\) REFERENCES `Condominios` \(`id`\) ON DELETE CASCADE/,
      );
    });
  });

  describe('rostos_achados', () => {
    const colunas: Array<[string, string, string]> = [
      ['id', 'INT NOT NULL AUTO_INCREMENT', 'Int @id @default(autoincrement())'],
      ['id_condominio', 'INT NOT NULL', 'Int'],
      ['tipo', 'VARCHAR(10) NOT NULL', 'String @db.VarChar(10)'],
      ['par', 'VARCHAR(64) NOT NULL', 'String @db.VarChar(64)'],
      ['a_tipo', 'VARCHAR(12) NOT NULL', 'String @db.VarChar(12)'],
      ['a_id', 'INT NOT NULL', 'Int'],
      ['b_tipo', 'VARCHAR(12) NOT NULL', 'String @db.VarChar(12)'],
      ['b_id', 'INT NOT NULL', 'Int'],
      ['semelhanca', 'DECIMAL(5,2) NOT NULL', 'Decimal @db.Decimal(5, 2)'],
      ['ref_a', 'CHAR(64) NOT NULL', 'String @db.Char(64)'],
      ['ref_b', 'CHAR(64) NULL', 'String? @db.Char(64)'],
      ['estado', "VARCHAR(10) NOT NULL DEFAULT 'aberto'", 'String @default("aberto") @db.VarChar(10)'],
      ['criado_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
      ['atualizado_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
      ['descartado_em', 'DATETIME(3) NULL', 'DateTime? @db.DateTime(3)'],
    ];

    it('rostos_achados: unique (id_condominio, tipo, par) e estado com padrão aberto', () => {
      const model = bloco_model('Rostos_Achados');
      expect(model).toContain('@@map("rostos_achados")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(model, nome)).toContain(tipoPrisma);
      }
      expect(model).toMatch(/@@unique\(\[id_condominio, tipo, par\], map: "uq_rostoach_par"\)/);
      expect(model).toMatch(/@@index\(\[id_condominio, estado\], map: "idx_rostoach_cond"\)/);
      expect(model).toMatch(/onDelete: Cascade, map: "fk_rostoach_cond"/);
      for (const p of PROIBIDOS) expect(model).not.toMatch(new RegExp(`^\\s+${p}\\s`, 'm'));

      const sql = bloco_create('rostos_achados');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(sql, nome)).toContain(tipoSql);
      }
      expect(sql).toMatch(/PRIMARY KEY \(`id`\)/);
      expect(sql).toMatch(/UNIQUE KEY `uq_rostoach_par` \(`id_condominio`, `tipo`, `par`\)/);
      expect(sql).toMatch(/KEY `idx_rostoach_cond` \(`id_condominio`, `estado`\)/);
      expect(sql).toMatch(
        /CONSTRAINT `fk_rostoach_cond` FOREIGN KEY \(`id_condominio`\) REFERENCES `Condominios` \(`id`\) ON DELETE CASCADE/,
      );
    });
  });

  it('SQL idempotente: só CREATE TABLE IF NOT EXISTS, sem DROP/ALTER destrutivo, com lock_wait_timeout', () => {
    const sql = lerSql();
    expect(sql).toContain('APLICAR ANTES DO DEPLOY');
    expect(sql).toMatch(/SET SESSION lock_wait_timeout = 10;/);
    expect(sql).toMatch(/COLLATE=utf8mb4_unicode_ci/);
    const semComentario = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    const creates = semComentario.match(/CREATE TABLE[^\n]*/g) ?? [];
    expect(creates.length).toBe(2);
    for (const c of creates) expect(c).toContain('CREATE TABLE IF NOT EXISTS');
    expect(semComentario).not.toMatch(/\bALTER\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|INDEX|DATABASE)\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);

    const verif = fs.readFileSync(ARQ_VERIF, 'utf8');
    expect(verif).toContain('SHOW CREATE TABLE `rostos_colecao`');
    expect(verif).toContain('SHOW CREATE TABLE `rostos_achados`');
    expect(verif).toMatch(/SELECT COUNT\(\*\)[^;]*FROM `rostos_colecao`/);
    expect(verif).toMatch(/SELECT COUNT\(\*\)[^;]*FROM `rostos_achados`/);
    // Só leitura (o CREATE de "SHOW CREATE TABLE" não conta).
    expect(verif.replace(/SHOW CREATE TABLE/g, '')).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE)\b/i,
    );
  });

  it('Condominios tem as listas rostosColecao e rostosAchados', () => {
    const bloco = bloco_model('Condominios');
    expect(bloco).toMatch(/rostosColecao\s+Rostos_Colecao\[\]/);
    expect(bloco).toMatch(/rostosAchados\s+Rostos_Achados\[\]/);
  });
});
