-- Verificação de 2026-12-01-chamada-cadastro.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'Interfone_Chamadas.id_visita_cadastro (INT NULL)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'id_visita_cadastro'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL) = 1, 'OK', 'FALTA') AS status
UNION ALL
-- Nada mudou nos dados: nenhuma chamada ligada a cadastro logo depois de aplicar.
SELECT 'nenhuma chamada com cadastro ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Interfone_Chamadas WHERE id_visita_cadastro IS NOT NULL) = 0, 'OK', 'JA_EM_USO') AS status;
