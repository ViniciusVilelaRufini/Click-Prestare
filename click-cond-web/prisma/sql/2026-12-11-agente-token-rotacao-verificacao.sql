-- Verificação de 2026-12-11-agente-token-rotacao.sql: todas as linhas devem dizer OK.
SELECT 'Condominios.agent_token_anterior VARCHAR(64) NULL' AS item,
       IF(COUNT(*) = 1, 'OK', 'FALTA') AS status
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'agent_token_anterior'
   AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 64 AND IS_NULLABLE = 'YES'
UNION ALL
SELECT 'Condominios.agent_token_trocado_em DATETIME NULL',
       IF(COUNT(*) = 1, 'OK', 'FALTA')
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'agent_token_trocado_em'
   AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'YES';
