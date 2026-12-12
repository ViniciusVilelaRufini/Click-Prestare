-- Verificação de 2026-12-11-sessao-versao.sql. Só leitura. Depois de aplicar: toda linha deve dizer OK.
SELECT 'coluna Users.sessao_versao INT NOT NULL DEFAULT 0' AS item,
       IF(COUNT(*) = 1, 'OK', 'PENDENTE') AS status
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users' AND COLUMN_NAME = 'sessao_versao'
   AND DATA_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0'
UNION ALL
SELECT 'usuários com versão nula ou negativa', IF(COUNT(*) = 0, 'OK', 'PENDENTE')
  FROM `Users` WHERE `sessao_versao` IS NULL OR `sessao_versao` < 0;
