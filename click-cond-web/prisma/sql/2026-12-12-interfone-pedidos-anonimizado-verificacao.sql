-- Verificação de 2026-12-12-interfone-pedidos-anonimizado.sql. Só leitura.

SELECT 'Interfone_Pedidos.anonimizado_em' AS item,
       IF((SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'anonimizado_em') = 1,
          'OK', 'FALTA') AS status
UNION ALL
-- Quantos pedidos a primeira passada da rotina vai anonimizar (informativo).
SELECT CONCAT('pedidos com mais de 90 dias ainda não anonimizados: ',
              (SELECT COUNT(*) FROM `Interfone_Pedidos`
                WHERE `created_at` < UTC_TIMESTAMP() - INTERVAL 90 DAY)), 'INFO';
