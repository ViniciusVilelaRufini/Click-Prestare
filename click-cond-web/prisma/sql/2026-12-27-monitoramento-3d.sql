-- 27/12 (3D por condomínio, entrega 1): módulo opcional "Monitoramento 3D", ligado pela Prestare no CRM.
-- 0 = desligado (padrão, todos começam assim). Nada é apagado nem alterado. Idempotente. MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'monitoramento_3d') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `monitoramento_3d` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''monitoramento_3d: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Conferência: a coluna existe e ninguém está ligado.
SELECT COUNT(*) AS condominios, SUM(`monitoramento_3d`) AS ligados FROM `Condominios`;
