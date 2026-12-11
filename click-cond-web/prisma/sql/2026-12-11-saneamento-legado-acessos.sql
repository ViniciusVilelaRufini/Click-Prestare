-- F6 (11/12): saneamento ÚNICO do que já existia antes do deploy da revogação na saída da unidade.
-- A revogação nova só dispara na próxima mudança de unidade; o legado ficou:
--   A. moradores que já estavam "Sem unidade" (linha sem bloco/apto e conta sem NENHUM vínculo com
--      unidade do condomínio) com veículo/tag ativos (abrem a LPR e o leitor de tag), tag/QR fixo na
--      ficha e QR do app/carteira não revogados; o rosto só sai no próximo sync;
--   B. Prestadores_servico antigos sem término (data_hora_termino NULL): ganham término de 365 dias a
--      partir de agora (não revoga: diarista antiga legítima continua entrando até lá; renovar é com o
--      síndico).
--
-- Mesmo critério do código (facial/morador-sem-unidade.util.ts: moradorSemUnidade): linha com
-- apartamento vazio E (sem conta OU conta sem Apartamentos_Users em unidade daquele condomínio).
--
-- QUANDO: logo DEPOIS do deploy do código novo (fix/final-furos). Antes, rodar a verificação
-- (2026-12-11-saneamento-legado-acessos-verificacao.sql) para ver as contagens; depois, rodar de novo
-- (A deve zerar; B deve zerar para @corte).
-- @corte: data/hora (UTC) do deploy. Prestador criado depois do deploy já nasce com término pelo código
-- novo (o NULL que restar depois do corte é cadastro da administração "sem prazo", que não é tocado).
--
-- Idempotente: cada UPDATE só pega o que ainda está ativo/sem término. MySQL 8.4. Uma única sessão
-- (usa tabela temporária e variáveis).
-- Rollback: não há volta automática; as linhas afetadas ficam em _f6_moradores (enquanto a sessão
-- durar) e cada UPDATE devolve a contagem. Tag do módulo Guarita (Tags.id_device não nulo) precisa
-- também da remoção NO APARELHO: a verificação lista quantas (remover pelo console/Guarita).

SET SESSION lock_wait_timeout = 10;
SET @corte = '2026-12-12 00:00:00';  -- AJUSTAR para a hora (UTC) do deploy antes de rodar.
SET @agora = UTC_TIMESTAMP();

DROP TEMPORARY TABLE IF EXISTS _f6_moradores;
CREATE TEMPORARY TABLE _f6_moradores (id INT PRIMARY KEY) ENGINE=Memory;
INSERT INTO _f6_moradores (id)
SELECT m.id FROM `Moradores` m
WHERE m.id_condominio IS NOT NULL
  AND TRIM(COALESCE(m.apartamento, '')) = ''
  AND (
    m.id_user IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM `Apartamentos_Users` au
      JOIN `Apartamentos` a ON a.id = au.id_apto
      WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio
    )
  );
SELECT COUNT(*) AS a0_moradores_sem_unidade FROM _f6_moradores;

-- A1. Tags dos veículos ativos dessas linhas (lidas antes de desativar o veículo).
UPDATE `Tags` t
JOIN `Veiculos` v ON v.id_tag = t.id
JOIN _f6_moradores f ON f.id = v.id_morador
SET t.ativo = 0
WHERE t.ativo = 1 AND v.ativo = 1;
SELECT ROW_COUNT() AS a1_tags_desativadas;

-- A2. Veículos (placa da LPR).
UPDATE `Veiculos` v
JOIN _f6_moradores f ON f.id = v.id_morador
SET v.ativo = 0
WHERE v.ativo = 1;
SELECT ROW_COUNT() AS a2_veiculos_desativados;

-- A3. Tag e QR fixo da ficha.
UPDATE `Moradores` m
JOIN _f6_moradores f ON f.id = m.id
SET m.tag_rfid = NULL, m.qrcode_acesso = NULL
WHERE m.tag_rfid IS NOT NULL OR m.qrcode_acesso IS NOT NULL;
SELECT ROW_COUNT() AS a3_fichas_sem_tag_qr;

-- A4. QR do app e passes da carteira (credencial de morador ativa).
UPDATE `Credenciais_Acesso` c
JOIN _f6_moradores f ON f.id = c.id_pessoa
SET c.revogada_em = @agora
WHERE c.tipo_pessoa = 'morador' AND c.revogada_em IS NULL;
SELECT ROW_COUNT() AS a4_credenciais_revogadas;

-- A5. Rosto: marca pendente; o tickSyncRetry (30 min) roda o syncMorador, que tira dos terminais quem
-- está "Sem unidade".
UPDATE `Moradores` m
JOIN _f6_moradores f ON f.id = m.id
SET m.face_sync_status = 'pending'
WHERE m.face_id IS NOT NULL AND (m.face_sync_status IS NULL OR m.face_sync_status <> 'pending');
SELECT ROW_COUNT() AS a5_rostos_para_remover;

-- B. Prestadores antigos sem término: 365 dias a partir de agora (teto do código).
UPDATE `Prestadores_servico`
SET data_hora_termino = DATE_ADD(@agora, INTERVAL 365 DAY)
WHERE data_hora_termino IS NULL AND created_at < @corte;
SELECT ROW_COUNT() AS b_prestadores_com_termino;

DROP TEMPORARY TABLE IF EXISTS _f6_moradores;
