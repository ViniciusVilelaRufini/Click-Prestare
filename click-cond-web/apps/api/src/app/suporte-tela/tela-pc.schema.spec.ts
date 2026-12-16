import * as fs from 'fs';
import * as path from 'path';

/** Raiz do repo click-cond-web (a partir de apps/api/src/app/suporte-tela). */
const RAIZ = path.resolve(__dirname, '../../../../..');
const ARQ_SQL = path.join(RAIZ, 'prisma/sql/2026-12-16-tela-pc-liberada.sql');

function ler(p: string): string {
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

/** Bloco `model <nome> { ... }` do schema.prisma. */
function blocoModel(schema: string, nome: string): string {
  const m = schema.match(new RegExp(`model ${nome} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${nome} não encontrado no schema.prisma`);
  return m[1];
}

/** SQL sem os comentários de linha (`-- ...`). */
function semComentarios(sql: string): string {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
}

describe('Condominios.tela_pc_liberada (schema.prisma e SQL)', () => {
  const schema = ler(path.join(RAIZ, 'prisma/schema.prisma'));
  const sql = ler(ARQ_SQL);
  const codigo = semComentarios(sql);

  it('o SQL existe, com cabeçalho e "APLICAR ANTES DO DEPLOY"', () => {
    expect(sql).not.toBe('');
    expect(sql).toMatch(/^-- /);
    expect(sql).toMatch(/APLICAR ANTES DO DEPLOY/);
    expect(codigo).toMatch(/SET SESSION lock_wait_timeout = 10;/);
  });

  it('ADD COLUMN TINYINT NOT NULL DEFAULT 0, conferido no information_schema (idempotente, PREPARE)', () => {
    expect(codigo).toMatch(
      /ALTER TABLE `Condominios` ADD COLUMN `tela_pc_liberada` TINYINT NOT NULL DEFAULT 0/,
    );
    expect(codigo).toMatch(/information_schema\.COLUMNS[\s\S]*TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'tela_pc_liberada'/);
    expect(codigo).toMatch(/SET @sql = IF\(/);
    expect(codigo).toMatch(/PREPARE stmt FROM @sql;/);
    expect(codigo).toMatch(/EXECUTE stmt;/);
    expect(codigo).toMatch(/DEALLOCATE PREPARE stmt;/);
  });

  it('termina com o SELECT de conferência da coluna', () => {
    const ultimo = codigo.trim().split(';').filter((s) => s.trim()).at(-1) ?? '';
    expect(ultimo).toMatch(/SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema\.COLUMNS/);
    expect(ultimo).toMatch(/COLUMN_NAME = 'tela_pc_liberada'/);
  });

  it('não liga nenhum condomínio nem apaga nada (sem UPDATE, DELETE, DROP)', () => {
    expect(codigo).not.toMatch(/\bUPDATE\b/i);
    expect(codigo).not.toMatch(/\bDELETE\b/i);
    expect(codigo).not.toMatch(/\bDROP\b/i);
    expect(codigo).not.toMatch(/\bTRUNCATE\b/i);
  });

  it('schema.prisma: Condominios.tela_pc_liberada Int @default(0) @db.TinyInt, ao lado de tela_acesso_direto', () => {
    const bloco = blocoModel(schema, 'Condominios');
    const linhas = bloco.split('\n').map((l) => l.trim().replace(/\s+/g, ' '));
    const i = linhas.findIndex((l) => l.startsWith('tela_pc_liberada '));
    expect(linhas[i]).toBe('tela_pc_liberada Int @default(0) @db.TinyInt');
    expect(linhas.findIndex((l) => l.startsWith('tela_acesso_direto '))).toBeGreaterThanOrEqual(i - 4);
    expect(linhas[i - 1]).toMatch(/^\/\/\//);
  });
});
