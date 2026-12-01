-- Verificação de 2026-12-01-encomendas-chamada-interfone.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'Encomendas.id_chamada_interfone (INT NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'id_chamada_interfone'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'un_enc_chamada_interfone (UNIQUE em id_chamada_interfone)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND INDEX_NAME = 'un_enc_chamada_interfone'
      AND COLUMN_NAME = 'id_chamada_interfone' AND NON_UNIQUE = 0) = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Encomendas.observacao (VARCHAR(255) NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Encomendas' AND COLUMN_NAME = 'observacao'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 255 AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
-- Nada mudou nos dados: nenhuma encomenda ligada a chamada logo depois de aplicar.
SELECT 'nenhuma encomenda ligada a chamada ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Encomendas WHERE id_chamada_interfone IS NOT NULL) = 0, 'OK', 'JA_EM_USO') AS status;
