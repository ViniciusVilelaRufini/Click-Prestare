-- 15/12 (spec 2026-12-15-suporte-remoto-agente, seção 9): chat "Pedir ajuda" do console com o suporte da
-- Prestare. Duas tabelas novas, vazias. Retenção de 180 dias após resolvida (limpeza feita pela API;
-- as mensagens saem em cascata).
--
-- APLICAR ANTES DO DEPLOY do código novo: a API atual (Prisma antigo) não enxerga as tabelas e a API nova
-- consulta suporte_conversas nas rotas do "Pedir ajuda".
--
-- Nada é apagado. Idempotente (CREATE TABLE IF NOT EXISTS). Rodar numa única sessão. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `suporte_conversas` (
  `id`              INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`   INT          NOT NULL,
  `aberta_por_tipo` VARCHAR(24)  NOT NULL,
  `aberta_por_id`   INT          NULL DEFAULT NULL,
  `aberta_por_nome` VARCHAR(120) NOT NULL,
  `status`          VARCHAR(16)  NOT NULL DEFAULT 'aberta',
  `atendente_id`    INT          NULL DEFAULT NULL,
  `atendente_nome`  VARCHAR(120) NULL DEFAULT NULL,
  `contexto`        TEXT         NULL,
  `causa`           VARCHAR(32)  NULL DEFAULT NULL,
  `como_resolveu`   VARCHAR(500) NULL DEFAULT NULL,
  `criada_em`       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `atualizada_em`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `resolvida_em`    DATETIME(3)  NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_supconv_status_atual` (`status`, `atualizada_em`),
  KEY `idx_supconv_cond_criada` (`id_condominio`, `criada_em`),
  CONSTRAINT `fk_supconv_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `suporte_mensagens` (
  `id`          INT          NOT NULL AUTO_INCREMENT,
  `id_conversa` INT          NOT NULL,
  `autor_tipo`  VARCHAR(16)  NOT NULL,
  `autor_id`    INT          NULL DEFAULT NULL,
  `autor_nome`  VARCHAR(120) NOT NULL,
  `tipo`        VARCHAR(16)  NOT NULL DEFAULT 'texto',
  `texto`       TEXT         NOT NULL,
  `dados`       TEXT         NULL,
  `criada_em`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lida_em`     DATETIME(3)  NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_supmsg_conversa_id` (`id_conversa`, `id`),
  CONSTRAINT `fk_supmsg_conversa` FOREIGN KEY (`id_conversa`) REFERENCES `suporte_conversas` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: as duas tabelas devem aparecer; cada uma com 1 FK (Condominios e suporte_conversas).
SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('suporte_conversas', 'suporte_mensagens');
SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('suporte_conversas', 'suporte_mensagens')
    AND REFERENCED_TABLE_NAME IS NOT NULL;
