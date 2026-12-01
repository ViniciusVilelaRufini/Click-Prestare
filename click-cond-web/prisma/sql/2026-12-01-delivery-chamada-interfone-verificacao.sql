-- Verificação de 2026-12-01-delivery-chamada-interfone.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'delivery_atendimentos.id_chamada_interfone (INT NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND COLUMN_NAME = 'id_chamada_interfone'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'un_delivery_atendimento_chamada (UNIQUE em id_chamada_interfone)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_atendimentos' AND INDEX_NAME = 'un_delivery_atendimento_chamada'
      AND COLUMN_NAME = 'id_chamada_interfone' AND NON_UNIQUE = 0) = 1, 'OK', 'FALTA') AS status
UNION ALL
-- Nada mudou nos dados: nenhum atendimento ligado a chamada logo depois de aplicar.
SELECT 'nenhum atendimento ligado a chamada ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM delivery_atendimentos WHERE id_chamada_interfone IS NOT NULL) = 0, 'OK', 'JA_EM_USO') AS status;
