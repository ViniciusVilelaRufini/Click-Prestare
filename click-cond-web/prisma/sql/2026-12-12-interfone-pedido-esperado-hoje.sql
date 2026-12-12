-- Portaria virtual (12/12, achado C16 da auditoria da IA): o selo "esperado hoje" sai do texto do motivo.
-- Antes a API colava "(esperado hoje)" no fim do motivo, que é texto livre ditado pelo visitante: quem dizia
-- "visita, esperado hoje" ganhava um selo igual ao verdadeiro. Agora o resultado da conferência (documento
-- dito = convite de hoje da unidade) fica nesta coluna e vai ao app, à central e ao push como campo próprio.
--
-- APLICAR ANTES DO DEPLOY da API nova: o Prisma novo grava e lê a coluna em todo pedido (sem ela, avisar_morador
-- e a tela do pedido dão 500). A API em produção (Prisma antigo) não enxerga a coluna: nada quebra.
-- Pedidos antigos ficam com 0 (o selo antigo, quando houve, segue no texto do motivo deles).
--
-- Idempotente. Rodar numa única sessão (usa @sql). MySQL 8.4.

SET SESSION lock_wait_timeout = 10;

SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Interfone_Pedidos' AND COLUMN_NAME = 'esperado_hoje') = 0,
  'ALTER TABLE `Interfone_Pedidos` ADD COLUMN `esperado_hoje` TINYINT NOT NULL DEFAULT 0 AFTER `consentimento_rosto`',
  'SELECT ''Interfone_Pedidos.esperado_hoje: ja existe'' AS passo_1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Verificação (1 linha, Type tinyint, Null NO, Default 0):
-- SHOW COLUMNS FROM Interfone_Pedidos LIKE 'esperado_hoje';
-- Rollback (só depois de voltar a API para uma versão sem a coluna):
-- ALTER TABLE Interfone_Pedidos DROP COLUMN esperado_hoje;
