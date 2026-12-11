-- Verificação de 2026-12-11-visitas-termino-obrigatorio.sql. Só leitura.
-- Antes de aplicar: as contagens "sem_termino" mostram quantas linhas o script vai preencher.
-- Depois de aplicar: toda linha deve dizer OK.

SELECT 'visitas sem término' AS item, COUNT(*) AS qtd,
       IF(COUNT(*) = 0, 'OK', 'PENDENTE') AS status
  FROM `visitas` WHERE `data_hora_termino` IS NULL
UNION ALL
SELECT 'Visitantes (legada) sem término', COUNT(*), IF(COUNT(*) = 0, 'OK', 'PENDENTE')
  FROM `Visitantes` WHERE `data_hora_termino` IS NULL
UNION ALL
-- Prestador com término além de 1 ano e 1 dia depois da criação: não veio deste script (informativo).
SELECT 'visitas prestador com término > 366 dias (informativo)', COUNT(*), 'INFO'
  FROM `visitas` WHERE `is_prestador` = 1 AND `data_hora_termino` > `created_at` + INTERVAL 366 DAY
UNION ALL
-- Visitas que ainda valeriam hoje no portão (liberadas, término futuro) — conferir se fazem sentido.
SELECT 'visitas liberadas com término futuro (informativo)', COUNT(*), 'INFO'
  FROM `visitas` WHERE `liberado` = 1 AND `data_hora_termino` > UTC_TIMESTAMP();
