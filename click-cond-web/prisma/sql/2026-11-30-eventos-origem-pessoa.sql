-- Eventos de acesso: origem e pessoa em colunas tipadas (Acessos_Facial).
-- Design: docs/superpowers/specs/2026-11-30-eventos-origem-pessoa-design.md
-- Plano:  docs/superpowers/plans/2026-11-30-eventos-origem-pessoa.md (T0)
--
-- APLICAR ANTES DO DEPLOY do codigo novo. Se o codigo subir primeiro, o Prisma
-- passa a pedir as colunas novas em todo SELECT de Acessos_Facial e a API quebra
-- em toda rota que le eventos. Aplicar, rodar 2026-11-30-eventos-origem-pessoa-verificacao.sql
-- (todas as linhas OK) e so entao publicar. A API em producao (Prisma antigo)
-- continua funcionando: colunas novas NULL, INSERT antigo grava NULL.
--
-- O que faz (so ADD - nada e apagado nem reescrito):
--   1. 10 colunas: origem VARCHAR(30) + id_chamada, id_pedido, id_morador,
--      id_pessoa_ref, id_visita, id_visitante, id_prestador, id_operador_user,
--      id_operador_portaria (INT NULL).
--   2. 9 indices idx_acfac_* (ALGORITHM=INPLACE, LOCK=NONE).
--   3. 9 FKs fk_acfac_* ON DELETE SET NULL ON UPDATE CASCADE (entram com as
--      colunas vazias: nao ha orfao possivel).
--
-- Idempotente: cada passo confere o information_schema e vira no-op se ja foi
-- aplicado. Rodar numa unica sessao (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

-- 1. Colunas ------------------------------------------------------------------

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'origem') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `origem` VARCHAR(30) NULL AFTER `face_id`',
  'SELECT ''Acessos_Facial.origem: ja existe'' AS passo_1_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_chamada') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_chamada` INT NULL',
  'SELECT ''Acessos_Facial.id_chamada: ja existe'' AS passo_1_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_pedido') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_pedido` INT NULL',
  'SELECT ''Acessos_Facial.id_pedido: ja existe'' AS passo_1_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_morador') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_morador` INT NULL',
  'SELECT ''Acessos_Facial.id_morador: ja existe'' AS passo_1_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_pessoa_ref') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_pessoa_ref` INT NULL',
  'SELECT ''Acessos_Facial.id_pessoa_ref: ja existe'' AS passo_1_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_visita') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_visita` INT NULL',
  'SELECT ''Acessos_Facial.id_visita: ja existe'' AS passo_1_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_visitante') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_visitante` INT NULL',
  'SELECT ''Acessos_Facial.id_visitante: ja existe'' AS passo_1_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_prestador') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_prestador` INT NULL',
  'SELECT ''Acessos_Facial.id_prestador: ja existe'' AS passo_1_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_operador_user') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_operador_user` INT NULL',
  'SELECT ''Acessos_Facial.id_operador_user: ja existe'' AS passo_1_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND COLUMN_NAME = 'id_operador_portaria') = 0,
  'ALTER TABLE `Acessos_Facial` ADD COLUMN `id_operador_portaria` INT NULL',
  'SELECT ''Acessos_Facial.id_operador_portaria: ja existe'' AS passo_1_10');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. Indices ------------------------------------------------------------------

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_chamada') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_chamada` (`id_chamada`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_chamada: ja existe'' AS passo_2_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_pedido') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_pedido` (`id_pedido`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_pedido: ja existe'' AS passo_2_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_morador_ts') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_morador_ts` (`id_morador`, `timestamp`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_morador_ts: ja existe'' AS passo_2_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_pessoa_ref_ts') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_pessoa_ref_ts` (`id_pessoa_ref`, `timestamp`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_pessoa_ref_ts: ja existe'' AS passo_2_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_visita') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_visita` (`id_visita`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_visita: ja existe'' AS passo_2_5');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_visitante') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_visitante` (`id_visitante`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_visitante: ja existe'' AS passo_2_6');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_prestador_ts') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_prestador_ts` (`id_prestador`, `timestamp`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_prestador_ts: ja existe'' AS passo_2_7');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_op_user') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_op_user` (`id_operador_user`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_op_user: ja existe'' AS passo_2_8');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND INDEX_NAME = 'idx_acfac_op_portaria') = 0,
  'ALTER TABLE `Acessos_Facial` ADD INDEX `idx_acfac_op_portaria` (`id_operador_portaria`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''Acessos_Facial.idx_acfac_op_portaria: ja existe'' AS passo_2_9');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3. Chaves estrangeiras (um unico ALTER: 1 copia da tabela em vez de 9) ------
