import { formatarDataHoraBrasilia } from '../common/hora-brasilia.util';
import { DIAS_DE_HISTORICO, chegadaPorDia, dataBrasilia, diaSemanaPlural, minutoDoDia } from './calendario';

export interface Chegada {
  quando: Date;
  /** "Bloco A · Apto 302"; null quando o evento não diz a unidade. */
  unidade: string | null;
}

export interface ResumoVisitante {
  /** Dias diferentes em que a pessoa chegou, nos últimos 90 dias. */
  vezes: number;
  ultimaEm: string | null;
  texto: string;
}

const MIN_DIAS_PARA_HABITO = 3;

function maisComum<T>(itens: T[]): { valor: T; n: number } | null {
  const conta = new Map<T, number>();
  for (const i of itens) conta.set(i, (conta.get(i) ?? 0) + 1);
  const [topo] = [...conta].sort((a, b) => b[1] - a[1]);
  return topo ? { valor: topo[0], n: topo[1] } : null;
}

/** Texto da ficha por regra fixa: nenhum número vem da IA. */
export function resumirVisitante(chegadas: Chegada[], autorizacao: { nome: string; em: Date } | null): ResumoVisitante {
  const dias = chegadaPorDia(chegadas);
  const partes: string[] = [];
  if (!dias.length) {
    partes.push(`Nenhuma entrada registrada nos últimos ${DIAS_DE_HISTORICO} dias`);
  } else {
    // Dias, e não passagens: quem sai para almoçar e volta veio uma vez só.
    const porUnidade = new Map<string, Set<string>>();
    for (const c of chegadas) {
      if (!c.unidade) continue;
      porUnidade.set(c.unidade, (porUnidade.get(c.unidade) ?? new Set()).add(dataBrasilia(c.quando)));
    }
    const unidades = [...porUnidade].map(([u, d]) => ({ u, n: d.size })).sort((a, b) => b.n - a.n);
    let vezes = dias.length === 1 ? `Veio em 1 dia nos últimos ${DIAS_DE_HISTORICO}` : `Veio em ${dias.length} dias diferentes nos últimos ${DIAS_DE_HISTORICO}`;
    if (unidades.length === 1) vezes += `, para ${unidades[0].u}`;
    else if (unidades.length > 1) vezes += `, a ${unidades.length} unidades (mais: ${unidades[0].u}, ${unidades[0].n})`;
    partes.push(vezes);

    if (dias.length >= MIN_DIAS_PARA_HABITO) {
      const dia = maisComum(dias.map((d) => diaSemanaPlural(d.quando)));
      if (dia && dia.n === dias.length) partes.push(`Sempre ${dia.valor}`);
      else if (dia && dia.n / dias.length >= 0.75) partes.push(`Quase sempre ${dia.valor}`);
      const minutos = dias.map((d) => minutoDoDia(d.quando)).sort((a, b) => a - b);
      if (minutos[minutos.length - 1] - minutos[0] <= 120) {
        partes.push(`Costuma chegar por volta das ${Math.floor(minutos[Math.floor(minutos.length / 2)] / 60)}h`);
      }
    }
    const ultima = chegadas.reduce((a, b) => (b.quando > a.quando ? b : a));
    partes.push(`Última entrada em ${formatarDataHoraBrasilia(ultima.quando)}`);
  }
  if (autorizacao) partes.push(`Última autorização: ${autorizacao.nome}, em ${dataBrasilia(autorizacao.em)}`);
  return {
    vezes: dias.length,
    ultimaEm: dias.length ? new Date(Math.max(...chegadas.map((c) => c.quando.getTime()))).toISOString() : null,
    texto: partes.map((p) => `${p}.`).join(' '),
  };
}
