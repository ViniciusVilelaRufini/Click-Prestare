import type { CategoriaMovimento, EventoMovimento, MetodoMovimento, MovimentoHoje, PorCategoria } from './dashboard.service';

/** Painel expandido "Movimento de hoje": contas e geometria do gráfico, em funções puras. */

export const CATEGORIAS: readonly CategoriaMovimento[] = ['visitante', 'prestador', 'entregador', 'morador'];

export const ROTULO_CATEGORIA: Record<CategoriaMovimento, string> = {
  visitante: 'Visitantes',
  prestador: 'Prestadores',
  entregador: 'Entregadores',
  morador: 'Moradores',
};

export const ROTULO_CATEGORIA_UM: Record<CategoriaMovimento, string> = {
  visitante: 'Visitante',
  prestador: 'Prestador',
  entregador: 'Entregador',
  morador: 'Morador',
};

/** Cor de cada tipo no gráfico (tokens do tema; a saída usa a mesma cor, mais apagada). */
export const COR_CATEGORIA: Record<CategoriaMovimento, string> = {
  visitante: 'var(--brand)',
  prestador: 'var(--signal-ok)',
  entregador: 'var(--accent)',
  morador: 'var(--line-200)',
};

export const ROTULO_METODO: Record<MetodoMovimento, string> = {
  facial: 'Facial',
  pin: 'PIN',
  qr: 'QR Code',
  interfone: 'Interfone / portaria virtual',
  manual: 'Portaria (manual)',
  tag: 'Tag / controle',
  placa: 'Placa',
  entrega: 'Passe de entrega',
};

/** Soma hora a hora só os tipos escolhidos. */
export function somarCategorias(p: PorCategoria | undefined, categorias: readonly CategoriaMovimento[]): number[] {
  const out = new Array<number>(24).fill(0);
  if (!p) return out;
  for (const c of categorias) {
    const serie = p[c] ?? [];
    for (let h = 0; h < 24; h++) out[h] += serie[h] ?? 0;
  }
  return out;
}

const ate = (serie: number[], hora: number) => serie.slice(0, hora + 1).reduce((s, v) => s + v, 0);
const arred1 = (v: number) => Math.round(v * 10) / 10;
const variacao = (hoje: number, base: number): number | null => (base > 0 ? Math.round(((hoje - base) / base) * 100) : null);

/**
 * Os tipos que os números somam, por extenso ("visitantes, prestadores e entregadores"): o cartão
 * "Movimento de hoje" do dashboard conta só visitantes, e o topo do painel diz o que está somando.
 */
export function rotuloDosTipos(categorias: readonly CategoriaMovimento[]): string {
  const nomes = CATEGORIAS.filter((c) => categorias.includes(c)).map((c) => ROTULO_CATEGORIA[c].toLowerCase());
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? '');
}

/** Hoje até a hora atual × ontem e × média de 7 dias no mesmo horário, e o pico de hoje. */
export function comparacaoMovimento(d: MovimentoHoje, categorias: readonly CategoriaMovimento[]) {
  const entradasH = somarCategorias(d.entradas, categorias);
  const saidasH = somarCategorias(d.saidas, categorias);
  const entradas = entradasH.reduce((s, v) => s + v, 0);
  const ontemAteAgora = ate(somarCategorias(d.ontem, categorias), d.horaAtual);
  const mediaAteAgora = arred1(ate(somarCategorias(d.media7d, categorias), d.horaAtual));
  const maxH = Math.max(...entradasH);
  return {
    entradas,
    tipos: rotuloDosTipos(categorias),
    saidas: saidasH.reduce((s, v) => s + v, 0),
    ontemAteAgora,
    mediaAteAgora,
    variacaoOntem: variacao(ate(entradasH, d.horaAtual), ontemAteAgora),
    variacaoMedia: variacao(ate(entradasH, d.horaAtual), mediaAteAgora),
    pico: maxH > 0 ? { hora: entradasH.indexOf(maxH), total: maxH } : null,
  };
}

export interface SegmentoBarra {
  categoria: CategoriaMovimento;
  valor: number;
  y: number;
  altura: number;
}

export const GRAFICO = { largura: 720, altura: 220, base: 196, topo: 16 };

/**
 * Geometria do gráfico grande: por hora, a barra de entradas e a de saídas lado a lado, cada uma
 * empilhada por tipo; ontem e a média dos 7 dias como linhas (entradas).
 */
