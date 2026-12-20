-- Verificação de 2026-11-15-comunicado-segmentado.sql. SÓ LEITURA.
-- Esperado: cada linha com ok = 1. Todo ok sai 0 ou 1, nunca NULL.

-- 1 a 4. Comunicados: colunas novas.
SELECT 'Comunicados.alvo VARCHAR(10) NOT NULL DEFAULT ''todos''' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'alvo'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 10 AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = 'todos') AS ok;
SELECT 'Comunicados.exige_ciencia TINYINT NOT NULL DEFAULT 0' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'exige_ciencia'
      AND DATA_TYPE = 'tinyint' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0') AS ok;
SELECT 'Comunicados.anexos TEXT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'anexos'
      AND DATA_TYPE = 'text' AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados.lembrete_em DATETIME NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados' AND COLUMN_NAME = 'lembrete_em'
      AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'YES') AS ok;

-- 5. Comunicados_Destinos: tabela, colunas, índice e FKs.
SELECT 'Tabela Comunicados_Destinos (InnoDB)' AS item,
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND ENGINE = 'InnoDB') AS ok;
SELECT 'Comunicados_Destinos.id_comunicado INT NOT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND COLUMN_NAME = 'id_comunicado'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'NO') AS ok;
SELECT 'Comunicados_Destinos.bloco VARCHAR(50) NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND COLUMN_NAME = 'bloco'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 50 AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados_Destinos.id_apto INT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND COLUMN_NAME = 'id_apto'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados_Destinos.created_at' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND COLUMN_NAME = 'created_at'
      AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'NO') AS ok;
SELECT 'FK Comunicados_Destinos.id_comunicado -> Comunicados CASCADE' AS item,
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'Comunicados_Destinos' AND k.COLUMN_NAME = 'id_comunicado'
      AND k.REFERENCED_TABLE_NAME = 'Comunicados' AND r.DELETE_RULE = 'CASCADE') AS ok;
SELECT 'FK Comunicados_Destinos.id_apto -> Apartamentos CASCADE' AS item,
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'Comunicados_Destinos' AND k.COLUMN_NAME = 'id_apto'
      AND k.REFERENCED_TABLE_NAME = 'Apartamentos' AND r.DELETE_RULE = 'CASCADE') AS ok;
SELECT 'Indice idx_comu_dest_comu (id_comunicado)' AS item,
  (SELECT COUNT(*) FROM (SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Destinos' AND INDEX_NAME = 'idx_comu_dest_comu' AND NON_UNIQUE = 1
    GROUP BY INDEX_NAME HAVING GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) = 'id_comunicado') x) AS ok;

-- 6. Comunicados_Leituras: tabela, colunas, FKs e único.
SELECT 'Tabela Comunicados_Leituras (InnoDB)' AS item,
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND ENGINE = 'InnoDB') AS ok;
SELECT 'Comunicados_Leituras.id_comunicado INT NOT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'id_comunicado'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'NO') AS ok;
SELECT 'Comunicados_Leituras.id_user INT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'id_user'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados_Leituras.id_apto INT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'id_apto'
      AND DATA_TYPE = 'int' AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados_Leituras.nome_leitor VARCHAR(255) NOT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'nome_leitor'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 255 AND IS_NULLABLE = 'NO') AS ok;
SELECT 'Comunicados_Leituras.rotulo_unidade VARCHAR(120) NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'rotulo_unidade'
      AND DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH = 120 AND IS_NULLABLE = 'YES') AS ok;
SELECT 'Comunicados_Leituras.lido_em DATETIME NOT NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'lido_em'
      AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'NO') AS ok;
SELECT 'Comunicados_Leituras.ciente_em DATETIME NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'ciente_em'
      AND DATA_TYPE = 'datetime' AND IS_NULLABLE = 'YES') AS ok;
SELECT 'FK Comunicados_Leituras.id_comunicado -> Comunicados CASCADE' AS item,
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'Comunicados_Leituras' AND k.COLUMN_NAME = 'id_comunicado'
      AND k.REFERENCED_TABLE_NAME = 'Comunicados' AND r.DELETE_RULE = 'CASCADE') AS ok;
SELECT 'FK Comunicados_Leituras.id_user -> Users SET NULL' AS item,
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'Comunicados_Leituras' AND k.COLUMN_NAME = 'id_user'
      AND k.REFERENCED_TABLE_NAME = 'Users' AND r.DELETE_RULE = 'SET NULL') AS ok;
SELECT 'Comunicados_Leituras.id_apto sem FK' AS item,
  (SELECT COUNT(*) = 0 FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND COLUMN_NAME = 'id_apto'
      AND REFERENCED_TABLE_NAME IS NOT NULL) AS ok;
SELECT 'Unico un_comu_leit (id_comunicado, id_user)' AS item,
  (SELECT COUNT(*) FROM (SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Comunicados_Leituras' AND INDEX_NAME = 'un_comu_leit' AND NON_UNIQUE = 0
    GROUP BY INDEX_NAME HAVING GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) = 'id_comunicado,id_user') x) AS ok;

-- Informativo: todo comunicado existente deve estar com alvo = todos.
SELECT COUNT(*) AS comunicados_total, SUM(alvo = 'todos') AS com_alvo_todos FROM `Comunicados`;
