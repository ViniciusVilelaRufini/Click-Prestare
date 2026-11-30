import { Inject, Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { createClient } from 'redis';

/** Chave da sessão revogada no Redis: some sozinha quando o token venceria (TTL = exp - agora). */
export const chaveSessaoRevogada = (sid: string) => `sessao:revogada:${sid}`;

/** Token de injeção opcional do cliente (testes). Sem ele, o serviço conecta no REDIS_URL na primeira vez. */
export const CLIENTE_REDIS_SESSOES = Symbol('CLIENTE_REDIS_SESSOES');

/**
 * O pedaço do node-redis (v6) usado aqui: só comandos de uma chave, que o ElastiCache Serverless aceita.
 * O cliente é criado com `disableOfflineQueue`, como o da presença: fora do ar ele rejeita na hora.
 */
export interface ClienteSessoes {
  readonly isReady: boolean;
  set(chave: string, valor: string, opcoes: { expiration: { type: 'EX'; value: number } }): Promise<unknown>;
  exists(chave: string): Promise<number>;
  destroy?(): void;
}

/** Teto de cada comando: a conferência roda em toda requisição autenticada e não pode segurar a API. */
const COMANDO_MS = 1_000;
/** Teto da conexão inicial (o connect() do node-redis não rejeita com o servidor fora: tenta para sempre). */
const CONEXAO_MS = 5_000;
/** Depois de uma conexão que falhou, espera isto antes de tentar de novo (não tenta a cada requisição). */
const NOVA_TENTATIVA_MS = 60_000;

/**
 * Sessões do console encerradas pelo "Sair" antes de o token vencer. Cada token de console carrega um `sid`
 * (montarSessaoPortaria); o logout grava `sessao:revogada:<sid>` até o `exp` dele e a JwtStrategy recusa.
 *
 * Usa o mesmo Redis do tempo real (REDIS_URL), para valer entre réplicas. Sem REDIS_URL (local, testes) ou com
 * o Redis fora, vale a memória do processo: a réplica que recebeu o Sair segue recusando o token, e as outras
 * aceitam até o Redis voltar. É fail-open de propósito, como as demais conferências da JwtStrategy: um Redis
 * instável não pode derrubar todos os consoles. A revogação sempre grava também na memória.
 */
@Injectable()
export class SessoesRevogadasService implements OnModuleDestroy {
  private logger: Pick<Logger, 'warn' | 'error' | 'log'> = new Logger('SessoesRevogadas');
  /** sid → expira em (ms epoch). */
  private readonly memoria = new Map<string, number>();
  private conexao: Promise<ClienteSessoes | null> | null = null;
  /** O que a `conexao` atual resolveu; `undefined` enquanto ela ainda está pendente. */
  private conectado: ClienteSessoes | null | undefined = undefined;
  private falhouEm = 0;

  /**
   * @param cliente cliente pronto (testes), `null` para só memória, ausente para conectar no REDIS_URL.
   */
  constructor(@Optional() @Inject(CLIENTE_REDIS_SESSOES) cliente?: ClienteSessoes | null) {
    if (cliente !== undefined) {
      this.conexao = Promise.resolve(cliente);
      this.conectado = cliente;
    }
  }

  /** Revoga a sessão `sid` até `exp` (segundos epoch, o `exp` do JWT). Token já vencido não precisa de marca. */
  async revogar(sid: string, exp: number): Promise<void> {
    if (!sid) return;
    const ttl = Math.floor(Number(exp) - Date.now() / 1000);
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    this.lembrar(sid, Date.now() + ttl * 1000);
    const redis = await this.redis();
    if (!redis) return;
    try {
      await comTeto(redis.set(chaveSessaoRevogada(sid), '1', { expiration: { type: 'EX', value: ttl } }), COMANDO_MS);
    } catch (e: any) {
      this.logger.warn(`Não foi possível gravar a sessão revogada no Redis (vale só nesta réplica): ${e?.message ?? e}`);
    }
  }

  /** A sessão `sid` foi encerrada pelo Sair? Nunca lança: Redis com erro vale como "não sei" → memória. */
  async estaRevogada(sid: string): Promise<boolean> {
    if (!sid) return false;
    const local = this.memoria.get(sid);
    if (local !== undefined) {
      if (local > Date.now()) return true;
      this.memoria.delete(sid);
    }
    // Não espera a conexão pendente (até CONEXAO_MS): isto roda em toda requisição autenticada, e com o Redis
    // fora o console inteiro travava esse tempo a cada nova tentativa. Enquanto conecta, vale a memória.
    const redis = this.redisSemEsperar();
    if (!redis) return false;
    try {
      return Number(await comTeto(redis.exists(chaveSessaoRevogada(sid)), COMANDO_MS)) > 0;
    } catch (e: any) {
      this.logger.warn(`Não foi possível conferir a sessão no Redis: ${e?.message ?? e}`);
      return false;
    }
  }

  onModuleDestroy() {
    void this.conexao?.then((c) => {
      try {
        c?.destroy?.();
      } catch {
        /* já fechado */
      }
    });
  }

  private lembrar(sid: string, expiraEm: number) {
    if (this.memoria.size > 10_000) {
      const agora = Date.now();
      for (const [k, v] of this.memoria) if (v <= agora) this.memoria.delete(k);
    }
    this.memoria.set(sid, expiraEm);
  }

  /** A conexão atual, iniciando uma se não houver (e não estiver no intervalo depois de uma falha). */
  private iniciarConexao(): Promise<ClienteSessoes | null> | null {
    if (!this.conexao) {
      if (Date.now() - this.falhouEm < NOVA_TENTATIVA_MS) return null;
      this.conectado = undefined;
      const p = this.conectar(process.env['REDIS_URL']);
      this.conexao = p;
      void p.then((c) => {
        if (this.conexao === p) this.conectado = c;
      });
    }
    return this.conexao;
  }

  /** Cliente pronto para comando, ou null (sem Redis, conectando de novo ou fora do ar). Espera a conexão. */
  private async redis(): Promise<ClienteSessoes | null> {
    const p = this.iniciarConexao();
    if (!p) return null;
    const c = await p;
    return c && c.isReady ? c : null;
  }

  /** Como `redis()`, mas sem esperar: conexão ainda pendente vale null (e segue conectando por trás). */
  private redisSemEsperar(): ClienteSessoes | null {
    if (!this.iniciarConexao()) return null;
    const c = this.conectado;
    return c && c.isReady ? c : null;
  }

  /** Mesma conexão do realtime (redis-adapter.ts): aceita redis:// e rediss://, desiste em CONEXAO_MS. */
  private async conectar(url: string | undefined): Promise<ClienteSessoes | null> {
    if (!url) return null;
    let cliente: any;
    try {
      cliente = createClient({ url, disableOfflineQueue: true });
      cliente.on?.('error', (err: any) => this.logger.warn(`Redis sessões: ${err?.message ?? err}`));
      await comTeto(cliente.connect(), CONEXAO_MS);
      return cliente as ClienteSessoes;
    } catch (e: any) {
      this.logger.error(`Redis indisponível, sessões revogadas só na memória desta réplica: ${e?.message ?? e}`);
      try {
        cliente?.destroy?.();
      } catch {
        /* já fechado */
      }
      this.falhouEm = Date.now();
      this.conexao = null;
      return null;
    }
  }
}

/** Rejeita se a promessa não resolver em `ms` (o comando atrasado segue sozinho e é ignorado). */
async function comTeto<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const teto = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error(`sem resposta em ${ms} ms`)), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([p, teto]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
