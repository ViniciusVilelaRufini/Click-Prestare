-- 17/12 (fotos de rosto melhores, Entrega A): recorte no rosto e luz corrigida na cópia que vai ao terminal.
-- fotos_avaliacao (cache da avaliação por sha256 dos bytes) passa a guardar a caixa do rosto e o brilho:
--   rosto_esq, rosto_topo, rosto_larg, rosto_alt: frações da imagem endireitada pelo EXIF (parte visível da caixa);
--   brilho: Quality.Brightness do rosto;
--   caixa_lida = 1: linha escrita pelo código novo (caixa nula = não há um rosto só);
--   recortar = 1: a cópia que vai ao terminal sai recortada (só a origem `salvar` e o Resolver da Saúde marcam).
-- Moradores.foto_sem_prova_vida: refFoto(foto_pessoa) da selfie do titular tirada sem prova de vida (só a ficha mostra).
-- Colunas novas nulas ou com padrão 0: nada muda no que já existe. Nada é apagado. Idempotente. MySQL 8.4.
-- Rodar numa única sessão (usa @sql).
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'rosto_esq') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `rosto_esq` FLOAT NULL',
  'SELECT ''rosto_esq: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'rosto_topo') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `rosto_topo` FLOAT NULL',
  'SELECT ''rosto_topo: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'rosto_larg') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `rosto_larg` FLOAT NULL',
  'SELECT ''rosto_larg: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'rosto_alt') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `rosto_alt` FLOAT NULL',
  'SELECT ''rosto_alt: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'brilho') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `brilho` FLOAT NULL',
  'SELECT ''brilho: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'caixa_lida') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `caixa_lida` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''caixa_lida: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'fotos_avaliacao' AND COLUMN_NAME = 'recortar') = 0,
  'ALTER TABLE `fotos_avaliacao` ADD COLUMN `recortar` TINYINT NOT NULL DEFAULT 0',
  'SELECT ''recortar: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Moradores' AND COLUMN_NAME = 'foto_sem_prova_vida') = 0,
  'ALTER TABLE `Moradores` ADD COLUMN `foto_sem_prova_vida` CHAR(64) NULL',
  'SELECT ''foto_sem_prova_vida: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Conferência: as 8 colunas novas (7 em fotos_avaliacao e 1 em Moradores).
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND ((TABLE_NAME = 'fotos_avaliacao'
        AND COLUMN_NAME IN ('rosto_esq', 'rosto_topo', 'rosto_larg', 'rosto_alt', 'brilho', 'caixa_lida', 'recortar'))
    OR (TABLE_NAME = 'Moradores' AND COLUMN_NAME = 'foto_sem_prova_vida'));
