-- Verificação de 2026-12-11-pessoas-doc-origem.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'coluna pessoas.doc_origem VARCHAR(10) NULL' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pessoas' AND COLUMN_NAME = 'doc_origem'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 10 AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'nenhuma Pessoa com doc_origem fora de (null, ia)' AS item,
  IF((SELECT COUNT(*) FROM `pessoas` WHERE `doc_origem` IS NOT NULL AND `doc_origem` <> 'ia') = 0, 'OK', 'REVER') AS status;
