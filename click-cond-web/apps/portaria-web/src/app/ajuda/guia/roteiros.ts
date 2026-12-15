/**
 * Roteiros do tutorial em tempo real ("passo a passo") da Ajuda do console.
 *
 * Cada passo aponta para um elemento da tela por `data-guia="<ancora>"` e diz o que esperar do porteiro:
 * - `clique`: avança quando ele clica no elemento (ou em algo dentro dele);
 * - `rota`: avança quando ele chega na tela `rota` (pelo menu ou por outro caminho);
 * - `preencher`: avança quando ele digita/escolhe algo no campo (com uma pequena pausa);
 * - `nada`: passo final só informativo (o guia nunca clica nem salva por ele) — mostra "Concluir".
 *
 * `rota` em passos que não são `rota` serve para o "Não achei": leva o porteiro à tela certa.
 * O catálogo (id, título, quando usar) é espelhado na API em `apps/api/src/app/suporte-ia/roteiros.ts`;
 * um teste garante que os ids batem e que toda âncora existe em algum template.
 */
export type EsperaGuia = 'clique' | 'rota' | 'preencher' | 'nada';

export interface PassoGuia {
  ancora: string;
  rota?: string;
  texto: string;
  espera: EsperaGuia;
}

export interface RoteiroGuia {
  id: string;
  titulo: string;
  /** Nome da tela no menu, para o aviso "Abra a tela X pelo menu". */
  tela: string;
  passos: PassoGuia[];
}

const PULAR = 'Se não tiver, clique em "Pular passo".';

