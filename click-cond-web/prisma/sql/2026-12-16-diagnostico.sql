-- 16/12 (IA de diagnóstico, entrega 1): fichas de diagnóstico do "Pedir ajuda".
-- diagnostico_execucoes: uma linha por execução de diagnóstico (quem pediu, o que foi verificado, achados e correções).
--   Some com o condomínio (FK ON DELETE CASCADE) e é apagada pela API depois de 180 dias (mesma retenção das
--   conversas de suporte). `verificacoes` guarda só {codigo, titulo, estado, texto}: o detalhe técnico não vai ao banco.
-- fotos_avaliacao: cache da avaliação de foto por hash (sha256 dos bytes); sem dado pessoal além do hash.
-- Tabelas novas, vazias. Nada é apagado. Idempotente (CREATE TABLE IF NOT EXISTS). MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo consulta estas tabelas; a API atual não as enxerga.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `diagnostico_execucoes` (
  `id`               VARCHAR(32)  NOT NULL,
  `id_condominio`    INT          NOT NULL,
  `ficha`            VARCHAR(24)  NOT NULL,
  `alvo_tipo`        VARCHAR(24)  NOT NULL,
  `alvo_id`          INT          NULL DEFAULT NULL,
  `alvo_rotulo`      VARCHAR(160) NOT NULL,
  `solicitante_tipo` VARCHAR(16)  NOT NULL,
  `solicitante_id`   INT          NULL DEFAULT NULL,
  `id_conversa`      INT          NULL DEFAULT NULL,
  `verificacoes`     TEXT         NOT NULL,
  `achados`          TEXT         NOT NULL,
  `correcoes`        TEXT         NOT NULL,
  `resolveu`         TINYINT      NULL DEFAULT NULL,
  `duracao_ms`       INT          NOT NULL,
  `criada_em`        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_diagexec_cond_criada` (`id_condominio`, `criada_em`),
  KEY `idx_diagexec_alvo` (`alvo_tipo`, `alvo_id`),
  CONSTRAINT `fk_diagexec_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `fotos_avaliacao` (
  `hash`        CHAR(64)    NOT NULL,
  `ok`          TINYINT     NOT NULL,
  `motivo`      VARCHAR(20) NULL DEFAULT NULL,
  `avaliada_em` DATETIME(3) NOT NULL,
  PRIMARY KEY (`hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- suporte_conversas: "Nova conversa/Arquivar" (arquivada_em) e "Limpar tela" (limpa_ate_id) do chat Pedir ajuda.
-- Idempotente: confere o information_schema antes de cada ADD COLUMN. Rodar numa única sessão (usa @sql).
SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_conversas' AND COLUMN_NAME = 'arquivada_em') = 0,
  'ALTER TABLE `suporte_conversas` ADD COLUMN `arquivada_em` DATETIME(3) NULL',
  'SELECT ''arquivada_em: ja existe'' AS passo');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_conversas' AND COLUMN_NAME = 'limpa_ate_id') = 0,
  'ALTER TABLE `suporte_conversas` ADD COLUMN `limpa_ate_id` INT NULL',
  'SELECT ''limpa_ate_id: ja existe'' AS passo');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: as duas tabelas devem aparecer com suas chaves (e as 2 colunas novas de suporte_conversas).
SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('diagnostico_execucoes', 'fotos_avaliacao');
