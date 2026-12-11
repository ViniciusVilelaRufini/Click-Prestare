-- Portaria virtual (10/12): o nome como a IA ouviu, guardado só quando o pedido mostra a grafia do
-- cadastro achado pelo CPF (nome_falado). Bloqueio, vínculo da Pessoa, rosto e convite conferem este.
-- APLICADO no RDS sa-east-1 em 10/12/2026 (CloudShell + tunel.sh), antes do deploy da API.
ALTER TABLE Interfone_Pedidos ADD COLUMN nome_ouvido VARCHAR(120) NULL AFTER nome_falado;

-- Verificação:
-- SHOW COLUMNS FROM Interfone_Pedidos LIKE 'nome_%';
-- Rollback (só depois de voltar a API para uma versão sem a coluna):
-- ALTER TABLE Interfone_Pedidos DROP COLUMN nome_ouvido;
