/**
 * Base de conhecimento da IA de suporte — Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos.
 * Markdown dentro de string TS (mesmo motivo de console-tarefas.ts). Escrito a partir das telas reais do
 * portaria-web; cada seção (## título) vira um ou mais pedaços do RAG.
 */
export const BASE_CONSOLE_SERVICOS = `
# Console da portaria: Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos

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

`;
