-- 22/12 (Monitoramento, entrega 1): quem a busca de rosto ao vivo pode reconhecer em cada condomínio.
-- NULL = desligada (padrão, todos começam assim); 'todos'; ou a lista do piloto: 'morador:12,pessoa:7'.
-- Nada é apagado nem alterado. Idempotente. MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'monitoramento_identificar') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `monitoramento_identificar` VARCHAR(500) NULL',
  'SELECT ''monitoramento_identificar: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Conferência: a coluna existe e ninguém está ligado.
SELECT COUNT(*) AS condominios, SUM(`monitoramento_identificar` IS NOT NULL) AS ligados FROM `Condominios`;
