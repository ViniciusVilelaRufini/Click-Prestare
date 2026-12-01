-- A abertura depois do cadastro sai com a pessoa cadastrada (produção 01/12 15:55, Boa Vista, chamada 182).
-- O porteiro atendeu a facial_portaria, clicou "Cadastrar" (sem abrir) — Prestador "João Cléber" para
-- Bloco A · Apto 106 — e 4 s depois "Abrir portão" à parte: o evento saiu "Interfone portaria"
-- (origem interfone_direto, sem pessoa nem visita) e a auditoria "sem unidade". A chamada não guardava
-- o vínculo com o cadastro feito nela. Relatório: .superpowers/sdd/abrir-apos-cadastro-report.md
-- (branch fix/abrir-apos-cadastro).
--
-- APLICAR ANTES DO DEPLOY do código novo. Se o código subir primeiro, o Prisma passa a pedir a coluna
-- nova em todo SELECT de Interfone_Chamadas e o interfone inteiro (console, app, voz) quebra.
-- Aplicar, rodar 2026-12-01-chamada-cadastro-verificacao.sql (todas as linhas OK) e só então publicar.
-- A API em produção (Prisma antigo) continua funcionando: coluna nova NULL, INSERT antigo não a cita.
--
-- O que faz (só ADD - nada é apagado nem reescrito):
--   1. Interfone_Chamadas.id_visita_cadastro INT NULL
--      Visitas.id do cadastro feito NESTA chamada (porteiro no console, morador no app, "Ver portão" e
--      ligação do console para o facial); o mais recente vence. O "Abrir portão" à parte depois usa a
--      Pessoa dessa visita no evento e marca a entrada dela. NULL = nenhum cadastro na chamada (a
--      abertura segue genérica, como sempre).
--
-- Sem FK de propósito (como delivery_atendimentos.id_chamada_interfone): a visita pode ser apagada e a
-- chamada fica; a leitura confere a visita no condomínio da chamada. Sem índice: só lida pela chamada.
-- Idempotente: confere o information_schema. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'id_visita_cadastro') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `id_visita_cadastro` INT NULL',
  'SELECT ''Interfone_Chamadas.id_visita_cadastro: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
