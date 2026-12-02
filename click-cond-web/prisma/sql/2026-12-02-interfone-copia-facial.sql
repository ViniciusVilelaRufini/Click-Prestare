-- "Usar como interfone" (02/12): cópia de segurança da configuração do facial antes de o Agente Local aplicar
-- a do Prestare (conta SIP, ajustes da bancada e vídeo). "Desfazer" no console reaplica esta cópia.
-- Relatório: .superpowers/sdd/usar-como-interfone-report.md (branch feat/usar-como-interfone).
--
-- APLICAR ANTES DO DEPLOY do código novo. Só a tela nova e as rotas novas do interfone usam a tabela (nenhum
-- SELECT de Facial_Devices muda), mas sem ela o "Usar como interfone" falha ao guardar a cópia e, sem cópia
-- salva, nada é aplicado no aparelho. A API em produção (Prisma antigo) não enxerga a tabela: nada quebra.
-- Aplicar, rodar 2026-12-02-interfone-copia-facial-verificacao.sql (todas as linhas OK) e só então publicar.
--
-- O que faz (só CREATE - nada é apagado nem reescrito):
--   Interfone_Facial_Copias: uma linha por facial (un_ifcopia_device), JSON da configuração lida
--   (`conteudo`, com a senha SIP que estava no aparelho - nunca sai na API nem na auditoria), quando o
--   aparelho foi lido (`lido_em`) e quando a cópia foi guardada (`criado_em`).
--   FK em cascata para Facial_Devices (excluir o facial apaga a cópia).
--
-- Idempotente (IF NOT EXISTS). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `Interfone_Facial_Copias` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `id_condominio` INT NOT NULL,
  `id_device` INT NOT NULL,
  `conteudo` MEDIUMTEXT NOT NULL,
  `lido_em` DATETIME(0) NULL,
  `criado_em` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `un_ifcopia_device` (`id_device`),
  INDEX `idx_ifcopia_cond` (`id_condominio`),
  CONSTRAINT `fk_ifcopia_device` FOREIGN KEY (`id_device`) REFERENCES `Facial_Devices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
