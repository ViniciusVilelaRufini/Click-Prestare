-- Verificação de 2026-11-28-portaria-autonoma-ia.sql. Esperado: todas as linhas com status = 'OK'.
SELECT 'Interfone_Chamadas.ia_iniciada_em' AS item,
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_iniciada_em') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'Interfone_Chamadas.ia_chamando_em',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_chamando_em') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Chamadas.ia_classificacao',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_classificacao') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Chamadas.ia_metricas',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_metricas') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Pedidos.documento',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'documento') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Pedidos.empresa',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'empresa') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Pedidos.cadastrar',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'cadastrar') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Pedidos.id_visita',
  IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'id_visita') = 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Chamadas.idx_ifc_ia_iniciada',
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND INDEX_NAME = 'idx_ifc_ia_iniciada') >= 1, 'OK', 'FALTA')
UNION ALL
SELECT 'Interfone_Pedidos.idx_ipd_visita',
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND INDEX_NAME = 'idx_ipd_visita') >= 1, 'OK', 'FALTA');
