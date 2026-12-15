/**
 * Base de conhecimento da IA de suporte — Dashboard, Visitantes, Prestadores e Interfone.
 * Markdown dentro de string TS (mesmo motivo de console-tarefas.ts). Escrito a partir das telas reais do
 * portaria-web; cada seção (## título) vira um ou mais pedaços do RAG.
 */
export const BASE_CONSOLE_PORTARIA = `
# Console da portaria: Dashboard, Visitantes, Prestadores e Interfone

## Cadastrar um visitante novo
Caminho mais rápido: Dashboard > "Liberar visitante" > aba "Novo visitante".
1. Em "Tipo", deixe "Visitante" (ou "Prestador", se for prestador de serviço).
2. Preencha "Nome completo". "Documento (CPF/RG)" é opcional, mas ajuda a achar a pessoa depois.
3. Foto do rosto: use "Câmera facial" (tira a foto pelo terminal facial) ou "Enviar arquivo". Sem foto, a pessoa não entra pelo reconhecimento facial.
4. Escolha o "Apartamento de Destino".
5. Confira "Liberado a partir de" e "Liberado até". Sem data de término, o acesso fica permanente.
6. Clique em "Confirmar Liberação".
Cadastro completo (documento, tag, dias da semana): menu Visitantes > botão "Cadastrar visitante". Preencha "1. Identificação e Destino" e "2. Biometria e Fotos" e escolha:
- "Cadastrar e liberar": libera na hora (gera PIN e manda para o facial);
- "Cadastrar e pedir autorização": cadastra sem liberar e pede a autorização ao morador pelo app.
Se a pessoa já veio antes, o sistema avisa "Pessoa já cadastrada" e oferece "Usar dados".

## Liberar um visitante que já tem cadastro
Dashboard > "Liberar visitante" > aba "Já cadastrado". Digite o nome ou CPF/RG em "Buscar Visitante Cadastrado", escolha a pessoa, confira o apartamento e o período e clique em "Confirmar Liberação".
No menu Visitantes, a linha da pessoa também tem as ações de registrar entrada e "Nova Visita" (outra unidade ou outra data).

## Liberar visitante com PIN (convite do morador)
O morador cria o convite no app e o visitante recebe um PIN de 6 dígitos.
1. Dashboard > "Validar PIN" (ou menu Visitantes > "Validar PIN").
2. Digite o código em "Digite o código PIN (6 dígitos)".
3. Aparece "Acesso Autorizado" com nome, destino, quem autorizou e o período de acesso.
4. Clique em "Confirmar Entrada". Se a pessoa já entrou, o mesmo PIN mostra "Confirmar Saída".
Mensagens comuns: "O período de validade deste código já expirou", "ainda não iniciou", "Entrada não permitida no dia de hoje", "bloqueado no condomínio". Veja o item sobre PIN que não funciona em problemas comuns.

## Dar baixa na saída (visitante ou prestador saindo)
Dashboard > "Dar baixa". Abre o painel "Registrar saída" com quem está no condomínio.
1. Busque por "Nome, documento ou unidade".
2. Clique em "Dar baixa" na linha da pessoa e confirme em "Registrar a saída?".
Atalho: no painel "Na portaria agora" do Dashboard, cada pessoa tem o botão "Baixa". Também dá para usar o PIN: "Validar PIN" > "Confirmar Saída".

## Cadastrar um prestador de serviço
Menu Prestadores > botão "Cadastrar prestador". O formulário é o mesmo do visitante, com "Regras de Prestador de Serviço" e "Categorias de Atuação" (obra, manutenção, diarista...).
Preencha nome, documento, apartamento de destino (ou condomínio todo), foto do rosto, dias e horário de acesso e clique em "Cadastrar e liberar" (ou "Cadastrar e pedir autorização").
Atalho para uma liberação rápida: Dashboard > "Liberar visitante" > "Novo visitante" > "Tipo: Prestador".
Funcionários do condomínio (porteiro, zelador, faxina) ficam em outro lugar: menu Gestão > Funcionários.

## Interfone
Menu Interfone: ligar para unidade, ligar para o facial (portão) e ver as chamadas de hoje. A chamada que chega toca no console e aparece no Dashboard; durante a chamada há "Abrir portão", "Tirar foto", "Mudo" e "Encerrar".
`;
