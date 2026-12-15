import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';
import { pacotePrincipal } from '../core/versao-nova.service';
import { ColetorErros } from './coletor-erros';

export interface ConversaSuporte {
  id: number;
  status: 'aberta' | 'em_atendimento' | 'resolvida' | string;
  atendente_nome: string | null;
}

export interface MensagemSuporte {
  id: number;
  id_conversa: number;
  autor_tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | string;
  autor_nome: string;
  tipo: string;
  texto: string;
  criada_em: string;
  lida_em: string | null;
}

interface RespostaAtual {
  conversa: ConversaSuporte;
  mensagens: MensagemSuporte[];
  nao_lidas: number;
}

export function mensagemDoErro(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const m = (e.error as { message?: unknown } | null)?.message;
    const texto = Array.isArray(m) ? m.join(' ') : m;
    if (typeof texto === 'string' && texto) return texto;
  }
  return 'Não foi possível enviar agora. Tente novamente.';
}

/** Estado e chamadas do chat "Ajuda — Suporte Prestare" do console. */
@Injectable({ providedIn: 'root' })
export class AjudaService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly coletor = inject(ColetorErros);

  readonly aberto = signal(false);
  /** false quando a sessão não pode pedir ajuda (403): o botão some. */
  readonly disponivel = signal(true);
  readonly conversa = signal<ConversaSuporte | null>(null);
  readonly mensagens = signal<MensagemSuporte[]>([]);
  readonly encerrada = signal(false);
  readonly erro = signal<string | null>(null);
  readonly enviando = signal(false);
  readonly naoLidas = computed(() =>
    this.aberto() ? 0 : this.mensagens().filter((m) => m.autor_tipo === 'operadora' && !m.lida_em).length,
  );

  /** Sem condomínio na sessão não há URL: nunca cai num condomínio padrão. */
  private get base(): string | null {
    const cid = this.auth.porteiroInfo()?.id_condominio;
    return cid ? `${API_BASE}/condominios/${cid}/suporte/conversas` : null;
  }

  /** Carrega a conversa em andamento (se houver). Chamado ao montar o botão e ao abrir o painel. */
  async carregar(): Promise<void> {
    const base = this.base;
    if (!base) {
      this.disponivel.set(false);
      return;
    }
    try {
      const r = await firstValueFrom(this.http.get<RespostaAtual | null>(`${base}/atual`));
      if (r && r.conversa.status !== 'resolvida') {
        this.conversa.set(r.conversa);
        this.mensagens.set(r.mensagens);
        this.encerrada.set(false);
      } else if (this.conversa()) {
        // /atual não devolve conversa aberta: o suporte encerrou.
        this.conversa.set(null);
        this.encerrada.set(true);
      }
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 403) this.disponivel.set(false);
    }
  }

  async abrir(): Promise<void> {
    this.aberto.set(true);
    await this.carregar();
    await this.marcarLidas();
  }

  fechar(): void {
    this.aberto.set(false);
  }

  /** Busca o que chegou depois da última mensagem conhecida (evento do socket ou consulta de 5 s). */
  async buscarNovas(): Promise<void> {
    const c = this.conversa();
    const base = this.base;
    if (!c || !base) return;
    const ultimo = this.mensagens().at(-1)?.id;
    const url = `${base}/${c.id}/mensagens` + (ultimo ? `?depois=${ultimo}` : '');
    try {
      const novas = await firstValueFrom(this.http.get<MensagemSuporte[]>(url));
      const conhecidas = new Set(this.mensagens().map((m) => m.id));
      const inedit = novas.filter((m) => !conhecidas.has(m.id));
      if (inedit.length) this.mensagens.update((l) => [...l, ...inedit]);
      if (this.aberto()) await this.marcarLidas();
    } catch {
      /* próxima tentativa (evento ou consulta) resolve */
    }
  }

  /** Resposta do suporte para a conversa atual (outro id é de outra pessoa e é ignorado). */
  aoEvento(dados: { id_conversa?: number } | null | undefined): void {
    const c = this.conversa();
    if (!c || dados?.id_conversa !== c.id) return;
    void this.atualizar();
  }

  /** Mensagens novas e, em seguida, se a conversa segue aberta (o suporte pode ter resolvido). */
  async atualizar(): Promise<void> {
    await this.buscarNovas();
    await this.carregar();
  }

  private async marcarLidas(): Promise<void> {
    const c = this.conversa();
    const base = this.base;
    if (!c || !base || !this.mensagens().some((m) => m.autor_tipo === 'operadora' && !m.lida_em)) return;
    const agora = new Date().toISOString();
    this.mensagens.update((l) => l.map((m) => (m.autor_tipo === 'operadora' && !m.lida_em ? { ...m, lida_em: agora } : m)));
    try {
      await firstValueFrom(this.http.post(`${base}/${c.id}/lidas`, {}));
    } catch {
      /* só o contador; a próxima abertura marca de novo */
    }
  }

  private contexto() {
    const src = typeof document !== 'undefined' ? document.querySelector('script[src*="main-"]')?.getAttribute('src') : null;
    return {
      rota: this.router.url,
      versao_console: (src ? pacotePrincipal(src) : null) ?? 'dev',
      navegador: (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 200),
      erros: this.coletor.ultimos(),
      agente_online: null,
    };
  }

  /** Devolve true se a mensagem foi enviada (o painel limpa o campo). */
  async enviar(texto: string): Promise<boolean> {
    const limpo = texto.trim();
    if (!limpo || this.enviando()) return false;
    const base = this.base;
    if (!base) return false;
    this.enviando.set(true);
    this.erro.set(null);
    try {
      const c = this.conversa();
      if (c) {
        const m = await firstValueFrom(this.http.post<MensagemSuporte>(`${base}/${c.id}/mensagens`, { texto: limpo }));
        this.mensagens.update((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]));
      } else {
        const r = await firstValueFrom(
          this.http.post<{ conversa: ConversaSuporte; mensagens: MensagemSuporte[] }>(base, {
            texto: limpo,
            contexto: this.contexto(),
          }),
        );
        this.conversa.set(r.conversa);
        this.mensagens.set(r.mensagens);
        this.encerrada.set(false);
      }
      return true;
    } catch (e) {
      const msg = mensagemDoErro(e);
      if (e instanceof HttpErrorResponse && e.status === 400 && /resolvida/i.test(msg)) {
        // O suporte encerrou: a conversa some do envio e a próxima mensagem abre outra.
        this.conversa.set(null);
        this.encerrada.set(true);
      } else {
        this.erro.set(msg);
      }
      return false;
    } finally {
      this.enviando.set(false);
    }
  }
}
