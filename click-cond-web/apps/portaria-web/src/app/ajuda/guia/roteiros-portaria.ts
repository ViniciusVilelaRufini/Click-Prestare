import { PULAR, RoteiroGuia } from './roteiros-tipos';

/**
 * Roteiros do Dashboard, Visitantes, Prestadores e Interfone.
 * Visitantes e Prestadores usam a mesma tela (visitantes-page, modo "visitante" ou "prestador"): as âncoras `visita-*`,
 * `visitantes-*`, `entrada-*` e `solicitar-*` valem nas duas rotas; o que muda é só o menu e o nome dos botões.
 */
export const ROTEIROS_PORTARIA: readonly RoteiroGuia[] = [
  // ───────────────────────────── Dashboard ─────────────────────────────
  {
    id: 'liberar-visitante-pin',
    titulo: 'Liberar visitante com PIN',
    tela: 'Dashboard',
    passos: [
      {
        ancora: 'menu-dashboard',
        rota: '/dashboard',
        espera: 'rota',
        texto: 'Abra o Dashboard no menu.',
      },
      {
        ancora: 'dash-validar-pin',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique em "Validar PIN" (atalho no alto do Dashboard). Abre a janela "Validar Acesso por PIN".',
      },
      {
        ancora: 'pin-codigo',
        rota: '/dashboard',
        espera: 'preencher',
        texto:
          'Em "Digite o código PIN (6 dígitos)", digite os 6 números que o visitante recebeu do morador. O botão "Buscar" só habilita com os 6 dígitos.',
      },
      {
        ancora: 'pin-buscar',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique em "Buscar" (ou tecle Enter). Se o PIN for válido aparece "Acesso Autorizado" com nome, destino, quem autorizou e o período; se não, aparece uma mensagem em vermelho (expirado, ainda não iniciou, bloqueado).',
      },
      {
        ancora: 'pin-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Confira o nome, o destino e o período com o documento do visitante. Estando certo, clique em "Confirmar Entrada" para registrar. Se a pessoa já estiver dentro, o mesmo botão vira "Confirmar Saída".',
      },
    ],
  },
  {
    id: 'dar-baixa-saida',
    titulo: 'Dar baixa na saída',
    tela: 'Dashboard',
    passos: [
      {
        ancora: 'menu-dashboard',
        rota: '/dashboard',
        espera: 'rota',
        texto: 'Abra o Dashboard no menu.',
      },
      {
        ancora: 'dash-dar-baixa',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique em "Dar baixa" (atalho "Saída de quem está no local"). Abre o painel "Registrar saída" só com quem está dentro agora.',
      },
      {
        ancora: 'baixa-busca',
        rota: '/dashboard',
        espera: 'preencher',
        texto:
          'Em "Nome, documento ou unidade", digite o nome, o CPF ou o apartamento de quem está saindo. A lista filtra enquanto você digita.',
      },
      {
        ancora: 'baixa-dar',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Na linha da pessoa, clique em "Dar baixa". A linha passa a perguntar "Registrar a saída?".',
      },
      {
        ancora: 'baixa-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Confira o nome e clique em "Confirmar" para registrar a saída. "Cancelar" desiste sem registrar nada.',
      },
    ],
  },
  {
    id: 'liberar-visitante-cadastrado',
    titulo: 'Liberar um visitante que já tem cadastro (Dashboard)',
    tela: 'Dashboard',
    passos: [
      {
        ancora: 'menu-dashboard',
        rota: '/dashboard',
        espera: 'rota',
        texto: 'Abra o Dashboard no menu.',
      },
      {
        ancora: 'dash-liberar-visitante',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique em "Liberar visitante" (primeiro atalho, "Entrada com PIN ou cadastro"). Abre a gaveta "Liberar Acesso de Visitante" já na aba "Já cadastrado".',
      },
      {
        ancora: 'liberar-busca',
        rota: '/dashboard',
        espera: 'preencher',
        texto:
          'Em "Buscar Visitante Cadastrado", digite pelo menos 2 letras do nome ou o CPF/RG da pessoa. Os cadastros encontrados aparecem logo abaixo.',
      },
      {
        ancora: 'liberar-resultados',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique na pessoa certa na lista. Quem tem a etiqueta "Bloqueado" será recusado na liberação. Se não achar, clique em "Cadastrar Novo Visitante".',
      },
      {
        ancora: 'liberar-apto',
        rota: '/dashboard',
        espera: 'preencher',
        texto: `Em "Apartamento de Destino", escolha a unidade que vai receber. Se a pessoa só visitou uma unidade, ela já vem escolhida; se visitou mais de uma, escolha. ${PULAR}`,
      },
      {
        ancora: 'liberar-validade',
        rota: '/dashboard',
        espera: 'preencher',
        texto: `Ajuste "Liberado a partir de" e "Liberado até". O padrão é de agora até 4 horas depois. Sem data de término o acesso fica permanente. ${PULAR}`,
      },
      {
        ancora: 'liberar-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Clique em "Confirmar Liberação" quando terminar. A pessoa fica pré-autorizada: a entrada só é registrada quando ela passar no leitor facial (ou quando você registrar na tela Visitantes).',
      },
    ],
  },
  {
    id: 'liberar-visitante-rapido',
    titulo:
      'Cadastrar e liberar um visitante novo pelo Dashboard (liberação rápida)',
    tela: 'Dashboard',
    passos: [
      {
        ancora: 'menu-dashboard',
        rota: '/dashboard',
        espera: 'rota',
        texto: 'Abra o Dashboard no menu.',
      },
      {
        ancora: 'dash-liberar-visitante',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique em "Liberar visitante". Abre a gaveta "Liberar Acesso de Visitante".',
      },
      {
        ancora: 'liberar-aba-novo',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique na aba "Novo visitante" (quem nunca veio ao condomínio). Para quem já tem cadastro, use a aba "Já cadastrado".',
      },
      {
        ancora: 'liberar-novo-tipo',
        rota: '/dashboard',
        espera: 'clique',
        texto: `Em "Tipo", escolha "Visitante" ou "Prestador" (obra, manutenção, diarista). ${PULAR}`,
      },
      {
        ancora: 'liberar-novo-nome',
        rota: '/dashboard',
        espera: 'preencher',
        texto:
          'Em "Nome completo", digite o nome da pessoa (ex.: João da Silva). É obrigatório.',
      },
      {
        ancora: 'liberar-novo-doc',
        rota: '/dashboard',
        espera: 'preencher',
        texto: `Em "Documento (CPF/RG)", digite o CPF. É opcional, mas ajuda a achar a pessoa depois; CPF inválido é recusado com aviso. ${PULAR}`,
      },
      {
        ancora: 'liberar-novo-foto',
        rota: '/dashboard',
        espera: 'clique',
        texto: `Em "Foto do rosto", clique em "Câmera facial" (tira a foto pelo terminal facial) ou "Enviar arquivo". Sem foto a pessoa não entra pelo reconhecimento facial. Depois da foto, marque a caixa de autorização do uso da biometria se ela autorizou. ${PULAR}`,
      },
      {
        ancora: 'liberar-novo-apto',
        rota: '/dashboard',
        espera: 'preencher',
        texto:
          'Em "Apartamento de Destino", escolha a unidade que vai receber a pessoa. É obrigatório.',
      },
      {
        ancora: 'liberar-novo-validade',
        rota: '/dashboard',
        espera: 'preencher',
        texto: `Ajuste "Liberado a partir de" e "Liberado até". O padrão é de agora até 4 horas depois. Com "Liberado até" em branco o acesso fica permanente e o sistema pede confirmação. ${PULAR}`,
      },
      {
        ancora: 'liberar-novo-liberar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Clique em "Cadastrar e liberar" quando terminar (libera na hora). Para só cadastrar e deixar o morador aprovar pelo app, use "Pedir autorização ao morador".',
      },
    ],
  },
  {
    id: 'ver-quem-esta-no-local',
    titulo: 'Ver quem está no condomínio agora (Na portaria agora)',
    tela: 'Dashboard',
    passos: [
      {
        ancora: 'menu-dashboard',
        rota: '/dashboard',
        espera: 'rota',
        texto: 'Abra o Dashboard no menu.',
      },
      {
        ancora: 'dash-na-portaria',
        rota: '/dashboard',
        espera: 'clique',
        texto:
          'Clique no cartão "Na portaria agora". Ele mostra quem está dentro e, abaixo, quem foi liberado e ainda não chegou. O clique abre a lista completa.',
      },
      {
        ancora: 'baixa-busca',
        rota: '/dashboard',
        espera: 'preencher',
        texto: `Para achar alguém, digite em "Nome, documento ou unidade". Os botões de tipo (Visitantes/Prestadores), "Só atrasados" e a unidade também filtram. ${PULAR}`,
      },
      {
        ancora: 'baixa-dar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Cada linha mostra a unidade, a hora de entrada e o tempo dentro; quem passou do horário liberado fica em vermelho. Na linha há "Ficha", "Ligar" (para a unidade) e "Dar baixa" quando a pessoa sair. Clique em "Concluir" para encerrar o guia.',
      },
    ],
  },

  // ───────────────────────────── Visitantes ─────────────────────────────
  {
    id: 'cadastrar-visitante',
    titulo: 'Cadastrar um visitante',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-novo',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Clique em "Cadastrar visitante" (canto superior direito). Abre o formulário "Registrar nova visita".',
      },
      {
        ancora: 'visita-nome',
        rota: '/visitantes',
        espera: 'preencher',
        texto:
          'Em "Nome completo", digite o nome do visitante (ex.: João da Silva). É obrigatório.',
      },
      {
        ancora: 'visita-doc',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Documento (CPF/CNPJ)", digite o CPF. É opcional, mas se a pessoa já veio antes o sistema reconhece e oferece "Usar dados" para reaproveitar foto e cadastro. ${PULAR}`,
      },
      {
        ancora: 'visita-apto',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Em "Apartamento de destino", abra a lista e escolha a unidade que vai receber o visitante. É obrigatório.',
      },
      {
        ancora: 'visita-fim',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Liberado até (Validade)", defina até quando o acesso vale. O padrão é 4 horas a partir de agora ("Liberado a partir de"). ${PULAR}`,
      },
      {
        ancora: 'visita-foto',
        rota: '/visitantes',
        espera: 'clique',
        texto: `Em "Foto do Rosto (Biometria Facial)", clique em "Tirar Foto", "Câmera facial" (pelo terminal facial) ou "Upload". Sem foto, a pessoa não entra pelo reconhecimento facial. ${PULAR}`,
      },
      {
        ancora: 'visita-consentimento',
        rota: '/visitantes',
        espera: 'clique',
        texto: `Depois de tirar a foto, marque a caixa de autorização da biometria facial se o visitante é maior de 18 anos e autorizou. Sem marcar, a foto só serve para identificação e não vai para o terminal facial. ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Cadastrar e liberar" quando terminar (libera na hora, gera o PIN e manda o rosto para o facial). Se preferir que o morador aprove pelo app, use "Cadastrar e pedir autorização".',
      },
    ],
  },
  {
    id: 'nova-visita-visitante',
    titulo: 'Nova visita para um visitante que já tem cadastro',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/visitantes',
        espera: 'preencher',
        texto:
          'Em "Buscar por nome, documento ou apartamento...", digite o nome ou o CPF da pessoa para achar a linha dela.',
      },
      {
        ancora: 'visitantes-nova-visita',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Na linha da pessoa, clique no botão "+" (dica "Nova Visita"; em tela estreita é o botão "Nova Visita"). Abre o formulário "Nova visita para" com nome, documento e foto já preenchidos.',
      },
      {
        ancora: 'visita-apto',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Em "Apartamento de destino", escolha a unidade desta visita (pode ser diferente da última). É obrigatório.',
      },
      {
        ancora: 'visita-fim',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Liberado até (Validade)", ajuste até quando vale. O padrão é 4 horas a partir de agora; quem tem dias da semana marcados precisa de mais de um dia de validade. ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Criar visita" quando terminar. A foto e o reconhecimento facial já cadastrados são reaproveitados.',
      },
    ],
  },
  {
    id: 'registrar-entrada-visitante',
    titulo: 'Registrar a entrada de um visitante liberado',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome do visitante que chegou. ${PULAR}`,
      },
      {
        ancora: 'visitantes-registrar-entrada',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Na linha do visitante com status "Liberado", "Autorizado" ou "Agendado", clique em "Registrar Entrada". Abre a janela "Registrar Entrada".',
      },
      {
        ancora: 'entrada-unidade',
        rota: '/visitantes',
        espera: 'clique',
        texto: `Em "Unidade de destino", marque a unidade para onde a pessoa vai (cada uma mostra a situação: "Liberado pelo morador", "Aguardando o morador"...). ${PULAR}`,
      },
      {
        ancora: 'entrada-confirmar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Confirmar Entrada" quando terminar. Se a autorização do morador expirou, o botão vira "Registrar nova visita e entrada" e pede a nova janela de acesso.',
      },
    ],
  },
  {
    id: 'pedir-autorizacao-morador',
    titulo: 'Pedir autorização ao morador para um visitante que chegou',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome do visitante. Se ele nunca veio, cadastre antes com "Cadastrar visitante" e use "Cadastrar e pedir autorização". ${PULAR}`,
      },
      {
        ancora: 'visitantes-solicitar',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Na linha do visitante, clique em "Solicitar". Esse botão aparece para quem não tem liberação ativa (por exemplo "Saiu" ou "Autorização expirada").',
      },
      {
        ancora: 'solicitar-apto',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Apartamento de destino", confirme a unidade que vai receber. Vem a última unidade visitada; troque se o destino for outro. ${PULAR}`,
      },
      {
        ancora: 'solicitar-enviar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Enviar pedido" quando terminar. O morador da unidade recebe a notificação e Autoriza ou Nega no app; a janela ao vivo mostra a resposta (o pedido vale 10 minutos).',
      },
    ],
  },
  {
    id: 'editar-visitante',
    titulo: 'Editar o cadastro de um visitante',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome da pessoa. ${PULAR}`,
      },
      {
        ancora: 'visitantes-editar',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Na linha da pessoa, clique no lápis (dica "Editar pessoa"). Abre o formulário "Editar pessoa"; as alterações valem para todas as visitas dela.',
      },
      {
        ancora: 'visita-nome',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Corrija o "Nome completo" se estiver errado. ${PULAR}`,
      },
      {
        ancora: 'visita-doc',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Corrija o "Documento (CPF/CNPJ)" se precisar. CPF ou CNPJ inválido é recusado com aviso. ${PULAR}`,
      },
      {
        ancora: 'visita-foto',
        rota: '/visitantes',
        espera: 'clique',
        texto: `Para trocar a foto do rosto, clique em "Tirar Foto", "Câmera facial" ou "Upload". ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Salvar alterações" quando terminar. A unidade e a validade não mudam aqui: para isso use "Nova visita".',
      },
    ],
  },
  {
    id: 'bloquear-visitante',
    titulo: 'Bloquear ou desbloquear um visitante',
    tela: 'Visitantes',
    passos: [
      {
        ancora: 'menu-visitantes',
        rota: '/visitantes',
        espera: 'rota',
        texto: 'Abra a tela Visitantes no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome da pessoa. ${PULAR}`,
      },
      {
        ancora: 'visitantes-editar',
        rota: '/visitantes',
        espera: 'clique',
        texto: 'Na linha da pessoa, clique no lápis ("Editar pessoa").',
      },
      {
        ancora: 'visita-bloquear',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Em "Segurança / Restrição", marque "Bloquear esta pessoa" para negar qualquer liberação por facial ou PIN. Para desbloquear, desmarque a mesma caixa.',
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Clique em "Salvar alterações" quando terminar. Quem está bloqueado aparece com a etiqueta "Bloqueado" na lista.',
      },
    ],
  },

  // ───────────────────────────── Prestadores ─────────────────────────────
  {
    id: 'cadastrar-prestador',
    titulo: 'Cadastrar um prestador de serviço',
    tela: 'Prestadores',
    passos: [
      {
        ancora: 'menu-prestadores',
        rota: '/prestadores',
        espera: 'rota',
        texto: 'Abra a tela Prestadores no menu.',
      },
      {
        ancora: 'visitantes-novo',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Clique em "Cadastrar prestador" (canto superior direito). Abre o formulário "Registrar nova visita" já como prestador.',
      },
      {
        ancora: 'visita-nome',
        rota: '/prestadores',
        espera: 'preencher',
        texto:
          'Em "Nome completo", digite o nome do prestador (ex.: Carlos Eletricista). É obrigatório.',
      },
      {
        ancora: 'visita-doc',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Em "Documento (CPF/CNPJ)", digite o CPF ou o CNPJ da empresa. É opcional; CPF/CNPJ inválido é recusado. ${PULAR}`,
      },
      {
        ancora: 'visita-apto',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Em "Apartamento de destino", escolha a unidade que recebe o serviço. É obrigatório.',
      },
      {
        ancora: 'visita-categorias',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Categorias de Atuação", marque o tipo de serviço (Elétrica, Hidráulica, Reformas, Pintura, Limpeza...). Se não houver, digite em "Outra categoria..." e clique em "Adicionar". ${PULAR}`,
      },
      {
        ancora: 'visita-dias',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Dias de Acesso Autorizados", marque os dias em que ele pode entrar (atalhos "Seg a Sex", "Fim de Semana"). Nenhum dia marcado vale todos os dias; com dias marcados, "Liberado até" precisa cobrir mais de um dia. ${PULAR}`,
      },
      {
        ancora: 'visita-fim',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Em "Liberado até (Validade)", defina até quando o acesso vale (padrão: 4 horas a partir de agora). Para uma obra longa, coloque a data final. ${PULAR}`,
      },
      {
        ancora: 'visita-foto',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Foto do Rosto (Biometria Facial)", clique em "Tirar Foto", "Câmera facial" ou "Upload". Sem foto ele não entra pelo reconhecimento facial. ${PULAR}`,
      },
      {
        ancora: 'visita-consentimento',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Depois da foto, marque a caixa de autorização da biometria facial se ele é maior de 18 anos e autorizou. Sem marcar, a foto não vai para o terminal facial. ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/prestadores',
        espera: 'nada',
        texto:
          'Clique em "Cadastrar e liberar" quando terminar (libera na hora). Para o morador aprovar pelo app, use "Cadastrar e pedir autorização".',
      },
    ],
  },
  {
    id: 'nova-visita-prestador',
    titulo: 'Nova visita para um prestador que já tem cadastro',
    tela: 'Prestadores',
    passos: [
      {
        ancora: 'menu-prestadores',
        rota: '/prestadores',
        espera: 'rota',
        texto: 'Abra a tela Prestadores no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/prestadores',
        espera: 'preencher',
        texto:
          'Em "Buscar por nome, documento ou apartamento...", digite o nome ou o CPF do prestador.',
      },
      {
        ancora: 'visitantes-nova-visita',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Na linha do prestador, clique no botão "+" (dica "Nova Visita"). Abre o formulário já com nome, documento, foto e categorias preenchidos.',
      },
      {
        ancora: 'visita-apto',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Em "Apartamento de destino", escolha a unidade desta nova visita. É obrigatório.',
      },
      {
        ancora: 'visita-fim',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Em "Liberado até (Validade)", ajuste até quando o acesso vale. Com dias da semana marcados, precisa cobrir mais de um dia. ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/prestadores',
        espera: 'nada',
        texto: 'Clique em "Criar visita" quando terminar.',
      },
    ],
  },
  {
    id: 'registrar-entrada-prestador',
    titulo: 'Registrar a entrada de um prestador liberado',
    tela: 'Prestadores',
    passos: [
      {
        ancora: 'menu-prestadores',
        rota: '/prestadores',
        espera: 'rota',
        texto: 'Abra a tela Prestadores no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome do prestador que chegou. ${PULAR}`,
      },
      {
        ancora: 'visitantes-registrar-entrada',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Na linha do prestador com status "Liberado", "Autorizado" ou "Agendado", clique em "Registrar Entrada". Abre a janela "Registrar Entrada".',
      },
      {
        ancora: 'entrada-unidade',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Unidade de destino", marque a unidade onde ele vai trabalhar. ${PULAR}`,
      },
      {
        ancora: 'entrada-confirmar',
        rota: '/prestadores',
        espera: 'nada',
        texto:
          'Clique em "Confirmar Entrada" quando terminar. Quando ele sair, use "Dar Baixa" na mesma linha ou o atalho "Dar baixa" do Dashboard.',
      },
    ],
  },
  {
    id: 'editar-prestador',
    titulo: 'Editar o cadastro de um prestador (categorias e dias de acesso)',
    tela: 'Prestadores',
    passos: [
      {
        ancora: 'menu-prestadores',
        rota: '/prestadores',
        espera: 'rota',
        texto: 'Abra a tela Prestadores no menu.',
      },
      {
        ancora: 'visitantes-busca',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Em "Buscar por nome, documento ou apartamento...", digite o nome do prestador. ${PULAR}`,
      },
      {
        ancora: 'visitantes-editar',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Na linha do prestador, clique no lápis ("Editar pessoa"). As alterações valem para todas as visitas dele.',
      },
      {
        ancora: 'visita-categorias',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Categorias de Atuação", marque ou desmarque os serviços dele. ${PULAR}`,
      },
      {
        ancora: 'visita-dias',
        rota: '/prestadores',
        espera: 'clique',
        texto: `Em "Dias de Acesso Autorizados", ajuste os dias em que ele pode entrar. ${PULAR}`,
      },
      {
        ancora: 'visita-salvar',
        rota: '/prestadores',
        espera: 'nada',
        texto:
          'Clique em "Salvar alterações" quando terminar. Para bloquear o prestador, marque "Bloquear esta pessoa" neste mesmo formulário.',
      },
    ],
  },

  // ───────────────────────────── Interfone ─────────────────────────────
  {
    id: 'ligar-para-unidade',
    titulo: 'Ligar para uma unidade pelo interfone',
    tela: 'Interfone',
    passos: [
      {
        ancora: 'menu-interfone',
        rota: '/interfone',
        espera: 'rota',
        texto:
          'Abra a tela Interfone no menu (o item só aparece quando o interfone está ativo para o seu acesso).',
      },
      {
        ancora: 'interfone-unidade-busca',
        rota: '/interfone',
        espera: 'preencher',
        texto:
          'Em "Ligar para a unidade", digite o bloco, o número do apartamento ou o nome do morador (ex.: 12 ou Maria). Aparecem até 5 unidades.',
      },
      {
        ancora: 'interfone-unidade-resultados',
        rota: '/interfone',
        espera: 'clique',
        texto:
          'Clique em "Ligar" na unidade certa. Toca no celular dos moradores e nos monitores; quem atender primeiro fala com você (só áudio). Unidade "sem morador com app" não pode ser chamada.',
      },
      {
        ancora: 'interfone-encerrar',
        rota: '/interfone',
        espera: 'nada',
        texto:
          'Quando terminar a conversa, clique em "Encerrar" no painel da chamada. Se ninguém atender, o aviso "Ninguém atendeu." aparece e a chamada acaba sozinha.',
      },
    ],
  },
  {
    id: 'ligar-para-facial',
    titulo: 'Ligar para o facial do portão e abrir o portão',
    tela: 'Interfone',
    passos: [
      {
        ancora: 'menu-interfone',
        rota: '/interfone',
        espera: 'rota',
        texto:
          'Abra a tela Interfone no menu (o item só aparece quando o interfone está ativo para o seu acesso).',
      },
      {
        ancora: 'interfone-ligar-facial',
        rota: '/interfone',
        espera: 'clique',
        texto:
          'Em "Ligar para o facial", clique em "Ligar" no portão que quer chamar. Só dá para ligar quando está "Conectado"; "Desconectado" deixa o botão desabilitado.',
      },
      {
        ancora: 'interfone-abrir-portao',
        rota: '/interfone',
        espera: 'clique',
        texto: `Quando o facial atender (o painel mostra o vídeo e "Em conversa"), converse com a pessoa e clique em "Abrir portão" para liberar a entrada. ${PULAR}`,
      },
      {
        ancora: 'interfone-encerrar',
        rota: '/interfone',
        espera: 'nada',
        texto:
          'Clique em "Encerrar" quando terminar a conversa. "Mudo" desliga o seu microfone sem desligar a chamada.',
      },
    ],
  },
  {
    id: 'atender-chamada-interfone',
    titulo: 'Atender uma chamada do interfone (morador ou portão)',
    tela: 'Interfone',
    passos: [
      {
        ancora: 'interfone-atender',
        rota: '/interfone',
        espera: 'clique',
        texto:
          'Quando uma chamada tocar, aparece o painel "Interfone · Morador" ou "Interfone · Portão" com a unidade e o motivo (ex.: "Morador não atendeu"). Clique em "Atender". Este passo só funciona enquanto a chamada está tocando.',
      },
      {
        ancora: 'interfone-abrir-portao',
        rota: '/interfone',
        espera: 'clique',
        texto: `Se a chamada vier de um facial (visitante no portão), confira o vídeo e clique em "Abrir portão" para liberar. O botão só aparece com a conversa em andamento. ${PULAR}`,
      },
      {
        ancora: 'interfone-encerrar',
        rota: '/interfone',
        espera: 'nada',
        texto:
          'Clique em "Encerrar" quando terminar. A conversa também acaba sozinha após 3 minutos (o painel avisa aos 2 min 30 s).',
      },
    ],
  },
  {
    id: 'ver-chamadas-interfone',
    titulo: 'Ver as chamadas do interfone e ligar de volta',
    tela: 'Interfone',
    passos: [
      {
        ancora: 'menu-interfone',
        rota: '/interfone',
        espera: 'rota',
        texto:
          'Abra a tela Interfone no menu (o item só aparece quando o interfone está ativo para o seu acesso).',
      },
      {
        ancora: 'interfone-filtros',
        rota: '/interfone',
        espera: 'clique',
        texto:
          'Em "Chamadas de hoje", os cartões Total, Atendidas, Sem resposta, Falhas e Portões abertos contam o dia. Clique em um cartão (ex.: "Sem resposta") para filtrar a lista; clique de novo para voltar.',
      },
      {
        ancora: 'interfone-dia',
        rota: '/interfone',
        espera: 'preencher',
        texto: `Para ver outro dia (até 30 dias atrás), escolha a data em "Dia das chamadas". Dias anteriores não atualizam ao vivo; "Voltar para hoje" retorna. ${PULAR}`,
      },
      {
        ancora: 'interfone-ligar-de-volta',
        rota: '/interfone',
        espera: 'nada',
        texto:
          'Para retornar uma chamada perdida, clique no ícone de telefone ("Ligar de volta") na linha da chamada. Quando terminar a leitura, clique em "Concluir".',
      },
    ],
  },
];
