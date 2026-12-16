/**
 * Base de conhecimento da IA de suporte — Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos.
 * Markdown dentro de string TS (mesmo motivo de console-tarefas.ts). Escrito a partir das telas reais do
 * portaria-web; cada seção (## título) vira um ou mais pedaços do RAG (~800 caracteres). Sem crase nem dólar-chave
 * dentro do texto (é uma template string).
 */
export const BASE_CONSOLE_SERVICOS = `
# Console da portaria: Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos

## Encomendas: visão geral
Menu Encomendas: recebimento, armazenamento e retirada de pacotes. Os quatro cartões do alto mostram "A chegar" (o morador avisou pelo app que vem um pacote), "Aguardando retirada", "Retiradas" e "Total registrado". Porteiro e síndico veem a mesma tela; só o síndico tem o botão de remover encomenda.
Filtros: abas "Todas", "A chegar", "Aguardando" e "Retiradas"; busca por volume, apto ou bloco; listas "Todas transportadoras" e "Todos os blocos". A legenda de armazenamento pinta a encomenda: recente (menos de 3 dias), atenção (3 a 6 dias) e crítico (7 dias ou mais).
Cada linha mostra volume, destinatário, "Recebido de", data, "Notificado" ou "Não notificado" e o status. O código de validação do entregador aparece como "Validação" no volume.

## Receber uma encomenda
Menu Encomendas > "Receber encomenda" (ou atalho do Dashboard). Abre a gaveta "Receber nova encomenda".
1. Opcional: "Tirar foto" da etiqueta. O sistema lê a etiqueta e preenche os campos; aparece "Preenchido pela etiqueta — confira".
2. Opcional: "Código de Rastreio / Etiqueta" (digite ou use "Escanear Etiqueta").
3. "Descrição do volume" (obrigatório), por exemplo "Caixa pequena Mercado Livre".
4. "Destinatário (Bloco / Apto)" (obrigatório).
5. Opcional: "Recebido de (transportadora)", com atalhos Correios, Amazon, Mercado Livre etc.
6. Clique em "Confirmar recebimento". O morador é avisado pelo app.
Erro "Descrição e apto destinatário são obrigatórios." = faltou o passo 3 ou 4.

## Entregar a encomenda ao morador (registrar a retirada)
Na linha da encomenda "Aguardando", clique em "Marcar retirada". Abre "Registrar Retirada de Encomenda".
1. "Quem está retirando?" (obrigatório): nome completo; o campo sugere os moradores da unidade.
2. "Relação/Vínculo" (obrigatório): Morador, Familiar, Pessoa Autorizada, Funcionário do morador ou Outro.
3. Opcionais: "Documento / RG", "Tirar Foto (Webcam)" (depois "Capturar") e "Assinatura Digital" (desenhe no quadro; "Limpar" apaga).
4. Clique em "Confirmar Retirada".
Erros: "Nome do retirante é obrigatório." e "Escolha a relação do retirante com o destinatário". Se outro posto já deu baixa, aparece aviso de já retirada e a lista recarrega. A linha passa a "Retirada", com "Recibo" para ver foto e assinatura depois.

## Retirar várias encomendas de uma vez (lote)
Na tabela (tela larga), marque a caixinha de cada encomenda "Aguardando" da MESMA unidade; as de outra unidade ficam desabilitadas. A caixinha do cabeçalho seleciona todas. Aparece uma barra preta embaixo com "Notificar Lote", "Retirar Lote", "Imprimir Etiquetas" e "Cancelar".
"Retirar Lote" abre o mesmo quadro da retirada (nome, relação, documento, foto, assinatura); um só registro vale para todas. Se alguma já tinha sido retirada, ela é pulada e o resumo informa quantas saíram. Em tela estreita não há caixinhas: dê baixa uma a uma em "Marcar retirada".

## Notificar o morador de novo
Na linha da encomenda "Aguardando" há o sino (no celular, o botão "Notificar"). Se ainda não foi avisada, o sino fica laranja e a coluna mostra "Não notificado"; depois do aviso mostra "Notificado" com a hora, e o sino passa a "Notificar o morador de novo". "Notificar Lote" avisa todas as selecionadas.
Aviso amarelo "Ninguém foi avisado: a unidade não tem morador com aviso de encomendas ligado no app ou WhatsApp" = nenhum morador da unidade recebeu; avise por interfone ou telefone. Se a encomenda já foi retirada (409), a lista recarrega.

## Corrigir a unidade de uma encomenda
Só em encomenda "Aguardando". Clique no lápis da linha (no celular, "Corrigir unidade"). Na janela "Corrigir unidade", escolha "Unidade certa" (obrigatório; sem isso aparece "Escolha a unidade certa.") e clique em "Salvar". Os moradores da unidade certa recebem o aviso da encomenda.

## Encomenda "A chegar": confirmar o recebimento
Quando o morador avisa pelo app que vem um pacote, ele entra como "A chegar". Quando o pacote chegar, na linha clique em "Receber": passa para "Aguardando" e o morador é avisado. Use a aba "A chegar" para filtrar só essas.

## Imprimir etiqueta, ver recibo e remover encomenda
"Imprimir etiqueta" (ícone da impressora na linha) abre uma etiqueta com o número da encomenda, destinatário e volume para colar no pacote; "Imprimir Etiquetas" na barra do lote imprime as selecionadas (libere pop-ups do navegador). Na encomenda retirada, "Recibo" mostra foto e assinatura do comprovante. A lixeira (remover) só aparece para o síndico e pede confirmação em "Remover encomenda".

## Delivery: visão geral
Menu Delivery: fila de entregas de aplicativo (iFood, Rappi etc.), entregadores e relatório. Abas: "Fila" (entregas ativas), "Hoje" (encerradas hoje), "Entregadores" e "Histórico e relatório" (só o síndico). A faixa de etapas no alto da Fila mostra quantas entregas há em cada passo (Agendada, Chegou, Aguardando morador, Liberada, Na portaria); clicar filtra a lista.
A busca encontra por unidade, nome, telefone ou placa (ex.: A 101 ou ABC1D23). Marcas: "Autoatendimento" (veio pelo QR do portão), "Interfone", "Ninguém tem o app — interfone" e "Parado há mais de 24 h". O painel de autoatendimento do condomínio só aparece para o síndico.

## Entregador de aplicativo chegou (delivery)
Dashboard > "Entregador chegou" ou Delivery > aba Fila > "+ Entregador chegou".
1. "Unidade" (obrigatório): digite bloco e número (A106) e clique na unidade na lista.
2. "Entregador" (obrigatório): busque por nome, placa, telefone ou documento e clique; entregador "Bloqueado" não pode ser escolhido.
3. Opcional: "Plataforma" (iFood, Rappi... ou "Outra").
4. "Entrega": "Entregador sobe" (padrão) ou "Morador busca na portaria".
5. Se sobe, "Autorização": "Pedir ao morador pelo app" (padrão) ou "Morador já autorizou (ligação/interfone)".
6. Opcional: "Observação".
7. Botão final: "Registrar e pedir autorização", "Registrar e liberar subida" ou "Registrar e deixar na portaria".

## Delivery: erros ao registrar e entregador novo
Mensagens do quadro: "Escolha a unidade da entrega.", "Escolha ou cadastre o entregador." e "Entregador bloqueado pelo síndico: escolha outro entregador."
Entregador novo sem sair do quadro: em "Entregador" clique em "Cadastrar novo entregador", preencha "Nome" (obrigatório, senão "Informe o nome do entregador."), Telefone, Placa e CPF ou RG, e clique em "Salvar entregador"; ele já fica escolhido. "Voltar à lista" desiste. O botão "Cancelar" do quadro fecha sem registrar.
Se houver ligação com o facial do portão, o quadro oferece "Ligar para o facial" e "Tirar foto" para anexar a foto da entrada.

## Delivery: acompanhar e liberar uma entrega da fila
Na aba Fila, clique na entrega: abre o painel com entregador, observações, botões e "Linha do tempo". O botão principal depende do status: Agendada = "Registrar chegada"; Chegou = "Pedir autorização ao morador" (ao lado, "Liberar subida" para quando o morador já autorizou por telefone ou interfone); Aguardando morador = "Liberar subida"; Liberada = "Entregador saiu"; Na portaria = formulário de retirada. Se o entregador veio sem identificação, use "Identificar entregador" ou "Trocar entregador".
Aviso "Liberar aqui não abre o portão pelo sistema": abra pelo meio de sempre. "Ninguém tem o app — interfone": ligue para a unidade.

## Delivery: confirmar retirada na portaria
Entrega "Morador busca na portaria" fica "Na portaria". Quando o morador desce, abra a entrega e no quadro de retirada: clique no nome do morador (botões da unidade) ou em "Outra pessoa" e digite em "Quem retirou?" (obrigatório); confira "Relação com o morador" (obrigatório; já vem "Morador" se clicou no botão); clique em "Confirmar retirada". A entrega vai para "Hoje" como concluída.

## Delivery: recusar ou cancelar uma entrega
No painel da entrega: "Recusar entrega" (disponível enquanto não foi liberada) ou "Cancelar aviso" / "Cancelar registro (engano)" (entrega já liberada ou na portaria, por exemplo registrada em duplicidade). Digite o motivo (obrigatório; ex.: pedido não reconhecido pelo morador) e clique em "Confirmar recusa" ou "Confirmar cancelamento". No cancelamento por engano o morador vê o motivo no app. "Voltar" desiste.

## Delivery: abas Hoje, Entregadores e Histórico
"Hoje": entregas encerradas hoje (concluídas, recusadas, canceladas); clique para ver o desfecho e a linha do tempo.
"Entregadores": lista de cadastrados com busca; "Editar" abre o quadro de edição (nome, telefone, CPF ou RG, plataforma, veículo; "Salvar alterações"). Porteiro e síndico cadastram e editam; só o síndico altera a "Situação" (Ativo ou Bloqueado, com "Motivo do bloqueio" obrigatório), e entregador bloqueado não é escolhido na fila.
"Histórico e relatório" (só síndico): período, concluídos, recusados, cancelados e tempo médio.

## Ocorrências: visão geral
Menu Ocorrências: registros de incidentes, manutenção e reclamações. Os cartões do alto (Pendentes, Em andamento, Solucionadas) são clicáveis e filtram a lista, como as abas. O status "Ciente" aparece na tela como "Em andamento". Cada cartão mostra número, status, categoria, "Pública" ou "Privada", autor, prioridade, prazo (SLA) e responsável. A lista atualiza sozinha a cada 30 segundos.
O botão "Categorias / SLA" lista o prazo e a prioridade de cada categoria (definidos pela Prestare; só leitura). Porteiro e síndico atendem; só o síndico alterna Pública/Privada e remove. Sem permissão aparece "Sem permissão para atender ocorrências".

## Registrar uma ocorrência
Menu Ocorrências > "Registrar ocorrência". Gaveta "Registrar nova ocorrência":
1. "Categoria" (obrigatório): cada categoria mostra a prioridade entre parênteses.
2. "Descrição detalhada" (obrigatório): o que aconteceu, onde e quando.
3. Clique em "Registrar".
Erro "Descrição e categoria são obrigatórios." = faltou um dos dois. A ocorrência entra "Pendente" com o prazo (SLA) da categoria.

## Atender uma ocorrência: ciente, responsável e solucionar
No cartão da ocorrência:
- Lista "Atribuir responsável": escolha o funcionário (grava na hora; "Não atribuída" tira).
- "Marcar como ciente": passa Pendente para "Em andamento". Pede confirmação.
- "Solucionar": conclui. Pede confirmação; em ocorrência crítica o aviso é reforçado.
- "Reabrir" (em solucionada): volta para Pendente.
Ocorrência aberta pelo monitor de dispositivos mostra "Fecha sozinho quando o aparelho voltar"; se o aparelho ainda estiver fora, o monitor abre outro chamado. Se outra pessoa mudou a ocorrência antes, a lista recarrega com aviso.

## Responder e conversar numa ocorrência
"Resposta/Atualização da administração": clique em "Responder publicamente" (ou "Editar resposta"), digite e clique em "Salvar"; o morador vê no app, com autor e hora.
"Conversar" abre o chat da ocorrência (mensagens ao morador); não aparece em ocorrência solucionada nem nas abertas pelo sistema. Digite em "Digite uma mensagem..." e envie. Mensagem "Esta sessão só lê a conversa": saia e entre de novo na portaria.
Só o síndico: etiqueta Pública/Privada (clique alterna a visibilidade para outros moradores) e "Remover" (tira do histórico, com confirmação).

## Comunicados: visão geral
Menu Comunicados: avisos do síndico e da administração, visíveis para todos os moradores. Mostra "Total publicados", "Últimos 7 dias" e "Mais recente"; comunicado com menos de 7 dias leva a etiqueta "Novo". Todos veem a lista. Publicar, editar e excluir é do síndico (e do funcionário do app com a permissão de comunicados); o porteiro de login e senha só lê e não vê esses botões. "Atualizar" aparece se a lista falhar ao carregar.

## Publicar, editar e excluir comunicado
Publicar: "Novo comunicado" > "Título" (obrigatório; sem ele aparece "Título é obrigatório.") > "Descrição" (opcional, detalhes) > "Publicar". Fica visível para todos os moradores.
Editar: no comunicado, clique no lápis, mude e clique em "Salvar alterações".
Excluir: clique na lixeira e confirme em "Excluir comunicado": sai do console e do app para sempre.

## Áreas Sociais: visão geral
Menu Áreas Sociais: espaços de lazer, regras de uso e reservas. Cartões: "Espaços Cadastrados", "Reservas Pendentes", "Reservas Aprovadas" e, onde há leitor facial, "Pessoas nas Áreas Agora". Duas abas: "Espaços de Lazer" (cartões dos espaços) e "Solicitações de Reserva" (com filtro "Ativas", "Pendentes" e "Todas").
Cada espaço mostra capacidade, "Reserva: Obrigatória" ou "Livre" e, com leitor, "N agora" ou "Vazio". Todos agendam pelo botão "Agendar"; cadastrar, editar e excluir espaço é do síndico e do funcionário do app (o porteiro só agenda).

## Agendar uma área social para um morador
Aba "Espaços de Lazer" > "Agendar" no cartão do espaço. Gaveta "Agendar Reserva".
1. "Apartamento do morador" (obrigatório): busque e clique na unidade.
2. "Data da reserva" (obrigatório): "Hoje", "Amanhã", "Depois de amanhã", "Próx. sábado" ou o campo de data; abaixo vê "Já ocupado neste dia".
3. "Horário" (obrigatório): período pronto, ou "Início" e "Término"; botões 1h a 4h.
4. Opcional: "Número de convidados" (não pode passar da capacidade).
5. "Confirmar Reserva". A reserva da portaria já nasce aprovada.
Avisos: "Não é possível reservar uma data ou horário que já passou." e "O horário de término deve ser maior que o de início."

## Aprovar, recusar e cancelar reservas de área social
Aba "Solicitações de Reserva". Filtro "Pendentes" mostra os pedidos dos moradores. Em cada pedido: "Aprovar" libera o horário; "Recusar" abre uma janela com "Motivo (opcional)" que o morador recebe na notificação. Reserva aprovada que ainda não aconteceu tem "Cancelar reserva" (pede confirmação; o horário fica livre). Em espaço que exige confirmação de presença, aparece "Confirmar presença"; sem confirmar até 30 min antes a reserva é cancelada sozinha.
Clicar no nome do espaço abre o detalhe: morador titular, outros moradores da unidade, regras e, em espaço com facial por reserva, a janela de acesso pelo facial.

## Cadastrar ou editar um espaço de lazer
Só síndico e funcionário do app. "Cadastrar Espaço" abre "Novo Espaço de Lazer"; no cartão, "Editar" abre "Editar Espaço de Lazer" e a lixeira exclui (com confirmação; reservas futuras precisam ser canceladas antes).
Campos: "Nome do Espaço" (obrigatório), "Capacidade Máxima", "Limite de reservas por apartamento no mês" (vazio = sem limite), foto (enviar arquivo ou colar URL), caixas "Exigir solicitação de reserva prévia", "Exigir aprovação manual do síndico" e "Exigir confirmação de presença até 30 min antes", "Horários de funcionamento" por dia e "Regras do Espaço" (o morador aceita antes de reservar).
O botão "Confirmar Cadastro" só liga com nome e ao menos um horário; atalho "08:00 às 22:00, todos os dias".

## Assembleias: visão geral
Menu Assembleias: convocações oficiais, votações e enquetes. Abas: "Assembleias Oficiais" (cartões divididos em "Próximas", "Já realizadas" e "Finalizadas") e "Enquetes Comunitárias". Clique em "Painel de Pautas →" para ver as pautas e os resultados. O resultado só aparece depois que a votação é encerrada ("Resultado disponível quando a votação for encerrada").
Agendar, criar enquete, pauta, finalizar e encerrar é do síndico (e do funcionário do app): o porteiro vê as assembleias e os resultados, sem os botões de gestão.

## Agendar (convocar) uma assembleia
"Agendar Assembleia" abre "Convocação de Assembleia". Preencha "Título Oficial", "Data" e "Horário" (ex.: 19:30), mais "Local Físico" OU "Link Videoconferência" (um dos dois basta); "Pauta Principal / Descrição" é opcional. Clique em "Concluir Agendamento" e confirme em "Convocar": todos os moradores são avisados na hora, com exatamente o texto preenchido.
Erro: "Informe título, data, horário e o local (ou o link da videoconferência)". Para cancelar uma assembleia ainda não finalizada, use a lixeira do cartão (Excluir).

## Criar uma enquete ou uma pauta de votação
Enquete: "Nova Enquete" (fora de assembleia). Pauta: no painel da assembleia, "+ Adicionar Pauta de Votação". Campos: "Pergunta / Título" (obrigatório), "Contexto / Detalhes" (só enquete), "Início (DD/MM/YYYY)" e "Término (DD/MM/YYYY)" (obrigatórios, com barras, término no mesmo dia ou depois), caixa "Somente proprietários" e "Opções de Voto" (mínimo 2; "+ Adicionar mais uma opção"; os × removem). Salve em "Confirmar Cadastro".
Erros: "Informe as datas de início e término no formato DD/MM/AAAA." e "O término precisa ser no mesmo dia ou depois do início."

## Encerrar votação, mapa de votação e finalizar assembleia
"Encerrar votação" (pauta) ou "Encerrar Imediatamente" (enquete) fecha antes do prazo e libera o resultado. Depois de encerrada, "Mapa de votação" mostra unidade, votante, vínculo, opção, data e situação de cada voto, com "Exportar CSV".
"Finalizar e Gerar ATA": anexe o "PDF da ATA" (até 15 MB) e clique em "Finalizar e publicar ATA". As pautas abertas são encerradas, a assembleia vai para "Finalizadas" (somente leitura) e a ATA fica em Documentos, aba "Atas de Assembleia". Não dá para desfazer.

## Documentos: visão geral e publicar
Menu Documentos: normas, regimentos e atas de assembleia, em PDF. Abas "Normas e Regimentos" e "Atas de Assembleia". Todos abrem os arquivos em "Abrir". Publicar e excluir é do síndico (e do funcionário do app); o porteiro de login e senha só lê.
Publicar: "+ Publicar Documento" > "Título do Documento" (obrigatório) > "Classificação" (obrigatório: "Normas, Convenção ou Regimento" ou "Ata Oficial de Assembleia"; ata avisa todos os moradores) > "Arquivo PDF" (até 15 MB) > "Disponibilizar". Sem classificação aparece "Escolha a classificação do documento".
Excluir: no cartão, "Excluir" e confirme: sai do console e do app.
`;
