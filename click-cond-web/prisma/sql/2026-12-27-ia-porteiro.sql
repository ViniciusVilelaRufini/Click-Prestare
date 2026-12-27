-- 27/12 (IA do porteiro): placas lidas pela câmera LPR, placa ligada a visitante e passagem de turno.
-- placas_leituras e placas_visitantes: a API apaga depois de 90 dias. Nenhuma das três libera acesso.
-- Tabelas novas vazias. Nada é apagado nem alterado. Idempotente. MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `placas_leituras` (
  `id`            INT          NOT NULL AUTO_INCREMENT,
  `id_condominio` INT          NOT NULL,
  `id_device`     INT          NULL,
  `camera`        VARCHAR(100) NOT NULL,
  `placa`         VARCHAR(20)  NOT NULL,
  `placa_lida`    VARCHAR(20)  NOT NULL,
  `cor`           VARCHAR(20)  NULL,
  `marca`         VARCHAR(40)  NULL,
  `tipo`          VARCHAR(20)  NULL,
  `criado_em`     DATETIME(3)  NOT NULL,
  `ultima_em`     DATETIME(3)  NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_placalei_cond` (`id_condominio`, `criado_em`),
  KEY `idx_placalei_placa` (`id_condominio`, `placa`),
  KEY `fk_placalei_device` (`id_device`),
  KEY `idx_placalei_criado` (`criado_em`),
  CONSTRAINT `fk_placalei_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_placalei_device` FOREIGN KEY (`id_device`) REFERENCES `Facial_Devices` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `placas_visitantes` (
  `id`            INT         NOT NULL AUTO_INCREMENT,
  `id_condominio` INT         NOT NULL,
  `placa`         VARCHAR(20) NOT NULL,
  `id_pessoa`     INT         NOT NULL,
  `visto_em`      DATETIME(3) NOT NULL,
  `criado_em`     DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_placavis_cond_placa` (`id_condominio`, `placa`),
  KEY `fk_placavis_pessoa` (`id_pessoa`),
  KEY `idx_placavis_visto` (`visto_em`),
  CONSTRAINT `fk_placavis_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_placavis_pessoa` FOREIGN KEY (`id_pessoa`) REFERENCES `pessoas` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `turno_passagens` (
  `id`             INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`  INT          NOT NULL,
  `id_funcionario` INT          NULL,
  `nome`           VARCHAR(120) NOT NULL,
  `recado`         TEXT         NULL,
  `resumo`         TEXT         NOT NULL,
  `numeros`        JSON         NOT NULL,
  `criado_em`      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_turnopass_cond` (`id_condominio`, `criado_em`),
  CONSTRAINT `fk_turnopass_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: as três tabelas existem e estão vazias.
SELECT (SELECT COUNT(*) FROM `placas_leituras`) AS leituras, (SELECT COUNT(*) FROM `placas_visitantes`) AS visitantes, (SELECT COUNT(*) FROM `turno_passagens`) AS passagens;
