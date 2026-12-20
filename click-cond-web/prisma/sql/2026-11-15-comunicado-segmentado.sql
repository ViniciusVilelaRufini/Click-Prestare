-- Comunicado segmentado: recorte por bloco/unidade, leitura/ciência e anexos.
-- Spec: docs/superpowers/specs/2026-11-15-comunicado-segmentado-design.md
--
-- APLICAR ANTES DO DEPLOY do código que usa estas colunas e tabelas. Se o código
-- subir primeiro, o Prisma passa a pedir Comunicados.alvo/exige_ciencia/anexos/
-- lembrete_em em toda leitura de comunicado (lista, detalhe, criação) e falha
-- com "Unknown column". Aplicar, rodar 2026-11-15-comunicado-segmentado-verificacao.sql
-- e só então publicar.
--
-- Seguro com o código ANTIGO no ar: só adiciona colunas com default/anuláveis e
-- cria tabelas novas. O código antigo não lê nada disso; todo comunicado
-- existente fica alvo = 'todos' (comportamento atual), sem ciência exigida.
-- Nada é apagado nem reescrito.
--
-- O que faz:
--   1. Comunicados.alvo VARCHAR(10) NOT NULL DEFAULT 'todos'   todos|blocos|unidades
--   2. Comunicados.exige_ciencia TINYINT NOT NULL DEFAULT 0
--   3. Comunicados.anexos TEXT NULL                            URLs separadas por ';'
--   4. Comunicados.lembrete_em DATETIME NULL
--   5. Tabela Comunicados_Destinos (recorte): FK -> Comunicados e -> Apartamentos,
--      ambas ON DELETE CASCADE.
--   6. Tabela Comunicados_Leituras (leitura/ciência, com retrato do leitor):
--      FK -> Comunicados CASCADE; FK -> Users SET NULL (excluir a conta não
--      apaga o registro); id_apto sem FK (retrato); único (id_comunicado, id_user).
--
-- Charset/collation das tabelas novas: utf8mb4 / utf8mb4_unicode_ci (padrão das
-- tabelas recentes do repositório; as chaves são todas INT, então não há
-- comparação de texto entre tabelas).
--
-- Idempotente: cada passo confere o information_schema (colunas) ou usa
-- CREATE TABLE IF NOT EXISTS (tabelas, FKs e índices vão dentro do CREATE).
-- Rodar numa única sessão (usa variáveis @sql). Compatível com MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

-- 1 a 4: Comunicados ---------------------------------------------------------

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'alvo') = 0,
  'ALTER TABLE `Comunicados` ADD COLUMN `alvo` VARCHAR(10) NOT NULL DEFAULT ''todos'', ALGORITHM=INSTANT, LOCK=NONE',
  'SELECT ''Comunicados.alvo: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'exige_ciencia') = 0,
  'ALTER TABLE `Comunicados` ADD COLUMN `exige_ciencia` TINYINT NOT NULL DEFAULT 0, ALGORITHM=INSTANT, LOCK=NONE',
  'SELECT ''Comunicados.exige_ciencia: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'anexos') = 0,
  'ALTER TABLE `Comunicados` ADD COLUMN `anexos` TEXT NULL, ALGORITHM=INSTANT, LOCK=NONE',
  'SELECT ''Comunicados.anexos: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'lembrete_em') = 0,
  'ALTER TABLE `Comunicados` ADD COLUMN `lembrete_em` DATETIME NULL, ALGORITHM=INSTANT, LOCK=NONE',
  'SELECT ''Comunicados.lembrete_em: ja existe'' AS passo_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 5: Comunicados_Destinos ----------------------------------------------------

CREATE TABLE IF NOT EXISTS `Comunicados_Destinos` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_comunicado` INT NOT NULL,
  `bloco` VARCHAR(50) NULL,
  `id_apto` INT NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_comu_dest_comu` (`id_comunicado`),
  INDEX `fk_comu_dest_apto` (`id_apto`),
  CONSTRAINT `fk_comu_dest_comu` FOREIGN KEY (`id_comunicado`) REFERENCES `Comunicados` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_comu_dest_apto` FOREIGN KEY (`id_apto`) REFERENCES `Apartamentos` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6: Comunicados_Leituras ----------------------------------------------------

CREATE TABLE IF NOT EXISTS `Comunicados_Leituras` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_comunicado` INT NOT NULL,
  `id_user` INT NULL,
  `id_apto` INT NULL,
  `nome_leitor` VARCHAR(255) NOT NULL,
  `rotulo_unidade` VARCHAR(120) NULL,
  `lido_em` DATETIME(0) NOT NULL,
  `ciente_em` DATETIME(0) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `un_comu_leit` (`id_comunicado`, `id_user`),
  INDEX `fk_comu_leit_user` (`id_user`),
  CONSTRAINT `fk_comu_leit_comu` FOREIGN KEY (`id_comunicado`) REFERENCES `Comunicados` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_comu_leit_user` FOREIGN KEY (`id_user`) REFERENCES `Users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
