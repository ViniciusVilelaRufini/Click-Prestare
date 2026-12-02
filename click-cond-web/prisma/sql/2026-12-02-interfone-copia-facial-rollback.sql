-- Rollback de 2026-12-02-interfone-copia-facial.sql. SÓ depois de voltar o código para a versão sem a tabela.
-- ATENÇÃO: apaga as cópias de segurança. Facial configurado pelo "Usar como interfone" deixa de ter "Desfazer"
-- (volte o aparelho à mão antes, se precisar).
SET SESSION lock_wait_timeout = 10;
DROP TABLE IF EXISTS `Interfone_Facial_Copias`;
