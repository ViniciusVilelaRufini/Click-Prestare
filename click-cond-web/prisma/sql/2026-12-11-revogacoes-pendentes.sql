-- F5 (11/12): fila de revogação de acessos do morador que saiu da unidade.
-- A revogação (RevogarAcessosDoMoradorService) era best-effort: se falhasse depois do commit da edição, as
-- visitas, vagas, convites e veículos que o ex-morador cadastrou seguiam valendo. Agora a falha grava uma
-- linha aqui e o tick horário (RevogacoesPendentesService) refaz. O mesmo tick trata o vínculo VENCIDO
-- (Apartamentos_Users.vencimento < hoje): grava uma linha por (conta, unidade, vencimento), chave única,
-- e revoga uma vez só.
--
-- Ordem: pode ser aplicado antes OU depois do deploy. Sem a tabela, o código novo só registra erro no log do
-- tick (a revogação imediata continua igual a hoje). Aplicar, rodar
-- 2026-12-11-revogacoes-pendentes-verificacao.sql (todas as linhas OK).
--
-- Idempotente. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `Revogacoes_Pendentes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `chave` VARCHAR(191) NOT NULL,
  `tipo` VARCHAR(30) NOT NULL,
  `id_user` INT NOT NULL,
  `id_condominio` INT NOT NULL,
  `aptos` VARCHAR(500) NOT NULL,
  `origem` VARCHAR(150) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'pendente',
  `tentativas` INT NOT NULL DEFAULT 0,
  `ultimo_erro` VARCHAR(500) NULL,
  `criado_em` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `feito_em` DATETIME(0) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_revogacao_chave` (`chave`),
  KEY `idx_revogacao_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
