-- Verificação de 2026-12-11-prestadores-servico-termino.sql. Só leitura.
-- Depois de aplicar: as 3 colunas e o índice devem dizer OK.

SELECT 'coluna data_hora_termino' AS item, COUNT(*) AS qtd, IF(COUNT(*) = 1, 'OK', 'PENDENTE') AS status
  FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'data_hora_termino'
UNION ALL
SELECT 'coluna bloqueado', COUNT(*), IF(COUNT(*) = 1, 'OK', 'PENDENTE')
  FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'bloqueado'
UNION ALL
SELECT 'coluna id_user', COUNT(*), IF(COUNT(*) = 1, 'OK', 'PENDENTE')
  FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'id_user'
UNION ALL
SELECT 'índice id_user', COUNT(DISTINCT INDEX_NAME), IF(COUNT(DISTINCT INDEX_NAME) = 1, 'OK', 'PENDENTE')
  FROM INFORMATION_SCHEMA.STATISTICS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Prestadores_servico' AND INDEX_NAME = 'Prestadores_servico_id_user_idx';

-- Informativo (rodar depois de aplicar): prestadores com unidade e rosto, sem término e sem autor —
-- os antigos que um morador pode ter cadastrado. A administração revisa e exclui o que não vale mais.
SELECT COUNT(*) AS prestadores_com_unidade_e_rosto_sem_termino
  FROM `Prestadores_servico`
 WHERE `id_apartamento` IS NOT NULL AND `face_id` IS NOT NULL AND `data_hora_termino` IS NULL;
