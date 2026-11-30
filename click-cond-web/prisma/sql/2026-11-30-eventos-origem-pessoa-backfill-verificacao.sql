-- Verificacao informativa do backfill (2026-11-30-eventos-origem-pessoa-backfill.sql): contagens do que ficou NULL.
-- Nao ha OK/FALHA aqui: o que sobra e esperado (ver cabecalho do backfill). Compare antes/depois da 2a rodada.

-- 1. Eventos sem origem, por tipo de dispositivo
SELECT tipo_dispositivo, COUNT(*) AS sem_origem
  FROM Acessos_Facial WHERE origem IS NULL GROUP BY tipo_dispositivo ORDER BY sem_origem DESC;

-- 2. Eventos com id_pessoa mas sem nenhuma coluna de pessoa, por tipo_pessoa
SELECT tipo_pessoa, COUNT(*) AS sem_coluna_de_pessoa
  FROM Acessos_Facial
 WHERE id_pessoa IS NOT NULL
   AND id_morador IS NULL AND id_pessoa_ref IS NULL AND id_visita IS NULL
   AND id_visitante IS NULL AND id_prestador IS NULL
 GROUP BY tipo_pessoa ORDER BY sem_coluna_de_pessoa DESC;

-- 3. Eventos interfone:* sem id_chamada (a abertura 'interfone' direta fica NULL de proposito)
SELECT face_id LIKE 'interfone:%' AS marcador_com_id, COUNT(*) AS sem_id_chamada
  FROM Acessos_Facial
 WHERE face_id LIKE 'interfone%' AND id_chamada IS NULL AND id_pedido IS NULL
 GROUP BY marcador_com_id;

-- 4. Total e cobertura geral
SELECT COUNT(*) AS total, SUM(origem IS NOT NULL) AS com_origem,
       SUM(id_morador IS NOT NULL OR id_pessoa_ref IS NOT NULL OR id_visita IS NOT NULL
           OR id_visitante IS NOT NULL OR id_prestador IS NOT NULL) AS com_pessoa
  FROM Acessos_Facial;
