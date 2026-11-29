-- Verificação de 2026-11-29-portaria-autonoma-consentimento.sql. Esperado: status = 'OK'.
SELECT 'Interfone_Pedidos.consentimento_rosto' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'consentimento_rosto'
      AND DATA_TYPE = 'tinyint' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status;
