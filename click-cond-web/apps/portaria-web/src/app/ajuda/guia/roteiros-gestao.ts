import { PassoGuia, PULAR, RoteiroGuia } from './roteiros-tipos';

/** Roteiros de Moradores, Apartamentos, Veículos, Funcionários, Financeiro, Relatórios, Configurações e Terminais faciais. */

/** Primeiro passo: abre a tela pelo menu lateral. */
function abrirTela(ancora: string, rota: string, nome: string): PassoGuia {
  return {
    ancora,
    rota,
    espera: 'rota',
    texto: `Abra a tela ${nome} no menu.`,
  };
}

/** Roteiros de relatório por categoria (mesmo desenho: categoria, período e formato). */
function relatorio(
  id: string,
  titulo: string,
  ancoraTipo: string,
  cartao: string,
  extra: string,
): RoteiroGuia {
  return {
    id,
    titulo,
    tela: 'Relatórios',
    passos: [
      abrirTela('menu-relatorios', '/relatorios', 'Relatórios'),
      {
        ancora: ancoraTipo,
        rota: '/relatorios',
        espera: 'clique',
        texto: `Na aba "Relatórios Gerais", clique no cartão "${cartao}". ${extra}`,
      },
      {
        ancora: 'rel-data-inicio',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data de Início (Opcional)", escolha o primeiro dia do período (ex.: 01/12). Sem datas, sai o histórico inteiro. ${PULAR}`,
      },
      {
        ancora: 'rel-data-fim',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data de Fim (Opcional)", escolha o último dia do período. A data de fim não pode ser antes da data de início. ${PULAR}`,
      },
      {
        ancora: 'rel-pdf',
        rota: '/relatorios',
        espera: 'nada',
        texto:
          'Clique em "Documento PDF" (para imprimir ou assinar) quando terminar. Se preferir planilha, use "Planilha Excel (XLSX)" ao lado. O arquivo é baixado em seguida.',
      },
    ],
  };
}