-- Roda so se NENHUMA das 9 existe (reexecucao apos sucesso: no-op). Se existir 1 a 8 (estado
-- parcial de uma execucao antiga), este bloco avisa e nao altera; use entao os blocos
-- individuais comentados abaixo (cada um ja checa o proprio nome).
SET @fks_existentes = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_TYPE = 'FOREIGN KEY'
    AND CONSTRAINT_NAME IN ('fk_acfac_chamada','fk_acfac_pedido','fk_acfac_morador','fk_acfac_pessoa_ref','fk_acfac_visita','fk_acfac_visitante','fk_acfac_prestador','fk_acfac_op_user','fk_acfac_op_portaria'));
SET @sql = CASE
  WHEN @fks_existentes = 0 THEN
    'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_chamada` FOREIGN KEY (`id_chamada`) REFERENCES `Interfone_Chamadas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `Interfone_Pedidos` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_morador` FOREIGN KEY (`id_morador`) REFERENCES `Moradores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_pessoa_ref` FOREIGN KEY (`id_pessoa_ref`) REFERENCES `pessoas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_visita` FOREIGN KEY (`id_visita`) REFERENCES `visitas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_visitante` FOREIGN KEY (`id_visitante`) REFERENCES `Visitantes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_prestador` FOREIGN KEY (`id_prestador`) REFERENCES `Prestadores_servico` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_op_user` FOREIGN KEY (`id_operador_user`) REFERENCES `Users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT `fk_acfac_op_portaria` FOREIGN KEY (`id_operador_portaria`) REFERENCES `Funcionarios_Portaria` (`id`) ON DELETE SET NULL ON UPDATE CASCADE'
  WHEN @fks_existentes = 9 THEN 'SELECT ''Acessos_Facial: as 9 FKs ja existem'' AS passo_3'
  ELSE 'SELECT ''Acessos_Facial: FKs em estado parcial - usar os blocos individuais comentados'' AS passo_3_ATENCAO' END;
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Fallback individual (descomentar so em estado parcial):
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_chamada' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_chamada` FOREIGN KEY (`id_chamada`) REFERENCES `Interfone_Chamadas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_chamada: ja existe'' AS passo_3_1');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_pedido' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `Interfone_Pedidos` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_pedido: ja existe'' AS passo_3_2');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_morador' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_morador` FOREIGN KEY (`id_morador`) REFERENCES `Moradores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_morador: ja existe'' AS passo_3_3');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_pessoa_ref' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_pessoa_ref` FOREIGN KEY (`id_pessoa_ref`) REFERENCES `pessoas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_pessoa_ref: ja existe'' AS passo_3_4');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_visita' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_visita` FOREIGN KEY (`id_visita`) REFERENCES `visitas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_visita: ja existe'' AS passo_3_5');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_visitante' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_visitante` FOREIGN KEY (`id_visitante`) REFERENCES `Visitantes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_visitante: ja existe'' AS passo_3_6');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_prestador' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_prestador` FOREIGN KEY (`id_prestador`) REFERENCES `Prestadores_servico` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_prestador: ja existe'' AS passo_3_7');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_op_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_op_user` FOREIGN KEY (`id_operador_user`) REFERENCES `Users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_op_user: ja existe'' AS passo_3_8');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
--
-- SET @sql = IF(
--   (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Acessos_Facial' AND CONSTRAINT_NAME = 'fk_acfac_op_portaria' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
--   'ALTER TABLE `Acessos_Facial` ADD CONSTRAINT `fk_acfac_op_portaria` FOREIGN KEY (`id_operador_portaria`) REFERENCES `Funcionarios_Portaria` (`id`) ON DELETE SET NULL ON UPDATE CASCADE',
--   'SELECT ''Acessos_Facial.fk_acfac_op_portaria: ja existe'' AS passo_3_9');
-- PREPARE stmt FROM @sql;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;
