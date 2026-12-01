-- Facial direcionado a porteiros escolhidos (condomínio com duas portarias).
-- Pedido do dono (01/12): "a ligação daquele facial vai ser somente para aquele login daquele porteiro".
-- Relatório: .superpowers/sdd/facial-porteiros-report.md (branch feat/facial-porteiros).
--
-- APLICAR ANTES DO DEPLOY do código novo. Se o código subir primeiro, o Prisma passa a pedir as
-- colunas novas em todo SELECT de Facial_Devices e Interfone_Chamadas e o interfone/faciais quebram.
-- Aplicar, rodar 2026-12-01-facial-porteiros-verificacao.sql (todas as linhas OK) e só então publicar.
-- A API em produção (Prisma antigo) continua funcionando: colunas novas NULL/0, INSERT antigo não as cita.
--
-- O que faz (só ADD - nada é apagado nem reescrito):
--   1. Facial_Devices.interfone_porteiros TEXT NULL
--      JSON array de Funcionarios_Portaria.id que recebem as chamadas deste facial no console.
--      NULL = todos os porteiros (o comportamento de hoje; nenhum facial muda sem o síndico configurar).
--   2. Interfone_Chamadas.porteiros_ids TEXT NULL
--      Cópia da lista na hora em que a chamada vai para a portaria (quem pode ver/atender). NULL = todos.
--   3. Interfone_Chamadas.porteiros_salvaguarda TINYINT NOT NULL DEFAULT 0
--      1 = nenhum porteiro escolhido estava com o console aberto e a chamada tocou para todos.
--
-- Sem índice e sem FK: a lista é JSON (como interfone_blocos) e o porteiro excluído/desativado é
-- filtrado na hora da chamada. Idempotente: cada passo confere o information_schema. MySQL 8.4.
-- Sem ALGORITHM explícito: no MySQL 8.4 o ADD COLUMN no fim da tabela já sai INSTANT (sem cópia).

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Facial_Devices' AND COLUMN_NAME = 'interfone_porteiros') = 0,
  'ALTER TABLE `Facial_Devices` ADD COLUMN `interfone_porteiros` TEXT NULL',
  'SELECT ''Facial_Devices.interfone_porteiros: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_ids') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `porteiros_ids` TEXT NULL',
  'SELECT ''Interfone_Chamadas.porteiros_ids: ja existe'' AS passo_2');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_salvaguarda') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `porteiros_salvaguarda` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''Interfone_Chamadas.porteiros_salvaguarda: ja existe'' AS passo_3');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
