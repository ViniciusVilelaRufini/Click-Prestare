-- Backfill de origem e pessoa em Acessos_Facial (colunas de 2026-11-30-eventos-origem-pessoa.sql).
-- Design: docs/superpowers/specs/2026-11-30-eventos-origem-pessoa-design.md
--
-- Idempotente (so toca linhas com a coluna alvo IS NULL; nada legado e alterado): rodar
-- DUAS vezes - logo apos o ALTER e depois do deploy (pega o que a API antiga gravou
-- no intervalo). Aplicar por CloudShell + tunel, conta 850401152034, numa unica
-- sessao (usa tabela temporaria). Depois rodar 2026-11-30-eventos-origem-pessoa-backfill-verificacao.sql.
--
-- 0. Pre-checagem das faixas de id: se alguma linha der FALHA, NAO rodar a parte 2
--    (pessoa); a parte 1 (origem) pode rodar.
--
-- Fica NULL (nao da para deduzir com seguranca):
--   - origem de face_id 'desconhecido', 'ponte_auto' e de leituras do terminal facial cujo
--     face_id nao casa com nenhum padrao/cadastro (QR/PIN lido pelo facial sem cadastro;
--     cadastro ja apagado). Leitores caem no parse legado.
--   - id_chamada da abertura 'interfone' direta (so seria adivinhada por janela de tempo;
--     fica a heuristica de leitura chamadaDaAberturaDireta).
--   - id_visita dos negados/ponte de visitante gravados com o id da Pessoa (o evento nao
--     diz qual visita foi julgada) e dos cadastros de chamada com 0 ou 2+ visitas na janela.
--   - funcionario quando os dois lados (Moradores e Prestadores) casam id + condominio + nome,
--     ou nenhum casa.
--   - operador: sub e Users.id ou Funcionarios_Portaria.id e o evento nao diz qual.
--   - qualquer id que aponte para cadastro ja apagado (o JOIN nao casa).

-- 0. Pre-checagem -------------------------------------------------------------

SELECT 'Visitantes < 1M' item, IF(COALESCE(MAX(id),0) < 1000000,'OK','FALHA') status FROM Visitantes
UNION ALL SELECT 'visitas em [1M,2M)', IF(COALESCE(MIN(id),1000000) >= 1000000 AND COALESCE(MAX(id),0) < 2000000,'OK','FALHA') FROM visitas
UNION ALL SELECT 'pessoas >= 2M', IF(COALESCE(MIN(id),2000000) >= 2000000,'OK','FALHA') FROM pessoas;
-- Qualquer FALHA: não rodar a parte de pessoas (as regras de faixa abaixo); a de origem pode rodar.

-- 1. Origem (ordem importa: marcadores primeiro, depois tipo do aparelho) ------

UPDATE Acessos_Facial af JOIN Interfone_Pedidos p
   ON p.id = CAST(SUBSTRING(af.face_id, 18) AS UNSIGNED) AND p.id_condominio = af.id_condominio
   SET af.id_pedido = p.id, af.id_chamada = p.id_chamada
 WHERE af.face_id LIKE 'interfone:pedido:%' AND af.id_pedido IS NULL;
UPDATE Acessos_Facial SET origem = 'portaria_virtual' WHERE origem IS NULL AND face_id LIKE 'interfone:pedido:%';
UPDATE Acessos_Facial af JOIN Interfone_Chamadas c
   ON c.id = CAST(SUBSTRING(af.face_id, 20) AS UNSIGNED) AND c.id_condominio = af.id_condominio
   SET af.id_chamada = c.id WHERE af.face_id LIKE 'interfone:portaria:%' AND af.id_chamada IS NULL;
UPDATE Acessos_Facial SET origem = 'portaria_interfone' WHERE origem IS NULL AND face_id LIKE 'interfone:portaria:%';
UPDATE Acessos_Facial af JOIN Interfone_Chamadas c
   ON c.id = CAST(SUBSTRING(af.face_id, 19) AS UNSIGNED) AND c.id_condominio = af.id_condominio
   SET af.id_chamada = c.id WHERE af.face_id LIKE 'interfone:morador:%' AND af.id_chamada IS NULL;
UPDATE Acessos_Facial SET origem = 'morador_interfone' WHERE origem IS NULL AND face_id LIKE 'interfone:morador:%';
UPDATE Acessos_Facial SET origem = 'interfone_direto'  WHERE origem IS NULL AND face_id = 'interfone';
UPDATE Acessos_Facial SET origem = 'manual'            WHERE origem IS NULL AND face_id = 'trigger_manual';
UPDATE Acessos_Facial SET origem = 'qrcode_dinamico'   WHERE origem IS NULL AND (face_id LIKE 'cred:%' OR face_id = 'credencial_qr');
UPDATE Acessos_Facial SET origem = 'delivery_portao'   WHERE origem IS NULL AND (face_id LIKE 'delivery:%' OR face_id = 'delivery_portao');
UPDATE Acessos_Facial SET origem = 'guarita'           WHERE origem IS NULL AND tipo_dispositivo = 'guarita';
UPDATE Acessos_Facial SET origem = 'placa'             WHERE origem IS NULL AND tipo_dispositivo = 'lpr';
UPDATE Acessos_Facial SET origem = 'tag'               WHERE origem IS NULL AND tipo_dispositivo = 'tag_reader';
UPDATE Acessos_Facial SET origem = IF(tipo_pessoa IN ('visitante','prestador'), 'pin', 'qrcode')
 WHERE origem IS NULL AND tipo_dispositivo = 'qrcode_reader';
