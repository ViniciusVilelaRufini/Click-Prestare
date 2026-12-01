-- Rollback de 2026-12-01-facial-porteiros.sql. SÓ depois de voltar o código para a versão sem as colunas
-- (o Prisma novo pede as colunas em todo SELECT). Apaga a escolha do síndico e a marca das chamadas.
SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_salvaguarda') = 1,
  'ALTER TABLE `Interfone_Chamadas` DROP COLUMN `porteiros_salvaguarda`',
  'SELECT ''Interfone_Chamadas.porteiros_salvaguarda: nao existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_ids') = 1,
  'ALTER TABLE `Interfone_Chamadas` DROP COLUMN `porteiros_ids`',
  'SELECT ''Interfone_Chamadas.porteiros_ids: nao existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Facial_Devices' AND COLUMN_NAME = 'interfone_porteiros') = 1,
  'ALTER TABLE `Facial_Devices` DROP COLUMN `interfone_porteiros`',
  'SELECT ''Facial_Devices.interfone_porteiros: nao existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
