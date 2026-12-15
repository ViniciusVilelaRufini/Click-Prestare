import { PULAR, RoteiroGuia } from './roteiros-tipos';

/** Roteiros do Dashboard, Visitantes, Prestadores e Interfone. */
export const ROTEIROS_PORTARIA: readonly RoteiroGuia[] = [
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
        texto: 'Clique em "Cadastrar visitante".',
      },
      {
        ancora: 'visita-nome',
        rota: '/visitantes',
        espera: 'preencher',
        texto: 'Digite o nome completo do visitante.',
      },
      {
        ancora: 'visita-doc',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Digite o CPF ou CNPJ. Se a pessoa já veio antes, o sistema reaproveita o cadastro. ${PULAR}`,
      },
      {
        ancora: 'visita-apto',
        rota: '/visitantes',
        espera: 'clique',
        texto: 'Escolha o apartamento de destino na lista.',
      },
      {
        ancora: 'visita-foto',
        rota: '/visitantes',
        espera: 'clique',
        texto:
          'Tire a foto do rosto ("Tirar Foto" ou "Câmera facial"). Ela é usada no reconhecimento facial.',
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto:
          'Confira os dados e clique em "Cadastrar e liberar" quando terminar (ou em "Cadastrar e pedir autorização" para o morador aprovar pelo app).',
      },
    ],
  },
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
        texto: 'Clique em "Validar PIN".',
      },
      {
        ancora: 'pin-codigo',
        rota: '/dashboard',
        espera: 'preencher',
        texto: 'Digite o PIN de 6 dígitos que o visitante recebeu.',
      },
      {
        ancora: 'pin-buscar',
        rota: '/dashboard',
        espera: 'clique',
        texto: 'Clique em "Buscar".',
      },
      {
        ancora: 'pin-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto:
          'Confira o nome, a unidade e o período. Se estiver certo, clique em "Confirmar Entrada" quando terminar.',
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
        texto: 'Clique em "Dar baixa".',
      },
      {
        ancora: 'baixa-busca',
        rota: '/dashboard',
        espera: 'preencher',
        texto: 'Digite o nome, o documento ou a unidade de quem está saindo.',
      },
      {
        ancora: 'baixa-dar',
        rota: '/dashboard',
        espera: 'clique',
        texto: 'Na linha da pessoa, clique em "Dar baixa".',
      },
      {
        ancora: 'baixa-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto: 'Confira o nome e clique em "Confirmar" para registrar a saída.',
      },
    ],
  },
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
        texto: 'Clique em "Cadastrar prestador".',
      },
      {
        ancora: 'visita-nome',
        rota: '/prestadores',
        espera: 'preencher',
        texto: 'Digite o nome completo do prestador.',
      },
      {
        ancora: 'visita-doc',
        rota: '/prestadores',
        espera: 'preencher',
        texto: `Digite o CPF ou CNPJ do prestador. ${PULAR}`,
      },
      {
        ancora: 'visita-apto',
        rota: '/prestadores',
        espera: 'clique',
        texto: 'Escolha o apartamento que recebe o serviço.',
      },
      {
        ancora: 'visita-foto',
        rota: '/prestadores',
        espera: 'clique',
        texto:
          'Tire a foto do rosto ("Tirar Foto" ou "Câmera facial"). Ela é usada no reconhecimento facial.',
      },
      {
        ancora: 'visita-salvar',
        rota: '/prestadores',
        espera: 'nada',
        texto:
          'Confira os dados e clique em "Cadastrar e liberar" quando terminar (ou em "Cadastrar e pedir autorização").',
      },
    ],
  },
];
