-- Rollback de 2026-12-01-delivery-chamada-interfone.sql. SÓ depois de voltar o código para a versão sem a
-- coluna (o Prisma novo pede a coluna em todo SELECT de delivery_atendimentos). Os atendimentos criados
-- pelo interfone continuam (viram atendimentos comuns, sem o vínculo com a chamada).
SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND INDEX_NAME = 'un_delivery_atendimento_chamada') = 1,
  'ALTER TABLE `delivery_atendimentos` DROP INDEX `un_delivery_atendimento_chamada`',
  'SELECT ''un_delivery_atendimento_chamada: nao existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND COLUMN_NAME = 'id_chamada_interfone') = 1,
  'ALTER TABLE `delivery_atendimentos` DROP COLUMN `id_chamada_interfone`',
  'SELECT ''delivery_atendimentos.id_chamada_interfone: nao existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
