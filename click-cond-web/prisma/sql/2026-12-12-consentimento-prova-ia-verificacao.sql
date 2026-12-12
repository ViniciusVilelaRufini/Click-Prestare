-- Verificação de 2026-12-12-consentimento-prova-ia.sql. Só leitura. Toda linha deve dizer OK.

SELECT c.item,
       IF((SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = c.tabela AND COLUMN_NAME = c.coluna) = 1,
          'OK', 'FALTA') AS status
  FROM (
    SELECT 'Consentimentos_Terceiros.id_chamada' AS item, 'Consentimentos_Terceiros' AS tabela, 'id_chamada' AS coluna
    UNION ALL SELECT 'Consentimentos_Terceiros.id_pedido', 'Consentimentos_Terceiros', 'id_pedido'
    UNION ALL SELECT 'Consentimentos_Terceiros.prova', 'Consentimentos_Terceiros', 'prova'
    UNION ALL SELECT 'Interfone_Pedidos.consentimento_prova', 'Interfone_Pedidos', 'consentimento_prova'
  ) AS c;
