import * as fs from 'fs';
import * as path from 'path';

/** Raiz do repo click-cond-web (a partir de apps/api/src/app/diagnostico). */
const RAIZ = path.resolve(__dirname, '../../../../..');
const SCHEMA = fs.readFileSync(path.join(RAIZ, 'prisma/schema.prisma'), 'utf8');
const SQL = fs.readFileSync(path.join(RAIZ, 'prisma/sql/2026-12-17-fotos-ia-entrega-a.sql'), 'utf8');

/** Bloco `model <nome> { ... }` do schema.prisma. */
function bloco_model(nome: string): string {
  const m = SCHEMA.match(new RegExp(`model ${nome} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${nome} não encontrado no schema.prisma`);
  return m[1];
}

/** Linha de campo do model: `  nome   Tipo ...` (o nome é a primeira palavra). */
function campo_model(bloco: string, nome: string): string {
  const linha = bloco.split('\n').find((l) => new RegExp(`^\\s+${nome}\\s+\\S`).test(l));
  if (!linha) throw new Error(`campo ${nome} ausente no model`);
  return linha.trim().replace(/\s+/g, ' ');
}

describe('Entrega A das fotos (schema.prisma e SQL)', () => {
  it.each(['rosto_esq', 'rosto_topo', 'rosto_larg', 'rosto_alt', 'brilho'])('fotos_avaliacao.%s FLOAT NULL no SQL e Float? no model', (c) => {
    expect(SQL).toMatch(new RegExp(`ADD COLUMN \`${c}\` FLOAT NULL`));
    expect(campo_model(bloco_model('Fotos_Avaliacao'), c)).toBe(`${c} Float? @db.Float`);
  });

  it.each(['caixa_lida', 'recortar'])('fotos_avaliacao.%s TINYINT NOT NULL DEFAULT 0', (c) => {
    expect(SQL).toMatch(new RegExp(`ADD COLUMN \`${c}\` TINYINT NOT NULL DEFAULT 0`));
    expect(campo_model(bloco_model('Fotos_Avaliacao'), c)).toBe(`${c} Int @default(0) @db.TinyInt`);
  });

  it('moradores.foto_sem_prova_vida CHAR(64) NULL', () => {
    expect(SQL).toMatch(/ADD COLUMN `foto_sem_prova_vida` CHAR\(64\) NULL/);
    // No RDS (Linux) o nome da tabela diferencia maiúsculas: o model Moradores não tem @@map.
    expect(SQL).toContain("TABLE_NAME = 'Moradores' AND COLUMN_NAME = 'foto_sem_prova_vida'");
    expect(SQL).toContain('ALTER TABLE `Moradores` ADD COLUMN `foto_sem_prova_vida`');
    expect(SQL).not.toMatch(/TABLE_NAME = 'moradores'|ALTER TABLE `moradores`/);
    expect(campo_model(bloco_model('Moradores'), 'foto_sem_prova_vida')).toBe('foto_sem_prova_vida String? @db.Char(64)');
  });

  it('idempotente e sem apagar nada', () => {
    expect((SQL.match(/ADD COLUMN/g) ?? []).length).toBe(8);
    expect((SQL.match(/PREPARE stmt FROM @sql/g) ?? []).length).toBe(8); // cada ADD dentro do IF do information_schema
    expect(SQL).toContain('SET SESSION lock_wait_timeout = 10;');
    expect(SQL).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
  });
});
