/**
 * Base de conhecimento da IA de suporte — Moradores, Apartamentos, Veículos, Funcionários, Financeiro, Relatórios, Configurações e Terminais faciais.
 * Markdown dentro de string TS (mesmo motivo de console-tarefas.ts). Escrito a partir das telas reais do
 * portaria-web; cada seção (## título) vira um ou mais pedaços do RAG.
 */
export const BASE_CONSOLE_GESTAO = `
# Console da portaria: Moradores, Apartamentos, Veículos, Funcionários, Financeiro, Relatórios, Configurações e Terminais faciais

## Moradores: visão geral
Menu Moradores. Diretório de moradores do condomínio: proprietários, inquilinos e dependentes. No alto, os totais (Total, Proprietários, Inquilinos, Dependentes). Os filtros são "Todos", "Proprietários", "Inquilinos", "Dependentes" e "Sem data de nascimento". A busca "Buscar por nome, documento, apto..." acha a pessoa; "Atualizar" recarrega a lista. Clicar na linha abre a ficha do morador (abas Geral, Visitas, Encomendas, Ocorrências e Acessos). Porteiro e síndico cadastram e editam moradores; "Exportar", "Importar Excel" e remover dependem da permissão de Apartamentos do usuário. "Síndico como morador" é só do síndico.

## Cadastrar um morador (como cadastro um morador)
1. Menu Moradores > botão "Cadastrar morador". Abre o formulário "Cadastrar novo morador" pelo lado.
2. Painel "1. Identificação e Apartamento": preencha "Nome completo" (obrigatório), "Apartamento" (obrigatório, escolha na lista) e "Tipo de vínculo" (obrigatório: Proprietário, Inquilino ou Dependente).
3. Opcionais: "Documento (CPF)", "E-mail", "Telefone", "Data de Nascimento" (DD/MM/AAAA), "Tag RFID (Credencial)" e "Código QR Code (Acesso Físico)" (botão "Gerar", mínimo 12 caracteres).
4. Painel "2. Biometria e Fotos": foto do rosto e foto do documento (opcionais).
5. Marque "Enviar credenciais por e-mail" para o morador receber o acesso ao app.
6. Clique em "Cadastrar morador" no rodapé.

## Cadastrar morador: o que é obrigatório e o que acontece com e-mail e data de nascimento
Obrigatórios: nome, apartamento e tipo de vínculo. Sem eles aparece "Nome e apartamento são obrigatórios." ou "Escolha o tipo de vínculo (proprietário, inquilino ou dependente)." O CPF, se digitado, precisa ser válido (senão "CPF inválido. Use o formato 000.000.000-00."). O e-mail cria o acesso ao app do morador: com e-mail, informe também a data de nascimento, porque sem a data o morador entra no cadastro mas não recebe acesso ao app (a linha mostra o selo "Sem nascimento"). A data precisa ter os 8 números, ser real e não estar no futuro: "Data de nascimento inválida." ou "Data de nascimento incompleta. Digite os 8 números no formato DD/MM/AAAA."

## Problema no cadastro de morador: mensagens de erro de campo
Abaixo do campo aparece: "E-mail inválido." (confira o @ e o domínio), "Telefone inválido. Use o formato (11) 99999-9999." (com DDD) ou "Data de nascimento inválida.". No alto do formulário aparecem "CPF inválido. Use o formato 000.000.000-00." e "Nome e apartamento são obrigatórios.". Enquanto houver erro de campo o cadastro não é salvo: corrija o campo marcado e clique de novo em "Cadastrar morador". O QR digitado com menos de 12 caracteres mostra "QR fraco — gere outro": clique em "Gerar" ao lado do campo.

## Cadastrar morador: e-mail ou CPF já usado, morador duplicado
Mensagens do servidor ao salvar: "Este morador já está cadastrado neste condomínio (e-mail, documento ou nome/apartamento duplicado)." quer dizer que já existe cadastro com o mesmo e-mail, CPF ou nome na mesma unidade: busque o morador na lista e edite em vez de cadastrar de novo. "Já existe outro usuário com este e-mail." e "Este CPF já pertence a outra conta." indicam conta de outra pessoa: use outro e-mail/CPF ou confira se digitou certo. "Este morador já está cadastrado nesta unidade." também é duplicidade.

## Cadastrar morador: e-mail ou CPF de conta de outro condomínio
Se o e-mail ou CPF já pertence a uma conta que tem vínculo em outro condomínio, o cadastro é recusado com "Não foi possível concluir o cadastro com este e-mail/CPF. Fale com o suporte para vincular a unidade." O console não vincula essa conta sozinho: chame o suporte da Prestare. Alternativa: cadastrar o morador sem e-mail (a pessoa continua tendo acesso físico por facial, tag ou QR) e tratar o acesso ao app com o suporte.

## Cadastrar morador: apartamento não aparece na lista ou unidade sem bloco
A lista "Apartamento" mostra só as unidades já cadastradas em Apartamentos (ex.: "Bloco A - 101"; unidade sem bloco aparece só com o número). Se a unidade não está na lista, cadastre antes em Apartamentos > "Cadastrar apartamento"; depois volte e cadastre o morador. Quem não tem permissão de Apartamentos não consegue criar a unidade: peça ao síndico. Na importação por planilha, unidade que não existe dá o erro "Unidade não cadastrada — peça ao síndico para cadastrá-la.".

## Cadastrar morador: o morador não recebeu o convite do app
O convite sai por e-mail só se "Enviar credenciais por e-mail" estava marcado, o morador tem e-mail e data de nascimento, e é maior de 18 anos. Se o e-mail não saiu, a tela avisa com um aviso amarelo, mas o cadastro entra. Para mandar de novo: na linha do morador clique no envelope ("Enviar/Reenviar Acesso por E-mail") ou, na ficha, em "Enviar Acesso". Respostas: "Este morador não possui e-mail cadastrado.", "Informe a data de nascimento do morador antes de enviar o acesso.", "Já enviamos 3 links para este morador na última hora. Aguarde um pouco antes de enviar de novo."

## Morador menor de 18 anos (dependente)
Ao digitar data de nascimento de menor de 18 anos o formulário avisa "Titular Menor de 18 Anos": menor não tem conta de app nem e-mail, e o cadastro novo é feito como dependente, sem foto e sem credenciais. O rosto de menor só vai para os terminais com o termo do responsável aceito no app. Se o botão "Enviar Acesso" for usado para um menor, aparece "Este morador é menor de 18 anos e não recebe acesso ao app. O acesso do menor é pelo responsável."

## Aprovar morador pendente ou cadastro feito pelo app
O console não tem tela de aprovação de morador: quem entra no condomínio é quem a portaria ou o síndico cadastra em Moradores. Se o morador criou conta sozinho no app e não vê o condomínio, ele ainda não foi vinculado a uma unidade: cadastre-o em Moradores com o mesmo e-mail dele (a conta existente é ligada ao cadastro) ou, se o e-mail for de conta de outro condomínio, fale com o suporte da Prestare.

## Editar um morador
Menu Moradores > busque a pessoa > ícone de lápis ("Editar morador") na linha, ou abra a ficha e clique em "Editar". Abre "Editar morador": mude nome, apartamento, vínculo, CPF, e-mail, telefone, nascimento, tag, QR e fotos e clique em "Salvar alterações". Na edição também aparecem os veículos do morador (placa, cor, marca/modelo, tag) e o botão "Cancelar passe da carteira". O CPF aparece mascarado na lista; o ícone de olho na ficha revela.

## Foto do rosto (facial) do morador: como cadastrar
Em Moradores > editar (ou ao cadastrar), painel "2. Biometria e Fotos" > "Foto do Rosto (Biometria Facial)". Três jeitos: "Tirar Foto" (webcam do computador), "Câmera facial" (câmera de um terminal facial) e "Upload" (arquivo de imagem). Rosto de frente, boa luz, sem óculos escuros nem boné. Salve em "Salvar alterações". O rosto só é enviado aos terminais depois que o morador aceita a biometria no app; sem conta no app, envie o acesso primeiro. Menor de 18 anos não pode ter foto ("Biometria bloqueada para menores de 18 anos"). "Remover foto" tira a foto do formulário.

## Moradores: selos do facial na lista
Na linha do morador: "Facial" (rosto já nos terminais), "Sinc." (aguardando sincronizar), "Erro" (a sincronização falhou; passe o mouse para ver o motivo), "Biometria revogada", "Aguardando aceite (no app)" (o morador ainda não aceitou a biometria no app), "Sem acesso ao app" (envie o acesso) e "Sem nascimento". "Revogar Biometria" (na ficha) remove o rosto dos terminais e pede confirmação.

## Trocar um morador de apartamento ou vincular uma unidade
Em Moradores > editar > campo "Apartamento": escolha a nova unidade e "Salvar alterações". Atalho na ficha do morador, cartão "Unidade Condominial" (selo "Vinculado" ou "Não Vinculado"): escolha em "Selecionar Unidade..." e clique em "Salvar" (mensagem "Vínculo de unidade atualizado com sucesso!"). Morador "Não Vinculado" não aparece na unidade. Para pôr mais de um morador na mesma unidade, cadastre cada um separado.

## Remover um morador
Ícone de lixeira na linha (ou "Remover" na ficha) > confirmar "Remover morador": a pessoa é desvinculada do condomínio. Só aparece para quem tem permissão de gerenciar moradores. Prefira editar quando só mudou de unidade. Erro "Não foi possível remover o morador." traz o motivo na mensagem.

## Importar moradores por planilha (importação em massa)
Moradores > "Importar Excel" > "Baixar modelo Excel (.xlsx)" para ver o modelo. Colunas: Nome Completo, Documento, E-mail, Telefone, Quadra/Bloco, Lote/Apto, Vínculo (Proprietário, Inquilino, Dependente; também vale Morador, Titular, Membro) e Data de Nascimento (DD/MM/AAAA). Selecione o arquivo (prefira .csv), confira a lista e clique em "Confirmar Importação". Sem a data de nascimento, o morador entra sem acesso ao app. Unidade que não existe só é criada se quem importa gerencia unidades.

## Importar moradores: erros comuns da planilha
Planilha .xlsx que não abre: aparece "Para arquivos .xlsx nativos, por favor converta para .csv" — salve como CSV. Vínculo vazio ou inválido: aparece o aviso para preencher Proprietário, Inquilino ou Dependente e nada é importado até corrigir. "Unidade não cadastrada — peça ao síndico para cadastrá-la." (cadastre a unidade antes). 'Bloco "x" inválido: informe o bloco (ex.: A) ou deixe a coluna vazia.' "Este e-mail já tem conta no app: informe a data de nascimento na planilha". "Linha sem e-mail, documento e unidade: informe ao menos um deles." No fim a tela lista criados, erros e quem ficou sem acesso.

## Exportar a lista de moradores (LGPD)
Moradores > "Exportar" abre "Exportação Segura de Dados (LGPD)": escolha a finalidade, mantenha "mascarar" os dados pessoais (só o síndico pode desligar a máscara) e confirme. A planilha baixa e o evento fica registrado na auditoria. Só aparece para quem gerencia moradores.

## Síndico como morador
Só o síndico vê o botão "Síndico como morador" (Moradores). Escolha o síndico, o "Apartamento" e o "Vínculo" (Proprietário ou Inquilino) e clique em "Vincular". Mensagem de sucesso: "Síndico vinculado como morador!". Se faltar algo: "Selecione o síndico e o apartamento.".

## Morador: tag RFID, QR fixo, veículos e passe da carteira
No cadastro/edição do morador: "Tag RFID (Credencial)" (digite ou use o leitor) e "Código QR Code (Acesso Físico)" (clique em "Gerar"; mínimo 12 caracteres; "QR fraco" não abre o portão). Tag ou QR já usados por outra pessoa dão erro como "QR Code já cadastrado para o morador ...". Na edição, o painel de veículos permite incluir placa, cor, marca/modelo e tag, ou remover. "Cancelar passe da carteira": se o morador perdeu o celular, cancela o passe da carteira e o QR do app; o rosto continua valendo.

## Apartamentos: visão geral
Menu Apartamentos (unidade, imóvel, casa ou lote). Mostra totais (Total de unidades, Ocupados, Vagos, Moradores vinculados) e as unidades em duas visões: "Planta" (agrupada por bloco, clicar na unidade abre os moradores dela) e "Lista" (tabela com Vagas, Editar e Excluir). Busca "Buscar bloco / apto...". Aparece um aviso amarelo se as frações ideais não somam 100%. Cadastrar, editar, excluir e importar unidades exige permissão de Apartamentos (síndico, ou funcionário com a permissão); sem ela os botões não aparecem. "Vagas" todos usam.

## Cadastrar um apartamento (unidade, imóvel)
Menu Apartamentos > "Cadastrar apartamento". Campos: "Bloco" (opcional; deixe em branco se não há blocos), "Apto *" (obrigatório, ex.: 101 ou Lote 12), "Fração ideal" (opcional, ex.: 0.025) e "Quantidade de vagas" (opcional, inteiro 0 ou mais). Clique em "Cadastrar". Depois a unidade aparece na lista de Moradores para vincular pessoas.

## Problema no cadastro de imóvel (apartamento): erros e causas
"Apto é obrigatório." ou "Informe o número do apartamento.": falta o número. '"000" não é um número de apartamento válido.': não use só zeros. '"Condomínio" não pode ser usado como nome de bloco': informe o bloco real ou deixe vazio. "Essa unidade já existe (A 101).": já está cadastrada; "Bloco A" e "A", "Lote 12" e "12", "0101" e "101" contam como a mesma. "Quantidade de vagas inválida": use número inteiro, 0 ou mais. "... já está cadastrado neste condomínio." idem duplicidade. Botão "Cadastrar apartamento" ausente: seu usuário não tem permissão de Apartamentos, peça ao síndico.

## Editar ou excluir um apartamento
Editar: Apartamentos > "Lista" > "Editar" na linha (ou abra a unidade na Planta e use "Editar"), mude e clique em "Salvar alterações". Excluir: "Excluir" na linha > confirmar "Remover apartamento": os moradores vinculados são desvinculados. Se a unidade tem visitas no histórico a tela recusa: "Este apartamento tem N visita(s) no histórico e não pode ser removido." (o histórico de acesso não é apagado). Nesse caso edite a unidade em vez de excluir.

## Importar apartamentos por planilha
Apartamentos > "Importar Excel" > "Baixar modelo Excel (.xlsx)". Uma linha por unidade, colunas "Quadra/Bloco", "Lote/Apto" e "Fração Ideal". Selecione o arquivo (prefira .csv; .xlsx nativo pode dar "Para arquivos .xlsx nativos, por favor converta para .csv"), confira as linhas e clique em "Confirmar Importação". Se der "Erro ao importar em lote", a mensagem traz a causa.

## Cadastrar morador direto pela unidade
Em Apartamentos, clique na unidade (Planta) para ver os moradores dela. O botão "Adicionar" abre "Novo Morador" com Nome Completo, CPF/Documento, Tipo de Vínculo, Celular, E-mail e Data de nascimento; "Salvar Morador" cadastra. Com e-mail a data é obrigatória ("Com e-mail, informe a data de nascimento: o e-mail cria o acesso ao app"); menor de 18 anos fica sem e-mail. Cada morador tem uma lixeira para remover.

## Vagas de garagem da unidade
Apartamentos > "Lista" > "Vagas" na linha: mostra quantas vagas a unidade tem e quais estão ocupadas. "Liberar vaga" (só se houver vaga livre) cede a vaga: escolha "Morador titular da vaga", "Ceder para" Visitante ou Inquilino, a pessoa e, para visitante, "Vaga válida até" (data e hora no futuro; depois a vaga volta a ficar livre). "Placa do veículo (opcional)". Clique em "Liberar Vaga". A lixeira "Revogar vaga" encerra antes do prazo. Visitante sem foto não entra pelo facial. Para ter mais vagas, aumente "Quantidade de vagas" em "Editar".

## Veículos e Tags: visão geral
Menu Veículos. Três abas: "Veículos" (carros dos moradores: placa, modelo/cor, morador, tag), "Tags RFID" (tags e controles) e, quando há Guarita, "A vincular". Busca por placa, modelo, morador ou apartamento. Cada veículo tem ícones de editar (lápis) e remover (lixeira). Porteiro e síndico usam; só o síndico reativa tag bloqueada.

## Cadastrar um veículo (carro ou moto) de morador
Menu Veículos > aba "Veículos" > "Novo Veículo". 1. "Morador titular": digite o nome e clique no morador na lista (obrigatório; o morador precisa estar cadastrado). 2. "Placa" (obrigatória, ex.: ABC1D23). 3. "Marca / Modelo" e "Cor" (opcionais). 4. Tag: escolha em "Tag RFID vinculada" ou digite/leia o código em "Ou informe o código de uma tag nova". 5. "Confirmar Cadastro".

## Veículo: erros ao cadastrar
"Placa é obrigatória." (falta a placa). "Selecione o morador titular do veículo." (clique no nome do morador na lista que aparece ao digitar). "Já existe um veículo com essa placa neste condomínio." (a placa já está cadastrada: busque na lista e edite). "Esta tag já está vinculada a outro veículo." (use outra tag ou tire a tag do outro carro). "Tag inválida para este condomínio." Código de tag inválido: use o número impresso, hexadecimal ou facility,número.

## Editar ou remover um veículo
Editar: Veículos > busque a placa > lápis "Editar veículo": mude placa, modelo, cor ou tag e clique em "Salvar Alterações" (o morador titular não muda na edição). Remover: lixeira "Remover veículo" > confirmar "Remover veículo". A tag fica cadastrada na aba "Tags RFID". Erros aparecem em vermelho acima da tabela.

## Tags RFID: cadastrar, bloquear, reativar, excluir
Aba "Tags RFID" > "Nova Tag": "Código da tag" (passe no leitor ou digite) e "Descrição (opcional)", depois "Cadastrar Tag". "Código da tag é obrigatório." se vazio. Na linha da tag: "Bloquear" (a tag deixa de abrir), "Reativar" (só o síndico) e "Excluir" (o veículo fica sem tag; confirma em "Excluir tag"). Vincule a tag a um carro em "Editar veículo" > "Tag RFID vinculada".

## Funcionários: visão geral
Menu Funcionários (tela "Cadastro de Funcionários"): funcionários e profissionais do condomínio, com telefone, categorias (ex.: Encanador, Faxineira), unidade de destino e dias de acesso. Mostra Cadastrados, Categorias distintas e o filtro "Categoria:"; busca por nome, telefone ou categoria. SÓ O SÍNDICO cadastra, edita e exclui: o porteiro vê a lista e o aviso "Só o síndico cadastra e edita funcionários." Prestadores de visita (obra, manutenção) são outra tela: Prestadores.

## Cadastrar um funcionário
Menu Funcionários > "Cadastrar funcionário" (síndico). "Nome / Funcionário *" é o único obrigatório. Opcionais: "Telefone", "Unidade de destino" (padrão "Condomínio (todos os moradores)"), "Categorias" (marque ou digite "Outra categoria..." e "Adicionar"), "Dias de Acesso Autorizados" (atalhos "Segunda a Sexta", "Fim de Semana", "Todos os dias" ou dia a dia) e fotos. Clique em "Cadastrar". Erro "Nome é obrigatório." se o nome estiver vazio.

## Funcionário: login e senha no console da portaria
Para o funcionário entrar no console: Funcionários > "Editar" > seção "Dados de Acesso ao Sistema" > ligue "Acesso Portaria Web", preencha "E-mail de Login *" e "Senha *" (mínimo 8 caracteres) e salve. Quem tem acesso à portaria não usa unidade nem categorias. Erros: "E-mail é obrigatório para liberar acesso.", "Senha é obrigatória para liberar acesso.", "Este e-mail já pertence a outra conta do sistema. Use outro e-mail para o acesso à portaria." Ao trocar o e-mail de login é preciso definir senha nova. Para tirar o acesso depois: Configurações > "Equipe da portaria" > "Desativar".

## Funcionário: foto para o reconhecimento facial
Em Funcionários > cadastrar ou "Editar" > "Foto do funcionário": "Tirar Foto" (webcam) ou "Upload". Depois da foto aparece a declaração de que o funcionário é maior de 18 anos e autorizou a biometria: SEM marcar, a foto fica só para identificação na portaria e NÃO vai para os terminais faciais. "Foto do Documento (RG / CPF)" é opcional. "Remover foto" desfaz.

## Editar ou excluir um funcionário
Só o síndico. Editar: Funcionários > "Editar" no cartão > mude e "Salvar alterações". Excluir: "Excluir" no cartão > confirmar; erro "Erro ao remover." traz o motivo. O cartão mostra telefone (com atalho de ligar e WhatsApp), categorias e dias. Clicar no cartão abre "Detalhes do Funcionário".

## Financeiro: visão geral (só síndico)
Menu Financeiro, só para o síndico (o porteiro não vê). "Controle Financeiro": cartões "Total de Receitas", "Total de Despesas" e "Saldo do Período" do mês escolhido em "Período". Três abas: "Livro Caixa" (lançamentos por dia), "Análise Gráfica" ("Composição Geral" e "Detalhamento por Categorias") e "Inadimplência / Pendentes". "Exportar CSV" baixa o livro caixa do mês. Erros aparecem em faixa vermelha com "Fechar": "Falha ao carregar o financeiro", "Falha ao carregar a inadimplência", "Falha ao exportar o livro caixa".

## Financeiro: livro caixa, filtros e taxas condominiais
Aba "Livro Caixa": filtros "Buscar por descrição ou operador...", "Fluxo" (Todos, Receitas (Crédito), Despesas (Débito)) e "Categoria". Por padrão as taxas condominiais ficam FORA do livro caixa e da exportação (aparecem só em Inadimplência), por isso "Total de Receitas" pode mostrar R$ 0,00 com muitas cobranças em aberto: o aviso "Não inclui N cobranças de taxa condominial — clique para somar" ou a caixa "Incluir taxas condominiais" soma tudo. Mensagem "Nenhuma movimentação financeira encontrada para os filtros aplicados": limpe os filtros ou mude o Período.

## Financeiro: exportar o livro caixa em CSV
Menu Financeiro > "Período" (escolha o mês) > "Exportar CSV". Gera o livro caixa daquele mês em CSV, que abre no Excel; respeita a opção "Incluir taxas condominiais". Enquanto exporta o botão mostra "Exportando...". Se falhar aparece "Falha ao exportar o livro caixa".

## Financeiro: inadimplência (quem está devendo)
Aba "Inadimplência / Pendentes": cartões de resumo e as unidades agrupadas por bloco, em botões: amarelo = com atraso, azul = só a vencer (o número mostra a quantidade). Filtros: "Buscar por apartamento ou bloco...", "Só atrasadas" e "Ordenar por" Apartamento ou Qtd de Atrasos. Clique na unidade para abrir o "Histórico de Pendências" com cada cobrança: ver boleto ("Ver boleto"), "Código de barras", "Pix" (copia e cola) e "Comprovante" quando o morador enviou. "Nenhum inadimplente encontrado" quer dizer tudo em dia ou filtro sem resultado.

## Financeiro: avisar o morador inadimplente (Notificar Morador)
Em Inadimplência, clique na unidade e, no "Histórico de Pendências", em "Notificar Morador": os moradores da unidade recebem o aviso de cobrança por push no app e por e-mail. O resultado mostra quantos moradores foram notificados e quantos push e e-mails saíram. O botão fica apagado enquanto carrega ou se não há cobranças. Falha: "Falha ao enviar cobrança."

## Relatórios: visão geral (só síndico)
Menu Relatórios, só para o síndico. "Central de Relatórios e Auditoria" com três abas: "Relatórios Gerais" (gera PDF ou Excel), "Log de Auditoria (Segurança)" (quem alterou o quê) e "Log de Eventos" (linha do tempo de acessos e eventos do condomínio). O porteiro não vê esta tela.

## Gerar um relatório (acessos, encomendas, ocorrências ou financeiro)
Menu Relatórios > aba "Relatórios Gerais". 1. Escolha o cartão: "Controle de Acessos" (histórico de visitantes e prestadores), "Encomendas", "Ocorrências" ou "Balanço Financeiro". 2. Em "Data de Início (Opcional)" e "Data de Fim (Opcional)" escolha o período (sem datas sai tudo). 3. Clique em "Documento PDF" (impressão, assinatura) ou "Planilha Excel (XLSX)". Aparece "Gerando relatório... Por favor, aguarde." e o arquivo baixa. Data de fim antes da de início é recusada.

## Relatório financeiro: taxas condominiais e totais
No cartão "Balanço Financeiro" aparece a caixa "Incluir taxas condominiais por unidade". Desligada (padrão), as taxas de cada apartamento ficam fora, como no Livro Caixa. Os totais somam só o que foi pago; o que está em aberto sai em "A receber" e "A pagar".

## Log de auditoria: quem mudou o quê
Relatórios > aba "Log de Auditoria (Segurança)": "Linha do Tempo de Segurança" com Data/Hora, Usuário, Ação, Módulo, Descrição e IP de cada alteração. Filtros: "Módulo" (ex.: Visitantes, Tags de Veículo, Credenciais e passes), "Data Início", "Data Fim" e "Aplicar Filtros"; "Limpar filtros" zera. "Exportar CSV" baixa a lista; "Atualizar" recarrega. Clicar na linha abre os detalhes. Falha: "Falha ao carregar logs de auditoria."

## Log de eventos: histórico de acessos do condomínio
Relatórios > aba "Log de Eventos": "Linha do Tempo do Condomínio", histórico de eventos e acessos (quem entrou, horário). Filtros: "Buscar por nome/descrição" (tecle Enter), "Data Início" e "Data Fim", "Aplicar Filtros". Sem período escolhido mostra os últimos 30 dias (aviso "Sem período escolhido"). Paginação embaixo, com 50 por página por padrão. Falha: "Falha ao carregar logs de eventos."

## Exportação completa de dados do condomínio (LGPD)
Relatórios > aba "Relatórios Gerais" > cartão "Exportação de Dados (LGPD)" > "Baixar Exportação Completa (.zip)": pacote com unidades, moradores, veículos, vagas, visitantes, encomendas, ocorrências e acessos em CSV. Só o síndico. Demora um pouco ("Gerando Pacote .ZIP..."). Falha: "Falha ao exportar dados completos."

## Configurações: visão geral e abas
Menu Configurações ("Configurações do Console"). O PORTEIRO vê só a aba "Segurança e Perfil" (trocar a própria senha) e, se usa o interfone, "Som do interfone". O síndico vê também: "Terminais de Dispositivos" (terminais faciais, catracas, leitores), "Regras de Acesso" (quem pode passar em cada terminal, "QR no app" e "Passe na carteira"), "Caminho de Leitores", "Equipe da portaria" e, se contratado, "Interfone". "Segurança e Perfil" também mostra nome, nível de permissão, condomínio e sessão ativa.

## Trocar a própria senha do console (porteiro ou síndico)
Menu Configurações > aba "Segurança e Perfil" > "Alterar senha". Preencha "Senha atual", "Nova senha" (mínimo de 8 caracteres) e "Confirmar nova senha" e clique em "Salvar nova senha". O botão só libera com tudo certo; "Mostrar senhas" revela o que digitou. Sucesso: "Sua senha foi alterada com sucesso!". Esta troca é da senha do console; a senha do morador é trocada pelo app dele.

## Trocar a senha do console, mensagens de erro
"Por favor, preencha todos os campos." "A nova senha e a confirmação não coincidem." "A senha precisa ter pelo menos 8 caracteres e não pode ser uma senha comum." (evite sequências como 12345678, senha123, admin123 ou o próprio e-mail). "Senha atual incorreta.": confira a senha atual. "Esta sessão não troca senha aqui. Altere a senha pelo aplicativo.": quem entrou por QR ou outro modo troca a senha pelo app. Se esqueceu a senha atual, peça ao síndico para redefinir.

## Configurações: QR no app e passe na carteira (só síndico)
Aba "Regras de Acesso" > cartão "QR no app": o interruptor liga um QR que muda a cada 30 segundos no app do morador (e um link com QR para o visitante). Ao ligar o sistema pede a confirmação de um aviso (internet do condomínio, moradores sem rosto, PIN do visitante). Precisa de leitor de QR cadastrado nos terminais. "Passe na carteira (iPhone)" só liga depois do QR no app ("Ligue primeiro o QR no app"). Para cancelar o passe de um morador: Moradores > editar > "Cancelar passe da carteira".

## Configurações: Equipe da portaria (ativar, desativar, turno)
Aba "Equipe da portaria" (só síndico): lista quem entra no console com login e senha. Botões: "Turno" (muda, ex.: Noturno, e "Salvar"), "Desativar" (tira o acesso ao console e ao app; a sessão aberta cai em até 30 segundos) e "Ativar". Cadastrar ou excluir porteiro: em Funcionários (cadastro com "Acesso Portaria Web") ou pelo app do síndico. O último acesso mostra o último login dos últimos 90 dias.

## Configurações: Regras de Acesso, Caminho de Leitores, Interfone e Som
"Regras de Acesso" (aba): "Nova Regra" define quais categorias de pessoas passam em cada terminal ou catraca. "Caminho de Leitores": ordem dos leitores em etapas (ex.: Câmera LPR no portão da rua, depois Terminal Facial no portão interno). "Interfone" (síndico, se contratado): liga o interfone pelo app e a central. "Som do interfone": testar o toque do console e liberar microfone, câmera e notificações do navegador.

## Terminais faciais: visão geral e onde ficam (só síndico)
Os terminais faciais e demais equipamentos (botoeira, catraca, leitor de tag, leitor de QR, câmera de placa, módulo Guarita) são cadastrados em Configurações > aba "Terminais de Dispositivos" (também existe a tela Terminais faciais, só do síndico, fora do menu lateral). O porteiro não vê. Cada equipamento é um cartão com nome, IP, estado e os botões "Testar Conexão", "Editar", "Desativar" e "Remover". Terminal facial só funciona com o agente local ligado na portaria; se ele estiver offline a tela avisa.

## Cadastrar um terminal facial (ou outro dispositivo de acesso)
Configurações > "Terminais de Dispositivos" > "Novo Dispositivo". 1. "Tipo de Dispositivo" (Terminal Facial, Botoeira Relé IP, Catraca Eletrônica IP, Leitor de Tags RFID, Leitor de QR Code, Câmera LPR ou Módulo Guarita). 2. "Nome do Dispositivo" (ex.: Portaria Principal). 3. "Fabricante" e "Modelo". 4. "Endereço IP" e "Porta" (80 por padrão). 5. "Usuário API" e "Senha API" (obrigatórios para facial e catraca). 6. "Cadastrar". Se o IP é desconhecido, use antes "Procurar na rede". Leitor por webhook mostra no fim uma URL para colar no equipamento.

## Terminal: erros ao cadastrar
"Informe o nome do dispositivo." "Informe o endereço IP do dispositivo." "Escolha o fabricante do dispositivo." "Informe o usuário da API do dispositivo." "Informe a senha da API do dispositivo." (facial e catraca exigem usuário e senha do próprio equipamento, geralmente admin). "Falha ao salvar." mostra o motivo do servidor. No Guarita, a palavra de autorização aceita até 15 caracteres sem acentos. O botão "Cadastrar" fica apagado sem nome ou IP.

## Terminal: testar a conexão
No cartão do terminal clique em "Testar Conexão": mostra se o equipamento respondeu. Se falhar: confira IP, porta, usuário e senha em "Editar" (a senha em branco mantém a atual), se o equipamento está ligado e na mesma rede, e se o agente local está online (faixa de saúde no alto da tela). Botoeira e catraca têm também "Acionar Abertura"; o facial tem a visualização ao vivo da câmera.

## Terminais: sincronizar os rostos
Na seção "Sincronização de rostos" clique em "Sincronizar rostos": envia as fotos cadastradas aos terminais faciais. Os contadores mostram sincronizados, pendentes e com erro; clicar no contador lista as pessoas e "Ver o motivo" explica o erro. "Enviar para: ... Alterar" permite escolher categorias e terminais. "Ver todas as pessoas" lista cada uma, com o botão "Reenviar". "Remover rostos dos terminais" apaga os rostos de lá (pede confirmação). Quem aparece como "Aguardando aceite" ainda não aceitou a biometria no app.

## Terminais: procurar na rede, editar, desativar e remover
"Procurar na rede" (seção "Encontrados na rede") faz o agente local varrer a rede e listar equipamentos; "Cadastrar" no item abre o formulário já com o IP. Editar: botão "Editar" (ou "Editar credenciais"). "Desativar" tira o terminal de operação sem apagar o histórico (confirma; "Reativar" volta). "Remover" apaga o cadastro; terminal com histórico de acessos não pode ser excluído: desative. "Copiar URL Webhook" copia o endereço para leitores por webhook.
`;
