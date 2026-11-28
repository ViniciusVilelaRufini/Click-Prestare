-- Portaria autônoma, Entrega 2 (IA no portão): colunas da IA em Interfone_Chamadas
-- e dados de cadastro do visitante em Interfone_Pedidos.
-- Plano: docs/superpowers/plans/2026-11-28-portaria-autonoma-entrega2-ia.md (Task 4)
--
-- APLICAR ANTES DO DEPLOY do código (o Prisma passa a pedir as colunas novas em
-- todo SELECT). Rodar 2026-11-28-portaria-autonoma-ia-verificacao.sql (todas OK).
-- Pré-requisito: 2026-11-28-portaria-autonoma.sql já aplicado.
--
-- Só ADD, idempotente (information_schema + PREPARE), numa única sessão. MySQL 8.4.
--   Interfone_Chamadas: ia_iniciada_em, ia_chamando_em, ia_classificacao
--     ('normal'|'suspeita'|'urgente'), ia_metricas (JSON), índice idx_ifc_ia_iniciada.
--   Interfone_Pedidos: documento, empresa, cadastrar (autorizar cria o cadastro da
--     visita), id_visita (visita criada ao autorizar; sem FK, com índice).
--   (Pedidos.origem 'central'|'ia' já existe desde a Entrega 1.)

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_iniciada_em') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_iniciada_em` DATETIME(0) NULL',
  'SELECT ''Interfone_Chamadas.ia_iniciada_em: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_chamando_em') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_chamando_em` DATETIME(0) NULL',
  'SELECT ''Interfone_Chamadas.ia_chamando_em: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_classificacao') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_classificacao` VARCHAR(10) NULL',
  'SELECT ''Interfone_Chamadas.ia_classificacao: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_metricas') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_metricas` TEXT NULL',
  'SELECT ''Interfone_Chamadas.ia_metricas: ja existe'' AS passo_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'documento') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `documento` VARCHAR(50) NULL',
  'SELECT ''Interfone_Pedidos.documento: ja existe'' AS passo_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'empresa') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `empresa` VARCHAR(120) NULL',
  'SELECT ''Interfone_Pedidos.empresa: ja existe'' AS passo_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'cadastrar') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `cadastrar` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''Interfone_Pedidos.cadastrar: ja existe'' AS passo_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'id_visita') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `id_visita` INT NULL',
  'SELECT ''Interfone_Pedidos.id_visita: ja existe'' AS passo_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND INDEX_NAME = 'idx_ifc_ia_iniciada') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD INDEX `idx_ifc_ia_iniciada` (`ia_iniciada_em`)',
  'SELECT ''Interfone_Chamadas.idx_ifc_ia_iniciada: ja existe'' AS passo_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND INDEX_NAME = 'idx_ipd_visita') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD INDEX `idx_ipd_visita` (`id_visita`)',
  'SELECT ''Interfone_Pedidos.idx_ipd_visita: ja existe'' AS passo_10');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

