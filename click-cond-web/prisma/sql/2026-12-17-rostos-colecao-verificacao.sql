-- Verificação de 2026-12-17-rostos-colecao.sql. Só leitura.
-- As duas tabelas devem existir com as colunas, os índices e as FKs em cascata; logo depois de aplicar, 0 linhas.

SHOW CREATE TABLE `rostos_colecao`;
SHOW CREATE TABLE `rostos_achados`;

SELECT COUNT(*) AS rostos_colecao FROM `rostos_colecao`;
SELECT COUNT(*) AS rostos_achados FROM `rostos_achados`;
