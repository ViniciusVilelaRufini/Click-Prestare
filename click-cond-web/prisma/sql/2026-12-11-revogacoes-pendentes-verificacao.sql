-- Verificação de 2026-12-11-revogacoes-pendentes.sql. Só leitura. Esperado: status = 'OK' nas duas primeiras.
SELECT 'tabela Revogacoes_Pendentes' AS item,
  IF((SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Revogacoes_Pendentes') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'índice único uq_revogacao_chave' AS item,
  IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Revogacoes_Pendentes' AND INDEX_NAME = 'uq_revogacao_chave'
      AND NON_UNIQUE = 0) >= 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT CONCAT('vínculos vencidos hoje (informativo, o tick revoga): ',
  (SELECT COUNT(*) FROM `Apartamentos_Users` WHERE `vencimento` < CURDATE())) AS item, 'INFO' AS status;
