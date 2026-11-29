-- Portaria autônoma, Entrega 2 (revisão final, I4): consentimento do próprio visitante
-- para o rosto no reconhecimento facial, no pedido da portaria virtual.
--
-- APLICAR ANTES DO DEPLOY do código (o Prisma passa a pedir a coluna nova em todo
-- SELECT de Interfone_Pedidos). Rodar 2026-11-29-portaria-autonoma-consentimento-verificacao.sql (OK).
-- Pré-requisito: 2026-11-28-portaria-autonoma-ia.sql já aplicado.
--
-- Só ADD, idempotente (information_schema + PREPARE). MySQL 8.4.
--   Interfone_Pedidos.consentimento_rosto TINYINT NULL:
--     1 = o visitante autorizou, por voz, o rosto no facial até 23:59 e disse ter 18 anos ou mais;
--     0 = não autorizou (ou não disse sim claro, ou não confirmou a maioridade): cadastro sem foto;
--     NULL = não perguntado (pedido da central, entrega, outro, ou de antes desta coluna).

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'consentimento_rosto') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `consentimento_rosto` TINYINT NULL',
  'SELECT ''Interfone_Pedidos.consentimento_rosto: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
