-- 16/12 (spec 2026-12-16-controle-remoto-tela, seção 6): sessões de tela do suporte remoto.
-- suporte_telas: uma linha por sessão (o porteiro pediu ou a Prestare entrou direto), com quem viu, se controlou
--   e como terminou. A gravação da tela NUNCA vai ao banco: a API só repassa os eventos pelo socket.
--   Some com o condomínio (FK ON DELETE CASCADE).
-- Condominios.tela_acesso_direto: chave do síndico "Permitir que a Prestare acesse a tela sem pedir".
--   Ligada por padrão (1). Desligada, a Prestare só entra quando o porteiro pede.
--
-- Tabela nova, vazia; coluna nova com padrão. Nada é apagado. Idempotente (CREATE TABLE IF NOT EXISTS e
-- ADD COLUMN conferido no information_schema). Rodar numa única sessão (usa @sql). MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê Condominios.tela_acesso_direto em todo SELECT
-- de Condominios sem `select`; sem a coluna, essas consultas quebram.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `suporte_telas` (
  `id`            INT          NOT NULL AUTO_INCREMENT,
  `id_condominio` INT          NOT NULL,
  `forma`         VARCHAR(8)   NOT NULL DEFAULT 'console',
  `origem`        VARCHAR(12)  NOT NULL,
  `id_conversa`   INT          NULL DEFAULT NULL,
  `alvo_tipo`     VARCHAR(24)  NOT NULL,
  `alvo_id`       INT          NULL DEFAULT NULL,
  `alvo_nome`     VARCHAR(120) NOT NULL,
  `alvo_socket`   VARCHAR(64)  NOT NULL,
  `operador_id`   INT          NULL DEFAULT NULL,
  `operador_nome` VARCHAR(120) NULL DEFAULT NULL,
  `status`        VARCHAR(12)  NOT NULL DEFAULT 'pedida',
  `controle`      TINYINT      NOT NULL DEFAULT 0,
  `criada_em`     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `inicio`        DATETIME(3)  NULL DEFAULT NULL,
  `teto_em`       DATETIME(3)  NULL DEFAULT NULL,
  `fim`           DATETIME(3)  NULL DEFAULT NULL,
  `encerrada_por` VARCHAR(12)  NULL DEFAULT NULL,
  `motivo_fim`    VARCHAR(120) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_suptela_cond_status` (`id_condominio`, `status`),
  KEY `idx_suptela_status` (`status`),
  CONSTRAINT `fk_suptela_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'tela_acesso_direto') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `tela_acesso_direto` TINYINT NOT NULL DEFAULT 1',
  'SELECT ''tela_acesso_direto: ja existe'' AS passo');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: a tabela deve aparecer (com a FK para Condominios) e a coluna nova com padrão 1.
SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_telas';
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'tela_acesso_direto';
