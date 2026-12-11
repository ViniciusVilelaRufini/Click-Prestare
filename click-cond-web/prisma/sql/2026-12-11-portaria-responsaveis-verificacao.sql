-- Verificação de 2026-12-11-portaria-responsaveis.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'tabela Portaria_Responsaveis' AS item,
  IF((SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Portaria_Responsaveis') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'colunas da tabela (15)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Portaria_Responsaveis'
      AND COLUMN_NAME IN ('id', 'id_condominio', 'id_user', 'papel', 'ordem', 'emergencia', 'condominio',
        'sem_resposta', 'alarmes', 'dias', 'hora_inicio', 'hora_fim', 'ativo', 'created_at', 'updated_at')) = 15, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'indice idx_presp_cond (id_condominio, ordem)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Portaria_Responsaveis' AND INDEX_NAME = 'idx_presp_cond'
      AND COLUMN_NAME IN ('id_condominio', 'ordem')) = 2, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'FK fk_presp_cond -> Condominios ON DELETE CASCADE' AS item,
  IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_presp_cond'
      AND REFERENCED_TABLE_NAME = 'Condominios' AND DELETE_RULE = 'CASCADE') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'FK fk_presp_user -> Users ON DELETE CASCADE' AS item,
  IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_presp_user'
      AND REFERENCED_TABLE_NAME = 'Users' AND DELETE_RULE = 'CASCADE') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Interfone_Chamadas.ia_responsavel_motivo VARCHAR(20) NULL' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsavel_motivo'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 20 AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Interfone_Chamadas.ia_responsaveis_tocados TEXT NULL' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsaveis_tocados'
      AND DATA_TYPE = 'text' AND IS_NULLABLE = 'YES') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'nenhum responsavel ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Portaria_Responsaveis) = 0, 'OK', 'JA_TEM_LINHA') AS status;
