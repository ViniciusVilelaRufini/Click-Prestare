-- LGPD (varredura da portaria com IA, 12/12/2026): a auditoria anterior a 15/11 guardava o CPF
-- inteiro em `detalhes` ("documento":"12345678901" / "doc":"..."). O código atual já grava
-- mascarado ("***.***.*NN-NN"); isto alinha o legado ao mesmo formato. Reexecutável: o padrão só
-- casa CPF com os 11 dígitos à mostra.
UPDATE audit_logs
   SET detalhes = REGEXP_REPLACE(
         detalhes,
         '"(documento|doc)":"[0-9]{3}[.]?[0-9]{3}[.]?[0-9]([0-9]{2})-?([0-9]{2})"',
         '"$1":"***.***.*$2-$3"')
 WHERE detalhes REGEXP '"(documento|doc)":"[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}-?[0-9]{2}"';

-- Conferência: deve dar 0.
SELECT COUNT(*) AS cpf_em_claro_restante
  FROM audit_logs
 WHERE detalhes REGEXP '"(documento|doc)":"[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}-?[0-9]{2}"';
