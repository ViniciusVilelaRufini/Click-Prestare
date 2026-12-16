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

describe('Tabela diagnostico_envios (entrega 3)', () => {
  const ARQ = path.join(RAIZ, 'prisma/sql/2026-12-16-diagnostico-envios.sql');
  const lerSql = (): string => fs.readFileSync(ARQ, 'utf8');

  function create_envios(): string {
    const m = lerSql().match(
      /CREATE TABLE IF NOT EXISTS `diagnostico_envios` \(([\s\S]*?)\)\s*ENGINE/,
    );
    if (!m) throw new Error('CREATE TABLE IF NOT EXISTS diagnostico_envios não encontrado');
    return m[1];
  }

  const colunas: Array<[string, string, string]> = [
    ['id', 'INT NOT NULL AUTO_INCREMENT', 'Int @id @default(autoincrement())'],
    ['id_condominio', 'INT NOT NULL', 'Int'],
    ['tipo', 'VARCHAR(20) NOT NULL', 'String @db.VarChar(20)'],
    ['alvo_tipo', 'VARCHAR(16) NOT NULL', 'String @db.VarChar(16)'],
    ['alvo_id', 'INT NOT NULL', 'Int'],
    ['id_user', 'INT NULL', 'Int?'],
    ['ref', 'CHAR(64) NULL', 'String? @db.Char(64)'],
    ['motivo', 'VARCHAR(20) NULL', 'String? @db.VarChar(20)'],
    ['resultado', 'VARCHAR(12) NOT NULL', 'String @db.VarChar(12)'],
    ['pedido_por_tipo', 'VARCHAR(16) NOT NULL', 'String @db.VarChar(16)'],
    ['pedido_por_id', 'INT NULL', 'Int?'],
    [
      'criado_em',
      'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)',
      'DateTime @default(now()) @db.DateTime(3)',
    ],
  ];

  it('o model tem @@map("diagnostico_envios"), as colunas, os índices e a FK em cascata', () => {
    const bloco = bloco_model('Diagnostico_Envios');
    expect(bloco).toContain('@@map("diagnostico_envios")');
    for (const [nome, , tipoPrisma] of colunas) {
      expect(campo_model(bloco, nome)).toContain(tipoPrisma);
    }
    expect(bloco).toMatch(
      /@@index\(\[alvo_tipo, alvo_id, tipo, criado_em\], map: "idx_diagenv_alvo"\)/,
    );
    expect(bloco).toMatch(
      /@@index\(\[id_condominio, tipo, criado_em\], map: "idx_diagenv_cond"\)/,
    );
    expect(bloco).toMatch(/onDelete: Cascade, map: "fk_diagenv_cond"/);
    // Sem dado pessoal na tabela.
    for (const proibido of ['nome', 'email', 'telefone', 'foto', 'cpf']) {
      expect(bloco).not.toMatch(new RegExp(`^\\s+${proibido}\\s`, 'm'));
    }
    expect(SCHEMA).toMatch(/diagnosticoEnvios\s+Diagnostico_Envios\[\]/);
  });

  it('o SQL cria a tabela com IF NOT EXISTS, as colunas, os dois índices e a FK', () => {
    const sql = lerSql();
    expect(sql).toMatch(/SET SESSION lock_wait_timeout = \d+;/);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS `diagnostico_envios`');
    expect(sql).toMatch(/COLLATE=utf8mb4_unicode_ci/);
    const bloco = create_envios();
    for (const [nome, tipoSql] of colunas) {
      expect(coluna_sql(bloco, nome)).toContain(tipoSql);
    }
    expect(bloco).toMatch(/PRIMARY KEY \(`id`\)/);
    expect(bloco).toMatch(
      /KEY `idx_diagenv_alvo` \(`alvo_tipo`, `alvo_id`, `tipo`, `criado_em`\)/,
    );
    expect(bloco).toMatch(
      /KEY `idx_diagenv_cond` \(`id_condominio`, `tipo`, `criado_em`\)/,
    );
    expect(bloco).toMatch(
      /CONSTRAINT `fk_diagenv_cond` FOREIGN KEY \(`id_condominio`\) REFERENCES `Condominios` \(`id`\) ON DELETE CASCADE/,
    );
  });
});

