import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import type { Socket } from 'socket.io-client';
import { AuthService } from '../../auth/auth.service';
import { REALTIME_ORIGIN } from '../../shared/api.config';
import type { ComandoPc, ComandoTela, RespostaTela } from './tela.models';

/** Opções do io() usadas aqui (o socket.io-client só é carregado quando a operadora abre uma tela). */
export interface OpcoesSocketTela {
  path: string;
  auth: (cb: (dados: object) => void) => void;
  transports: string[];
  reconnectionDelay: number;
}

export type CriarSocket = (url: string, opcoes: OpcoesSocketTela) => Promise<Socket>;

export const CRIAR_SOCKET_TELA = new InjectionToken<CriarSocket>('CRIAR_SOCKET_TELA', {
  providedIn: 'root',
  factory: () => async (url, opcoes) => (await import('socket.io-client')).io(url, opcoes),
});

/** Teto da espera pelo ack do servidor. */
export const ACK_MS = 10_000;

/** Evento local (não vem do servidor): o socket reconectou e a operadora voltou à sala — ou não conseguiu. */
export const EVENTO_REENTRADA = 'tela:reentrada';

/** `tela:quadro` chega com dois argumentos (meta, JPEG); os outros com um. */
type Ouvinte = (dados: any, ...resto: any[]) => void;

/**
 * Socket do CRM, só para a tela do console. Conecta direto na API (REALTIME_ORIGIN, sem o rewrite do Vercel) com o
 * token do crm_admin, `websocket` e, se o upgrade falhar, `polling`. Fica aberto enquanto há visor numa sala.
 *
 * Reconexão: o id do socket muda e a sala se perde, então toda conexão depois da primeira manda `tela:entrar` de
 * novo para as salas abertas (o console manda um snapshot novo) e avisa o visor por EVENTO_REENTRADA.
 */
@Injectable({ providedIn: 'root' })
export class TelaSocketService {
  private readonly auth = inject(AuthService);
  private readonly criar = inject(CRIAR_SOCKET_TELA);

  private socket: Socket | null = null;
  private abrindo: Promise<Socket> | null = null;
  private readonly salas = new Set<number>();
  private readonly ouvintes = new Map<string, Set<Ouvinte>>();
  private jaConectou = false;

  /** Conectado ao servidor agora (gravado pelos eventos do socket, fora de evento do Angular). */
  readonly conectado = signal(false);

  private garantir(): Promise<Socket> {
    if (this.socket) return Promise.resolve(this.socket);
    if (this.abrindo) return this.abrindo;
    this.jaConectou = false;
    this.abrindo = this.criar(REALTIME_ORIGIN, {
      path: '/api/socket.io',
      auth: (cb) => cb({ token: this.auth.token }),
      transports: ['websocket', 'polling'],
      reconnectionDelay: 2000,
    }).then((s) => {
      this.socket = s;
      this.abrindo = null;
      s.on('connect', () => this.aoConectar());
      s.on('disconnect', () => this.conectado.set(false));
      s.on('connect_error', () => this.conectado.set(false));
      for (const [evento, lista] of this.ouvintes) for (const cb of lista) s.on(evento, cb);
      if (s.connected) this.aoConectar();
      // O visor saiu enquanto o socket abria: sem sala, não fica pendurado.
      if (this.salas.size === 0) this.fechar();
      return s;
    });
    this.abrindo.catch(() => (this.abrindo = null));
    return this.abrindo;
  }

  private aoConectar(): void {
    this.conectado.set(true);
    if (!this.jaConectou) {
      this.jaConectou = true;
      return;
    }
    for (const sid of this.salas) {
      void this.pedir('tela:entrar', { sid }).then((r) => this.local(EVENTO_REENTRADA, { sid, ...r }));
    }
  }

  private local(evento: string, dados: unknown): void {
    for (const cb of this.ouvintes.get(evento) ?? []) cb(dados);
  }

  private async pedir(evento: string, dados: object): Promise<RespostaTela> {
    let s: Socket;
    try {
      s = await this.garantir();
    } catch {
      return { ok: false, erro: 'Sem conexão com o servidor.' };
    }
    return new Promise<RespostaTela>((resolve) => {
      s.timeout(ACK_MS).emit(evento, dados, (err: unknown, resp: RespostaTela) => {
        if (err) resolve({ ok: false, erro: 'O servidor não respondeu.' });
        else resolve(resp && typeof resp === 'object' ? resp : { ok: false });
      });
    });
  }

  /** Ouvinte de `tela:estado`/`tela:eventos`/`tela:snapshot` (ou EVENTO_REENTRADA). Devolve quem o tira. */
  on(evento: string, cb: Ouvinte): () => void {
    let lista = this.ouvintes.get(evento);
    if (!lista) this.ouvintes.set(evento, (lista = new Set()));
    lista.add(cb);
    this.socket?.on(evento, cb);
    return () => {
      this.ouvintes.get(evento)?.delete(cb);
      this.socket?.off(evento, cb);
    };
  }

  /** Entra na sala `tela:<sid>` (só a dona da sessão ativa). O console manda um snapshot novo. */
  async entrar(sid: number): Promise<RespostaTela> {
    this.salas.add(sid);
    const r = await this.pedir('tela:entrar', { sid });
    if (!r.ok) this.salas.delete(sid);
    return r;
  }

  /**
   * Pede ao console um snapshot completo novo (o replay divergiu). É o mesmo `tela:entrar` (entrar de novo na sala
   * não muda nada; o servidor confere a sessão e manda `tela:snapshot-pedido` ao console), sem mexer nas salas.
   */
  pedirSnapshot(sid: number): Promise<RespostaTela> {
    return this.pedir('tela:entrar', { sid });
  }

  /** Sai da sala. Sem sala aberta, fecha o socket. A sessão continua: o servidor encerra por falta de sinal. */
  sair(sid: number): void {
    this.salas.delete(sid);
    this.socket?.emit('tela:sair', { sid });
    if (this.salas.size === 0) this.fechar();
  }

  comando(c: ComandoTela): Promise<RespostaTela> {
    return this.pedir('tela:comando', c);
  }

  /** Mouse e teclado na tela inteira do PC (forma B). */
  comandoPc(c: ComandoPc): Promise<RespostaTela> {
    return this.pedir('tela:comando-pc', c);
  }

  private fechar(): void {
    const s = this.socket;
    this.socket = null;
    this.jaConectou = false;
    this.conectado.set(false);
    s?.disconnect();
  }
}
