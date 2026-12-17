-- 17/12 (fotos com IA, Entrega C — rosto duplicado ou trocado): coleção de rostos do Rekognition por condomínio.
-- rostos_colecao: liga cada FaceId da coleção `prestare-cond-<id>` (sa-east-1) a (pessoa_tipo, pessoa_id) e guarda
--   a `ref` (sha256 do valor de foto_pessoa) da foto indexada. `apagar = 1` = remoção na Amazon pendente
--   (refeita pelo tickPendentes). Sem nome, sem foto, sem documento.
-- rostos_achados: avisos "duplicado" (mesmo rosto em dois cadastros sem vínculo) e "trocado" (foto do cadastro não
--   bate com a foto aprovada no interfone). Um item por par (`par` = chavePar). Só aviso: nada é bloqueado.
-- Tabelas novas vazias. Nada é apagado nem alterado. Idempotente. MySQL 8.4.
--
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `rostos_colecao` (
  `id`                  INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`       INT          NOT NULL,
  `pessoa_tipo`         VARCHAR(12)  NOT NULL,
  `pessoa_id`           INT          NOT NULL,
  `face_id`             CHAR(36)     NOT NULL,
  `ref`                 CHAR(64)     NOT NULL,
  `indexado_em`         DATETIME(3)  NOT NULL,
  `apagar`              TINYINT      NOT NULL DEFAULT 0,
  `comparado_pedido_id` INT          NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rostocol_face` (`face_id`),
  KEY `idx_rostocol_pessoa` (`pessoa_tipo`, `pessoa_id`),
  KEY `idx_rostocol_cond` (`id_condominio`, `apagar`),
  CONSTRAINT `fk_rostocol_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `rostos_achados` (
  `id`            INT           NOT NULL AUTO_INCREMENT,
  `id_condominio` INT           NOT NULL,
  `tipo`          VARCHAR(10)   NOT NULL,
  `par`           VARCHAR(64)   NOT NULL,
  `a_tipo`        VARCHAR(12)   NOT NULL,
  `a_id`          INT           NOT NULL,
  `b_tipo`        VARCHAR(12)   NOT NULL,
  `b_id`          INT           NOT NULL,
  `semelhanca`    DECIMAL(5,2)  NOT NULL,
  `ref_a`         CHAR(64)      NOT NULL,
  `ref_b`         CHAR(64)      NULL DEFAULT NULL,
  `estado`        VARCHAR(10)   NOT NULL DEFAULT 'aberto',
  `criado_em`     DATETIME(3)   NOT NULL,
  `atualizado_em` DATETIME(3)   NOT NULL,
  `descartado_em` DATETIME(3)   NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rostoach_par` (`id_condominio`, `tipo`, `par`),
  KEY `idx_rostoach_cond` (`id_condominio`, `estado`),
  CONSTRAINT `fk_rostoach_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
