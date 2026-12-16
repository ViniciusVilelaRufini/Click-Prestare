-- 16/12 (IA de diagnóstico, entregas 4 e 5): painel "Saúde do condomínio", varredura de fotos e placar.
-- saude_fotos: veredito atual da foto de cada pessoa (só de quem tem base de consentimento), pela `ref`
--   (sha256 do valor de foto_pessoa) — foto trocada = ref diferente = avalia de novo. Sem nome, sem foto.
-- saude_varreduras: uma linha por passada noturna por condomínio (rodízio, custo, motivo da parada).
-- diagnostico_execucoes: origem (chat/painel/chamado), vínculo com o chamado automático, códigos dos problemas
--   (chave do "mesmo achado") e "voltou em 7 dias".
-- Condominios.saude_varredura: interruptor do síndico (Configurações) da conferência noturna das fotos.
-- Tabelas novas vazias e colunas novas nulas. Nada é apagado. Idempotente. MySQL 8.4.
-- Rodar numa única sessão (usa @sql).
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `saude_fotos` (
  `id`            INT          NOT NULL AUTO_INCREMENT,
  `id_condominio` INT          NOT NULL,
  `pessoa_tipo`   VARCHAR(12)  NOT NULL,
  `pessoa_id`     INT          NOT NULL,
  `ref`           CHAR(64)     NOT NULL,
  `hash`          CHAR(64)     NULL DEFAULT NULL,
  `estado`        VARCHAR(8)   NOT NULL,
  `motivo`        VARCHAR(20)  NULL DEFAULT NULL,
  `avaliada_em`   DATETIME(3)  NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_saudefoto_pessoa` (`pessoa_tipo`, `pessoa_id`),
  KEY `idx_saudefoto_cond` (`id_condominio`, `estado`),
  CONSTRAINT `fk_saudefoto_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `saude_varreduras` (
  `id`              INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`   INT          NOT NULL,
  `iniciada_em`     DATETIME(3)  NOT NULL,
  `terminada_em`    DATETIME(3)  NULL DEFAULT NULL,
  `candidatas`      INT          NOT NULL DEFAULT 0,
  `sem_base`        INT          NOT NULL DEFAULT 0,
  `iguais`          INT          NOT NULL DEFAULT 0,
  `avaliadas`       INT          NOT NULL DEFAULT 0,
  `do_cache`        INT          NOT NULL DEFAULT 0,
  `ruins`           INT          NOT NULL DEFAULT 0,
  `nao_verificadas` INT          NOT NULL DEFAULT 0,
  `voltas`          INT          NOT NULL DEFAULT 0,
  `parou`           VARCHAR(16)  NULL DEFAULT NULL,
  `erro`            VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_saudevar_cond` (`id_condominio`, `iniciada_em`),
  CONSTRAINT `fk_saudevar_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- diagnostico_execucoes: uma coluna por bloco (mesmo padrão do ALTER de suporte_conversas).
SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'origem') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `origem` VARCHAR(12) NULL',
  'SELECT ''origem: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'id_ocorrencia') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `id_ocorrencia` INT NULL',
  'SELECT ''id_ocorrencia: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'problemas') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `problemas` VARCHAR(500) NULL',
  'SELECT ''problemas: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'voltou_em') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `voltou_em` DATETIME(3) NULL',
  'SELECT ''voltou_em: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'voltou_execucao') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `voltou_execucao` VARCHAR(32) NULL',
  'SELECT ''voltou_execucao: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND INDEX_NAME = 'idx_diagexec_alvo_ficha') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD INDEX `idx_diagexec_alvo_ficha` (`id_condominio`, `ficha`, `alvo_tipo`, `alvo_id`, `criada_em`)',
  'SELECT ''idx_diagexec_alvo_ficha: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND INDEX_NAME = 'idx_diagexec_ocorrencia') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD INDEX `idx_diagexec_ocorrencia` (`id_ocorrencia`)',
  'SELECT ''idx_diagexec_ocorrencia: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Condominios.saude_varredura: interruptor do síndico (Configurações). 1 = ligada (decisão do dono: todos começam ligados).
SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'saude_varredura') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `saude_varredura` TINYINT NOT NULL DEFAULT 1',
  'SELECT ''saude_varredura: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Conferência: as duas tabelas (0 linhas), as 5 colunas novas, os 2 índices e a coluna do interruptor.
SELECT COUNT(*) AS condominios, SUM(saude_varredura) AS com_varredura FROM `Condominios`;
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('saude_fotos', 'saude_varreduras');
SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes'
  AND COLUMN_NAME IN ('origem', 'id_ocorrencia', 'problemas', 'voltou_em', 'voltou_execucao');
SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes'
  AND INDEX_NAME IN ('idx_diagexec_alvo_ficha', 'idx_diagexec_ocorrencia');
