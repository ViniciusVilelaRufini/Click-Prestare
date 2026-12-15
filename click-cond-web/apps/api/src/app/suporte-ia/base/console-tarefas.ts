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

## Receber uma encomenda
Dashboard > "Receber encomenda" (ou menu Encomendas > "Receber encomenda"). Abre a gaveta "Receber nova encomenda".
1. Opcional: "Foto da encomenda". A etiqueta é lida sozinha; confira o que foi preenchido.
2. "Código de Rastreio / Etiqueta" (opcional; tem "Escanear Etiqueta").
3. "Descrição do volume" (obrigatório), por exemplo "Caixa pequena Mercado Livre".
4. "Destinatário (Bloco / Apto)" (obrigatório).
5. "Recebido de (transportadora)", por exemplo Correios ou Amazon.
6. Clique em "Confirmar recebimento". O morador é avisado pelo app.
Na lista de Encomendas, a linha tem "Notificar", "Interfone" e "Corrigir unidade".
Entrega ao morador: botão de retirada na linha > "Registrar Retirada de Encomenda" > "Quem está retirando?" > "Confirmar Retirada". "Retirar Lote" entrega várias de uma vez.

## Entregador de aplicativo chegou (delivery)
Dashboard > "Entregador chegou" (ou menu Delivery > "+ Entregador chegou").
1. "Unidade": digite bloco e número (exemplo A106) e escolha na lista.
2. "Entregador": busque por nome, placa, telefone ou documento; se não existir, "Cadastrar novo entregador" (Nome, Telefone, Placa, CPF ou RG) e "Salvar entregador".
3. "Plataforma" (iFood, Rappi etc. ou "Outra").
4. "Entrega": "Entregador sobe" ou "Morador busca na portaria".
5. "Autorização": "Pedir ao morador pelo app" ou "Morador já autorizou (ligação/interfone)".
6. Clique no botão de registrar (o texto muda conforme a escolha: "Registrar e pedir autorização", "Registrar e liberar subida" ou "Registrar e deixar na portaria").
A entrega aparece na "Fila ativa". Clicando nela abre o detalhe com a linha do tempo e as ações ("Confirmar retirada", "Recusar entrega", "Cancelar registro (engano)"). "Liberar aqui não abre o portão pelo sistema": abra pelo meio de sempre.
Se aparecer "Ninguém tem o app — interfone", ligue para a unidade pelo interfone.

## Registrar uma ocorrência
Menu Ocorrências > "Registrar ocorrência". Na gaveta "Registrar nova ocorrência":
1. "Categoria" (obrigatório).
2. "Descrição detalhada": o que aconteceu, onde e quando.
3. Clique em "Registrar".
Depois a ocorrência aparece na lista com o status (Pendente, Ciente, Solucionado). Quem tem permissão pode "Marcar como ciente", "Solucionar", "Reabrir", "Responder publicamente" e "Conversar" com o morador.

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
