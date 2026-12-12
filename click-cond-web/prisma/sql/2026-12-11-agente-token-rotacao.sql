-- Rotação automática do agent_token (11/12, decisão do dono).
-- A cada 30 dias o poll de um agente que declara `rotacao_token` (agente 2026.12.11+) gera token novo;
-- o anterior fica em agent_token_anterior e é aceito por 24 h (agent_token_trocado_em). Agente antigo
-- nunca é rotacionado.
--
-- APLICAR ANTES DO DEPLOY da API nova: o Prisma novo seleciona as colunas em findFirst/findUnique de
-- Condominios (sem elas, o poll do agente e o resto que lê Condominios dão 500). A API atual não as enxerga.
-- Depois rodar 2026-12-11-agente-token-rotacao-verificacao.sql (todas as linhas OK).
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4. Não mexe em nenhum valor existente.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'agent_token_anterior') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `agent_token_anterior` VARCHAR(64) NULL AFTER `agent_token`',
  'SELECT ''Condominios.agent_token_anterior: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'agent_token_trocado_em') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `agent_token_trocado_em` DATETIME NULL AFTER `agent_token_anterior`',
  'SELECT ''Condominios.agent_token_trocado_em: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
