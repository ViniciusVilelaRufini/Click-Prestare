-- Saneamento 02/12 (Boa Vista, condomínio 1; Bloco A 106 = apartamento 6). NÃO APLICADO: o dono quer ver antes.
-- Tudo no RDS ainda é dado de teste. Branch fix/visita-duplicada-baixa.
--
-- 1) Visita 1000092 (Vinícius Vilela, pessoa 2000029): da portaria virtual de 01/12 (janela até 02/12 02:59:59 UTC
--    = 23:59:59 de Brasília), entrada às 23:24 UTC e nunca fechada. Hoje a 1000096 nasceu ao lado e o app mostra dois
--    cards "No local". Fecha como o código novo fecha (encerrarVencidasComEntrada): saída = fim da janela (nunca antes
--    da entrada), sem liberação, PIN nem autorização remota, com a auditoria "encerrada automaticamente — nova visita".
-- 2) Erika Vilela: pessoas 2000022 (29/11) e 2000032 (02/12), ambas sem documento, na mesma unidade. Só MARCA a
--    duplicidade (linha em audit_logs). Fundir as duas mexe em visitas, Acessos_Facial (id_pessoa/id_pessoa_ref),
--    Consentimentos_Terceiros, credenciais e no rosto do terminal — fica para decisão do dono, fora deste arquivo.
--
-- Como aplicar (CloudShell + tunel.sh, conta 850401152034): rodar a seção 0 e conferir; rodar as seções 1 e 2; rodar a
-- seção 3 (todas as linhas 'OK'). Desfazer: seção 4 (comentada). Idempotente (as condições não repetem a escrita).

SET SESSION lock_wait_timeout = 10;

-- 0. PRÉ-VERIFICAÇÃO. Esperado: 1000092 com data_entrada preenchida e data_saida NULL; 1000096 aberta;
--    2000022 e 2000032 sem doc_identificacao.
SELECT id, id_pessoa, id_condominio, id_apartamento, data_hora_inicio, data_hora_termino, data_entrada, data_saida,
       liberado, codigo_acesso IS NOT NULL AS tem_pin, categorias
  FROM visitas
 WHERE id IN (1000092, 1000096);

SELECT p.id, p.nome, p.doc_identificacao, p.created_at,
       (SELECT COUNT(*) FROM visitas v WHERE v.id_pessoa = p.id) AS visitas,
       (SELECT GROUP_CONCAT(DISTINCT v.id_apartamento) FROM visitas v WHERE v.id_pessoa = p.id) AS apartamentos
  FROM pessoas p
 WHERE p.id IN (2000022, 2000032);

-- 1. CÓPIA para o rollback (fora da transação: CREATE TABLE faz commit implícito no MySQL).
CREATE TABLE IF NOT EXISTS `saneamento_2026_12_02_visitas` AS
SELECT id, data_saida, liberado, codigo_acesso, auth_status, auth_solicitado_em, auth_respondido_em, auth_respondido_por
  FROM visitas
 WHERE id = 1000092 AND data_saida IS NULL;

-- 2. ESCRITA.
START TRANSACTION;

-- 2a. Fecha a 1000092 no fim da janela. Esperado: 1 linha afetada (0 se já foi aplicado).
UPDATE visitas
   SET data_saida = GREATEST(data_hora_termino, data_entrada),
       liberado = 0,
       codigo_acesso = NULL,
       auth_status = NULL,
       auth_solicitado_em = NULL,
       auth_respondido_em = NULL,
       auth_respondido_por = NULL
 WHERE id = 1000092
   AND id_condominio = 1
   AND id_apartamento = 6
   AND id_pessoa = 2000029
   AND data_entrada IS NOT NULL
   AND data_saida IS NULL
   AND data_hora_termino IS NOT NULL
   AND data_hora_termino < UTC_TIMESTAMP();

-- 2b. Auditoria do encerramento (o mesmo texto do código novo), uma vez só.
INSERT INTO audit_logs (id_condominio, usuario_nome, autor_id, autor_tipo, acao, modulo, entidade_id, descricao, detalhes)
SELECT v.id_condominio, 'Sistema', NULL, 'sistema', 'CHECK_OUT', 'visitas', v.id,
       CONCAT('Visita de "', p.nome, '" (Bloco A · Apto 106) encerrada automaticamente — nova visita (1000096). ',
              'Saída registrada no fim da janela (saneamento de 02/12).'),
       CONCAT('{"origem":"saneamento_2026_12_02","motivo":"nova_visita","id_pessoa":', v.id_pessoa,
              ',"id_visita_nova":1000096,"data_saida":"', DATE_FORMAT(v.data_saida, '%Y-%m-%dT%H:%i:%sZ'), '"}')
  FROM visitas v
  JOIN pessoas p ON p.id = v.id_pessoa
 WHERE v.id = 1000092
   AND v.data_saida IS NOT NULL
   -- Só se foi ESTE saneamento que fechou (a cópia guarda a visita ainda aberta).
   AND EXISTS (SELECT 1 FROM saneamento_2026_12_02_visitas c WHERE c.id = v.id)
   AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entidade_id = 1000092 AND a.detalhes LIKE '%saneamento_2026_12_02%');