describe('Painel de saúde e placar (entregas 4 e 5)', () => {
  const ARQ = path.join(RAIZ, 'prisma/sql/2026-12-16-diagnostico-saude-placar.sql');
  const lerSql = (): string => fs.readFileSync(ARQ, 'utf8');

  function create(sql: string, tabela: string): string {
    const m = sql.match(
      new RegExp(`CREATE TABLE IF NOT EXISTS \`${tabela}\` \\(([\\s\\S]*?)\\)\\s*ENGINE`),
    );
    if (!m) throw new Error(`CREATE TABLE IF NOT EXISTS ${tabela} não encontrado`);
    return m[1];
  }

  describe('saude_fotos', () => {
    const colunas: Array<[string, string, string]> = [
      ['id', 'INT NOT NULL AUTO_INCREMENT', 'Int @id @default(autoincrement())'],
      ['id_condominio', 'INT NOT NULL', 'Int'],
      ['pessoa_tipo', 'VARCHAR(12) NOT NULL', 'String @db.VarChar(12)'],
      ['pessoa_id', 'INT NOT NULL', 'Int'],
      ['ref', 'CHAR(64) NOT NULL', 'String @db.Char(64)'],
      ['hash', 'CHAR(64) NULL', 'String? @db.Char(64)'],
      ['estado', 'VARCHAR(8) NOT NULL', 'String @db.VarChar(8)'],
      ['motivo', 'VARCHAR(20) NULL', 'String? @db.VarChar(20)'],
      ['avaliada_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
    ];

    it('o model tem @@map("saude_fotos"), as colunas, o único por pessoa e a FK em cascata', () => {
      const bloco = bloco_model('Saude_Fotos');
      expect(bloco).toContain('@@map("saude_fotos")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(bloco, nome)).toContain(tipoPrisma);
      }
      expect(bloco).toMatch(/@@unique\(\[pessoa_tipo, pessoa_id\], map: "uq_saudefoto_pessoa"\)/);
      expect(bloco).toMatch(/@@index\(\[id_condominio, estado\], map: "idx_saudefoto_cond"\)/);
      expect(bloco).toMatch(/onDelete: Cascade, map: "fk_saudefoto_cond"/);
      for (const proibido of ['nome', 'email', 'telefone', 'foto', 'cpf']) {
        expect(bloco).not.toMatch(new RegExp(`^\\s+${proibido}\\s`, 'm'));
      }
      expect(SCHEMA).toMatch(/saudeFotos\s+Saude_Fotos\[\]/);
    });

    it('o SQL cria a tabela com IF NOT EXISTS, as colunas, o UNIQUE e a FK', () => {
      const bloco = create(lerSql(), 'saude_fotos');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(bloco, nome)).toContain(tipoSql);
      }
      expect(bloco).toMatch(/PRIMARY KEY \(`id`\)/);
      expect(bloco).toMatch(/UNIQUE KEY `uq_saudefoto_pessoa` \(`pessoa_tipo`, `pessoa_id`\)/);
      expect(bloco).toMatch(/KEY `idx_saudefoto_cond` \(`id_condominio`, `estado`\)/);
      expect(bloco).toMatch(
        /CONSTRAINT `fk_saudefoto_cond` FOREIGN KEY \(`id_condominio`\) REFERENCES `Condominios` \(`id`\) ON DELETE CASCADE/,
      );
    });
  });

  describe('saude_varreduras', () => {
    const colunas: Array<[string, string, string]> = [
      ['id', 'INT NOT NULL AUTO_INCREMENT', 'Int @id @default(autoincrement())'],
      ['id_condominio', 'INT NOT NULL', 'Int'],
      ['iniciada_em', 'DATETIME(3) NOT NULL', 'DateTime @db.DateTime(3)'],
      ['terminada_em', 'DATETIME(3) NULL', 'DateTime? @db.DateTime(3)'],
      ['candidatas', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['sem_base', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['iguais', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['avaliadas', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['do_cache', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['ruins', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['nao_verificadas', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['voltas', 'INT NOT NULL DEFAULT 0', 'Int @default(0)'],
      ['parou', 'VARCHAR(16) NULL', 'String? @db.VarChar(16)'],
      ['erro', 'VARCHAR(255) NULL', 'String? @db.VarChar(255)'],
    ];

    it('o model tem @@map("saude_varreduras"), as colunas, o índice e a FK em cascata', () => {
      const bloco = bloco_model('Saude_Varreduras');
      expect(bloco).toContain('@@map("saude_varreduras")');
      for (const [nome, , tipoPrisma] of colunas) {
        expect(campo_model(bloco, nome)).toContain(tipoPrisma);
      }
      expect(bloco).toMatch(/@@index\(\[id_condominio, iniciada_em\], map: "idx_saudevar_cond"\)/);
      expect(bloco).toMatch(/onDelete: Cascade, map: "fk_saudevar_cond"/);
      expect(SCHEMA).toMatch(/saudeVarreduras\s+Saude_Varreduras\[\]/);
    });

    it('o SQL cria a tabela com IF NOT EXISTS, as colunas e a FK', () => {
      const bloco = create(lerSql(), 'saude_varreduras');
      for (const [nome, tipoSql] of colunas) {
        expect(coluna_sql(bloco, nome)).toContain(tipoSql);
      }
      expect(bloco).toMatch(/PRIMARY KEY \(`id`\)/);
      expect(bloco).toMatch(/KEY `idx_saudevar_cond` \(`id_condominio`, `iniciada_em`\)/);
      expect(bloco).toMatch(
        /CONSTRAINT `fk_saudevar_cond` FOREIGN KEY \(`id_condominio`\) REFERENCES `Condominios` \(`id`\) ON DELETE CASCADE/,
      );
    });
  });

  describe('diagnostico_execucoes: colunas novas', () => {
    const novas: Array<[string, string, string]> = [
      ['origem', 'VARCHAR(12) NULL', 'String? @db.VarChar(12)'],
      ['id_ocorrencia', 'INT NULL', 'Int?'],
      ['problemas', 'VARCHAR(500) NULL', 'String? @db.VarChar(500)'],
      ['voltou_em', 'DATETIME(3) NULL', 'DateTime? @db.DateTime(3)'],
      ['voltou_execucao', 'VARCHAR(32) NULL', 'String? @db.VarChar(32)'],
    ];

    it('o model tem os 5 campos novos e os 2 índices novos', () => {
      const bloco = bloco_model('Diagnostico_Execucoes');
      for (const [nome, , tipoPrisma] of novas) {
        expect(campo_model(bloco, nome)).toContain(tipoPrisma);
      }
      expect(bloco).toMatch(
        /@@index\(\[id_condominio, ficha, alvo_tipo, alvo_id, criada_em\], map: "idx_diagexec_alvo_ficha"\)/,
      );
      expect(bloco).toMatch(/@@index\(\[id_ocorrencia\], map: "idx_diagexec_ocorrencia"\)/);
    });

    it('o SQL adiciona cada coluna e índice só se não existir (information_schema)', () => {
      const sql = lerSql();
      for (const [nome, tipoSql] of novas) {
        expect(sql).toContain(
          `TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = '${nome}') = 0`,
        );
        expect(sql).toContain(
          `'ALTER TABLE \`diagnostico_execucoes\` ADD COLUMN \`${nome}\` ${tipoSql}'`,
        );
      }
      expect(sql).toContain(
        "TABLE_NAME = 'diagnostico_execucoes' AND INDEX_NAME = 'idx_diagexec_alvo_ficha') = 0",
      );
      expect(sql).toContain(
        "'ALTER TABLE `diagnostico_execucoes` ADD INDEX `idx_diagexec_alvo_ficha` (`id_condominio`, `ficha`, `alvo_tipo`, `alvo_id`, `criada_em`)'",
      );
      expect(sql).toContain(
        "TABLE_NAME = 'diagnostico_execucoes' AND INDEX_NAME = 'idx_diagexec_ocorrencia') = 0",
      );
      expect(sql).toContain(
        "'ALTER TABLE `diagnostico_execucoes` ADD INDEX `idx_diagexec_ocorrencia` (`id_ocorrencia`)'",
      );
    });
  });

  describe('Condominios.saude_varredura (interruptor do síndico)', () => {
    it('o model tem saude_varredura Int @default(1) @db.TinyInt', () => {
      const bloco = bloco_model('Condominios');
      expect(campo_model(bloco, 'saude_varredura')).toContain('Int @default(1) @db.TinyInt');
    });

    it('o SQL adiciona a coluna com DEFAULT 1, só se não existir', () => {
      const sql = lerSql();
      expect(sql).toContain(
        "TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'saude_varredura') = 0",
      );
      expect(sql).toContain(
        "'ALTER TABLE `Condominios` ADD COLUMN `saude_varredura` TINYINT NOT NULL DEFAULT 1'",
      );
    });
  });

  it('o SQL é idempotente: todo CREATE tem IF NOT EXISTS e todo ALTER está dentro de um IF(information_schema)', () => {
    const sql = lerSql();
    expect(sql).toMatch(/SET SESSION lock_wait_timeout = \d+;/);
    // Sem comentários, para não contar texto explicativo.
    const semComentario = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    const creates = semComentario.match(/CREATE TABLE[^\n]*/g) ?? [];
    expect(creates.length).toBe(2);
    for (const c of creates) expect(c).toContain('CREATE TABLE IF NOT EXISTS');
    // Nenhum ALTER solto: todo ALTER aparece entre aspas simples (dentro do SET @sql = IF(...)).
    const linhasAlter = semComentario.split('\n').filter((l) => /ALTER TABLE/.test(l));
    expect(linhasAlter.length).toBe(8);
    for (const l of linhasAlter) expect(l.trim().startsWith("'ALTER TABLE")).toBe(true);
    const ifs = semComentario.match(/SET @sql = IF\(\(SELECT COUNT\(\*\) FROM information_schema\./g) ?? [];
    expect(ifs.length).toBe(8);
    expect((semComentario.match(/PREPARE stmt FROM @sql;/g) ?? []).length).toBe(8);
    // Nada é apagado (o "ON DELETE CASCADE" da FK não conta).
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|INDEX)\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
  });
});
