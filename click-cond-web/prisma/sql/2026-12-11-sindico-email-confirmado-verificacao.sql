-- Verificação de 2026-12-11-sindico-email-confirmado.sql. Só leitura. Esperado: todas as linhas com status = 'OK'
-- (logo depois do script; com o código novo no ar, contas novas não confirmadas aparecem como INFO).
SELECT 'coluna Users.email_confirmado_em DATETIME NULL' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users' AND COLUMN_NAME = 'email_confirmado_em'
      AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'contas criadas antes de hoje sem confirmação (deve ser 0)' AS item,
  IF((SELECT COUNT(*) FROM `Users` WHERE `email_confirmado_em` IS NULL AND `created_at` < CURDATE()) = 0,
     'OK', 'REVER') AS status
UNION ALL
SELECT CONCAT('contas aguardando confirmação (informativo): ',
  (SELECT COUNT(*) FROM `Users` WHERE `email_confirmado_em` IS NULL)) AS item, 'INFO' AS status;
