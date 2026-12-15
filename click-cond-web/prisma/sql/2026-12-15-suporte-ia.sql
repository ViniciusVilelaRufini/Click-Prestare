-- 15/12 (plano 2026-12-15-suporte-ia-tutorial-e-listagem, Decisão 8): a IA de suporte (Assistente Prestare)
-- responde primeiro no chat "Pedir ajuda" do console. Duas colunas novas em suporte_conversas:
--   ia_ativa            1 = a IA responde; 0 = só humano (porteiro chamou atendente, operadora assumiu ou
--                       respondeu, falha da IA, limite de 30 respostas).
--   pediu_atendente_em  quando um atendente humano foi chamado (o CRM destaca a conversa).
-- As conversas que já existiam ficam com ia_ativa = 0 (começaram só com humano; a IA não entra no meio).
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê as colunas em todo findFirst/findMany de
-- suporte_conversas (sem elas, o "Pedir ajuda" e a aba Atendimento do CRM dão 500). A API atual
-- (Prisma antigo) não as enxerga.
--
-- Nada é apagado. Idempotente. Rodar numa única sessão (usa @sql/@novo). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @novo = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_conversas' AND COLUMN_NAME = 'ia_ativa') = 0;

SET @sql = IF(@novo,
  'ALTER TABLE `suporte_conversas` ADD COLUMN `ia_ativa` TINYINT NOT NULL DEFAULT 1 AFTER `resolvida_em`',
  'SELECT ''suporte_conversas.ia_ativa: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Só na primeira aplicação: as conversas anteriores à IA continuam só com humano.
SET @sql = IF(@novo,
  'UPDATE `suporte_conversas` SET `ia_ativa` = 0',
  'SELECT ''suporte_conversas: conversas antigas ja tratadas'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_conversas' AND COLUMN_NAME = 'pediu_atendente_em') = 0,
  'ALTER TABLE `suporte_conversas` ADD COLUMN `pediu_atendente_em` DATETIME(3) NULL DEFAULT NULL AFTER `ia_ativa`',
  'SELECT ''suporte_conversas.pediu_atendente_em: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: as duas colunas devem aparecer (ia_ativa tinyint NOT NULL default 1; pediu_atendente_em datetime(3) NULL).
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_conversas' AND COLUMN_NAME IN ('ia_ativa', 'pediu_atendente_em');
SELECT ia_ativa, COUNT(*) AS conversas FROM `suporte_conversas` GROUP BY ia_ativa;
