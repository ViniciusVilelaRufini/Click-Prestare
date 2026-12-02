-- Verificação de 2026-12-02-interfone-copia-facial.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'tabela Interfone_Facial_Copias' AS item,
  IF((SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Facial_Copias') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'colunas (id, id_condominio, id_device, conteudo, lido_em, criado_em)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Facial_Copias'
      AND COLUMN_NAME IN ('id', 'id_condominio', 'id_device', 'conteudo', 'lido_em', 'criado_em')) = 6, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'conteudo MEDIUMTEXT NOT NULL' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Facial_Copias' AND COLUMN_NAME = 'conteudo'
      AND DATA_TYPE = 'mediumtext' AND IS_NULLABLE = 'NO') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'indice unico un_ifcopia_device (id_device)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Facial_Copias' AND INDEX_NAME = 'un_ifcopia_device'
      AND NON_UNIQUE = 0 AND COLUMN_NAME = 'id_device') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'FK fk_ifcopia_device -> Facial_Devices ON DELETE CASCADE' AS item,
  IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_ifcopia_device'
      AND REFERENCED_TABLE_NAME = 'Facial_Devices' AND DELETE_RULE = 'CASCADE') = 1, 'OK', 'FALTA') AS status
UNION ALL
-- Logo depois de aplicar ainda não há cópia nenhuma.
SELECT 'nenhuma copia ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Interfone_Facial_Copias) = 0, 'OK', 'JA_TEM_COPIA') AS status;
