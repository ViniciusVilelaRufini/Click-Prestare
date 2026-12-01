-- Rollback de 2026-12-01-encomendas-chamada-interfone.sql. SÓ depois de voltar o código para a versão sem as
-- colunas (o Prisma novo pede as colunas em todo SELECT de Encomendas). As encomendas criadas pelo interfone
-- continuam (viram encomendas comuns, sem o vínculo com a chamada e sem a observação).
SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND INDEX_NAME = 'un_enc_chamada_interfone') = 1,
  'ALTER TABLE `Encomendas` DROP INDEX `un_enc_chamada_interfone`',
  'SELECT ''un_enc_chamada_interfone: nao existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'id_chamada_interfone') = 1,
  'ALTER TABLE `Encomendas` DROP COLUMN `id_chamada_interfone`',
  'SELECT ''Encomendas.id_chamada_interfone: nao existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'observacao') = 1,
  'ALTER TABLE `Encomendas` DROP COLUMN `observacao`',
  'SELECT ''Encomendas.observacao: nao existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
