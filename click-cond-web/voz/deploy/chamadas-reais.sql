SELECT COUNT(*) total, SUM(ia_iniciada_em >= '2026-12-14') desde_1412, MAX(ia_iniciada_em) ultima FROM Interfone_Chamadas WHERE ia_iniciada_em IS NOT NULL;
SELECT id, tipo, ia_iniciada_em, TIMESTAMPDIFF(SECOND, ia_iniciada_em, encerrada_em) seg, LEFT(ia_resumo,160) resumo FROM Interfone_Chamadas WHERE ia_iniciada_em >= '2026-12-13' ORDER BY id;