export function graficoMovimento(d: MovimentoHoje, categorias: readonly CategoriaMovimento[]) {
  const { largura, base, topo } = GRAFICO;
  const util = base - topo;
  const coluna = largura / 24;
  const ontem = somarCategorias(d.ontem, categorias);
  const media = somarCategorias(d.media7d, categorias);
  const entradas = somarCategorias(d.entradas, categorias);
  const saidas = somarCategorias(d.saidas, categorias);
  const maximo = Math.max(1, ...entradas, ...saidas, ...ontem, ...media);
  const escala = (v: number) => (v / maximo) * util;

  const pilha = (fonte: PorCategoria, h: number): SegmentoBarra[] => {
    const out: SegmentoBarra[] = [];
    let y = base;
    for (const c of categorias) {
      const valor = fonte[c]?.[h] ?? 0;
      if (!valor) continue;
      const altura = escala(valor);
      y -= altura;
      out.push({ categoria: c, valor, y, altura });
    }
    return out;
  };

  const meio = (h: number) => h * coluna + coluna / 2;
  const linha = (serie: number[]) =>
    serie.map((v, h) => `${h ? 'L' : 'M'}${meio(h).toFixed(1)} ${(base - escala(v)).toFixed(1)}`).join(' ');

  const larguraBarra = Math.max(2, (coluna - 6) / 2);
  return {
    viewBox: `0 0 ${largura} ${GRAFICO.altura}`,
    largura,
    base,
    topo,
    maximo,
    larguraBarra,
    linhaOntem: linha(ontem),
    linhaMedia: linha(media),
    horas: Array.from({ length: 24 }, (_, h) => ({
      h,
      xEntrada: h * coluna + 3,
      xSaida: h * coluna + 3 + larguraBarra,
      meio: meio(h),
      rotulo: h % 3 === 0,
      totalEntradas: entradas[h],
      totalSaidas: saidas[h],
      ontem: ontem[h],
      media: media[h],
      entradas: pilha(d.entradas, h),
      saidas: pilha(d.saidas, h),
    })),
  };
}

export interface FiltroMovimento {
  categorias: readonly CategoriaMovimento[];
  direcao: 'todas' | 'entrada' | 'saida';
  metodo: 'todos' | MetodoMovimento;
  busca: string;
}

/** Sem acento e sem caixa: "sindico" acha "Síndico". */
export function normalizar(t: string | null | undefined): string {
  return (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export function filtrarEventosMovimento(eventos: EventoMovimento[], f: FiltroMovimento): EventoMovimento[] {
  const busca = normalizar(f.busca);
  return eventos.filter(
    (e) =>
      f.categorias.includes(e.categoria) &&
      (f.direcao === 'todas' || e.direcao === f.direcao) &&
      (f.metodo === 'todos' || e.metodo === f.metodo) &&
      (!busca || normalizar(e.nome).includes(busca) || normalizar(e.unidade).includes(busca)),
  );
}

/**
 * A passagem no formato do evento de "Últimos eventos", para abrir a MESMA ficha (gaveta de detalhes)
 * do dashboard. Do dispositivo → "Acesso Facial"; registrada na portaria → "Visitante"/"Prestador".
 */
export function eventoParaFicha(e: EventoMovimento, fotos: Record<string, string>): any {
  const doDispositivo = e.chave.startsWith('f:');
  const id = Number(e.chave.split(':')[1]);
  const fotoPessoa = e.foto ? fotos[e.foto] : undefined;
  const quando = e.quando;
  const tipoPessoa = e.categoria === 'entregador' ? undefined : e.categoria;
  const unidade = e.unidade ? ` — ${e.unidade}` : '';
  const verbo = e.direcao === 'entrada' ? 'entrou' : 'saiu';
  return {
    tipo: doDispositivo ? 'Acesso Facial' : e.categoria === 'prestador' ? 'Prestador' : 'Visitante',
    descricao: `${e.nome} ${verbo}${unidade} · ${e.metodoLabel}`,
    quando,
    direcao: e.direcao,
    detalhes: {
      id: doDispositivo ? id : e.idVisita ?? id,
      ...(e.idVisita != null ? { idVisita: e.idVisita } : {}),
      nome: e.nome,
      blocoApto: e.unidade || (doDispositivo ? undefined : 'Não informado'),
      ...(tipoPessoa ? { tipoPessoa } : {}),
      categoria: e.categoria,
      ...(e.direcao === 'entrada' ? { dataEntrada: quando } : { dataSaida: quando }),
      status: e.status,
      autorizadoPor: e.autorizadoPor ?? e.terminal,
      fotoPessoa,
      metodoLiberacao: doDispositivo ? 'facial' : 'manual',
      metodoLabel: e.metodoLabel,
      ...(e.subtitulo ? { reconhecimentoLabel: e.subtitulo } : {}),
      ...(e.terminal ? { terminalNome: e.terminal } : {}),
      ...(e.confianca != null ? { confianca: e.confianca, descricao: `Reconhecido com ${Math.round(e.confianca * 100)}% de confiança` } : {}),
    },
  };
}
