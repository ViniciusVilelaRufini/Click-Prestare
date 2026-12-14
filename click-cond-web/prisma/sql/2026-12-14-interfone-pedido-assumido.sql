-- 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): o morador que assistia a portaria virtual pelo app e
-- tomou a conversa ("Falar com o visitante") passa a ser o dono do pedido: o Responder de outro morador dá
-- 409 pedido_assumido. Duas colunas novas, vazias em todo pedido existente.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê as colunas em todo findMany de
-- Interfone_Pedidos (sem elas, o interfone inteiro dá 500). A API atual (Prisma antigo) não as enxerga.
--
-- Nada é apagado. Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'assumido_por_id') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `assumido_por_id` INT NULL DEFAULT NULL AFTER `respondido_em`',
  'SELECT ''Interfone_Pedidos.assumido_por_id: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'assumido_em') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `assumido_em` DATETIME NULL DEFAULT NULL AFTER `assumido_por_id`',
  'SELECT ''Interfone_Pedidos.assumido_em: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: as duas colunas devem aparecer.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME IN ('assumido_por_id', 'assumido_em');
