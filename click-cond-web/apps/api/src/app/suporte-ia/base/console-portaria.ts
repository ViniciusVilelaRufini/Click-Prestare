/**
 * Base de conhecimento da IA de suporte — Dashboard, Visitantes, Prestadores e Interfone.
 * Markdown dentro de string TS (mesmo motivo de console-tarefas.ts). Escrito a partir das telas reais do
 * portaria-web; cada seção (## título) vira um ou mais pedaços do RAG (~800 caracteres). Sem crase nem dólar-chave
 * dentro do texto (é uma template string).
 */
export const BASE_CONSOLE_PORTARIA = `
# Console da portaria: Dashboard, Visitantes, Prestadores e Interfone

## Dashboard: visão geral
O Dashboard (primeiro item do menu) é a tela de trabalho do porteiro. No alto ficam cinco atalhos: "Liberar visitante", "Validar PIN", "Receber encomenda", "Entregador chegou" e "Dar baixa". Abaixo, os cartões: "Visitantes no condomínio" (presentes agora), "Encomendas aguardando", "Ocorrências abertas" e "Dispositivos" (faciais, antenas e interfone online). Clicar num cartão abre a tela correspondente.
Mais abaixo: "Últimos eventos" (entradas, saídas, encomendas, delivery, ocorrências e dispositivos), "Movimento de hoje" (entradas por hora) e "Na portaria agora". Porteiro e síndico veem a mesma tela.

## Dashboard: Últimos eventos e filtros
O painel "Últimos eventos" lista o que acabou de acontecer, com foto, nome, unidade e hora. Os botões "Todos", "Visitantes", "Encomendas", "Delivery", "Ocorrências" e "Dispositivos" filtram o tipo. Há ainda filtro de direção ("Ambos", "Entrada", "Saída"), "Modo Compacto" / "Modo Detalhado", "Limpar Filtros" e "Carregar mais" no fim da lista. O botão de expandir abre o "Painel de Eventos da Portaria" em tela cheia. Clicar numa linha abre os detalhes do evento (documento, quem liberou, método) e atalhos para a ficha da pessoa.

## Dashboard: Na portaria agora
O cartão "Na portaria agora" mostra quem está dentro do condomínio (nome, "No local" e o botão "Baixa") e, abaixo, "Liberados, ainda não chegaram" (com o botão "Abrir", que leva a Visitantes). Clicar no cabeçalho abre a lista completa: unidade de destino, hora de entrada, tempo dentro e até quando está liberado. Quem passou do horário fica em vermelho ("Passou ...").
Filtros: busca por "Nome, documento ou unidade", Visitantes/Prestadores, unidade e "Só atrasados". Em cada linha: "Ficha", "Ligar" (para a unidade, se o interfone estiver ativo) e "Dar baixa". "Dar baixa nos atrasados" registra a saída de todos os atrasados de uma vez, com confirmação.

## Cadastrar e liberar um visitante novo pelo Dashboard
Dashboard > "Liberar visitante" > aba "Novo visitante".
1. Em "Tipo", deixe "Visitante" (ou "Prestador").
2. "Nome completo" é obrigatório. "Documento (CPF/RG)" é opcional; CPF inválido gera aviso.
3. "Foto do rosto": "Câmera facial" (pelo terminal facial) ou "Enviar arquivo". Sem foto a pessoa não entra pelo reconhecimento facial. Com foto, marque a autorização do uso da biometria (LGPD) se a pessoa autorizou.
4. Escolha o "Apartamento de Destino" (obrigatório).
5. Confira "Liberado a partir de" e "Liberado até" (padrão: agora até 4 horas depois).
6. Clique em "Cadastrar e liberar".

## Dashboard: Novo visitante, prazo e pedido ao morador
Na aba "Novo visitante" do Dashboard, o botão "Pedir autorização ao morador" cadastra sem liberar e envia o pedido ao morador pelo app (ele Autoriza ou Nega). Já "Cadastrar e liberar" libera na hora.
Se "Liberado até" ficar em branco, o sistema pergunta "Acesso sem prazo" (o acesso fica permanente até alguém revogar): confirme só se for isso mesmo. Se já existir alguém com o mesmo nome, aparece "Possível duplicado" com a opção "Usar o cadastro existente".
O link "Cadastro completo (documento, tag, dias da semana)" leva ao formulário completo em Visitantes. Se o interfone estiver ativo, o painel também tem "Ligar para o facial": a IA ouve a conversa e sugere nome e CPF.

## Liberar um visitante que já tem cadastro
Dashboard > "Liberar visitante" > aba "Já cadastrado" (é a aba que abre primeiro).
1. Em "Buscar Visitante Cadastrado" digite pelo menos 2 letras do nome ou o CPF/RG.
2. Clique na pessoa. Quem tem a etiqueta "Bloqueado" será recusado.
3. Confira o "Apartamento de Destino": se a pessoa só visitou uma unidade ela já vem escolhida; se visitou várias, o sistema avisa e você escolhe.
4. Ajuste "Liberado a partir de" e "Liberado até" (padrão: agora até 4 horas).
5. Clique em "Confirmar Liberação". Use "Alterar" para trocar de pessoa.
A pessoa fica pré-autorizada: a entrada só é registrada quando ela passa no leitor facial ou quando você registra na tela Visitantes.

## Liberar visitante com PIN (convite do morador)
O morador cria o convite no app e o visitante recebe um PIN de 6 dígitos.
1. Dashboard > "Validar PIN" (ou menu Visitantes > "Validar PIN").
2. Digite o código em "Digite o código PIN (6 dígitos)" e clique em "Buscar" (ou Enter). Sem os 6 dígitos aparece "Digite os 6 dígitos do PIN".
3. Aparece "Acesso Autorizado" com nome, documento, destino, "Autorizado por" e "Período de Acesso".
4. Confira com o documento do visitante e clique em "Confirmar Entrada". Se a pessoa já entrou, o mesmo PIN mostra "Confirmar Saída".
Mensagens: "Código inválido ou visita não agendada"; "Acesso negado: O período de validade desta autorização já expirou" ou "ainda não iniciou"; "Entrada não permitida no dia de hoje"; "bloqueado no condomínio".

## Dar baixa na saída pelo Dashboard
Dashboard > "Dar baixa". Abre o painel "Registrar saída" com quem está no condomínio.
1. Busque por "Nome, documento ou unidade" (Enter com um só resultado já pede a confirmação).
2. Clique em "Dar baixa" na linha da pessoa. A linha pergunta "Registrar a saída?".
3. Clique em "Confirmar" (ou "Cancelar").
Atalho: no cartão "Na portaria agora", o botão "Baixa" de cada pessoa. Também pelo PIN ("Validar PIN" > "Confirmar Saída") ou na tela Visitantes, botão "Dar Baixa" da linha (pede "Confirmar Saída").
Se a pessoa já saiu mas ainda aparece dentro, dê a baixa para corrigir; a lista marca "Dentro há mais de 12 h".

## Visitantes: visão geral
Menu Operação > Visitantes. Mostra quatro contadores ("Ativos no local", "Liberados (Aguardando)", "Inativos / Saíram", "Total registrado"), filtros de status ("Todos", "Ativos", "Liberados", "Inativos"), a busca "Buscar por nome, documento ou apartamento..." e o botão "Atualizar" (a lista também se atualiza sozinha a cada 20 segundos).
No alto: "Validar PIN" e "Cadastrar visitante". Cada linha tem foto, nome, documento mascarado, tipo, última entrada, apartamentos visitados e status. Clicar na linha abre os detalhes (entradas, saídas, permanência média, método de liberação, histórico).

## Visitantes: status e botões da linha
O status da linha define o botão principal:
- "Sem visita": só "Nova Visita", editar e remover.
- "Liberado", "Autorizado" ou "Agendado": "Registrar Entrada".
- "No condomínio": "Dar Baixa" (aparece "Dentro há mais de 12 h" se passou muito tempo).
- "Aguardando morador" / "Sem resposta": "Ver Pedido" acompanha o pedido ao vivo.
- "Autorização expirada" (venceu em 10 min): "Solicitar" (pede de novo) e "Registrar Entrada" (nova janela definida pela portaria).
- "Negado", "Saiu", "Janela encerrada", "Pedido expirado": "Solicitar".
Em todas há "+" (Nova Visita), o lápis (Editar pessoa) e a lixeira (Remover pessoa).

## Cadastrar um visitante (formulário completo)
Menu Visitantes > "Cadastrar visitante". O formulário "Registrar nova visita" tem "1. Identificação e Destino" e "2. Biometria e Fotos".
1. "Nome completo" (obrigatório).
2. "Documento (CPF/CNPJ)" (opcional). Se a pessoa já existe aparece "Pessoa já cadastrada" com "Usar dados".
3. "Apartamento de destino" (obrigatório).
4. "Tipo de acesso" (Visitante ou Prestador de serviço) e "Tag RFID (Credencial)" (opcional).
5. "Liberado a partir de" e "Liberado até (Validade)": padrão agora até 4 horas. Em branco, recorrente vale 1 ano e visita de um dia vale até o fim do dia.
6. "Dias de Acesso Autorizados" (Seg a Sex, Fim de Semana...): nenhum dia marcado vale todos os dias.

## Cadastrar visitante: foto, consentimento e salvar
Em "2. Biometria e Fotos": "Foto do Rosto (Biometria Facial)" com "Tirar Foto", "Câmera facial" (pelo terminal facial) ou "Upload"; "Foto do Documento (RG / CPF)" é opcional, para arquivo.
Depois da foto aparece a caixa de autorização da biometria (maior de 18 anos). Sem marcar, a foto fica só para identificação e não vai para os terminais faciais.
Para salvar: "Cadastrar e liberar" (libera na hora, gera o PIN e manda o rosto ao facial) ou "Cadastrar e pedir autorização" (cadastra sem liberar e pede ao morador pelo app).
Erros comuns: "Informe o nome completo.", "Selecione o apartamento de destino.", "CPF inválido. Confira os números digitados.", e "Liberado até" precisa ser depois de "Liberado a partir de"

## Nova visita para quem já tem cadastro
Para a pessoa já cadastrada vir de novo, em outro apartamento ou em outra data, não cadastre de novo. Na linha dela clique em "+" (Nova Visita). Abre "Nova visita para" com nome, documento e foto já preenchidos (não editáveis). Escolha o "Apartamento de destino", ajuste "Liberado até" e clique em "Criar visita". A foto e o facial já cadastrados são reaproveitados.
Quem é recorrente (dias da semana marcados) precisa de "Liberado até" cobrindo mais de um dia.
Atalho no Dashboard: "Liberar visitante" > "Já cadastrado".

## Registrar a entrada de um visitante liberado
Na linha do visitante "Liberado", "Autorizado" ou "Agendado", clique em "Registrar Entrada". Na janela "Registrar Entrada", confira a pessoa e marque a "Unidade de destino" (cada unidade mostra a situação: "Liberado pelo morador", "Aguardando o morador", "Sem autorização ativa"...). Clique em "Confirmar Entrada".
Se aparecer "A autorização do morador expirou", defina a nova janela ("Liberado a partir de" e "Válido até"); o botão vira "Registrar nova visita e entrada" e o histórico antigo é preservado.
Quando o visitante usa o facial ou o PIN, a entrada é registrada sozinha.

## Pedir autorização ao morador (portaria remota)
Na linha do visitante sem liberação ativa, clique em "Solicitar". Em "Solicitar autorização", escolha o "Apartamento de destino" e clique em "Enviar pedido". O morador recebe a notificação e Autoriza ou Nega no app; uma janela ao vivo mostra a resposta. O pedido vale 10 minutos: depois vira "Autorização expirada" ou "Pedido expirado" e é preciso solicitar de novo.
Se o morador autorizar, a linha vira "Autorizado" e você usa "Registrar Entrada". Se negar, vira "Negado". Na janela do pedido também há "Registrar Entrada Manual" e "Solicitar Novamente ao Morador".
Para visitante novo: "Cadastrar e pedir autorização".

## Editar o cadastro de um visitante
Na linha da pessoa clique no lápis ("Editar pessoa"). O formulário abre com "Alterações de dados serão aplicadas a todas as visitas desta pessoa". Dá para corrigir "Nome completo" ("Informe o nome da pessoa." se ficar vazio), "Documento (CPF/CNPJ)", "Tag RFID (Credencial)", tipo de acesso, dias da semana, fotos e "Bloquear esta pessoa". Clique em "Salvar alterações".
A unidade e a janela de acesso não mudam na edição ("Unidade e janela de acesso pertencem a cada visita. Para mudar, use Nova Visita").
O porteiro não vê a foto do documento na lista (só o síndico).

## Bloquear ou desbloquear um visitante
Na linha da pessoa clique no lápis ("Editar pessoa"). Em "Segurança / Restrição" marque "Bloquear esta pessoa" ("Nega qualquer liberação facial ou PIN") e clique em "Salvar alterações". A lista passa a mostrar a etiqueta "Bloqueado" e a pessoa é recusada no facial, no PIN e na liberação rápida do Dashboard.
Para desbloquear, abra a mesma edição, desmarque a caixa e salve.
Bloquear é diferente de dar baixa: a baixa só registra a saída; o bloqueio impede novas entradas.

## Remover um visitante e buscar na lista
Remover: lixeira na linha da pessoa ("Remover pessoa"). O sistema pergunta "Remover [nome]? Isso também vai remover do terminal facial" e, se houver várias visitas, avisa que todas serão apagadas. É definitivo: prefira "Bloquear" se só quer impedir a entrada.
Buscar: o campo "Buscar por nome, documento ou apartamento..." filtra na hora; "Limpar" apaga a busca. Os botões "Todos", "Ativos", "Liberados" e "Inativos" filtram por situação. A lista é paginada embaixo. Para ver o CPF inteiro, use o olho "Ver documento completo (LGPD)"; o botão de copiar copia o documento.

## Prestadores: visão geral
Menu Operação > Prestadores. É a mesma tela de Visitantes, só com prestadores de serviço (obra, manutenção, diarista). Tem os mesmos contadores, filtros, busca e botões de linha ("Registrar Entrada", "Dar Baixa", "Solicitar", "Nova Visita", editar, remover). No alto há "Cadastro de Funcionários" (leva à tela de Funcionários do condomínio: porteiro, zelador, faxina), "Validar PIN" e "Cadastrar prestador".
Funcionários do condomínio não são prestadores: ficam em Gestão > Funcionários.

## Cadastrar um prestador de serviço
Menu Prestadores > "Cadastrar prestador". O formulário é o do visitante, já como prestador, com o painel "Regras de Prestador de Serviço".
1. "Nome completo" (obrigatório), "Documento (CPF/CNPJ)" (opcional).
2. "Apartamento de destino" (obrigatório).
3. "Categorias de Atuação": Elétrica, Hidráulica, Reformas, Pintura, Jardinagem, Limpeza, Segurança, Marcenaria, Ar Condicionado, Chaveiro; ou digite em "Outra categoria..." e clique "Adicionar".
4. "Dias de Acesso Autorizados" (nenhum dia = todos os dias).

## Cadastrar prestador: validade, foto e salvar
No formulário de Cadastrar prestador (menu Prestadores):
1. "Liberado até (Validade)": padrão 4 horas; para obra longa coloque a data final (com dias marcados precisa cobrir mais de um dia).
2. Foto do rosto (sem ela o prestador não entra pelo facial) e a caixa de autorização da biometria.
3. "Cadastrar e liberar" (libera na hora) ou "Cadastrar e pedir autorização" (o morador aprova pelo app).
Atalho: Dashboard > "Liberar visitante" > "Novo visitante" > "Tipo: Prestador".

## Prestadores: entrada, saída, nova visita e edição
Os botões são os da lista de Visitantes. Quando o prestador chega liberado: "Registrar Entrada" > "Confirmar Entrada". Quando sai: "Dar Baixa" > "Confirmar Saída" (ou "Dar baixa" no Dashboard). Para outra unidade ou período: "+" (Nova Visita) > "Criar visita". Para mudar categorias, dias de acesso ou bloquear: lápis (Editar pessoa) > "Salvar alterações".
Se o prestador está sem liberação, "Solicitar" pede autorização ao morador pelo app. As categorias e os dias da semana aparecem na linha do prestador.

## Interfone: visão geral
Menu Principal > Interfone. O item só aparece para o login de porteiro quando o módulo de interfone está contratado e ligado pelo síndico; sem isso a tela mostra "O interfone não está ativo para este acesso".
Tem três blocos: "Ligar para a unidade", "Ligar para o facial" e "Chamadas de hoje". No alto, o estado deste console: "Pronto para receber chamadas", "Som bloqueado · clique para ativar" (clique uma vez na página para o som tocar) ou um aviso em vermelho (microfone bloqueado no navegador ou "Sem conexão com a central").
A chamada que chega aparece num painel em qualquer tela, não só em Interfone.

## Interfone: ligar para uma unidade
Em "Ligar para a unidade", digite o bloco, o apartamento ou o nome do morador (aparecem até 5 resultados; sem digitar aparecem "Mais chamadas hoje" para um clique) e clique em "Ligar". Toca no celular dos moradores da unidade e nos monitores IP; quem atender primeiro fala com você, só áudio.
Unidade marcada "sem morador com app" não pode ser chamada. Se ninguém atender aparece "Ninguém atendeu." e a chamada termina. Encerre quando acabar clicando em "Encerrar".

## Interfone: ligar para o facial e abrir o portão
Em "Ligar para o facial", cada portão mostra "Conectado" ou "Desconectado" (desconectado deixa o "Ligar" desabilitado: o facial não está conectado à central). Clique em "Ligar". O painel mostra "Chamando o facial..." e depois "Em conversa" com o vídeo do portão.
Botões: "Abrir portão" (abre o portão do facial; pode vir "Aguarde alguns segundos para abrir de novo" ou "Não foi possível abrir o portão."), "Mudo" / "Tirar mudo" e "Encerrar". "Iniciar cadastro" abre o cadastro do visitante com a IA ouvindo a conversa; use "Cadastrar e abrir portão" ou "Cadastrar". A conversa encerra sozinha em 3 minutos.

## Interfone: atender uma chamada que chegou
Quando o morador liga para a portaria ou o visitante chama pelo facial, aparece o painel "Interfone · Morador" ou "Interfone · Portão" com a unidade, o motivo (ex.: "Visitante chamou a portaria", "Morador não atendeu", "Morador recusou") e o botão "Atender". Só dá para atender uma chamada de cada vez: "Encerre a chamada atual para atender".
Em chamada de facial, aparece o vídeo e "Abrir portão". Durante a conversa: "Mudo" e "Encerrar". Se outra pessoa atendeu primeiro, a chamada some. Em tela estreita o painel é uma faixa embaixo que pode "Recolher" e "Expandir".

## Interfone: chamadas de hoje e ligar de volta
"Chamadas de hoje" lista cada chamada com horário, foto do visitante (clique para ampliar), unidade, tipo, quem atendeu, "Portão aberto por..." e o resultado colorido (atendida, sem resposta, falha). Os cartões "Total", "Atendidas", "Sem resposta", "Falhas" e "Portões abertos" contam o dia e filtram a lista ao clicar.
O ícone de telefone em cada linha é "Ligar de volta" para a unidade. O campo de data ("Dia das chamadas") mostra até 30 dias para trás, sem atualização ao vivo; "Voltar para hoje" retorna. A lista mostra no máximo as chamadas mais recentes do dia.

## O que o porteiro não vê nestas telas
Visitantes, Prestadores, Dashboard e Interfone são do porteiro. Diferenças: o porteiro não vê a foto do documento dos visitantes (só o síndico) e o item Interfone só aparece para login de porteiro com o módulo ligado. Telas só do síndico: Financeiro, Relatórios e Terminais faciais.
Registrar entrada e saída, cadastrar, editar, bloquear e remover visitantes e prestadores são ações permitidas ao porteiro.
`;
