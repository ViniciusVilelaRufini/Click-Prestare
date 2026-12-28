import { PessoaReconhecida } from './identidades';
import { Rastro } from './rastros';
import { rotuloUnidade } from '../shared/bloco-label.util';

/** Evento `acesso:liberado` da API: uma porta abriu. */
export interface AcessoLiberado {
  id_device: number;
  /** A porta é o único terminal do condomínio: o que a tela mostra. */
  unico?: boolean;
  em: string;
  sentido: 'entrada' | 'saida' | null;
  /** rosto, pin, qr, porteiro, portaria_virtual, morador, interfone ou delivery. */
  origem: string;
  /** null = abriram sem dizer para quem. */
  pessoa: PessoaReconhecida | null;
}

/** Quem passa pela porta até este tempo depois do acesso pode ser o dono dele. */
export const JANELA_MS = 10_000;
/** O rótulo dura este tempo depois que a pessoa some. */
export const MEMORIA_MS = 60_000;

interface Acesso {
  dado: AcessoLiberado;
  de: number;
  ate: number;
  julgado: boolean;
}
interface Ficha {
  portas: Set<number>;
  desde: number;
  vistoEm: number;
  /** Última vez em que o rastro existia. */
  existiaEm: number;
  rotulo: AcessoLiberado | null;
}

const mesmaPessoa = (a: AcessoLiberado, b: AcessoLiberado) => !!a.pessoa && a.pessoa.chave === b.pessoa?.chave;

/**
 * Liga cada acesso à pessoa que a câmera da porta viu passar. Só decide quando a janela acaba: antes disso ainda pode
 * aparecer uma segunda pessoa. Na dúvida, ninguém recebe o rótulo. Tudo só em memória.
 */
export class DeOndeVeio {
  private acessos: Acesso[] = [];
  private readonly fichas = new Map<number, Ficha>();

  constructor(private readonly relogio: () => number = Date.now) {}

  liberado(dado: AcessoLiberado): void {
    const [agora, em] = [this.relogio(), Date.parse(dado.em)];
    if (!(Math.abs(agora - em) <= JANELA_MS)) return;
    // O relógio do aparelho pode estar uns segundos fora: a janela cobre a hora dele e a da chegada do aviso.
    this.acessos.push({ dado, de: Math.min(em, agora), ate: Math.max(em, agora) + JANELA_MS, julgado: false });
  }

  /** A cada leitura da câmera ligada à porta `idDevice`, com ou sem gente: quem ela está seguindo. */
  ver(idDevice: number, rastros: Rastro[]): void {
    const agora = this.relogio();
    for (const r of rastros) {
      const f = this.fichas.get(r.id) ?? { portas: new Set<number>(), desde: r.desde, vistoEm: r.vistoEm, existiaEm: agora, rotulo: null };
      f.portas.add(idDevice);
      f.vistoEm = r.vistoEm;
      f.existiaEm = agora;
      this.fichas.set(r.id, f);
    }
    this.julgar(agora);
  }

  /** O acesso que trouxe a pessoa do rastro; null = não se sabe. */
  de(idRastro: number): AcessoLiberado | null {
    this.julgar(this.relogio());
    return this.fichas.get(idRastro)?.rotulo ?? null;
  }

  private podeSer(f: Ficha, a: Acesso): boolean {
    return f.portas.has(a.dado.id_device) && f.vistoEm >= a.de && f.desde <= a.ate;
  }

  private julgar(agora: number): void {
    for (const a of this.acessos) {
      if (a.julgado || agora < a.ate) continue;
      a.julgado = true;
      const [f, outra] = [...this.fichas.values()].filter((x) => this.podeSer(x, a));
      if (!f || outra) continue;
      const doutro = this.acessos.some((b) => b !== a && !mesmaPessoa(a.dado, b.dado) && this.podeSer(f, b));
      f.rotulo = doutro || (f.rotulo && !mesmaPessoa(f.rotulo, a.dado)) ? null : a.dado;
    }
    // O já julgado fica mais uma janela: ainda pode disputar a pessoa com o acesso seguinte.
    this.acessos = this.acessos.filter((a) => !a.julgado || agora < a.ate + JANELA_MS);
    for (const [id, f] of this.fichas) if (agora - f.existiaEm > MEMORIA_MS) this.fichas.delete(id);
  }
}

const COMO: Record<string, string> = { rosto: 'pelo rosto', pin: 'com PIN', qr: 'com QR Code', porteiro: 'liberado pela portaria', portaria_virtual: 'liberado pela portaria virtual', morador: 'liberado pelo morador', interfone: 'liberado pelo interfone', delivery: 'pela página de entregas' };
const TIPO: Record<string, string> = { morador: 'Morador', visitante: 'Visitante', prestador: 'Prestador', entrega: 'Entrega', funcionario: 'Funcionário' };

/** "Visitante João, Apto 12 · entrou com PIN às 14:05". Só o que o acesso registrou. */
export function textoDoAcesso(a: AcessoLiberado): string {
  const p = a.pessoa;
  const unidade = p?.unidade ? rotuloUnidade(p.unidade.bloco, p.unidade.apto) : '';
  const quem = p ? [`${TIPO[p.tipo] ?? 'Pessoa'} ${p.nome}`.trim(), unidade].filter(Boolean).join(', ') + ' · ' : '';
  const verbo = COMO[a.origem]?.startsWith('liberado') ? '' : a.sentido === 'saida' ? 'saiu ' : 'entrou ';
  const hora = new Date(a.em).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `${quem}${verbo}${COMO[a.origem] ?? 'com acesso liberado'} às ${hora}`;
}
