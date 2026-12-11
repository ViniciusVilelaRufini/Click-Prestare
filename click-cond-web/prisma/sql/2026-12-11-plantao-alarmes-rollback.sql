-- Desfaz 2026-12-11-plantao-alarmes.sql. SÓ depois de reverter o código novo (senão ele lê as tabelas).
-- Apaga o histórico de alarmes de plantão e as três colunas de Users_Devices. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

DROP TABLE IF EXISTS `Plantao_Alarmes_Toques`;
DROP TABLE IF EXISTS `Plantao_Alarmes`;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_versao') = 1,
  'ALTER TABLE `Users_Devices` DROP COLUMN `alarme_versao`', 'SELECT ''alarme_versao: ja removida'' AS passo_a');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_pronto') = 1,
  'ALTER TABLE `Users_Devices` DROP COLUMN `alarme_pronto`', 'SELECT ''alarme_pronto: ja removida'' AS passo_b');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices' AND COLUMN_NAME = 'alarme_critico') = 1,
  'ALTER TABLE `Users_Devices` DROP COLUMN `alarme_critico`', 'SELECT ''alarme_critico: ja removida'' AS passo_c');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