-- 2c. Marca a duplicidade da Erika (nada é fundido nem apagado), uma vez só.
INSERT INTO audit_logs (id_condominio, usuario_nome, autor_id, autor_tipo, acao, modulo, entidade_id, descricao, detalhes)
SELECT p.id_condominio, 'Sistema', NULL, 'sistema', 'PESSOA_DUPLICADA', 'visitantes', p.id,
       CONCAT('Cadastro duplicado: "', p.nome, '" (Pessoa 2000032) é a mesma da Pessoa 2000022 na unidade Bloco A · Apto 106, ',
              'as duas sem documento. Marcada no saneamento de 02/12; nada foi fundido.'),
       '{"origem":"saneamento_2026_12_02","motivo":"pessoa_duplicada_sem_documento","id_pessoa":2000032,"id_pessoa_original":2000022}'
  FROM pessoas p
 WHERE p.id = 2000032
   AND p.doc_identificacao IS NULL
   AND EXISTS (SELECT 1 FROM pessoas o WHERE o.id = 2000022 AND o.doc_identificacao IS NULL AND o.id_condominio = p.id_condominio)
   AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entidade_id = 2000032 AND a.detalhes LIKE '%pessoa_duplicada_sem_documento%');

COMMIT;

-- 3. VERIFICAÇÃO. Esperado: todas as linhas com status = 'OK'.
SELECT '1000092 fechada no fim da janela' AS item,
  IF((SELECT COUNT(*) FROM visitas WHERE id = 1000092 AND data_saida = GREATEST(data_hora_termino, data_entrada)
        AND liberado = 0 AND codigo_acesso IS NULL) = 1, 'OK', 'FALHOU') AS status
UNION ALL
SELECT '1000096 intacta (aberta)' AS item,
  IF((SELECT COUNT(*) FROM visitas WHERE id = 1000096 AND data_saida IS NULL) = 1, 'OK', 'MUDOU') AS status
UNION ALL
SELECT 'uma visita com entrada e sem saida da pessoa 2000029 no apto 6' AS item,
  IF((SELECT COUNT(*) FROM visitas WHERE id_pessoa = 2000029 AND id_apartamento = 6
        AND data_entrada IS NOT NULL AND data_saida IS NULL) <= 1, 'OK', 'AINDA_DUPLICADA') AS status
UNION ALL
SELECT 'auditoria do encerramento (1 linha)' AS item,
  IF((SELECT COUNT(*) FROM audit_logs WHERE entidade_id = 1000092 AND detalhes LIKE '%saneamento_2026_12_02%') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'marca da duplicidade da Erika (1 linha)' AS item,
  IF((SELECT COUNT(*) FROM audit_logs WHERE entidade_id = 2000032 AND detalhes LIKE '%pessoa_duplicada_sem_documento%') = 1, 'OK', 'FALTA') AS status
UNION ALL
SELECT 'pessoas 2000022 e 2000032 seguem existindo' AS item,
  IF((SELECT COUNT(*) FROM pessoas WHERE id IN (2000022, 2000032)) = 2, 'OK', 'MUDOU') AS status
UNION ALL
SELECT 'copia para rollback guardada' AS item,
  IF((SELECT COUNT(*) FROM saneamento_2026_12_02_visitas WHERE id = 1000092) = 1, 'OK', 'SEM_COPIA') AS status;

-- 4. ROLLBACK (descomente e rode só para desfazer).
-- START TRANSACTION;
-- UPDATE visitas v
--   JOIN saneamento_2026_12_02_visitas c ON c.id = v.id
--    SET v.data_saida = c.data_saida, v.liberado = c.liberado, v.codigo_acesso = c.codigo_acesso,
--        v.auth_status = c.auth_status, v.auth_solicitado_em = c.auth_solicitado_em,
--        v.auth_respondido_em = c.auth_respondido_em, v.auth_respondido_por = c.auth_respondido_por;
-- DELETE FROM audit_logs WHERE entidade_id IN (1000092, 2000032) AND detalhes LIKE '%saneamento_2026_12_02%';
-- COMMIT;
-- DROP TABLE IF EXISTS saneamento_2026_12_02_visitas;
