-- Segurança 11/12 (auditoria escritas, E3): prestador de serviço cadastrado pelo morador no app
-- ganha término obrigatório, bloqueio e autor, para nunca ficar no facial "para sempre".
--
-- Tabela: `Prestadores_servico` (model Prestadores_servico, sem @@map).
-- Colunas novas (todas opcionais para as linhas existentes):
--   data_hora_termino DATETIME NULL   -> fim do acesso. NULL = sem prazo (só cadastro do síndico/portaria).
--                                         O código grava fim de hoje quando o MORADOR cria sem informar,
--                                         e recusa mais de 365 dias. Vencido = sai do facial.
--   bloqueado         TINYINT NOT NULL DEFAULT 0 -> 1 = não vai ao facial (sai se estiver).
--   id_user           INT NULL        -> conta do morador que cadastrou pelo app; usada para revogar
--                                         na saída dele da unidade. NULL = cadastro da administração.
--
-- Idempotente: cada ALTER só roda se a coluna ainda não existe (INFORMATION_SCHEMA + PREPARE).
-- Aplicar ANTES do deploy do código novo (o Prisma lê as colunas). MySQL 8.4.
-- Rollback: ALTER TABLE `Prestadores_servico` DROP COLUMN `data_hora_termino`, DROP COLUMN `bloqueado`,
--           DROP COLUMN `id_user`; (só depois de voltar o código anterior).
--
-- Dados existentes: nada é preenchido. As linhas antigas criadas por morador não têm autor (id_user NULL)
-- e ficam sem término; a verificação lista quantas têm unidade e rosto para a administração revisar.

SET SESSION lock_wait_timeout = 10;

SET @db = DATABASE();

SET @sql = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'data_hora_termino') = 0,
  'ALTER TABLE `Prestadores_servico` ADD COLUMN `data_hora_termino` DATETIME NULL AFTER `dias_semana`',
  'SELECT ''data_hora_termino já existe'' AS info');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'bloqueado') = 0,
  'ALTER TABLE `Prestadores_servico` ADD COLUMN `bloqueado` TINYINT NOT NULL DEFAULT 0 AFTER `data_hora_termino`',
  'SELECT ''bloqueado já existe'' AS info');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Prestadores_servico' AND COLUMN_NAME = 'id_user') = 0,
  'ALTER TABLE `Prestadores_servico` ADD COLUMN `id_user` INT NULL AFTER `bloqueado`',
  'SELECT ''id_user já existe'' AS info');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Prestadores_servico' AND INDEX_NAME = 'Prestadores_servico_id_user_idx') = 0,
  'CREATE INDEX `Prestadores_servico_id_user_idx` ON `Prestadores_servico` (`id_user`)',
  'SELECT ''índice id_user já existe'' AS info');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