export const ROTEIROS_GESTAO: readonly RoteiroGuia[] = [
  // ---------------------------------------------------------------- Moradores
  {
    id: 'cadastrar-morador',
    titulo: 'Cadastrar um morador',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-novo',
        rota: '/moradores',
        espera: 'clique',
        texto:
          'Clique em "Cadastrar morador" (canto superior direito). Abre o formulário "Cadastrar novo morador" pelo lado.',
      },
      {
        ancora: 'morador-nome',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Em "Nome completo", digite o nome do morador (ex.: Amanda Correia). É obrigatório.',
      },
      {
        ancora: 'morador-apto',
        rota: '/moradores',
        espera: 'preencher',
        texto:
          'Em "Apartamento", escolha a unidade do morador (ex.: Bloco A - 101). É obrigatório. Se a unidade não aparece na lista, ela ainda não existe: cadastre antes em Apartamentos.',
      },
      {
        ancora: 'morador-vinculo',
        rota: '/moradores',
        espera: 'preencher',
        texto:
          'Em "Tipo de vínculo", escolha Proprietário, Inquilino ou Dependente. É obrigatório; sem isso aparece "Escolha o tipo de vínculo".',
      },
      {
        ancora: 'morador-doc',
        rota: '/moradores',
        espera: 'preencher',
        texto: `Em "Documento (CPF)", digite o CPF no formato 000.000.000-00. É opcional, mas se digitar precisa ser um CPF válido. ${PULAR}`,
      },
      {
        ancora: 'morador-email',
        rota: '/moradores',
        espera: 'preencher',
        texto: `Em "E-mail", digite o e-mail do morador: é com ele que o morador entra no app. Não pode ser o mesmo e-mail de outra pessoa já cadastrada. ${PULAR}`,
      },
      {
        ancora: 'morador-telefone',
        rota: '/moradores',
        espera: 'preencher',
        texto: `Em "Telefone", digite com DDD, no formato (11) 99999-9999. ${PULAR}`,
      },
      {
        ancora: 'morador-nascimento',
        rota: '/moradores',
        espera: 'preencher',
        texto: `Em "Data de Nascimento", digite os 8 números (ex.: 19/04/1980). Quem tem e-mail precisa da data para receber o acesso ao app, e menor de 18 anos não recebe acesso ao app. ${PULAR}`,
      },
      {
        ancora: 'morador-foto',
        rota: '/moradores',
        espera: 'clique',
        texto: `Para o reconhecimento facial, em "Foto do Rosto (Biometria Facial)" clique em "Tirar Foto", "Câmera facial" ou "Upload". O rosto só vai para os terminais depois que o morador aceitar a biometria no app. ${PULAR}`,
      },
      {
        ancora: 'morador-credenciais',
        rota: '/moradores',
        espera: 'clique',
        texto: `Deixe marcado "Enviar credenciais por e-mail" para o morador receber o link de acesso e a senha inicial ao salvar (precisa de e-mail e data de nascimento). Desmarque se for enviar depois. ${PULAR}`,
      },
      {
        ancora: 'morador-salvar',
        rota: '/moradores',
        espera: 'nada',
        texto:
          'Confira os dados e clique em "Cadastrar morador" no rodapé quando terminar. Se aparecer uma mensagem vermelha, leia: ela diz o que corrigir (e-mail ou CPF já usado, CPF inválido, campo faltando).',
      },
    ],
  },
  {
    id: 'editar-morador',
    titulo: 'Editar os dados de um morador',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-busca',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, documento, apto...", digite parte do nome do morador para achá-lo na lista.',
      },
      {
        ancora: 'morador-editar',
        rota: '/moradores',
        espera: 'clique',
        texto: 'Na linha do morador, clique no ícone de lápis ("Editar morador"). Abre o formulário "Editar morador".',
      },
      {
        ancora: 'morador-nome',
        rota: '/moradores',
        espera: 'clique',
        texto:
          'Mude o que precisar: nome, apartamento, tipo de vínculo, e-mail, telefone ou data de nascimento. Clique no campo para começar.',
      },
      {
        ancora: 'morador-salvar',
        rota: '/moradores',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" no rodapé quando terminar.',
      },
    ],
  },
  {
    id: 'cadastrar-foto-facial-morador',
    titulo: 'Cadastrar a foto do rosto (facial) de um morador',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-busca',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, documento, apto...", digite o nome do morador.',
      },
      {
        ancora: 'morador-editar',
        rota: '/moradores',
        espera: 'clique',
        texto: 'Na linha do morador, clique no ícone de lápis ("Editar morador").',
      },
      {
        ancora: 'morador-foto',
        rota: '/moradores',
        espera: 'clique',
        texto:
          'Em "Foto do Rosto (Biometria Facial)", escolha "Tirar Foto" (webcam do computador), "Câmera facial" (câmera do terminal facial) ou "Upload" (arquivo). Rosto de frente, sem óculos escuros nem boné. Menor de 18 anos não pode ter foto.',
      },
      {
        ancora: 'morador-salvar',
        rota: '/moradores',
        espera: 'nada',
        texto:
          'Clique em "Salvar alterações" quando terminar. O rosto só vai para os terminais depois que o morador aceitar a biometria no app: até lá a linha mostra "Aguardando aceite (no app)".',
      },
    ],
  },
  {
    id: 'enviar-acesso-app-morador',
    titulo: 'Enviar ou reenviar o acesso ao app para o morador',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-busca',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, documento, apto...", digite o nome do morador.',
      },
      {
        ancora: 'morador-enviar-acesso',
        rota: '/moradores',
        espera: 'nada',
        texto:
          'Na linha do morador, clique no ícone de envelope ("Enviar/Reenviar Acesso por E-mail") quando estiver pronto: ele recebe o link e uma senha provisória. O botão fica apagado se o morador não tem e-mail. Sem data de nascimento ou sendo menor de 18 anos, o envio é recusado com um aviso.',
      },
    ],
  },
  {
    id: 'importar-moradores-planilha',
    titulo: 'Importar vários moradores de uma planilha',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-importar',
        rota: '/moradores',
        espera: 'clique',
        texto: 'Clique em "Importar Excel". Abre a janela "Importação em Massa via Planilha".',
      },
      {
        ancora: 'moradores-modelo',
        rota: '/moradores',
        espera: 'clique',
        texto: `Se ainda não tem a planilha pronta, clique em "Baixar modelo Excel (.xlsx)" e preencha: Nome Completo, Documento, E-mail, Telefone, Quadra/Bloco, Lote/Apto, Vínculo e Data de Nascimento. ${PULAR}`,
      },
      {
        ancora: 'moradores-arquivo',
        rota: '/moradores',
        espera: 'clique',
        texto:
          'Clique na área "Clique para selecionar ou solte a planilha aqui" e escolha o arquivo. Prefira .csv; o sistema confere cada linha e mostra o que está errado antes de importar.',
      },
      {
        ancora: 'moradores-importar-confirmar',
        rota: '/moradores',
        espera: 'nada',
        texto:
          'Depois que a lista de linhas aparecer, confira e clique em "Confirmar Importação" quando terminar. Se houver erro de vínculo, o botão não aparece: corrija a planilha e envie de novo (nada é importado até lá).',
      },
    ],
  },
  {
    id: 'vincular-sindico-como-morador',
    titulo: 'Cadastrar o síndico também como morador',
    tela: 'Moradores',
    passos: [
      abrirTela('menu-moradores', '/moradores', 'Moradores'),
      {
        ancora: 'moradores-sindico',
        rota: '/moradores',
        espera: 'clique',
        texto: 'Clique em "Síndico como morador" (ao lado de "Cadastrar morador").',
      },
      {
        ancora: 'vinc-sindico',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Escolha o síndico na lista.',
      },
      {
        ancora: 'vinc-apto',
        rota: '/moradores',
        espera: 'preencher',
        texto: 'Em "Apartamento", escolha a unidade em que o síndico mora.',
      },
      {
        ancora: 'vinc-tipo',
        rota: '/moradores',
        espera: 'clique',
        texto: 'Em "Vínculo", clique em "Proprietário" ou "Inquilino".',
      },
      {
        ancora: 'vinc-salvar',
        rota: '/moradores',
        espera: 'nada',
        texto: 'Clique em "Vincular" quando terminar.',
      },
    ],
  },

  // ------------------------------------------------------------- Apartamentos
  {
    id: 'cadastrar-apartamento',
    titulo: 'Cadastrar um apartamento (unidade)',
    tela: 'Apartamentos',
    passos: [
      abrirTela('menu-apartamentos', '/apartamentos', 'Apartamentos'),
      {
        ancora: 'apartamentos-novo',
        rota: '/apartamentos',
        espera: 'clique',
        texto:
          'Clique em "Cadastrar apartamento" (canto superior direito). Se o botão não aparece, seu usuário não tem permissão de Apartamentos: peça ao síndico.',
      },
      {
        ancora: 'apto-bloco',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: `Em "Bloco", digite o bloco ou a quadra (ex.: A). Se o condomínio não tem blocos, deixe em branco. ${PULAR}`,
      },
      {
        ancora: 'apto-numero',
        rota: '/apartamentos',
        espera: 'preencher',
        texto:
          'Em "Apto *", digite o número da unidade (ex.: 101 ou Lote 12). É obrigatório e não pode ser só zeros. Não use "Condomínio" como nome de bloco.',
      },
      {
        ancora: 'apto-fracao',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: `Em "Fração ideal", digite a fração da unidade (ex.: 0.025), se o condomínio usa. ${PULAR}`,
      },
      {
        ancora: 'apto-vagas-qtd',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: `Em "Quantidade de vagas", digite quantas vagas de garagem a unidade tem (número inteiro, 0 ou mais). ${PULAR}`,
      },
      {
        ancora: 'apto-salvar',
        rota: '/apartamentos',
        espera: 'nada',
        texto:
          'Clique em "Cadastrar" quando terminar. Se aparecer "Essa unidade já existe", ela já está na lista: "Bloco A" e "A", ou "0101" e "101", contam como a mesma unidade.',
      },
    ],
  },
  {
    id: 'editar-apartamento',
    titulo: 'Editar um apartamento (unidade)',
    tela: 'Apartamentos',
    passos: [
      abrirTela('menu-apartamentos', '/apartamentos', 'Apartamentos'),
      {
        ancora: 'apartamentos-tabela',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Clique em "Lista" para ver as unidades em tabela, com os botões de cada linha.',
      },
      {
        ancora: 'apto-editar',
        rota: '/apartamentos',
        espera: 'clique',
        texto:
          'Na linha da unidade, clique em "Editar". Se o botão não aparece, seu usuário não tem permissão de Apartamentos.',
      },
      {
        ancora: 'apto-numero',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Mude o que precisar: bloco, número, fração ideal ou quantidade de vagas. Clique no campo para começar.',
      },
      {
        ancora: 'apto-salvar',
        rota: '/apartamentos',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" quando terminar.',
      },
    ],
  },
  {
    id: 'importar-apartamentos-planilha',
    titulo: 'Importar várias unidades de uma planilha',
    tela: 'Apartamentos',
    passos: [
      abrirTela('menu-apartamentos', '/apartamentos', 'Apartamentos'),
      {
        ancora: 'apartamentos-importar',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Clique em "Importar Excel". Abre a janela "Importação em Massa via Planilha".',
      },
      {
        ancora: 'apartamentos-modelo',
        rota: '/apartamentos',
        espera: 'clique',
        texto: `Se ainda não tem a planilha, clique em "Baixar modelo Excel (.xlsx)" e preencha uma linha por unidade (Quadra/Bloco, Lote/Apto e Fração Ideal). ${PULAR}`,
      },
      {
        ancora: 'apartamentos-arquivo',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Clique na área de envio e escolha o arquivo. Prefira .csv: arquivo .xlsx nativo pode ser recusado.',
      },
      {
        ancora: 'apartamentos-importar-confirmar',
        rota: '/apartamentos',
        espera: 'nada',
        texto: 'Depois que as linhas aparecerem, confira e clique em "Confirmar Importação" quando terminar.',
      },
    ],
  },
  {
    id: 'liberar-vaga-garagem',
    titulo: 'Liberar uma vaga de garagem para visitante ou inquilino',
    tela: 'Apartamentos',
    passos: [
      abrirTela('menu-apartamentos', '/apartamentos', 'Apartamentos'),
      {
        ancora: 'apartamentos-tabela',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Clique em "Lista" para ver as unidades em tabela.',
      },
      {
        ancora: 'apto-vagas',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Na linha da unidade, clique em "Vagas". Abre o painel com as vagas e quem as usa.',
      },
      {
        ancora: 'vaga-liberar',
        rota: '/apartamentos',
        espera: 'clique',
        texto:
          'Clique em "Liberar vaga". O botão só aparece se a unidade ainda tem vaga livre; sem vaga livre, aumente a "Quantidade de vagas" em "Editar".',
      },
      {
        ancora: 'vaga-titular',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: 'Em "Morador titular da vaga", escolha o morador dono da vaga.',
      },
      {
        ancora: 'vaga-tipo',
        rota: '/apartamentos',
        espera: 'clique',
        texto: 'Em "Ceder para", clique em "Visitante" ou "Inquilino".',
      },
      {
        ancora: 'vaga-beneficiario',
        rota: '/apartamentos',
        espera: 'preencher',
        texto:
          'Escolha o visitante cadastrado na unidade (ou o inquilino). Se a lista estiver vazia, cadastre a pessoa antes (Visitantes ou Moradores).',
      },
      {
        ancora: 'vaga-prazo',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: `Só para visitante: em "Vaga válida até", escolha data e hora. Precisa ser no futuro; depois do prazo a vaga fica livre. ${PULAR}`,
      },
      {
        ancora: 'vaga-placa',
        rota: '/apartamentos',
        espera: 'preencher',
        texto: `Em "Placa do veículo (opcional)", digite a placa (ex.: ABC1D23). ${PULAR}`,
      },
      {
        ancora: 'vaga-salvar',
        rota: '/apartamentos',
        espera: 'nada',
        texto: 'Clique em "Liberar Vaga" quando terminar.',
      },
    ],
  },

  // ----------------------------------------------------------------- Veículos
  {
    id: 'cadastrar-veiculo',
    titulo: 'Cadastrar um veículo de morador',
    tela: 'Veículos',
    passos: [
      abrirTela('menu-veiculos', '/veiculos', 'Veículos'),
      {
        ancora: 'veiculos-novo',
        rota: '/veiculos',
        espera: 'clique',
        texto: 'Na aba "Veículos", clique em "Novo Veículo". Abre o formulário pelo lado.',
      },
      {
        ancora: 'veiculo-morador-busca',
        rota: '/veiculos',
        espera: 'preencher',
        texto: 'Em "Morador titular", digite o nome do morador dono do veículo. É obrigatório.',
      },
      {
        ancora: 'veiculo-morador-lista',
        rota: '/veiculos',
        espera: 'clique',
        texto:
          'Clique no nome do morador na lista que apareceu. Se não aparecer ninguém, o morador ainda não está cadastrado: cadastre antes em Moradores.',
      },
      {
        ancora: 'veiculo-placa',
        rota: '/veiculos',
        espera: 'preencher',
        texto: 'Em "Placa", digite a placa (ex.: ABC1D23). É obrigatória e não pode repetir a de outro veículo do condomínio.',
      },
      {
        ancora: 'veiculo-modelo',
        rota: '/veiculos',
        espera: 'preencher',
        texto: `Em "Marca / Modelo", digite (ex.: Honda Civic). ${PULAR}`,
      },
      {
        ancora: 'veiculo-cor',
        rota: '/veiculos',
        espera: 'preencher',
        texto: `Em "Cor", digite (ex.: Prata). ${PULAR}`,
      },
      {
        ancora: 'veiculo-tag',
        rota: '/veiculos',
        espera: 'preencher',
        texto: `Se o veículo tem tag RFID já cadastrada, escolha em "Tag RFID vinculada". ${PULAR}`,
      },
      {
        ancora: 'veiculo-codigo-tag',
        rota: '/veiculos',
        espera: 'preencher',
        texto: `Se a tag ainda não está cadastrada, digite o código em "Ou informe o código de uma tag nova" (ou passe a tag no leitor). A tag é criada ao salvar. ${PULAR}`,
      },
      {
        ancora: 'veiculo-salvar',
        rota: '/veiculos',
        espera: 'nada',
        texto:
          'Clique em "Confirmar Cadastro" quando terminar. Se aparecer "Já existe um veículo com essa placa", a placa já está cadastrada neste condomínio.',
      },
    ],
  },
  {
    id: 'editar-veiculo',
    titulo: 'Editar um veículo (placa, cor ou tag)',
    tela: 'Veículos',
    passos: [
      abrirTela('menu-veiculos', '/veiculos', 'Veículos'),
      {
        ancora: 'veiculos-busca',
        rota: '/veiculos',
        espera: 'preencher',
        texto: 'Em "Buscar por placa, modelo, morador ou apartamento...", digite a placa ou o nome do morador.',
      },
      {
        ancora: 'veiculo-editar',
        rota: '/veiculos',
        espera: 'clique',
        texto: 'Na linha do veículo, clique no ícone de lápis ("Editar veículo").',
      },
      {
        ancora: 'veiculo-placa',
        rota: '/veiculos',
        espera: 'clique',
        texto: 'Mude o que precisar: placa, marca/modelo, cor ou tag RFID vinculada. Clique no campo para começar.',
      },
      {
        ancora: 'veiculo-salvar',
        rota: '/veiculos',
        espera: 'nada',
        texto: 'Clique em "Salvar Alterações" quando terminar.',
      },
    ],
  },
  {
    id: 'remover-veiculo',
    titulo: 'Remover um veículo',
    tela: 'Veículos',
    passos: [
      abrirTela('menu-veiculos', '/veiculos', 'Veículos'),
      {
        ancora: 'veiculos-busca',
        rota: '/veiculos',
        espera: 'preencher',
        texto: 'Em "Buscar por placa, modelo, morador ou apartamento...", digite a placa do veículo.',
      },
      {
        ancora: 'veiculo-remover',
        rota: '/veiculos',
        espera: 'nada',
        texto:
          'Na linha do veículo, clique na lixeira ("Remover veículo") quando estiver pronto e confirme em "Remover veículo". A tag RFID continua cadastrada na aba "Tags RFID".',
      },
    ],
  },
  {
    id: 'cadastrar-tag-rfid',
    titulo: 'Cadastrar uma tag RFID',
    tela: 'Veículos',
    passos: [
      abrirTela('menu-veiculos', '/veiculos', 'Veículos'),
      {
        ancora: 'veiculos-aba-tags',
        rota: '/veiculos',
        espera: 'clique',
        texto: 'Clique na aba "Tags RFID".',
      },
      {
        ancora: 'veiculos-nova-tag',
        rota: '/veiculos',
        espera: 'clique',
        texto: 'Clique em "Nova Tag". Abre o formulário "Nova Tag RFID".',
      },
      {
        ancora: 'tag-codigo',
        rota: '/veiculos',
        espera: 'preencher',
        texto:
          'Em "Código da tag", passe a tag no leitor ou digite o código (aceita o número impresso, hexadecimal ou facility,número). É obrigatório.',
      },
      {
        ancora: 'tag-descricao',
        rota: '/veiculos',
        espera: 'preencher',
        texto: `Em "Descrição (opcional)", escreva uma observação (ex.: Tag reserva do Bloco A). ${PULAR}`,
      },
      {
        ancora: 'tag-salvar',
        rota: '/veiculos',
        espera: 'nada',
        texto: 'Clique em "Cadastrar Tag" quando terminar. Depois, vincule a tag a um veículo em "Editar veículo".',
      },
    ],
  },

  // ------------------------------------------------------------- Funcionários
  {
    id: 'cadastrar-funcionario',
    titulo: 'Cadastrar um funcionário do condomínio',
    tela: 'Funcionários',
    passos: [
      abrirTela('menu-funcionarios', '/prestadores/cadastro', 'Funcionários'),
      {
        ancora: 'funcionarios-novo',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'Clique em "Cadastrar funcionário" (canto superior direito). Abre o formulário "Cadastrar novo funcionário".',
      },
      {
        ancora: 'funcionario-nome',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: 'Em "Nome / Funcionário *", digite o nome (ex.: João Encanador). É obrigatório.',
      },
      {
        ancora: 'funcionario-telefone',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: `Em "Telefone", digite com DDD, no formato (11) 99999-9999. ${PULAR}`,
      },
      {
        ancora: 'funcionario-unidade',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: `Em "Unidade de destino", escolha a unidade que contratou o profissional. Deixe "Condomínio (todos os moradores)" se for funcionário do condomínio. ${PULAR}`,
      },
      {
        ancora: 'funcionario-categorias',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: `Em "Categorias", marque o tipo de serviço (ex.: Encanador, Faxineira) ou digite em "Outra categoria..." e clique em "Adicionar". ${PULAR}`,
      },
      {
        ancora: 'funcionario-dias',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: `Em "Dias de Acesso Autorizados", clique em "Segunda a Sexta", "Fim de Semana" ou "Todos os dias", ou marque os dias um a um (Seg, Ter, Qua...). ${PULAR}`,
      },
      {
        ancora: 'funcionario-foto',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: `Em "Foto do funcionário", clique em "Tirar Foto" ou "Upload" para o reconhecimento facial. ${PULAR}`,
      },
      {
        ancora: 'funcionario-consentimento',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: `Depois da foto, marque a declaração de que o funcionário é maior de 18 anos e autorizou a biometria. Sem ela a foto fica só para identificação e NÃO vai para os terminais faciais. ${PULAR}`,
      },
      {
        ancora: 'funcionario-salvar',
        rota: '/prestadores/cadastro',
        espera: 'nada',
        texto: 'Clique em "Cadastrar" quando terminar.',
      },
    ],
  },
  {
    id: 'liberar-acesso-portaria-funcionario',
    titulo: 'Dar acesso ao console da portaria (login e senha) a um funcionário',
    tela: 'Funcionários',
    passos: [
      abrirTela('menu-funcionarios', '/prestadores/cadastro', 'Funcionários'),
      {
        ancora: 'funcionarios-busca',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, telefone ou categoria...", digite o nome do funcionário. Se ele ainda não existe, cadastre antes.',
      },
      {
        ancora: 'funcionario-editar',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'No cartão do funcionário, clique em "Editar".',
      },
      {
        ancora: 'funcionario-acesso',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'Em "Dados de Acesso ao Sistema", ligue a chave "Acesso Portaria Web".',
      },
      {
        ancora: 'funcionario-email',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto:
          'Em "E-mail de Login *", digite o e-mail que o funcionário vai usar. Não pode ser de outra conta do sistema ("Este e-mail já pertence a outra conta").',
      },
      {
        ancora: 'funcionario-senha',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: 'Em "Senha *", crie a senha inicial (mínimo de 8 caracteres, nada óbvio como 12345678). Entregue ao funcionário.',
      },
      {
        ancora: 'funcionario-salvar',
        rota: '/prestadores/cadastro',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" quando terminar.',
      },
    ],
  },
  {
    id: 'editar-funcionario',
    titulo: 'Editar um funcionário do condomínio',
    tela: 'Funcionários',
    passos: [
      abrirTela('menu-funcionarios', '/prestadores/cadastro', 'Funcionários'),
      {
        ancora: 'funcionarios-busca',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, telefone ou categoria...", digite o nome do funcionário.',
      },
      {
        ancora: 'funcionario-editar',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'No cartão do funcionário, clique em "Editar".',
      },
      {
        ancora: 'funcionario-nome',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'Mude o que precisar: nome, telefone, unidade, categorias, dias de acesso ou foto. Clique no campo para começar.',
      },
      {
        ancora: 'funcionario-salvar',
        rota: '/prestadores/cadastro',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" quando terminar.',
      },
    ],
  },
  {
    id: 'cadastrar-foto-facial-funcionario',
    titulo: 'Cadastrar a foto de um funcionário para o reconhecimento facial',
    tela: 'Funcionários',
    passos: [
      abrirTela('menu-funcionarios', '/prestadores/cadastro', 'Funcionários'),
      {
        ancora: 'funcionarios-busca',
        rota: '/prestadores/cadastro',
        espera: 'preencher',
        texto: 'Em "Buscar por nome, telefone ou categoria...", digite o nome do funcionário.',
      },
      {
        ancora: 'funcionario-editar',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'No cartão do funcionário, clique em "Editar".',
      },
      {
        ancora: 'funcionario-foto',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto: 'Em "Foto do funcionário", clique em "Tirar Foto" (webcam) ou "Upload" (arquivo). Rosto de frente e bem iluminado.',
      },
      {
        ancora: 'funcionario-consentimento',
        rota: '/prestadores/cadastro',
        espera: 'clique',
        texto:
          'Marque a declaração de que o funcionário é maior de 18 anos e autorizou a biometria facial. Sem ela, a foto não é enviada aos terminais faciais.',
      },
      {
        ancora: 'funcionario-salvar',
        rota: '/prestadores/cadastro',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" quando terminar.',
      },
    ],
  },

  // --------------------------------------------------------------- Financeiro
  {
    id: 'ver-livro-caixa',
    titulo: 'Ver o livro caixa e as receitas e despesas do mês',
    tela: 'Financeiro',
    passos: [
      abrirTela('menu-financeiro', '/financeiro', 'Financeiro'),
      {
        ancora: 'fin-periodo',
        rota: '/financeiro',
        espera: 'clique',
        texto:
          'Em "Período", escolha o mês que quer ver. Os cartões "Total de Receitas", "Total de Despesas" e "Saldo do Período" mudam junto.',
      },
      {
        ancora: 'fin-fluxo',
        rota: '/financeiro',
        espera: 'clique',
        texto: `Na aba "Livro Caixa", em "Fluxo", escolha "Receitas (Crédito)" ou "Despesas (Débito)" para filtrar. ${PULAR}`,
      },
      {
        ancora: 'fin-busca-caixa',
        rota: '/financeiro',
        espera: 'preencher',
        texto: `Em "Buscar por descrição ou operador...", digite parte da descrição de um lançamento. ${PULAR}`,
      },
      {
        ancora: 'fin-taxas',
        rota: '/financeiro',
        espera: 'nada',
        texto:
          'Por padrão as taxas condominiais ficam fora do livro caixa (aparecem só na aba Inadimplência). Marque "Incluir taxas condominiais" se quiser somá-las aqui e no CSV.',
      },
    ],
  },
  {
    id: 'exportar-livro-caixa-csv',
    titulo: 'Exportar o livro caixa do mês em CSV (Excel)',
    tela: 'Financeiro',
    passos: [
      abrirTela('menu-financeiro', '/financeiro', 'Financeiro'),
      {
        ancora: 'fin-periodo',
        rota: '/financeiro',
        espera: 'clique',
        texto: 'Em "Período", escolha o mês que quer exportar.',
      },
      {
        ancora: 'fin-csv',
        rota: '/financeiro',
        espera: 'nada',
        texto: 'Clique em "Exportar CSV" quando estiver pronto. O arquivo do livro caixa daquele mês é baixado e abre no Excel.',
      },
    ],
  },
  {
    id: 'ver-inadimplentes',
    titulo: 'Ver quem está inadimplente (cobranças atrasadas e a vencer)',
    tela: 'Financeiro',
    passos: [
      abrirTela('menu-financeiro', '/financeiro', 'Financeiro'),
      {
        ancora: 'fin-aba-inadimplencia',
        rota: '/financeiro',
        espera: 'clique',
        texto: 'Clique na aba "Inadimplência / Pendentes". Ela agrupa as unidades com cobrança em aberto por bloco.',
      },
      {
        ancora: 'fin-busca-inad',
        rota: '/financeiro',
        espera: 'preencher',
        texto: `Em "Buscar por apartamento ou bloco...", digite a unidade que procura. ${PULAR}`,
      },
      {
        ancora: 'fin-so-atrasadas',
        rota: '/financeiro',
        espera: 'clique',
        texto: `Clique em "Só atrasadas" para esconder quem só tem cobrança a vencer. Use "Ordenar por" para trocar a ordem. ${PULAR}`,
      },
      {
        ancora: 'fin-apto',
        rota: '/financeiro',
        espera: 'nada',
        texto:
          'Cada botão é uma unidade (amarelo = com atraso, azul = só a vencer). Clique em uma para abrir o "Histórico de Pendências" dela.',
      },
    ],
  },
  {
    id: 'cobrar-inadimplente',
    titulo: 'Avisar um morador inadimplente (notificar cobrança)',
    tela: 'Financeiro',
    passos: [
      abrirTela('menu-financeiro', '/financeiro', 'Financeiro'),
      {
        ancora: 'fin-aba-inadimplencia',
        rota: '/financeiro',
        espera: 'clique',
        texto: 'Clique na aba "Inadimplência / Pendentes".',
      },
      {
        ancora: 'fin-apto',
        rota: '/financeiro',
        espera: 'clique',
        texto: 'Clique na unidade que quer cobrar. Abre o "Histórico de Pendências", com boleto, código de barras e Pix de cada cobrança.',
      },
      {
        ancora: 'fin-notificar',
        rota: '/financeiro',
        espera: 'nada',
        texto:
          'Clique em "Notificar Morador" quando estiver pronto: os moradores da unidade recebem o aviso da cobrança por push e e-mail. O botão fica apagado sem cobranças na lista.',
      },
    ],
  },

  // -------------------------------------------------------------- Relatórios
  relatorio(
    'relatorio-acessos',
    'Gerar o relatório de acessos (visitantes e prestadores)',
    'rel-tipo-acessos',
    'Controle de Acessos',
    'Ele traz o histórico de visitantes e prestadores.',
  ),
  relatorio(
    'relatorio-encomendas',
    'Gerar o relatório de encomendas',
    'rel-tipo-encomendas',
    'Encomendas',
    'Ele traz as encomendas recebidas e retiradas.',
  ),
  relatorio(
    'relatorio-ocorrencias',
    'Gerar o relatório de ocorrências',
    'rel-tipo-ocorrencias',
    'Ocorrências',
    'Ele traz as ocorrências abertas e resolvidas.',
  ),
  relatorio(
    'relatorio-financeiro',
    'Gerar o balanço financeiro',
    'rel-tipo-financeiro',
    'Balanço Financeiro',
    'Os totais somam só o que foi pago, como no Livro Caixa.',
  ),
  {
    id: 'consultar-auditoria',
    titulo: 'Ver quem mudou o quê no sistema (log de auditoria)',
    tela: 'Relatórios',
    passos: [
      abrirTela('menu-relatorios', '/relatorios', 'Relatórios'),
      {
        ancora: 'rel-aba-auditoria',
        rota: '/relatorios',
        espera: 'clique',
        texto: 'Clique na aba "Log de Auditoria (Segurança)". Ela lista as alterações feitas no condomínio, com usuário, ação, módulo e IP.',
      },
      {
        ancora: 'rel-audit-modulo',
        rota: '/relatorios',
        espera: 'clique',
        texto: `Em "Módulo", escolha a área que quer ver (ex.: Visitantes, Tags de Veículo). ${PULAR}`,
      },
      {
        ancora: 'rel-audit-inicio',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data Início", escolha o primeiro dia. ${PULAR}`,
      },
      {
        ancora: 'rel-audit-fim',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data Fim", escolha o último dia. Não pode ser antes da data de início. ${PULAR}`,
      },
      {
        ancora: 'rel-audit-aplicar',
        rota: '/relatorios',
        espera: 'nada',
        texto: 'Clique em "Aplicar Filtros" quando terminar. Para guardar a lista, use "Exportar CSV" no alto da aba.',
      },
    ],
  },
  {
    id: 'consultar-eventos-acesso',
    titulo: 'Ver o histórico de eventos e acessos do condomínio',
    tela: 'Relatórios',
    passos: [
      abrirTela('menu-relatorios', '/relatorios', 'Relatórios'),
      {
        ancora: 'rel-aba-eventos',
        rota: '/relatorios',
        espera: 'clique',
        texto: 'Clique na aba "Log de Eventos". Ela mostra a "Linha do Tempo do Condomínio": entradas, saídas e demais eventos.',
      },
      {
        ancora: 'rel-eventos-busca',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Buscar por nome/descrição", digite o nome da pessoa ou parte da descrição e tecle Enter. ${PULAR}`,
      },
      {
        ancora: 'rel-eventos-inicio',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data Início", escolha o primeiro dia. Sem período, a tela mostra os últimos 30 dias. ${PULAR}`,
      },
      {
        ancora: 'rel-eventos-fim',
        rota: '/relatorios',
        espera: 'preencher',
        texto: `Em "Data Fim", escolha o último dia. ${PULAR}`,
      },
      {
        ancora: 'rel-eventos-aplicar',
        rota: '/relatorios',
        espera: 'nada',
        texto: 'Clique em "Aplicar Filtros" quando terminar.',
      },
    ],
  },

  // ------------------------------------------------------------ Configurações
  {
    id: 'trocar-propria-senha',
    titulo: 'Trocar a própria senha do console',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-senha-atual',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: 'Na aba "Segurança e Perfil", em "Senha atual", digite a senha que você usa hoje para entrar.',
      },
      {
        ancora: 'cfg-senha-nova',
        rota: '/configuracoes',
        espera: 'preencher',
        texto:
          'Em "Nova senha", digite a senha nova: pelo menos 8 caracteres e nada óbvio (12345678, senha123, admin123 são recusadas).',
      },
      {
        ancora: 'cfg-senha-confirmar',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: 'Em "Confirmar nova senha", digite a mesma senha de novo. A lista abaixo marca em verde o que já está certo.',
      },
      {
        ancora: 'cfg-senha-salvar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'Clique em "Salvar nova senha" quando terminar (o botão só libera com tudo certo). Se der "Senha atual incorreta", confira a senha atual; use "Mostrar senhas" para ver o que digitou.',
      },
    ],
  },
  {
    id: 'ligar-qr-no-app',
    titulo: 'Ligar ou desligar o QR no app do morador',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-regras',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Regras de Acesso".',
      },
      {
        ancora: 'cfg-qr-app',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'No cartão "QR no app", clique no interruptor quando estiver pronto. Ligado, o morador abre o portão com um QR que muda a cada 30 segundos (precisa de leitor de QR cadastrado nos terminais). Ao ligar, o sistema pede para você confirmar um aviso.',
      },
    ],
  },
  {
    id: 'ativar-desativar-porteiro',
    titulo: 'Ativar, desativar ou mudar o turno de um porteiro',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-equipe',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Equipe da portaria". Ela lista quem entra no console com login e senha.',
      },
      {
        ancora: 'equipe-turno',
        rota: '/configuracoes',
        espera: 'clique',
        texto: `Na linha da pessoa, clique em "Turno" para mudar o turno (ex.: Noturno) e salve. ${PULAR}`,
      },
      {
        ancora: 'equipe-desativar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'Na linha da pessoa, clique em "Desativar" quando quiser tirar o acesso dela ao console e ao app (a sessão aberta cai em até 30 segundos). Se ela já está desativada, o botão é "Ativar".',
      },
    ],
  },

  // -------------------------------------------------------- Terminais faciais
  {
    id: 'cadastrar-terminal-facial',
    titulo: 'Cadastrar um terminal facial ou outro dispositivo de acesso',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-terminais',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Terminais de Dispositivos" (os terminais faciais ficam aqui).',
      },
      {
        ancora: 'terminais-novo',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique em "Novo Dispositivo". Abre o formulário "Novo Dispositivo".',
      },
      {
        ancora: 'terminal-tipo',
        rota: '/configuracoes',
        espera: 'clique',
        texto:
          'Em "Tipo de Dispositivo", escolha o que está cadastrando: Terminal Facial, Botoeira Relé IP, Catraca Eletrônica IP, Leitor de Tags RFID, Leitor de QR Code ou Câmera LPR. O texto azul abaixo explica o tipo.',
      },
      {
        ancora: 'terminal-nome',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: 'Em "Nome do Dispositivo", digite um nome que a portaria entenda (ex.: Portaria Principal). É obrigatório.',
      },
      {
        ancora: 'terminal-fabricante',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: 'Em "Fabricante", escolha a marca do equipamento (ex.: Intelbras, Dahua, HikVision, Control iD). É obrigatório.',
      },
      {
        ancora: 'terminal-modelo',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: `Em "Modelo", digite o modelo se souber. ${PULAR}`,
      },
      {
        ancora: 'terminal-ip',
        rota: '/configuracoes',
        espera: 'preencher',
        texto:
          'Em "Endereço IP", digite o IP do equipamento na rede do condomínio (ex.: 192.168.1.50). É obrigatório. Para achar o IP, use antes "Procurar na rede".',
      },
      {
        ancora: 'terminal-porta',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: `Em "Porta", deixe a padrão (80) a não ser que o equipamento use outra. ${PULAR}`,
      },
      {
        ancora: 'terminal-usuario',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: `Em "Usuário API", digite o usuário de acesso ao equipamento (geralmente admin). É obrigatório para terminal facial e catraca. ${PULAR}`,
      },
      {
        ancora: 'terminal-senha',
        rota: '/configuracoes',
        espera: 'preencher',
        texto: `Em "Senha API", digite a senha desse usuário no equipamento. É obrigatória para terminal facial e catraca. ${PULAR}`,
      },
      {
        ancora: 'terminal-salvar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'Clique em "Cadastrar" quando terminar. Depois use "Testar Conexão" no cartão do dispositivo. Terminal facial precisa do agente local ligado na portaria.',
      },
    ],
  },
  {
    id: 'testar-conexao-terminal',
    titulo: 'Testar se um terminal facial está respondendo',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-terminais',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Terminais de Dispositivos".',
      },
      {
        ancora: 'terminal-testar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'No cartão do terminal, clique em "Testar Conexão" quando estiver pronto. O resultado aparece no próprio cartão; se falhar, confira IP, porta, usuário e senha em "Editar" e se o agente local está ligado.',
      },
    ],
  },
  {
    id: 'sincronizar-rostos-terminais',
    titulo: 'Enviar os rostos cadastrados para os terminais faciais',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-terminais',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Terminais de Dispositivos".',
      },
      {
        ancora: 'terminais-sincronizar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'Na seção "Sincronização de rostos", clique em "Sincronizar rostos" quando estiver pronto. Ele envia as fotos dos moradores, visitantes e funcionários aos terminais; os contadores mostram quantos estão sincronizados, pendentes ou com erro.',
      },
    ],
  },
  {
    id: 'procurar-terminais-na-rede',
    titulo: 'Achar os terminais faciais na rede do condomínio',
    tela: 'Configurações',
    passos: [
      abrirTela('menu-configuracoes', '/configuracoes', 'Configurações'),
      {
        ancora: 'cfg-aba-terminais',
        rota: '/configuracoes',
        espera: 'clique',
        texto: 'Clique na aba "Terminais de Dispositivos".',
      },
      {
        ancora: 'terminais-procurar',
        rota: '/configuracoes',
        espera: 'nada',
        texto:
          'Na seção "Encontrados na rede", clique em "Procurar na rede" quando estiver pronto. O agente local varre a rede e lista os equipamentos; em cada um há o botão "Cadastrar". Precisa do agente local ligado na portaria.',
      },
    ],
  },
];
