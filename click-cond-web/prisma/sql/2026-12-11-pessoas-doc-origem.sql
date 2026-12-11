-- CPF dito à portaria virtual (11/12): a Pessoa nova criada pela IA (pedido autorizado pelo morador ou
-- cadastro pela chamada no app) passa a guardar o CPF falado (válido e de ninguém do condomínio), com o
-- selo `doc_origem = 'ia'` ("CPF informado à IA", não conferido). null = digitado/conferido por gente.
-- Quando o dono verdadeiro do CPF é cadastrado com outro nome, a Pessoa da IA perde o documento.
--
-- APLICAR ANTES DO DEPLOY do código novo. A API em produção (Prisma antigo) não enxerga a coluna nova:
-- nada quebra. Aplicar, rodar 2026-12-11-pessoas-doc-origem-verificacao.sql (todas as linhas OK) e só
-- então publicar.
--
-- O que faz (nada é apagado nem reescrito): pessoas.doc_origem VARCHAR(10) NULL (ADD COLUMN idempotente).
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pessoas' AND COLUMN_NAME = 'doc_origem') = 0,
  'ALTER TABLE `pessoas` ADD COLUMN `doc_origem` VARCHAR(10) NULL AFTER `doc_identificacao`',
  'SELECT ''pessoas.doc_origem: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
