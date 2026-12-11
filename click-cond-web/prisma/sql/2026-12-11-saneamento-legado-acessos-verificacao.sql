-- Verificação de 2026-12-11-saneamento-legado-acessos.sql. Só leitura.
-- Antes do saneamento: contagens do que será tocado. Depois: as linhas "deve ser 0" com status OK.
-- Ajustar @corte igual ao do script.
SET @corte = '2026-12-12 00:00:00';

SELECT 'veículos ativos de morador Sem unidade (deve ser 0)' AS item,
  (SELECT COUNT(*) FROM `Veiculos` v JOIN `Moradores` m ON m.id = v.id_morador
    WHERE v.ativo = 1 AND TRIM(COALESCE(m.apartamento, '')) = ''
      AND (m.id_user IS NULL OR NOT EXISTS (SELECT 1 FROM `Apartamentos_Users` au JOIN `Apartamentos` a ON a.id = au.id_apto
        WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio))) AS qtd
UNION ALL
SELECT 'fichas Sem unidade com tag_rfid/qrcode_acesso (deve ser 0)',
  (SELECT COUNT(*) FROM `Moradores` m
    WHERE (m.tag_rfid IS NOT NULL OR m.qrcode_acesso IS NOT NULL) AND TRIM(COALESCE(m.apartamento, '')) = ''
      AND (m.id_user IS NULL OR NOT EXISTS (SELECT 1 FROM `Apartamentos_Users` au JOIN `Apartamentos` a ON a.id = au.id_apto
        WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio)))
UNION ALL
SELECT 'credenciais de morador Sem unidade não revogadas (deve ser 0)',
  (SELECT COUNT(*) FROM `Credenciais_Acesso` c JOIN `Moradores` m ON m.id = c.id_pessoa
    WHERE c.tipo_pessoa = 'morador' AND c.revogada_em IS NULL AND TRIM(COALESCE(m.apartamento, '')) = ''
      AND (m.id_user IS NULL OR NOT EXISTS (SELECT 1 FROM `Apartamentos_Users` au JOIN `Apartamentos` a ON a.id = au.id_apto
        WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio)))
UNION ALL
SELECT 'prestadores anteriores ao corte sem término (deve ser 0)',
  (SELECT COUNT(*) FROM `Prestadores_servico` WHERE data_hora_termino IS NULL AND created_at < @corte)
UNION ALL
SELECT 'INFO: rostos de morador Sem unidade ainda gravados (somem no tickSyncRetry)',
  (SELECT COUNT(*) FROM `Moradores` m
    WHERE m.face_id IS NOT NULL AND TRIM(COALESCE(m.apartamento, '')) = ''
      AND (m.id_user IS NULL OR NOT EXISTS (SELECT 1 FROM `Apartamentos_Users` au JOIN `Apartamentos` a ON a.id = au.id_apto
        WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio)))
UNION ALL
SELECT 'REVER: tags do Guarita desativadas de morador Sem unidade (remover também no aparelho)',
  (SELECT COUNT(*) FROM `Tags` t JOIN `Veiculos` v ON v.id_tag = t.id JOIN `Moradores` m ON m.id = v.id_morador
    WHERE t.id_device IS NOT NULL AND TRIM(COALESCE(m.apartamento, '')) = ''
      AND (m.id_user IS NULL OR NOT EXISTS (SELECT 1 FROM `Apartamentos_Users` au JOIN `Apartamentos` a ON a.id = au.id_apto
        WHERE au.id_user = m.id_user AND a.id_condominio = m.id_condominio)));
