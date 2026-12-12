-- C07/C12 (12/12, auditoria LGPD da portaria virtual): retenção dos pedidos do interfone.
-- A rotina diária (InterfoneFotoService.tickIa) passa a anonimizar os pedidos com mais de 90 dias: tira
-- motivo, recado, documento e empresa, reduz o nome às iniciais e apaga o nome ouvido. A coluna nova
-- marca a linha já feita (cada pedido passa uma vez só). Remover a Pessoa também a preenche.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê a coluna em todo findMany de
-- Interfone_Pedidos (sem ela, o interfone inteiro dá 500). A API atual (Prisma antigo) não a enxerga.
-- Aplicar, rodar 2026-12-12-interfone-pedidos-anonimizado-verificacao.sql (OK) e só então publicar.
--
-- Nada é apagado por este script (a anonimização é do código, na primeira passada da rotina diária).
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'anonimizado_em') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `anonimizado_em` DATETIME NULL DEFAULT NULL AFTER `consentimento_rosto`',
  'SELECT ''Interfone_Pedidos.anonimizado_em: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
