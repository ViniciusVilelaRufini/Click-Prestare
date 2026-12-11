-- Verificação de 2026-12-11-plantao-alarmes.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'tabela Plantao_Alarmes' AS item,
  IF((SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Plantao_Alarmes') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'colunas de Plantao_Alarmes (22)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Plantao_Alarmes'
      AND COLUMN_NAME IN ('id', 'id_condominio', 'motivo', 'chave', 'titulo', 'corpo', 'origem_tipo', 'origem_id',
        'fila', 'passo', 'proximo_em', 'passo_iniciado_em', 'repeticoes', 'ultimo_evento_em', 'ciente_em',
        'ciente_por', 'ciente_nome', 'ciente_origem', 'encerrado_em', 'encerrado_motivo', 'created_at',
        'updated_at')) = 22, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'indices de Plantao_Alarmes (laco, chave, origem)' AS item,
  IF((SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Plantao_Alarmes'
      AND INDEX_NAME IN ('idx_palarme_laco', 'idx_palarme_chave', 'idx_palarme_origem')) = 3, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'FK fk_palarme_cond -> Condominios ON DELETE CASCADE' AS item,
  IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_palarme_cond'
      AND REFERENCED_TABLE_NAME = 'Condominios' AND DELETE_RULE = 'CASCADE') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'tabela Plantao_Alarmes_Toques (7 colunas)' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Plantao_Alarmes_Toques'
      AND COLUMN_NAME IN ('id', 'id_alarme', 'id_user', 'passo', 'canal', 'resultado', 'criado_em')) = 7, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'FK fk_ptoque_alarme -> Plantao_Alarmes ON DELETE CASCADE' AS item,
  IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_ptoque_alarme'
      AND REFERENCED_TABLE_NAME = 'Plantao_Alarmes' AND DELETE_RULE = 'CASCADE') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Users_Devices.alarme_versao/alarme_pronto/alarme_critico' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Users_Devices'
      AND COLUMN_NAME IN ('alarme_versao', 'alarme_pronto', 'alarme_critico') AND IS_NULLABLE = 'NO') = 3, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'nenhum aparelho com alarme ainda (esperado logo apos aplicar)' AS item,
  IF((SELECT COUNT(*) FROM Users_Devices WHERE alarme_versao > 0) = 0, 'OK', 'JA_TEM_LINHA') AS status;
