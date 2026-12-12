-- F8 (segurança 11/12): versão da sessão do app. Tokens do app levam `sv`; a JwtStrategy recusa token
-- cujo `sv` difere de Users.sessao_versao. Token sem `sv` (emitido antes) segue válido enquanto a versão for 0.
-- A versão sobe ao perder a última unidade, na troca/redefinição de senha e em "Sair de todos os aparelhos".
-- APLICAR ANTES DO DEPLOY: sem a coluna, a leitura da JwtStrategy falha e cai no fail-open (desliga também a
-- checagem de troca de senha) e o login do app não consegue carimbar a versão.
-- Idempotente: só adiciona se não existir.
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users' AND COLUMN_NAME = 'sessao_versao');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `Users` ADD COLUMN `sessao_versao` INT NOT NULL DEFAULT 0',
  'SELECT ''sessao_versao já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
