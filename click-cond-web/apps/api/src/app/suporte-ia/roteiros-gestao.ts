import { RoteiroSuporte } from './roteiros-tipos';

/** Moradores, Apartamentos, Veículos, Funcionários, Financeiro, Relatórios, Configurações e Terminais faciais (passos no console: ajuda/guia/roteiros-gestao.ts). */
export const ROTEIROS_GESTAO: readonly RoteiroSuporte[] = [
  // Moradores
  {
    id: 'cadastrar-morador',
    titulo: 'Cadastrar um morador',
    quandoUsar:
      'Cadastrar morador novo, proprietário, inquilino ou dependente (nome, apartamento/unidade/imóvel, vínculo, CPF, e-mail, telefone, foto, convite para o app). Também para erros no cadastro de morador: e-mail ou CPF já usado, unidade que não aparece, morador sem acesso ao app.',
  },
  {
    id: 'editar-morador',
    titulo: 'Editar os dados de um morador',
    quandoUsar:
      'Corrigir ou atualizar dados de um morador já cadastrado: nome, CPF, e-mail, telefone, data de nascimento, trocar de apartamento/unidade ou mudar o vínculo (proprietário, inquilino).',
  },
  {
    id: 'cadastrar-foto-facial-morador',
    titulo: 'Cadastrar a foto do rosto (facial) de um morador',
    quandoUsar:
      'Colocar ou trocar a foto do rosto do morador para o reconhecimento facial / biometria / terminal facial (webcam, câmera facial, upload).',
  },
  {
    id: 'enviar-acesso-app-morador',
    titulo: 'Enviar ou reenviar o acesso ao app para o morador',
    quandoUsar:
      'Mandar ou reenviar o convite, link de acesso e senha do app para o morador por e-mail; morador que não recebeu o e-mail, esqueceu a senha ou nunca entrou no app.',
  },
  {
    id: 'importar-moradores-planilha',
    titulo: 'Importar vários moradores de uma planilha',
    quandoUsar:
      'Cadastrar muitos moradores de uma vez com planilha Excel/CSV (importação em massa, lista de moradores do condomínio, implantação).',
  },
  {
    id: 'vincular-sindico-como-morador',
    titulo: 'Cadastrar o síndico também como morador',
    quandoUsar: 'O síndico também mora no condomínio e precisa ser cadastrado como morador de uma unidade.',
    soSindico: true,
  },
  // Apartamentos
  {
    id: 'cadastrar-apartamento',
    titulo: 'Cadastrar um apartamento (unidade)',
    quandoUsar:
      'Cadastrar apartamento, unidade, imóvel, casa ou lote novo (bloco/quadra e número). Também para problema no cadastro de imóvel: "essa unidade já existe", unidade sem bloco, número inválido, botão que não aparece.',
  },
  {
    id: 'editar-apartamento',
    titulo: 'Editar um apartamento (unidade)',
    quandoUsar:
      'Corrigir o bloco, o número, a fração ideal ou a quantidade de vagas de um apartamento, unidade ou imóvel já cadastrado.',
  },
  {
    id: 'importar-apartamentos-planilha',
    titulo: 'Importar várias unidades de uma planilha',
    quandoUsar:
      'Cadastrar muitos apartamentos/unidades/lotes de uma vez com planilha Excel/CSV (importação em massa, implantação do condomínio).',
  },
  {
    id: 'liberar-vaga-garagem',
    titulo: 'Liberar uma vaga de garagem para visitante ou inquilino',
    quandoUsar:
      'Ceder uma vaga de garagem de uma unidade para um visitante ou inquilino por um prazo (vaga de visitante, estacionamento).',
  },
  // Veículos
  {
    id: 'cadastrar-veiculo',
    titulo: 'Cadastrar um veículo de morador',
    quandoUsar:
      'Cadastrar carro, moto ou veículo de um morador (placa, modelo, cor, tag RFID). Também para erro "já existe um veículo com essa placa".',
  },
  {
    id: 'editar-veiculo',
    titulo: 'Editar um veículo (placa, cor ou tag)',
    quandoUsar: 'Corrigir a placa, o modelo, a cor ou trocar a tag RFID de um carro/veículo já cadastrado.',
  },
  {
    id: 'remover-veiculo',
    titulo: 'Remover um veículo',
    quandoUsar: 'Excluir, apagar ou tirar um carro/veículo do cadastro (morador vendeu ou mudou).',
  },
  {
    id: 'cadastrar-tag-rfid',
    titulo: 'Cadastrar uma tag RFID',
    quandoUsar:
      'Cadastrar uma tag, adesivo ou controle de acesso de veículo (tag RFID) para depois vincular a um carro.',
  },
  // Funcionários
  {
    id: 'cadastrar-funcionario',
    titulo: 'Cadastrar um funcionário do condomínio',
    quandoUsar:
      'Cadastrar funcionário, empregado ou profissional do condomínio (faxineira, zelador, encanador) com telefone, categorias, dias de acesso e foto para o facial. O porteiro não vê esta ação: só o síndico cadastra funcionários.',
    soSindico: true,
  },
  {
    id: 'liberar-acesso-portaria-funcionario',
    titulo: 'Dar acesso ao console da portaria (login e senha) a um funcionário',
    quandoUsar:
      'Criar login e senha de um funcionário para ele entrar no console da portaria (novo porteiro, "acesso portaria web").',
    soSindico: true,
  },
  {
    id: 'editar-funcionario',
    titulo: 'Editar um funcionário do condomínio',
    quandoUsar: 'Corrigir dados de um funcionário já cadastrado: nome, telefone, categorias, dias de acesso, unidade.',
    soSindico: true,
  },
  {
    id: 'cadastrar-foto-facial-funcionario',
    titulo: 'Cadastrar a foto de um funcionário para o reconhecimento facial',
    quandoUsar:
      'Colocar a foto do rosto de um funcionário para ele entrar pelo terminal facial (biometria, consentimento).',
    soSindico: true,
  },
  // Financeiro
  {
    id: 'ver-livro-caixa',
    titulo: 'Ver o livro caixa e as receitas e despesas do mês',
    quandoUsar:
      'Consultar receitas, despesas, saldo, lançamentos do mês e o livro caixa; filtrar por período, fluxo ou categoria.',
    soSindico: true,
  },
  {
    id: 'exportar-livro-caixa-csv',
    titulo: 'Exportar o livro caixa do mês em CSV (Excel)',
    quandoUsar: 'Baixar o livro caixa / extrato financeiro do mês em planilha CSV ou Excel.',
    soSindico: true,
  },
  {
    id: 'ver-inadimplentes',
    titulo: 'Ver quem está inadimplente (cobranças atrasadas e a vencer)',
    quandoUsar:
      'Ver quais unidades estão devendo, inadimplência, cobranças atrasadas ou a vencer, boleto em aberto.',
    soSindico: true,
  },
  {
    id: 'cobrar-inadimplente',
    titulo: 'Avisar um morador inadimplente (notificar cobrança)',
    quandoUsar:
      'Mandar um aviso de cobrança (push e e-mail) para os moradores de uma unidade que está devendo; pegar boleto, código de barras ou Pix da cobrança.',
    soSindico: true,
  },
  // Relatórios
  {
    id: 'relatorio-acessos',
    titulo: 'Gerar o relatório de acessos (visitantes e prestadores)',
    quandoUsar:
      'Tirar relatório de quem entrou e saiu (visitantes e prestadores) em PDF ou Excel, por período; controle de acessos.',
    soSindico: true,
  },
  {
    id: 'relatorio-encomendas',
    titulo: 'Gerar o relatório de encomendas',
    quandoUsar: 'Tirar relatório de encomendas recebidas e retiradas em PDF ou Excel, por período.',
    soSindico: true,
  },
  {
    id: 'relatorio-ocorrencias',
    titulo: 'Gerar o relatório de ocorrências',
    quandoUsar: 'Tirar relatório de ocorrências (chamados, reclamações) em PDF ou Excel, por período.',
    soSindico: true,
  },
  {
    id: 'relatorio-financeiro',
    titulo: 'Gerar o balanço financeiro',
    quandoUsar: 'Tirar o balanço financeiro / relatório de receitas e despesas em PDF ou Excel, por período.',
    soSindico: true,
  },
  {
    id: 'consultar-auditoria',
    titulo: 'Ver quem mudou o quê no sistema (log de auditoria)',
    quandoUsar:
      'Descobrir quem alterou, apagou ou cadastrou algo no sistema (log de auditoria, segurança, histórico de alterações).',
    soSindico: true,
  },
  {
    id: 'consultar-eventos-acesso',
    titulo: 'Ver o histórico de eventos e acessos do condomínio',
    quandoUsar:
      'Consultar a linha do tempo de eventos e acessos (quem entrou, abriu o portão, horário) por nome ou período.',
    soSindico: true,
  },
  // Configurações
  {
    id: 'trocar-propria-senha',
    titulo: 'Trocar a própria senha do console',
    quandoUsar:
      'Quem está logado quer mudar, alterar ou redefinir a própria senha do console (porteiro ou síndico). Não serve para morador (a senha dele é no app).',
  },
  {
    id: 'ligar-qr-no-app',
    titulo: 'Ligar ou desligar o QR no app do morador',
    quandoUsar: 'Ativar ou desativar o QR code dinâmico no app do morador para abrir o portão.',
    soSindico: true,
  },
  {
    id: 'ativar-desativar-porteiro',
    titulo: 'Ativar, desativar ou mudar o turno de um porteiro',
    quandoUsar:
      'Tirar o acesso de um porteiro que saiu, reativar ou mudar o turno de quem usa o console (equipe da portaria).',
    soSindico: true,
  },
  // Terminais faciais
  {
    id: 'cadastrar-terminal-facial',
    titulo: 'Cadastrar um terminal facial ou outro dispositivo de acesso',
    quandoUsar:
      'Cadastrar terminal facial, leitor de tag, leitor de QR, catraca, botoeira ou câmera de placa (IP, usuário e senha do equipamento).',
    soSindico: true,
  },
  {
    id: 'testar-conexao-terminal',
    titulo: 'Testar se um terminal facial está respondendo',
    quandoUsar: 'O terminal facial não abre ou parece offline e se quer testar a conexão.',
    soSindico: true,
  },
  {
    id: 'sincronizar-rostos-terminais',
    titulo: 'Enviar os rostos cadastrados para os terminais faciais',
    quandoUsar:
      'Sincronizar rostos: mandar as fotos cadastradas para os terminais faciais quando alguém não é reconhecido ou o terminal ficou vazio.',
    soSindico: true,
  },
  {
    id: 'procurar-terminais-na-rede',
    titulo: 'Achar os terminais faciais na rede do condomínio',
    quandoUsar: 'Descobrir o IP dos terminais faciais e equipamentos na rede (procurar na rede, agente local).',
    soSindico: true,
  },
];
