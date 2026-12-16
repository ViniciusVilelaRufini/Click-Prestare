-- 16/12 (IA de diagnóstico, entrega 3): envios a pessoas pedidos pela IA de suporte e confirmados por um humano.
-- diagnostico_envios: uma linha por envio (push de teste, link de senha, pedido de foto nova, lembrete de biometria,
--   aviso ao síndico). Serve ao teto por alvo e por condomínio, ao registro e ao estado "foto a refazer" (último
--   pedido 'foto_nova' enviado cuja `ref` = sha256 do valor de `foto_pessoa` de agora).
--   Sem nome, e-mail, telefone ou foto: só ids, tipo, resultado e quem pediu.
--   Some com o condomínio (FK ON DELETE CASCADE) e é apagada pela API depois de 180 dias (mesma limpeza das
--   execuções do diagnóstico).
-- Tabela nova, vazia. Nada é apagado. Idempotente (CREATE TABLE IF NOT EXISTS). MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo consulta esta tabela; a API atual não a enxerga.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `diagnostico_envios` (
  `id`              INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`   INT          NOT NULL,
  `tipo`            VARCHAR(20)  NOT NULL,
  `alvo_tipo`       VARCHAR(16)  NOT NULL,
  `alvo_id`         INT          NOT NULL,
  `id_user`         INT          NULL DEFAULT NULL,
  `ref`             CHAR(64)     NULL DEFAULT NULL,
  `motivo`          VARCHAR(20)  NULL DEFAULT NULL,
  `resultado`       VARCHAR(12)  NOT NULL,
  `pedido_por_tipo` VARCHAR(16)  NOT NULL,
  `pedido_por_id`   INT          NULL DEFAULT NULL,
  `criado_em`       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_diagenv_alvo` (`alvo_tipo`, `alvo_id`, `tipo`, `criado_em`),
  KEY `idx_diagenv_cond` (`id_condominio`, `tipo`, `criado_em`),
  CONSTRAINT `fk_diagenv_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: a tabela deve aparecer (0 linhas) com os dois índices e a FK.
SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'diagnostico_envios';
SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'diagnostico_envios' GROUP BY INDEX_NAME;
