-- C06 (12/12, auditoria LGPD da portaria virtual): prova do consentimento biométrico dado à IA.
-- A declaração em Consentimentos_Terceiros não ligava a chamada nem o pedido, não guardava a fala que
-- justificou o sim (só no journald e na transcrição, que some em 30 dias) e levava a versão da
-- política do app, não a do texto que o visitante ouviu. O código novo grava:
--   Consentimentos_Terceiros.id_chamada / id_pedido (sem FK: a prova fica mesmo se a chamada sair),
--   Consentimentos_Terceiros.prova (JSON {versao, rosto, idade}, falas mascaradas) e, em `versao`,
--   a versão das perguntas da voz;
--   Interfone_Pedidos.consentimento_prova: a prova em trânsito até o Autorizar (sai aos 90 dias).
--
-- APLICAR ANTES DO DEPLOY do código novo (Prisma novo lê as colunas em todo findMany dessas tabelas;
-- sem elas, o interfone e o facial dão 500). A API atual não as enxerga. Junto com
-- 2026-12-12-interfone-pedidos-anonimizado.sql. Verificar com 2026-12-12-consentimento-prova-ia-verificacao.sql.
--
-- Nada é apagado nem preenchido. Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Consentimentos_Terceiros' AND COLUMN_NAME = 'id_chamada') = 0,
  'ALTER TABLE `Consentimentos_Terceiros` ADD COLUMN `id_chamada` INT NULL DEFAULT NULL AFTER `registrado_em`',
  'SELECT ''Consentimentos_Terceiros.id_chamada: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Consentimentos_Terceiros' AND COLUMN_NAME = 'id_pedido') = 0,
  'ALTER TABLE `Consentimentos_Terceiros` ADD COLUMN `id_pedido` INT NULL DEFAULT NULL AFTER `id_chamada`',
  'SELECT ''Consentimentos_Terceiros.id_pedido: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Consentimentos_Terceiros' AND COLUMN_NAME = 'prova') = 0,
  'ALTER TABLE `Consentimentos_Terceiros` ADD COLUMN `prova` VARCHAR(500) NULL DEFAULT NULL AFTER `id_pedido`',
  'SELECT ''Consentimentos_Terceiros.prova: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'consentimento_prova') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `consentimento_prova` VARCHAR(500) NULL DEFAULT NULL AFTER `consentimento_rosto`',
  'SELECT ''Interfone_Pedidos.consentimento_prova: ja existe'' AS passo_4');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
