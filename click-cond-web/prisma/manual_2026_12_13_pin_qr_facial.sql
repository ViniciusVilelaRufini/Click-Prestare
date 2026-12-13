-- PIN e QR do visitante gravados no terminal facial.
-- Migração manual idempotente para MySQL 8 (RDS): pode ser reaplicada.
-- Execute antes do deploy da API. Sem FK física (padrão dos eventos): o
-- vínculo com device/pessoa/visita é lógico, só por índice.

SET @pqf_schema = DATABASE();

-- Facial_Devices.qr_no_facial: 'le' | 'nao_le' | NULL (ainda não sondado).
SET @pqf_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = @pqf_schema
      AND TABLE_NAME = 'Facial_Devices'
      AND COLUMN_NAME = 'qr_no_facial'
  ),
  'SELECT 1',
  'ALTER TABLE Facial_Devices ADD COLUMN qr_no_facial VARCHAR(8) NULL'
);
PREPARE pqf_stmt FROM @pqf_sql;
EXECUTE pqf_stmt;
DEALLOCATE PREPARE pqf_stmt;

-- Facial_Devices.ids_alheios: JSON array de IDs numéricos de 6 dígitos que
-- existem no aparelho e não são nossos.
SET @pqf_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = @pqf_schema
      AND TABLE_NAME = 'Facial_Devices'
      AND COLUMN_NAME = 'ids_alheios'
  ),
  'SELECT 1',
  'ALTER TABLE Facial_Devices ADD COLUMN ids_alheios TEXT NULL'
);
PREPARE pqf_stmt FROM @pqf_sql;
EXECUTE pqf_stmt;
DEALLOCATE PREPARE pqf_stmt;

CREATE TABLE IF NOT EXISTS Facial_Credenciais (
  id INT NOT NULL AUTO_INCREMENT,
  id_condominio INT NOT NULL,
  id_device INT NOT NULL,
  id_pessoa INT NOT NULL,
  id_visita INT NOT NULL,
  id_no_aparelho VARCHAR(20) NOT NULL,
  status VARCHAR(12) NOT NULL, -- 'gravada' | 'removida' | 'conflito' | 'erro'
  erro VARCHAR(255) NULL,
  gravada_em DATETIME(3) NULL,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  removido_em DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_faccred_device_id (id_device, id_no_aparelho),
  KEY idx_faccred_id_status (id_no_aparelho, status),
  KEY idx_faccred_visita (id_visita),
  KEY idx_faccred_pessoa (id_pessoa)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Facial_Credenciais.gravada_em: 1ª confirmação de gravação no aparelho. Linha
-- sem ela (tentativa nunca confirmada) não autoriza remover o ID do aparelho.
SET @pqf_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = @pqf_schema
      AND TABLE_NAME = 'Facial_Credenciais'
      AND COLUMN_NAME = 'gravada_em'
  ),
  'SELECT 1',
  'ALTER TABLE Facial_Credenciais ADD COLUMN gravada_em DATETIME(3) NULL AFTER erro'
);
PREPARE pqf_stmt FROM @pqf_sql;
EXECUTE pqf_stmt;
DEALLOCATE PREPARE pqf_stmt;

-- Índice para a geração do PIN (gerarPinUnicoVisita): credencial ainda no
-- aparelho com este ID ('gravada'/'erro').
SET @pqf_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = @pqf_schema
      AND TABLE_NAME = 'Facial_Credenciais'
      AND INDEX_NAME = 'idx_faccred_id_status'
  ),
  'SELECT 1',
  'CREATE INDEX idx_faccred_id_status ON Facial_Credenciais (id_no_aparelho, status)'
);
PREPARE pqf_stmt FROM @pqf_sql;
EXECUTE pqf_stmt;
DEALLOCATE PREPARE pqf_stmt;
