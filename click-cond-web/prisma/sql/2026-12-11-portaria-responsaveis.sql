-- Responsáveis de plantão (11/12): quem a portaria virtual chama quando precisa de uma pessoa
-- (emergência, assunto do condomínio, visitante sem resposta, alarmes), com dias e horário de plantão.
-- Spec: docs/superpowers/specs/2026-12-10-portaria-autonoma-24h-design.md (seção 9).
--
-- APLICAR ANTES DO DEPLOY do código novo. A API em produção (Prisma antigo) não enxerga a tabela nem as
-- colunas novas: nada quebra. O código novo lê a tabela e grava as colunas de Interfone_Chamadas.
-- Aplicar, rodar 2026-12-11-portaria-responsaveis-verificacao.sql (todas as linhas OK) e só então publicar.
--
-- O que faz (nada é apagado nem reescrito):
--   1. CREATE TABLE Portaria_Responsaveis (FK em cascata para Condominios e Users).
--   2. Interfone_Chamadas.ia_responsavel_motivo e ia_responsaveis_tocados (ADD COLUMN idempotente).
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `Portaria_Responsaveis` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_condominio` INT NOT NULL,
  `id_user` INT NOT NULL,
  `papel` VARCHAR(20) NOT NULL,
  `ordem` INT NOT NULL DEFAULT 0,
  `emergencia` TINYINT NOT NULL DEFAULT 1,
  `condominio` TINYINT NOT NULL DEFAULT 1,
  `sem_resposta` TINYINT NOT NULL DEFAULT 0,
  `alarmes` TINYINT NOT NULL DEFAULT 1,
  `dias` VARCHAR(7) NOT NULL DEFAULT '0123456',
  `hora_inicio` CHAR(5) NULL,
  `hora_fim` CHAR(5) NULL,
  `ativo` TINYINT NOT NULL DEFAULT 1,
  `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_presp_cond` (`id_condominio`, `ordem`),
  CONSTRAINT `fk_presp_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_presp_user` FOREIGN KEY (`id_user`) REFERENCES `Users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsavel_motivo') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_responsavel_motivo` VARCHAR(20) NULL',
  'SELECT ''Interfone_Chamadas.ia_responsavel_motivo: ja existe'' AS passo_2a');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Chamadas' AND COLUMN_NAME = 'ia_responsaveis_tocados') = 0,
  'ALTER TABLE `Interfone_Chamadas` ADD COLUMN `ia_responsaveis_tocados` TEXT NULL',
  'SELECT ''Interfone_Chamadas.ia_responsaveis_tocados: ja existe'' AS passo_2b');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
