-- Desfaz 2026-12-11-portaria-responsaveis.sql. SÓ depois de reverter o código novo (senão ele lê a tabela).
-- Apaga a configuração de responsáveis de plantão e as duas colunas de Interfone_Chamadas. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

DROP TABLE IF EXISTS `Portaria_Responsaveis`;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsavel_motivo') = 1,
  'ALTER TABLE `Interfone_Chamadas` DROP COLUMN `ia_responsavel_motivo`',
  'SELECT ''ia_responsavel_motivo: ja removida'' AS passo_2a');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsaveis_tocados') = 1,
  'ALTER TABLE `Interfone_Chamadas` DROP COLUMN `ia_responsaveis_tocados`',
  'SELECT ''ia_responsaveis_tocados: ja removida'' AS passo_2b');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
