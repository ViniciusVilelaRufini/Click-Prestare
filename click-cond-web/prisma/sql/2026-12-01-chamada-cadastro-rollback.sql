-- Rollback de 2026-12-01-chamada-cadastro.sql. SÓ depois de voltar o código para a versão sem a coluna
-- (o Prisma novo pede a coluna em todo SELECT de Interfone_Chamadas). As visitas e os eventos já gravados
-- ficam como estão; só se perde o vínculo da chamada com o cadastro feito nela.
SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'id_visita_cadastro') = 1,
  'ALTER TABLE `Interfone_Chamadas` DROP COLUMN `id_visita_cadastro`',
  'SELECT ''Interfone_Chamadas.id_visita_cadastro: nao existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
