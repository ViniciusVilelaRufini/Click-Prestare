-- Confirmação do e-mail no cadastro público de síndico (11/12, decisão do dono; prof-4 A10).
-- `POST /sindico/signup` passa a criar a conta com Users.email_confirmado_em = NULL: sem token até o
-- síndico digitar o código enviado ao e-mail (mesmo desafio do MFA). Login de conta não confirmada só
-- devolve um código novo, nunca token.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo lê a coluna em todo findFirst de Users (sem ela, o
-- login inteiro dá 500). A API em produção (Prisma antigo) não enxerga a coluna: nada quebra.
-- Aplicar, rodar 2026-12-11-sindico-email-confirmado-verificacao.sql (todas as linhas OK) e só então publicar.
--
-- O que faz:
--   1. Users.email_confirmado_em DATETIME NULL (ADD COLUMN idempotente).
--   2. Marca como confirmadas TODAS as contas já existentes (para não trancar ninguém):
--      email_confirmado_em = created_at (ou agora, se faltar). Só toca linhas ainda NULL.
-- Contas criadas entre este script e o deploy (código antigo) ficam NULL: no 1º login recebem um código
-- (o mesmo que o MFA já pedia em aparelho novo). Para evitar até isso, rodar o passo 2 de novo logo
-- depois do deploy.
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users' AND COLUMN_NAME = 'email_confirmado_em') = 0,
  'ALTER TABLE `Users` ADD COLUMN `email_confirmado_em` DATETIME NULL DEFAULT CURRENT_TIMESTAMP AFTER `senha_alterada_em`',
  'SELECT ''Users.email_confirmado_em: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

UPDATE `Users`
   SET `email_confirmado_em` = COALESCE(`created_at`, NOW())
 WHERE `email_confirmado_em` IS NULL;
