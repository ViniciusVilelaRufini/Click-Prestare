-- 22/12 (Monitoramento, avisos): câmeras do condomínio com as regras de aviso, e os avisos ao porteiro.
-- monitoramento_avisos guarda uma foto por aviso (bucket privado, pasta monitoramento/); a API apaga aviso e foto
--   depois de 30 dias. `chave_aberta` única impede dois avisos da mesma situação.
-- Tabelas novas vazias. Nada é apagado nem alterado. Idempotente. MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `monitoramento_cameras` (
  `id`                 INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`      INT          NOT NULL,
  `tipo`               VARCHAR(10)  NOT NULL,
  `nome`               VARCHAR(100) NOT NULL,
  `fabricante`         VARCHAR(20)  NULL,
  `ip`                 VARCHAR(253) NULL,
  `porta`              INT          NULL,
  `canal`              INT          NOT NULL DEFAULT 1,
  `api_user`           VARCHAR(100) NULL,
  `api_password`       VARCHAR(500) NULL,
  `id_area_social`     INT          NULL,
  `avisar_parado`      TINYINT      NOT NULL DEFAULT 0,
  `parado_seg`         INT          NOT NULL DEFAULT 120,
  `parado_de`          CHAR(5)      NOT NULL DEFAULT '22:00',
  `parado_ate`         CHAR(5)      NOT NULL DEFAULT '06:00',
  `avisar_sem_imagem`  TINYINT      NOT NULL DEFAULT 0,
  `avisar_carona`      TINYINT      NOT NULL DEFAULT 0,
  `id_device_passagem` INT          NULL,
  `sem_imagem_desde`   DATETIME(3)  NULL,
  `visto_em`           DATETIME(3)  NULL,
  `criado_em`          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_moncam_cond` (`id_condominio`),
  KEY `fk_moncam_area` (`id_area_social`),
  KEY `fk_moncam_device` (`id_device_passagem`),
  CONSTRAINT `fk_moncam_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_moncam_area` FOREIGN KEY (`id_area_social`) REFERENCES `Areas_Sociais` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_moncam_device` FOREIGN KEY (`id_device_passagem`) REFERENCES `Facial_Devices` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `monitoramento_avisos` (
  `id`            INT          NOT NULL AUTO_INCREMENT,
  `id_condominio` INT          NOT NULL,
  `id_camera`     INT          NULL,
  `camera_nome`   VARCHAR(100) NOT NULL,
  `tipo`          VARCHAR(20)  NOT NULL,
  `texto`         VARCHAR(255) NOT NULL,
  `foto`          VARCHAR(500) NULL,
  `situacao`      VARCHAR(15)  NOT NULL DEFAULT 'aberto',
  `chave_aberta`  VARCHAR(40)  NULL,
  `criado_em`     DATETIME(3)  NOT NULL,
  `ultima_em`     DATETIME(3)  NOT NULL,
  `resolvido_em`  DATETIME(3)  NULL,
  `resolvido_por` VARCHAR(255) NULL,
  `id_ocorrencia` INT          NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_monav_chave` (`chave_aberta`),
  KEY `idx_monav_cond` (`id_condominio`, `situacao`),
  KEY `idx_monav_camera` (`id_camera`, `tipo`),
  KEY `idx_monav_criado` (`criado_em`),
  CONSTRAINT `fk_monav_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_monav_camera` FOREIGN KEY (`id_camera`) REFERENCES `monitoramento_cameras` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: as duas tabelas existem e estão vazias.
SELECT (SELECT COUNT(*) FROM `monitoramento_cameras`) AS cameras, (SELECT COUNT(*) FROM `monitoramento_avisos`) AS avisos;
