-- 15/12 (spec 2026-12-15-suporte-remoto-agente): suporte remoto. Todo pedido do painel de suporte (CRM)
-- vira uma linha: serve de fila do canal de agente, de histórico na tela, de prova de auditoria.
-- Tabela nova, vazia. Retenção de 90 dias (limpeza diária feita pela API).
--
-- APLICAR ANTES DO DEPLOY do código novo: o Prisma novo só consulta suporte_pedidos nas rotas novas do
-- suporte, mas o agente e o CRM novos dependem dela. A API atual (Prisma antigo) não a enxerga.
--
-- Nada é apagado. Idempotente (CREATE TABLE IF NOT EXISTS). Rodar numa única sessão. MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `suporte_pedidos` (
  `id`               VARCHAR(32)  NOT NULL,
  `id_condominio`    INT          NOT NULL,
  `id_device`        INT          NULL DEFAULT NULL,
  `acao`             VARCHAR(64)  NOT NULL,
  `args`             TEXT         NULL,
  `status`           VARCHAR(16)  NOT NULL DEFAULT 'pendente',
  `resultado`        LONGTEXT     NULL,
  `erro`             VARCHAR(500) NULL DEFAULT NULL,
  `solicitante_tipo` VARCHAR(16)  NOT NULL,
  `solicitante_id`   INT          NULL DEFAULT NULL,
  `solicitante_nome` VARCHAR(120) NOT NULL,
  `canal`            VARCHAR(16)  NOT NULL,
  `criado_em`        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `entregue_em`      DATETIME(3)  NULL DEFAULT NULL,
  `concluido_em`     DATETIME(3)  NULL DEFAULT NULL,
  `expira_em`        DATETIME(3)  NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_suped_cond_criado` (`id_condominio`, `criado_em`),
  KEY `idx_suped_cond_status` (`id_condominio`, `status`),
  KEY `idx_suped_device` (`id_device`),
  CONSTRAINT `fk_suped_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_suped_device` FOREIGN KEY (`id_device`) REFERENCES `Facial_Devices` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: a tabela deve aparecer com 3 índices (mais a PK) e 2 FKs.
SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_pedidos';
SELECT CONSTRAINT_NAME, REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suporte_pedidos' AND REFERENCED_TABLE_NAME IS NOT NULL;
