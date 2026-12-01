-- Verificação de 2026-12-01-facial-porteiros.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'Facial_Devices.interfone_porteiros (TEXT NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Facial_Devices' AND COLUMN_NAME = 'interfone_porteiros'
      AND DATA_TYPE = 'text' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Interfone_Chamadas.porteiros_ids (TEXT NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_ids'
      AND DATA_TYPE = 'text' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Interfone_Chamadas.porteiros_salvaguarda (TINYINT NOT NULL DEFAULT 0)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'porteiros_salvaguarda'
      AND DATA_TYPE = 'tinyint' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0') = 1, 'OK', 'FALTA') AS status
UNION ALL
-- Nada mudou de comportamento: nenhum facial com porteiros escolhidos logo depois de aplicar.
SELECT 'nenhum facial direcionado ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Facial_Devices WHERE interfone_porteiros IS NOT NULL) = 0, 'OK', 'JA_CONFIGURADO') AS status;
