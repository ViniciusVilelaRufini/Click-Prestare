import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { tap, timeout } from 'rxjs/operators';
import { Subject } from 'rxjs';

export interface CondominioVinculo {
  id: number;
  nome: string;
}

export interface PorteiroInfo {
  access_token: string;
  id?: number;
  nome: string;
  turno: string | null;
  id_condominio: number;
  condominio_nome?: string;
  /** Preenchido apenas para síndico: todos os condomínios que ele administra. */
  condominios?: CondominioVinculo[];
}

/** Resposta do login quando o síndico precisa confirmar o código enviado por e-mail. */
export interface DesafioMfa {
  mfa_required: true;
  mfa_token: string;
  email_masked: string;
  expires_in_seconds: number;
}

export function ehDesafioMfa(res: PorteiroInfo | DesafioMfa): res is DesafioMfa {
  return (res as DesafioMfa)?.mfa_required === true;
}

const TOKEN_KEY = 'portaria_token';
const INFO_KEY = 'portaria_info';
/** Aparelho confiável do síndico (30 dias). Sai no logout: o PC da portaria é compartilhado. */
const DEVICE_KEY = 'portaria_device_token';
/** Quanto o aviso de "Sair" à API pode demorar antes de desistir (a tela não espera por ele). */
const LOGOUT_TIMEOUT_MS = 3_000;
export const MSG_SESSAO_ENCERRADA = 'Sua sessão foi encerrada. Entre novamente.';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private _info = signal<Omit<PorteiroInfo, 'access_token'> | null>(
    this._loadInfo(),
  );

  readonly porteiroInfo = this._info.asReadonly();
  readonly isLoggedIn = computed(() => !!this._info() && !!this.token);
  readonly condominioNome = signal<string>('Carregando...');

  /** Condomínios do síndico logado (vazio para porteiro). */
  readonly condominios = computed<CondominioVinculo[]>(
    () => this._info()?.condominios ?? [],
  );
  readonly temMultiplosCondominios = computed(() => this.condominios().length > 1);

  /**
   * A sessão trocou de token sem sair (troca de senha, troca de condomínio). Quem mantém conexão aberta com o
   * token antigo — o socket do tempo real — reconecta com o novo: o antigo deixa de valer na API.
   */
  readonly tokenRenovado$ = new Subject<string>();

  /** Aviso mostrado no login depois que a API encerrou a sessão (401 com token). A tela de login o apaga ao tentar entrar. */
  readonly avisoLogin = signal<string | null>(null);

  get token(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  constructor() {
    // Sair em outra aba limpa o storage compartilhado, mas esta aba segue com a sessão em memória e os pedidos
    // iriam sem token (e o 401 sem token não derruba nada). O evento `storage` só chega nas OUTRAS abas.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e: StorageEvent) => {
        const tokenSumiu = e.key === null || (e.key === TOKEN_KEY && e.newValue === null);
        if (tokenSumiu && this._info()) {
          this._limparSessao();
          this.avisoLogin.set(MSG_SESSAO_ENCERRADA);
          this.router.navigate(['/login']);
          return;
        }
        // Outra aba entrou ou trocou de condomínio: o token compartilhado é outro, e esta aba precisa dos
        // dados dele (senão mostrava um condomínio e operava em outro).
        if ((e.key === TOKEN_KEY || e.key === INFO_KEY) && e.newValue !== null && e.newValue !== e.oldValue) {
          const info = this._loadInfo();
          if (info) {
            this._info.set(info);
            if (info.condominio_nome) this.condominioNome.set(info.condominio_nome);
          }
        }
      });
    }
    const saved = this._info();
    if (saved) {
      if (saved.condominio_nome) {
        this.condominioNome.set(saved.condominio_nome);
      } else {
        this.buscarCondominioNome(saved.id_condominio);
      }
    }
  }

  buscarCondominioNome(id: number) {
    this.http.get<{ nome: string }>(`/api/auth/condominio/${id}`).subscribe({
      next: (res) => {
        this.condominioNome.set(res.nome);
        const info = this._info();
        if (info) {
          const updated = { ...info, condominio_nome: res.nome };
          localStorage.setItem(INFO_KEY, JSON.stringify(updated));
          this._info.set(updated);
        }
      },
      error: () => this.condominioNome.set('Condomínio')
    });
  }

  login(login: string, senha: string) {
    return this.http
      .post<PorteiroInfo | DesafioMfa>('/api/auth/login-portaria', {
        login,
        senha,
        device_token: this._deviceToken() ?? undefined,
      })
      // Desafio de 2 etapas não é sessão: nada é gravado até o código ser confirmado.
      .pipe(tap((res) => { if (!ehDesafioMfa(res)) this._persist(res); }));
  }

  verificarMfa(mfaToken: string, code: string, lembrar: boolean) {
    return this.http
      .post<PorteiroInfo & { device_token?: string }>('/api/auth/login-portaria/mfa', {
        mfa_token: mfaToken,
        code,
        remember_device: lembrar,
      })
      .pipe(
        tap((res) => {
          if (res.device_token) {
            try { localStorage.setItem(DEVICE_KEY, res.device_token); } catch { /* sem storage: pede o código de novo */ }
          }
          this._persist(res);
        }),
      );
  }

  reenviarMfa(mfaToken: string) {
    return this.http.post<{ success: boolean; message: string }>('/api/auth/mfa/resend', { mfa_token: mfaToken });
  }

  private _deviceToken(): string | null {
    try {
      return localStorage.getItem(DEVICE_KEY);
    } catch {
      return null;
    }
  }

  loginComToken(res: PorteiroInfo) {
    this._persist(res);
  }

  /**
   * Troca o condomínio ativo do síndico. O backend emite um token novo com o
   * escopo escolhido — só trocar o nome na tela deixaria as consultas presas ao
   * condomínio anterior, que é o que o token carrega.
   */
  selecionarCondominio(idCondominio: number) {
    return this.http
      .post<PorteiroInfo>('/api/auth/selecionar-condominio', {
        id_condominio: idCondominio,
      })
      .pipe(
        // A resposta da troca não repete a lista de vínculos; preserva a atual
        // para o seletor continuar disponível.
        tap((res) => {
          this._persist({ ...res, condominios: this.condominios() });
          this.tokenRenovado$.next(res.access_token);
        }),
      );
  }

  private _persist(res: PorteiroInfo) {
    this.avisoLogin.set(null);
    localStorage.setItem(TOKEN_KEY, res.access_token);
    const info = {
      id: res.id,
      nome: res.nome,
      turno: res.turno,
      id_condominio: res.id_condominio,
      condominio_nome: res.condominio_nome,
      condominios: res.condominios,
    };
    localStorage.setItem(INFO_KEY, JSON.stringify(info));
    this._info.set(info);
    if (res.condominio_nome) {
      this.condominioNome.set(res.condominio_nome);
    }
  }

  alterarSenha(senhaAtual: string, novaSenha: string) {
    // O id NÃO é mais enviado: o backend identifica o funcionário pelo JWT.
    return this.http
      .post<{ success: boolean; message: string; access_token?: string }>('/api/auth/change-password', {
        senhaAtual,
        novaSenha,
      })
      // A troca de senha do síndico derruba as sessões anteriores; a API devolve o token que continua valendo.
      .pipe(
        tap((res) => {
          if (res?.access_token) {
            localStorage.setItem(TOKEN_KEY, res.access_token);
            this.tokenRenovado$.next(res.access_token);
          }
        }),
      );
  }

  private readonly antesDeSair = new Set<() => void>();

  /** Avisa `cb` no começo do logout, com o token ainda valendo. Devolve quem tira o aviso. */
  aoSair(cb: () => void): () => void {
    this.antesDeSair.add(cb);
    return () => this.antesDeSair.delete(cb);
  }

  /**
   * Sai da sessão. `avisarServidor` (padrão) revoga o token na API (auth/logout-portaria): sem isso o mesmo token
   * seguia valendo por 24 h em outra aba ou PC. A tela nunca espera a rede: sem internet sai do mesmo jeito.
   * O 401 do interceptor passa `false`: o token já morreu e não há o que revogar.
   */
  logout(opcoes: { avisarServidor?: boolean } = {}) {
    // Quem precisa avisar a API antes de o token sair (ex.: a sessão de tela do suporte). Nunca segura a saída.
    for (const cb of [...this.antesDeSair]) {
      try {
        cb();
      } catch {
        /* best-effort */
      }
    }
    const token = this.token;
    // O storage sai ANTES do POST, e o token vai no cabeçalho à mão: com o storage limpo o interceptor não põe
    // token nem trata o 401 desta chamada como sessão encerrada — um 401 aqui não dispara outro logout.
    this._limparSessao();
    // `avisarServidor: false` é o 401 do interceptor: a API já não aceita o token (outra aba saiu, ou venceu).
    // O login explica por que a pessoa voltou para ele, em vez de parecer um defeito.
    // Vários pedidos em paralelo recebem 401 juntos: do segundo em diante o token já saiu e o aviso do primeiro fica.
    if (opcoes.avisarServidor !== false) this.avisoLogin.set(null);
    else if (token) this.avisoLogin.set(MSG_SESSAO_ENCERRADA);
    if (token && opcoes.avisarServidor !== false) {
      this.http
        .post('/api/auth/logout-portaria', {}, { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) })
        .pipe(timeout(LOGOUT_TIMEOUT_MS))
        .subscribe({ error: () => undefined });
    }
    this.router.navigate(['/login']);
  }

  private _limparSessao() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(INFO_KEY);
    // Sem isto, o próximo a usar o PC da portaria pulava o código do síndico por 30 dias.
    localStorage.removeItem(DEVICE_KEY);
    this._info.set(null);
  }

  private _loadInfo(): Omit<PorteiroInfo, 'access_token'> | null {
    try {
      const raw = localStorage.getItem(INFO_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
}