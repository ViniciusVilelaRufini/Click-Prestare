-- Segurança 11/12 (auditoria seg-visitas, A1): visita sem término nunca mais vale para sempre.
-- O código novo grava término padrão na criação/edição e trata término nulo como VENCIDO no portão,
-- no leitor facial, na escolha da visita e no Validar PIN. Este script preenche os nulos já gravados.
--
-- Tabelas: `visitas` (model Visitas, @@map("visitas")) e `Visitantes` (legada, sem @@map).
-- Datas no banco em UTC (o servidor roda em UTC); Brasília = UTC-3 (sem horário de verão desde 2019).
-- "Fim do dia em Brasília" de um instante T (UTC) =
--     TIMESTAMP(DATE(T - INTERVAL 3 HOUR), '23:59:59') + INTERVAL 3 HOUR
--
-- O que faz (só linhas com data_hora_termino IS NULL; nada é apagado):
--   visitante (is_prestador <> 1): término = fim do dia (Brasília) da data_hora_inicio, ou do created_at
--                                  se não houver início. Visitas antigas ficam vencidas: o portão nega.
--   prestador (is_prestador = 1):  término = fim do dia (Brasília) de created_at + 365 dias (a validade
--                                  "sempre" do interfone). Prestador criado há mais de 1 ano fica vencido.
--
-- SEM ROLLBACK DE DADOS: o valor nulo anterior não é guardado (era "para sempre", que é justamente o
-- estado inseguro). Para conferir o que vai mudar ANTES de aplicar, rode os SELECT COUNT(*) do arquivo
-- -verificacao.sql. Aplicar ANTES ou junto do deploy do código novo; idempotente (o WHERE só pega nulos).
-- MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

-- 1. Visitas — visitante
UPDATE `visitas`
   SET `data_hora_termino` =
       TIMESTAMP(DATE(COALESCE(`data_hora_inicio`, `created_at`) - INTERVAL 3 HOUR), '23:59:59') + INTERVAL 3 HOUR
 WHERE `data_hora_termino` IS NULL
   AND COALESCE(`is_prestador`, 0) <> 1;

-- 2. Visitas — prestador
UPDATE `visitas`
   SET `data_hora_termino` =
       TIMESTAMP(DATE(`created_at` + INTERVAL 365 DAY - INTERVAL 3 HOUR), '23:59:59') + INTERVAL 3 HOUR
 WHERE `data_hora_termino` IS NULL
   AND COALESCE(`is_prestador`, 0) = 1;

-- 3. Visitantes (legada) — visitante
UPDATE `Visitantes`
   SET `data_hora_termino` =
       TIMESTAMP(DATE(COALESCE(`data_hora_inicio`, `created_at`) - INTERVAL 3 HOUR), '23:59:59') + INTERVAL 3 HOUR
 WHERE `data_hora_termino` IS NULL
   AND COALESCE(`is_prestador`, 0) <> 1;

-- 4. Visitantes (legada) — prestador
UPDATE `Visitantes`
   SET `data_hora_termino` =
       TIMESTAMP(DATE(`created_at` + INTERVAL 365 DAY - INTERVAL 3 HOUR), '23:59:59') + INTERVAL 3 HOUR
 WHERE `data_hora_termino` IS NULL
   AND COALESCE(`is_prestador`, 0) = 1;