UPDATE Acessos_Facial SET origem = 'facial'
 WHERE origem IS NULL AND face_id REGEXP '^(morador|visitante|prestador_servico|pessoa)_[0-9]+$';
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.qrcode_acesso = af.face_id
   SET af.origem = 'qrcode' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('morador','funcionario');
-- Terminal facial com face_id = face_id do cadastro (user_id numérico do Control iD) → facial:
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.face_id = af.face_id
   SET af.origem = 'facial' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('morador','funcionario');
UPDATE Acessos_Facial af JOIN pessoas p ON p.id = af.id_pessoa AND p.face_id = af.face_id
   SET af.origem = 'facial' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('visitante','prestador');

-- 2. Pessoa (so apos a pre-checagem OK) ---------------------------------------

UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
   SET af.id_morador = m.id WHERE af.id_morador IS NULL AND af.tipo_pessoa = 'morador';
-- funcionario: prestador pelo face_id OU só um dos dois lados casa (id + condomínio + nome do snapshot)
UPDATE Acessos_Facial af JOIN Prestadores_servico p ON p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
   SET af.id_prestador = p.id
 WHERE af.id_prestador IS NULL AND af.id_morador IS NULL AND af.tipo_pessoa = 'funcionario'
   AND (af.face_id REGEXP '^prestador_servico_[0-9]+$' OR (af.nome_pessoa LIKE CONCAT(p.nome, '%')
        AND NOT EXISTS (SELECT 1 FROM Moradores m WHERE m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
                          AND LOWER(m.tipo) = 'funcionario' AND af.nome_pessoa LIKE CONCAT(m.nome, '%'))));
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
   SET af.id_morador = m.id
 WHERE af.id_morador IS NULL AND af.id_prestador IS NULL AND af.tipo_pessoa = 'funcionario'
   AND af.face_id NOT REGEXP '^prestador_servico_' AND af.nome_pessoa LIKE CONCAT(m.nome, '%')
   AND NOT EXISTS (SELECT 1 FROM Prestadores_servico p WHERE p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
                     AND af.nome_pessoa LIKE CONCAT(p.nome, '%'));
UPDATE Acessos_Facial af JOIN pessoas p ON p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
   SET af.id_pessoa_ref = p.id
 WHERE af.id_pessoa_ref IS NULL AND af.tipo_pessoa IN ('visitante','prestador','entregador') AND af.id_pessoa >= 2000000;
UPDATE Acessos_Facial af JOIN visitas v ON v.id = af.id_pessoa AND v.id_condominio = af.id_condominio
   SET af.id_visita = v.id, af.id_pessoa_ref = v.id_pessoa
 WHERE af.id_visita IS NULL AND af.tipo_pessoa IN ('visitante','prestador') AND af.id_pessoa BETWEEN 1000000 AND 1999999;
UPDATE Acessos_Facial af JOIN Visitantes vt ON vt.id = af.id_pessoa AND vt.id_condominio = af.id_condominio
   SET af.id_visitante = vt.id
 WHERE af.id_visitante IS NULL AND af.tipo_pessoa IN ('visitante','prestador') AND af.id_pessoa < 1000000;
-- Pedido com visita: a visita e a Pessoa dela
UPDATE Acessos_Facial af JOIN Interfone_Pedidos p ON p.id = af.id_pedido JOIN visitas v ON v.id = p.id_visita
   SET af.id_visita = v.id, af.id_pessoa_ref = COALESCE(af.id_pessoa_ref, v.id_pessoa)
 WHERE af.id_visita IS NULL AND p.tipo <> 'entrega';
-- Cadastro na chamada (portaria/morador): a visita da Pessoa com entrada a ±120 s, só se houver UMA
CREATE TEMPORARY TABLE tmp_acfac_visita AS
  SELECT af.id AS id_evento, MIN(v.id) AS id_visita, COUNT(*) AS n
    FROM Acessos_Facial af JOIN visitas v
      ON v.id_pessoa = af.id_pessoa_ref AND v.id_condominio = af.id_condominio
     AND v.data_entrada BETWEEN af.timestamp - INTERVAL 120 SECOND AND af.timestamp + INTERVAL 120 SECOND
   WHERE af.origem IN ('portaria_interfone','morador_interfone') AND af.id_visita IS NULL
   GROUP BY af.id;
UPDATE Acessos_Facial af JOIN tmp_acfac_visita t ON t.id_evento = af.id AND t.n = 1 SET af.id_visita = t.id_visita;
DROP TEMPORARY TABLE tmp_acfac_visita;
