import { PULAR, RoteiroGuia } from './roteiros-tipos';

/** Roteiros de Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos. */
export const ROTEIROS_SERVICOS: readonly RoteiroGuia[] = [
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-novo',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Clique em "Receber encomenda".',
      },
      {
        ancora: 'encomenda-foto',
        rota: '/encomendas',
        espera: 'clique',
        texto: `Tire a foto da etiqueta: o sistema tenta preencher os dados sozinho. ${PULAR}`,
      },
      {
        ancora: 'encomenda-descricao',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Descreva o volume (ex.: caixa pequena Mercado Livre).',
      },
      {
        ancora: 'encomenda-destinatario',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Escolha o destinatário (bloco e apartamento).',
      },
      {
        ancora: 'encomenda-salvar',
        rota: '/encomendas',
        espera: 'nada',
        texto:
          'Confira e clique em "Confirmar recebimento" quando terminar — o morador é avisado.',
      },
    ],
  },
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-novo',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Clique em "+ Entregador chegou".',
      },
      {
        ancora: 'delivery-unidade',
        rota: '/delivery',
        espera: 'preencher',
        texto: 'Digite a unidade (ex.: A106) e escolha na lista.',
      },
      {
        ancora: 'delivery-entregador',
        rota: '/delivery',
        espera: 'clique',
        texto:
          'Escolha o entregador na lista ou clique em "Cadastrar novo entregador".',
      },
      {
        ancora: 'delivery-plataforma',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Escolha a plataforma (iFood, Rappi…).',
      },
      {
        ancora: 'delivery-entrega',
        rota: '/delivery',
        espera: 'clique',
        texto:
          'Escolha se o entregador sobe ou se o morador busca na portaria.',
      },
      {
        ancora: 'delivery-registrar',
        rota: '/delivery',
        espera: 'nada',
        texto: 'Confira e clique no botão de registrar quando terminar.',
      },
    ],
  },
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencias-nova',
        rota: '/ocorrencias',
        espera: 'clique',
        texto: 'Clique em "Registrar ocorrência".',
      },
      {
        ancora: 'ocorrencia-categoria',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: 'Escolha a categoria.',
      },
      {
        ancora: 'ocorrencia-descricao',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: 'Descreva o que aconteceu, onde e quando.',
      },
      {
        ancora: 'ocorrencia-registrar',
        rota: '/ocorrencias',
        espera: 'nada',
        texto: 'Confira e clique em "Registrar" quando terminar.',
      },
    ],
  },
];
