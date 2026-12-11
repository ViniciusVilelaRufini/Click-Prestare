-- Alarme de plantão que acorda (11/12): pânico, porta violada, voz fora e emergência tocam como alarme no
-- celular do responsável até alguém dar "Ciente"; se ninguém confirmar, passa ao próximo e depois a todos.
-- Desenho: docs/superpowers/specs/2026-12-11-alarme-plantao-ciente-design.md (seção 5.1).
--
-- PRÉ-REQUISITO: 2026-12-11-portaria-responsaveis.sql já aplicado.
-- APLICAR ANTES DO DEPLOY do código novo. A API em produção (Prisma antigo) não enxerga as tabelas nem as
-- colunas novas: nada quebra. Sem app novo (alarme_versao = 0 em todos os aparelhos) a API age como hoje.
-- Aplicar, rodar 2026-12-11-plantao-alarmes-verificacao.sql (todas as linhas OK) e só então publicar.
--
-- O que faz (nada é apagado nem reescrito):
--   1. CREATE TABLE Plantao_Alarmes (FK em cascata para Condominios).
--   2. CREATE TABLE Plantao_Alarmes_Toques (FK em cascata para Plantao_Alarmes).
--   3. Users_Devices.alarme_versao, alarme_pronto e alarme_critico (ADD COLUMN idempotente).
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `Plantao_Alarmes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_condominio` INT NOT NULL,
  `motivo` VARCHAR(20) NOT NULL,
  `chave` VARCHAR(120) NOT NULL,
  `titulo` VARCHAR(120) NOT NULL,
  `corpo` VARCHAR(255) NOT NULL,
  `origem_tipo` VARCHAR(20) NULL,
  `origem_id` INT NULL,
  `fila` TEXT NOT NULL,
  `passo` INT NOT NULL DEFAULT 0,
  `proximo_em` DATETIME(3) NOT NULL,
  `passo_iniciado_em` DATETIME(3) NOT NULL,
  `repeticoes` INT NOT NULL DEFAULT 0,
  `ultimo_evento_em` DATETIME(0) NULL,
  `ciente_em` DATETIME(0) NULL,
  `ciente_por` INT NULL,
  `ciente_nome` VARCHAR(120) NULL,
  `ciente_origem` VARCHAR(10) NULL,
  `encerrado_em` DATETIME(0) NULL,
  `encerrado_motivo` VARCHAR(12) NULL,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_palarme_laco` (`encerrado_em`, `proximo_em`),
  INDEX `idx_palarme_chave` (`id_condominio`, `chave`, `encerrado_em`),
  INDEX `idx_palarme_origem` (`origem_tipo`, `origem_id`),
  CONSTRAINT `fk_palarme_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Plantao_Alarmes_Toques` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_alarme` INT NOT NULL,
  `id_user` INT NOT NULL,
  `passo` INT NOT NULL,
  `canal` VARCHAR(12) NOT NULL,
  `resultado` VARCHAR(10) NOT NULL,
  `criado_em` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `idx_ptoque_alarme_user` (`id_alarme`, `id_user`),
  INDEX `idx_ptoque_user_quando` (`id_user`, `criado_em`),
  CONSTRAINT `fk_ptoque_alarme` FOREIGN KEY (`id_alarme`) REFERENCES `Plantao_Alarmes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_versao') = 0,
  'ALTER TABLE `Users_Devices` ADD COLUMN `alarme_versao` INT NOT NULL DEFAULT 0',
  'SELECT ''Users_Devices.alarme_versao: ja existe'' AS passo_3a');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_pronto') = 0,
  'ALTER TABLE `Users_Devices` ADD COLUMN `alarme_pronto` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''Users_Devices.alarme_pronto: ja existe'' AS passo_3b');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_critico') = 0,
  'ALTER TABLE `Users_Devices` ADD COLUMN `alarme_critico` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''Users_Devices.alarme_critico: ja existe'' AS passo_3c');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
