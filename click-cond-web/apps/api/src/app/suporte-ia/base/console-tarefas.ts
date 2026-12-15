/**
 * Base de conhecimento da IA de suporte — como fazer cada tarefa no console da portaria.
 * Markdown dentro de string TS (e não arquivo .md): vai junto no bundle do webpack sem config de assets
 * (o dist/assets é servido publicamente na raiz do site) e o jest lê o mesmo conteúdo que a produção.
 * Escrito a partir das telas reais do portaria-web (apps/portaria-web/src/app/**).
 */
export const BASE_CONSOLE_TAREFAS = `
# Como usar o console da portaria

## Onde fica cada coisa no console
O menu da esquerda tem os grupos:
- Principal: Dashboard e Interfone.
- Operação: Visitantes, Prestadores, Encomendas, Delivery e Ocorrências.
- Gestão: Moradores, Apartamentos, Veículos e Funcionários.
- Serviços: Comunicados, Áreas Sociais e Assembleias.
- Administrativo: Financeiro, Documentos, Relatórios e Configurações (alguns itens só aparecem para o síndico).
No alto do Dashboard ficam os atalhos: "Liberar visitante", "Validar PIN", "Receber encomenda", "Entregador chegou" e "Dar baixa".
O botão de Ajuda (Suporte Prestare) abre este chat. O passo a passo na tela destaca o próximo botão a clicar.

`;
