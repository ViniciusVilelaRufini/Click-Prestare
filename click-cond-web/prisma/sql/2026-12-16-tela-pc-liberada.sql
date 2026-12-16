-- 16/12 (plano 2026-12-16-controle-remoto-pc, D9): liberação da tela inteira do computador (forma B).
-- Condominios.tela_pc_liberada: interruptor por condomínio que só a operadora da Prestare muda, no CRM
--   (aba Suporte, "Tela inteira do computador"), com auditoria. 0 = nada da forma B acontece no condomínio
--   (o poll não manda tela.habilitada, o CRM não lista PCs e iniciar-pc responde 403), nem com pedido do
--   porteiro. 1 = a operadora pode ver e controlar o PC da portaria onde o agente está instalado.
--   Começa DESLIGADA (0) em todos: o Boa Vista é ligado pela operadora no CRM, no dia da bancada.
--
-- Coluna nova com padrão. Nada é apagado e nenhum condomínio é ligado por este SQL. Idempotente (ADD COLUMN
-- conferido no information_schema). Rodar numa única sessão (usa @sql). MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê Condominios.tela_pc_liberada em todo SELECT
-- de Condominios sem `select`; sem a coluna, essas consultas quebram.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'tela_pc_liberada') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `tela_pc_liberada` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''tela_pc_liberada: ja existe'' AS passo');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: a coluna nova deve aparecer como tinyint, NOT NULL, padrão 0.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'tela_pc_liberada';
