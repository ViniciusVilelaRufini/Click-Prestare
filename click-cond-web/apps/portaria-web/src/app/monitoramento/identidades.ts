import { rotuloUnidade } from '../shared/bloco-label.util';
import { Rastro } from './rastros';

export interface PessoaReconhecida {
  chave: string;
  tipo: string;
  nome: string;
  unidade: { bloco: string | null; apto: string | null } | null;
}
export interface RespostaIdentificar {
  estado: 'certo' | 'provavel' | 'nao_identificado' | 'indisponivel';
  pessoa?: PessoaReconhecida;
}
/** Evento `acesso:reconhecido` da API. */
export interface ReconhecidoPeloFacial {
  id_device: number;
  /** O condomínio tem um facial só: é o que esta tela mostra. */
  unico: boolean;
  em: string;
  pessoa: PessoaReconhecida;
}
export interface Identidade {
  nivel: 'certo' | 'provavel' | 'nao_identificado';
  fonte: 'facial' | 'nuvem';
  pessoa: PessoaReconhecida | null;
}

export const MAX_CONSULTAS = 3;
export const ENTRE_CONSULTAS_MS = 2_000;
/** O rosto novo tem de ser este tanto melhor que o da consulta anterior. */
const MELHOR = 1.1;
const IDADE_MAX_EVENTO_MS = 10_000;
/** O segundo maior rosto acima desta fração do maior: não dá para saber quem o terminal leu. */
const PARECIDO = 0.8;

interface Ficha {
  consultas: number;
  ultima: number;
  nota: number;
  esperando: boolean;
  identidade: Identidade | null;
}

/** Quem é cada rastro. O facial vence a nuvem; nome certo não é trocado por um palpite pior. */
export class Identidades {
  private readonly fichas = new Map<number, Ficha>();

  de(id: number): Identidade | null {
    return this.fichas.get(id)?.identidade ?? null;
  }

  private ficha(id: number): Ficha {
    let f = this.fichas.get(id);
    if (!f) this.fichas.set(id, (f = { consultas: 0, ultima: -Infinity, nota: 0, esperando: false, identidade: null }));
    return f;
  }

  podeConsultar(id: number, nota: number, agora: number): boolean {
    const f = this.ficha(id);
    return !f.esperando && f.identidade?.nivel !== 'certo' && f.consultas < MAX_CONSULTAS && agora - f.ultima >= ENTRE_CONSULTAS_MS && nota > f.nota * MELHOR;
  }

  consultando(id: number, nota: number, agora: number): void {
    Object.assign(this.ficha(id), { consultas: this.ficha(id).consultas + 1, ultima: agora, nota, esperando: true });
  }

  /** `null` = a consulta falhou: não gasta a vez do rosto, só o tempo. */
  respondeu(id: number, r: RespostaIdentificar | null): void {
    const f = this.fichas.get(id);
    if (!f) return; // a pessoa já saiu
    f.esperando = false;
    if (!r || r.estado === 'indisponivel') {
      f.nota = 0;
      return;
    }
    if (f.identidade?.fonte === 'facial') return;
    if (r.estado === 'nao_identificado' || !r.pessoa) f.identidade ??= { nivel: 'nao_identificado', fonte: 'nuvem', pessoa: null };
    else f.identidade = { nivel: r.estado, fonte: 'nuvem', pessoa: r.pessoa };
  }

  /** O terminal reconheceu alguém: é o maior rosto em frente a ele. Devolve o rastro que recebeu o nome. */
  peloFacial(e: ReconhecidoPeloFacial, rastros: Rastro[], agora = Date.now()): Rastro | null {
    if (!e?.unico || !e.pessoa?.nome || !(Math.abs(agora - Date.parse(e.em)) <= IDADE_MAX_EVENTO_MS)) return null;
    const [maior, segundo] = rastros.filter((r) => r.camera === 'facial' && r.rosto).sort((a, b) => b.cabeca.larg - a.cabeca.larg);
    if (!maior || (segundo && segundo.cabeca.larg > maior.cabeca.larg * PARECIDO)) return null;
    this.ficha(maior.id).identidade = { nivel: 'certo', fonte: 'facial', pessoa: e.pessoa };
    return maior;
  }

  esquecer(id: number): void {
    this.fichas.delete(id);
  }
}

/** "João Silva · Apto 12", "Provável: João Silva · Apto 12", "Não identificado" ou, sem resposta ainda, "Pessoa". */
export function textoDaIdentidade(i: Identidade | null): string {
  if (!i) return 'Pessoa';
  if (!i.pessoa) return 'Não identificado';
  const u = i.pessoa.unidade;
  const nome = u?.apto || u?.bloco ? `${i.pessoa.nome} · ${rotuloUnidade(u.bloco, u.apto)}` : i.pessoa.nome;
  return i.nivel === 'provavel' ? `Provável: ${nome}` : nome;
}
