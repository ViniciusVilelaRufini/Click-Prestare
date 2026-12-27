import { normalizarBusca } from './busca-unidade';
import { rotuloUnidade } from './bloco-label.util';

/** Espelho do formato devolvido por `POST condominios/:id/documento/ler-prestador`. */
export interface LeituraPrestador {
  nome: string | null;
  empresa: string | null;
  servico: string | null;
  numero_os: string | null;
  apto: string | null;
  bloco: string | null;
}

interface Unidade { id: number; apto: string; bloco: string | null }

export interface FormPrestador {
  nome: string | null | undefined;
  categorias: ReadonlySet<string>;
  /** 0 = ainda não escolhida; omitido = a tela não pede unidade. */
  idApartamento?: number;
}

export interface ResultadoPrestador {
  nome: string | null;
  categorias: Set<string>;
  idApartamento: number | null;
  resumo: string;
}

/** A empresa não tem campo próprio no cadastro: entra como uma etiqueta nas categorias. */
export const PREFIXO_EMPRESA = 'Empresa: ';

export function leituraPrestadorVazia(l: LeituraPrestador): boolean {
  return ![l.nome, l.empresa, l.servico, l.numero_os, l.apto].some((v) => !!v?.trim());
}

const chaveBloco = (b: string | null | undefined) => normalizarBusca(b).replace(/^bloco\s*/, '');

/** "Manutenção de ar-condicionado" é a categoria "Ar Condicionado"; duas possíveis = nenhuma. */
function categoriaConhecida(servico: string, predefinidas: readonly string[]): string | undefined {
  const palavras = (v: string) => ` ${normalizarBusca(v).replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const achadas = predefinidas.filter((c) => palavras(servico).includes(palavras(c)));
  return achadas.length === 1 ? achadas[0] : undefined;
}

/** Só com UMA unidade possível: apto repetido em outro bloco sem o bloco lido fica para o porteiro. */
function acharUnidade(l: LeituraPrestador, unidades: readonly Unidade[]): Unidade | null {
  if (!l.apto) return null;
  const achadas = unidades.filter(
    (u) => normalizarBusca(u.apto) === normalizarBusca(l.apto) && (!l.bloco || chaveBloco(u.bloco) === chaveBloco(l.bloco)),
  );
  return achadas.length === 1 ? achadas[0] : null;
}

/** Preenche só o que está vazio; o que o porteiro digitou fica. */
export function aplicarLeituraPrestador(
  form: FormPrestador,
  l: LeituraPrestador,
  predefinidas: readonly string[],
  unidades: readonly Unidade[] = [],
): ResultadoPrestador {
  const feitos: string[] = [];
  const avisos: string[] = [];
  const categorias = new Set(form.categorias);

  let nome: string | null = null;
  const lido = l.nome?.trim();
  if (lido) {
    if (!form.nome?.trim()) {
      nome = lido;
      feitos.push('nome');
    } else if (normalizarBusca(form.nome) !== normalizarBusca(lido)) {
      avisos.push(`A foto diz outro nome: ${lido}.`);
    }
  }

  const servico = l.servico?.trim();
  if (servico && ![...categorias].some((c) => !c.startsWith(PREFIXO_EMPRESA))) {
    categorias.add(
      categoriaConhecida(servico, predefinidas) ??
        servico.charAt(0).toUpperCase() + servico.slice(1),
    );
    feitos.push('serviço');
  }
  const empresa = l.empresa?.trim();
  if (empresa && ![...categorias].some((c) => c.startsWith(PREFIXO_EMPRESA))) {
    categorias.add(PREFIXO_EMPRESA + empresa);
    feitos.push('empresa');
  }

  let idApartamento: number | null = null;
  if (form.idApartamento !== undefined && l.apto) {
    const u = acharUnidade(l, unidades);
    if (!form.idApartamento && u) {
      idApartamento = u.id;
      feitos.push('unidade');
    } else if (u?.id !== form.idApartamento) {
      avisos.push(`A foto diz a unidade ${rotuloUnidade(l.bloco, l.apto)}.`);
    }
  }
  if (l.numero_os?.trim()) avisos.push(`Ordem de serviço nº ${l.numero_os.trim()}.`);

  const inicio = feitos.length
    ? `Preenchido pela foto: ${feitos.join(', ')} — confira.`
    : 'Nada a preencher: os campos já estavam preenchidos.';
  return { nome, categorias, idApartamento, resumo: [inicio, ...avisos].join(' ') };
}
