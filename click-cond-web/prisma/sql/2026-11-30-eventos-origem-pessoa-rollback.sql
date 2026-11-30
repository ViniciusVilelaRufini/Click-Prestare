-- ROLLBACK de 2026-11-30-eventos-origem-pessoa.sql.
-- SO DEPOIS de a API antiga voltar: se o codigo novo ainda estiver no ar, NAO rodar
-- (o Prisma pediria colunas que nao existem e quebraria toda rota que le eventos).
-- Nenhum dado legado foi alterado pelo backfill (ele so escreve as colunas novas).
-- Ordem: DROP FK -> DROP INDEX -> DROP COLUMN. Idempotente. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_chamada' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_chamada`',
  'SELECT ''fk_acfac_chamada: ja removida'' AS rb_fk_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_pedido' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_pedido`',
  'SELECT ''fk_acfac_pedido: ja removida'' AS rb_fk_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_morador' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_morador`',
  'SELECT ''fk_acfac_morador: ja removida'' AS rb_fk_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_pessoa_ref' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_pessoa_ref`',
  'SELECT ''fk_acfac_pessoa_ref: ja removida'' AS rb_fk_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_visita' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_visita`',
  'SELECT ''fk_acfac_visita: ja removida'' AS rb_fk_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_visitante' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_visitante`',
  'SELECT ''fk_acfac_visitante: ja removida'' AS rb_fk_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_prestador' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_prestador`',
  'SELECT ''fk_acfac_prestador: ja removida'' AS rb_fk_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_op_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_op_user`',
  'SELECT ''fk_acfac_op_user: ja removida'' AS rb_fk_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_op_portaria' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 1,
  'ALTER TABLE `Acessos_Facial` DROP FOREIGN KEY `fk_acfac_op_portaria`',
  'SELECT ''fk_acfac_op_portaria: ja removida'' AS rb_fk_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_chamada') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_chamada`',
  'SELECT ''idx_acfac_chamada: ja removido'' AS rb_idx_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_pedido') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_pedido`',
  'SELECT ''idx_acfac_pedido: ja removido'' AS rb_idx_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_morador_ts') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_morador_ts`',
  'SELECT ''idx_acfac_morador_ts: ja removido'' AS rb_idx_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_pessoa_ref_ts') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_pessoa_ref_ts`',
  'SELECT ''idx_acfac_pessoa_ref_ts: ja removido'' AS rb_idx_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_visita') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_visita`',
  'SELECT ''idx_acfac_visita: ja removido'' AS rb_idx_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_visitante') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_visitante`',
  'SELECT ''idx_acfac_visitante: ja removido'' AS rb_idx_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_prestador_ts') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_prestador_ts`',
  'SELECT ''idx_acfac_prestador_ts: ja removido'' AS rb_idx_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_op_user') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_op_user`',
  'SELECT ''idx_acfac_op_user: ja removido'' AS rb_idx_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_op_portaria') >= 1,
  'ALTER TABLE `Acessos_Facial` DROP INDEX `idx_acfac_op_portaria`',
  'SELECT ''idx_acfac_op_portaria: ja removido'' AS rb_idx_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'origem') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `origem`',
  'SELECT ''origem: ja removida'' AS rb_col_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_chamada') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_chamada`',
  'SELECT ''id_chamada: ja removida'' AS rb_col_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_pedido') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_pedido`',
  'SELECT ''id_pedido: ja removida'' AS rb_col_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_morador') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_morador`',
  'SELECT ''id_morador: ja removida'' AS rb_col_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_pessoa_ref') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_pessoa_ref`',
  'SELECT ''id_pessoa_ref: ja removida'' AS rb_col_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_visita') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_visita`',
  'SELECT ''id_visita: ja removida'' AS rb_col_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_visitante') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_visitante`',
  'SELECT ''id_visitante: ja removida'' AS rb_col_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_prestador') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_prestador`',
  'SELECT ''id_prestador: ja removida'' AS rb_col_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_operador_user') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_operador_user`',
  'SELECT ''id_operador_user: ja removida'' AS rb_col_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_operador_portaria') = 1,
  'ALTER TABLE `Acessos_Facial` DROP COLUMN `id_operador_portaria`',
  'SELECT ''id_operador_portaria: ja removida'' AS rb_col_10');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

