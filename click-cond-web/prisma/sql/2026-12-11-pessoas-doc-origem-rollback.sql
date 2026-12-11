-- Rollback de 2026-12-11-pessoas-doc-origem.sql. Só DEPOIS de voltar o código anterior (o código novo lê e
-- grava a coluna). Os CPFs que a IA gravou ficam nas Pessoas, mas sem o selo: se for preciso, rodar antes
--   UPDATE `pessoas` SET `doc_identificacao` = NULL WHERE `doc_origem` = 'ia';
-- para voltar à regra antiga (Pessoa da portaria virtual sem documento).
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pessoas' AND COLUMN_NAME = 'doc_origem') = 1,
  'ALTER TABLE `pessoas` DROP COLUMN `doc_origem`',
  'SELECT ''pessoas.doc_origem: ja removida'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