export const ROTEIROS_GUIA: readonly RoteiroGuia[] = [
  {
    id: 'cadastrar-visitante',
    titulo: 'Cadastrar um visitante',
    tela: 'Visitantes',
    passos: [
      { ancora: 'menu-visitantes', rota: '/visitantes', espera: 'rota', texto: 'Abra a tela Visitantes no menu.' },
      { ancora: 'visitantes-novo', rota: '/visitantes', espera: 'clique', texto: 'Clique em "Cadastrar visitante".' },
      { ancora: 'visita-nome', rota: '/visitantes', espera: 'preencher', texto: 'Digite o nome completo do visitante.' },
      {
        ancora: 'visita-doc',
        rota: '/visitantes',
        espera: 'preencher',
        texto: `Digite o CPF ou CNPJ. Se a pessoa já veio antes, o sistema reaproveita o cadastro. ${PULAR}`,
      },
      { ancora: 'visita-apto', rota: '/visitantes', espera: 'clique', texto: 'Escolha o apartamento de destino na lista.' },
      {
        ancora: 'visita-foto',
        rota: '/visitantes',
        espera: 'clique',
        texto: 'Tire a foto do rosto ("Tirar Foto" ou "Câmera facial"). Ela é usada no reconhecimento facial.',
      },
      {
        ancora: 'visita-salvar',
        rota: '/visitantes',
        espera: 'nada',
        texto: 'Confira os dados e clique em "Cadastrar e liberar" quando terminar (ou em "Cadastrar e pedir autorização" para o morador aprovar pelo app).',
      },
    ],
  },
  {
    id: 'liberar-visitante-pin',
    titulo: 'Liberar visitante com PIN',
    tela: 'Dashboard',
    passos: [
      { ancora: 'menu-dashboard', rota: '/dashboard', espera: 'rota', texto: 'Abra o Dashboard no menu.' },
      { ancora: 'dash-validar-pin', rota: '/dashboard', espera: 'clique', texto: 'Clique em "Validar PIN".' },
      { ancora: 'pin-codigo', rota: '/dashboard', espera: 'preencher', texto: 'Digite o PIN de 6 dígitos que o visitante recebeu.' },
      { ancora: 'pin-buscar', rota: '/dashboard', espera: 'clique', texto: 'Clique em "Buscar".' },
      {
        ancora: 'pin-confirmar',
        rota: '/dashboard',
        espera: 'nada',
        texto: 'Confira o nome, a unidade e o período. Se estiver certo, clique em "Confirmar Entrada" quando terminar.',
      },
    ],
  },
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    tela: 'Encomendas',
    passos: [
      { ancora: 'menu-encomendas', rota: '/encomendas', espera: 'rota', texto: 'Abra a tela Encomendas no menu.' },
      { ancora: 'encomendas-novo', rota: '/encomendas', espera: 'clique', texto: 'Clique em "Receber encomenda".' },
      {
        ancora: 'encomenda-foto',
        rota: '/encomendas',
        espera: 'clique',
        texto: `Tire a foto da etiqueta: o sistema tenta preencher os dados sozinho. ${PULAR}`,
      },
      { ancora: 'encomenda-descricao', rota: '/encomendas', espera: 'preencher', texto: 'Descreva o volume (ex.: caixa pequena Mercado Livre).' },
      { ancora: 'encomenda-destinatario', rota: '/encomendas', espera: 'preencher', texto: 'Escolha o destinatário (bloco e apartamento).' },
      {
        ancora: 'encomenda-salvar',
        rota: '/encomendas',
        espera: 'nada',
        texto: 'Confira e clique em "Confirmar recebimento" quando terminar — o morador é avisado.',
      },
    ],
  },
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    tela: 'Delivery',
    passos: [
      { ancora: 'menu-delivery', rota: '/delivery', espera: 'rota', texto: 'Abra a tela Delivery no menu.' },
      { ancora: 'delivery-novo', rota: '/delivery', espera: 'clique', texto: 'Clique em "+ Entregador chegou".' },
      { ancora: 'delivery-unidade', rota: '/delivery', espera: 'preencher', texto: 'Digite a unidade (ex.: A106) e escolha na lista.' },
      {
        ancora: 'delivery-entregador',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Escolha o entregador na lista ou clique em "Cadastrar novo entregador".',
      },
      { ancora: 'delivery-plataforma', rota: '/delivery', espera: 'clique', texto: 'Escolha a plataforma (iFood, Rappi…).' },
      { ancora: 'delivery-entrega', rota: '/delivery', espera: 'clique', texto: 'Escolha se o entregador sobe ou se o morador busca na portaria.' },
      { ancora: 'delivery-registrar', rota: '/delivery', espera: 'nada', texto: 'Confira e clique no botão de registrar quando terminar.' },
    ],
  },
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    tela: 'Ocorrências',
    passos: [
      { ancora: 'menu-ocorrencias', rota: '/ocorrencias', espera: 'rota', texto: 'Abra a tela Ocorrências no menu.' },
      { ancora: 'ocorrencias-nova', rota: '/ocorrencias', espera: 'clique', texto: 'Clique em "Registrar ocorrência".' },
      { ancora: 'ocorrencia-categoria', rota: '/ocorrencias', espera: 'preencher', texto: 'Escolha a categoria.' },
      { ancora: 'ocorrencia-descricao', rota: '/ocorrencias', espera: 'preencher', texto: 'Descreva o que aconteceu, onde e quando.' },
      { ancora: 'ocorrencia-registrar', rota: '/ocorrencias', espera: 'nada', texto: 'Confira e clique em "Registrar" quando terminar.' },
    ],
  },
  {
    id: 'dar-baixa-saida',
    titulo: 'Dar baixa na saída',
    tela: 'Dashboard',
    passos: [
      { ancora: 'menu-dashboard', rota: '/dashboard', espera: 'rota', texto: 'Abra o Dashboard no menu.' },
      { ancora: 'dash-dar-baixa', rota: '/dashboard', espera: 'clique', texto: 'Clique em "Dar baixa".' },
      { ancora: 'baixa-busca', rota: '/dashboard', espera: 'preencher', texto: 'Digite o nome, o documento ou a unidade de quem está saindo.' },
      { ancora: 'baixa-dar', rota: '/dashboard', espera: 'clique', texto: 'Na linha da pessoa, clique em "Dar baixa".' },
      { ancora: 'baixa-confirmar', rota: '/dashboard', espera: 'nada', texto: 'Confira o nome e clique em "Confirmar" para registrar a saída.' },
    ],
  },
  {
    id: 'cadastrar-prestador',
    titulo: 'Cadastrar um prestador de serviço',
    tela: 'Prestadores',
    passos: [
      { ancora: 'menu-prestadores', rota: '/prestadores', espera: 'rota', texto: 'Abra a tela Prestadores no menu.' },
      { ancora: 'visitantes-novo', rota: '/prestadores', espera: 'clique', texto: 'Clique em "Cadastrar prestador".' },
      { ancora: 'visita-nome', rota: '/prestadores', espera: 'preencher', texto: 'Digite o nome completo do prestador.' },
      { ancora: 'visita-doc', rota: '/prestadores', espera: 'preencher', texto: `Digite o CPF ou CNPJ do prestador. ${PULAR}` },
      { ancora: 'visita-apto', rota: '/prestadores', espera: 'clique', texto: 'Escolha o apartamento que recebe o serviço.' },
      {
        ancora: 'visita-foto',
        rota: '/prestadores',
        espera: 'clique',
        texto: 'Tire a foto do rosto ("Tirar Foto" ou "Câmera facial"). Ela é usada no reconhecimento facial.',
      },
      {
        ancora: 'visita-salvar',
        rota: '/prestadores',
        espera: 'nada',
        texto: 'Confira os dados e clique em "Cadastrar e liberar" quando terminar (ou em "Cadastrar e pedir autorização").',
      },
    ],
  },
];

export function roteiroGuiaPorId(id: string | null | undefined): RoteiroGuia | null {
  return ROTEIROS_GUIA.find((r) => r.id === id) ?? null;
}
