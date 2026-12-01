-- Entrega liberada pelo interfone aparece no Delivery (bancada 01/12, Boa Vista).
-- Pedido do dono: o iFood liberado pela portaria virtual (morador autorizou no app) saiu no Dashboard,
-- mas a tela Delivery ficou zerada. Relatório: .superpowers/sdd/ia-entrega-delivery-report.md
-- (branch fix/ia-entrega-no-delivery).
--
-- APLICAR ANTES DO DEPLOY do código novo. Se o código subir primeiro, o Prisma passa a pedir a coluna
-- nova em todo SELECT de delivery_atendimentos e a tela Delivery (console e app) quebra.
-- Aplicar, rodar 2026-12-01-delivery-chamada-interfone-verificacao.sql (todas as linhas OK) e só então
-- publicar. A API em produção (Prisma antigo) continua funcionando: coluna nova NULL, INSERT antigo não a cita.
--
-- O que faz (só ADD - nada é apagado nem reescrito):
--   1. delivery_atendimentos.id_chamada_interfone INT NULL
--      Interfone_Chamadas.id da chamada em que a entrega foi liberada (portaria virtual, morador na
--      chamada ou porteiro no cadastro rápido). NULL = atendimento de sempre (aviso, portaria, QR).
--   2. índice único un_delivery_atendimento_chamada (id_chamada_interfone)
--      A mesma chamada nunca vira dois atendimentos (idempotência entre réplicas e cliques repetidos).
--      Vários NULL são permitidos pelo MySQL.
--
-- Sem FK de propósito (como id_pedido_portao): a chamada é apagada pela retenção e o atendimento fica.
-- Idempotente: cada passo confere o information_schema. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND COLUMN_NAME = 'id_chamada_interfone') = 0,
  'ALTER TABLE `delivery_atendimentos` ADD COLUMN `id_chamada_interfone` INT NULL',
  'SELECT ''delivery_atendimentos.id_chamada_interfone: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND INDEX_NAME = 'un_delivery_atendimento_chamada') = 0,
  'ALTER TABLE `delivery_atendimentos` ADD UNIQUE INDEX `un_delivery_atendimento_chamada` (`id_chamada_interfone`)',
  'SELECT ''un_delivery_atendimento_chamada: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
