-- Pacote liberado pelo interfone vai para Encomendas (decisão do dono de 01/12: Delivery só para comida;
-- Mercado Livre, Amazon, Correios... e empresa desconhecida ficam com Encomendas).
-- Relatório: .superpowers/sdd/entrega-comida-vs-encomenda-report.md (branch fix/entrega-comida-vs-encomenda).
--
-- APLICAR ANTES DO DEPLOY do código novo. Se o código subir primeiro, o Prisma passa a pedir as colunas
-- novas em todo SELECT de Encomendas e a tela Encomendas (console e app) quebra.
-- Aplicar, rodar 2026-12-01-encomendas-chamada-interfone-verificacao.sql (todas as linhas OK) e só então
-- publicar. A API em produção (Prisma antigo) continua funcionando: colunas novas NULL, INSERT antigo não as cita.
--
-- O que faz (só ADD - nada é apagado nem reescrito):
--   1. Encomendas.id_chamada_interfone INT NULL
--      Interfone_Chamadas.id da chamada em que o pacote foi liberado. NULL = encomenda de sempre.
--   2. índice único un_enc_chamada_interfone (id_chamada_interfone)
--      A mesma chamada nunca vira duas encomendas (cliques repetidos, réplicas). Vários NULL são permitidos.
--   3. Encomendas.observacao VARCHAR(255) NULL
--      "Entregue na unidade — liberado pelo interfone: <portão>. Autorizado por <quem> …" (ou "Deixada na portaria …").
--
-- Sem FK de propósito (como delivery_atendimentos.id_chamada_interfone). Idempotente: cada passo confere
-- o information_schema. MySQL 8.4 (ADD COLUMN no fim sai INSTANT).

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'id_chamada_interfone') = 0,
  'ALTER TABLE `Encomendas` ADD COLUMN `id_chamada_interfone` INT NULL',
  'SELECT ''Encomendas.id_chamada_interfone: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND INDEX_NAME = 'un_enc_chamada_interfone') = 0,
  'ALTER TABLE `Encomendas` ADD UNIQUE INDEX `un_enc_chamada_interfone` (`id_chamada_interfone`)',
  'SELECT ''un_enc_chamada_interfone: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'observacao') = 0,
  'ALTER TABLE `Encomendas` ADD COLUMN `observacao` VARCHAR(255) NULL',
  'SELECT ''Encomendas.observacao: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
