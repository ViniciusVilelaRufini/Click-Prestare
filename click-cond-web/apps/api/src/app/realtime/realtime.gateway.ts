import { Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ConferenciaIndisponivelException, JwtStrategy } from '../auth/jwt.strategy';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { isSindicoEstrito } from '../auth/tenant.util';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SUPORTE_TELA } from '../suporte-tela/suporte-tela.token';
import { ClienteConsoles, ConsoleDoSocket, OperadoraDoSocket, ServicoTela, TelaNoSocket } from './tela.gateway-parte';
import { ServicoTelaPc, TelaPcNoSocket } from './tela-pc.gateway-parte';
import { ID_REPLICA, PresencaRedis, RENOVAR_PRESENCA_MS } from './presenca-redis';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { criarAdaptadorRedis } from './redis-adapter';

/** Prefixo das salas de portaria (vigiadas pela presença entre réplicas). */
const PREFIXO_PORTARIA = 'portaria:';

/** Sala dos porteiros do condomínio (só tokens `tipo_sub === 'funcionario_portaria'`). */
export const salaPortaria = (idCondominio: number) => `${PREFIXO_PORTARIA}${idCondominio}`;

/** Prefixo das salas de um porteiro só (vigiadas pela presença: facial direcionado a porteiros escolhidos). */
const PREFIXO_PORTEIRO = 'porteiro:';

/**
 * Sala de um porteiro só (Funcionarios_Portaria.id, o `sub` do token `funcionario_portaria`): sugestões e
 * estado da escuta da IA, que vão apenas para quem atendeu a chamada, e o toque do facial direcionado a
 * porteiros escolhidos. Vigiada pela presença (porteiroOnline decide a salvaguarda entre réplicas).
 */
export const salaPorteiro = (idFuncionario: number) => `${PREFIXO_PORTEIRO}${idFuncionario}`;

/** Sala dos operadores da central (token com `papel === 'operador_central'`, sem condomínio). */
export const SALA_CENTRAL = 'central';

/** De quanto em quanto tempo as conexões abertas são reconferidas contra a revogação da sessão. */
const RECONFERIR_MS = 60_000;

/**
 * Teto da espera de uma conexão pela decisão do adaptador (o Redis já desiste em 5 s em criarAdaptadorRedis;
 * este é só a rede de segurança para a conexão nunca ficar presa).
 */
const ESPERA_ADAPTADOR_MS = 6_000;

/** Salas cuja ocupação a outra réplica precisa saber (porteirosOnline / porteiroOnline / centralOnline). */
const salaVigiada = (sala: string) => sala === SALA_CENTRAL || sala.startsWith(PREFIXO_PORTARIA) || sala.startsWith(PREFIXO_PORTEIRO);

/**
 * Batimento da presença no banco (Redis caído): cada réplica grava, a cada BATIMENTO_BANCO_MS, uma linha por
 * sala vigiada com socket local, válida por BATIMENTO_BANCO_TTL_MS. Só é lido quando o Redis não responde.
 */
const BATIMENTO_BANCO_MS = 15_000;
const BATIMENTO_BANCO_TTL_MS = 45_000;
const prefixoPresencaBanco = (sala: string) => `rt:presenca:${sala}:`;

/** O token não pôde ser conferido agora (banco/JwtStrategy fora) — não é revogação. */
class SemConferencia extends Error {}

/** Mensagem do socket.io: 2 MB (o snapshot da tela vai em pedaços de até 256 KB; o padrão é 1 MB). */
export const MAX_MENSAGEM_SOCKET = 2 * 1024 * 1024;

/**
 * Gateway WebSocket para eventos em tempo real do portaria-web — hoje só a
 * autorização remota de visitante (era o polling mais agressivo, 3s).
 *
 * Réplicas: com REDIS_URL definido, as salas passam pelo adaptador Redis sharded
 * (@socket.io/redis-adapter) e um evento emitido numa réplica chega aos
 * clientes de todas. Sem REDIS_URL (ou se o Redis cair na partida) as salas
 * ficam em memória do processo, como antes — vale só com uma réplica.
 * "Há porteiro/operador online?" não usa fetchSockets (no ElastiCache Serverless o remoto volta 0): conta a sala
 * local e, se vazia, a presença que as outras réplicas anunciam no Redis (presenca-redis.ts).
 *
 * Autenticação: o token JWT do portaria-web (mesmo usado no header
 * Authorization das chamadas REST) é enviado no handshake
 * (`io(url, { auth: { token } })`). Só tokens com `id_condominio` fixo
 * (porteiro/síndico logado no console) conseguem conectar — é o mesmo
 * requisito que `assertOperador` já exige nas rotas REST equivalentes. A exceção é o operador da central
 * (`papel: 'operador_central'`, sem condomínio), que entra só na sala `central`.
 *
 * Revogação: a conexão passa pela mesma regra do JwtStrategy das rotas REST (porteiro removido, desativado ou
 * com a credencial trocada; síndico/QR sem vínculo; senha trocada). Antes era só jwt.verify, e quem perdia o
 * acesso seguia recebendo os eventos do condomínio. As conexões abertas são reconferidas a cada RECONFERIR_MS,
 * e o token vencido também cai.
 *
 * Tela do console (suporte remoto): o token do CRM (`role: 'crm_admin'`, conferido como no CrmAdminGuard) conecta
 * sem sala de condomínio e só entra na sala `tela:<sid>` da sessão ativa dele (`tela:entrar`). A presença dos
 * consoles (`console:onde`), o repasse e os comandos ficam em tela.gateway-parte.ts.
 */
@WebSocketGateway({
  path: '/api/socket.io',
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: MAX_MENSAGEM_SOCKET,
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);
  private timer?: ReturnType<typeof setInterval>;
  private strategy: JwtStrategy | null = null;
  /**
   * Decisão do adaptador (Redis aplicado ou null = memória). Até ela sair, as conexões esperam para entrar
   * nas salas: o `server.adapter()` do socket.io 4.8 recria o adaptador e as salas de quem entrou antes
   * somem. Undefined = afterInit não rodou (nada a esperar); null = decidido.
   */
  private adaptadorPendente?: Promise<void> | null;
  /** Presença entre réplicas; null = sem Redis (tudo local). */
  private presenca: PresencaRedis | null = null;
  private timerPresenca?: ReturnType<typeof setInterval>;
  /**
   * Salas vigiadas que esta réplica anunciou como ocupadas. No handleDisconnect o socket já saiu das salas, então
   * é por este Set que se sabe o que conferir (sala esvaziou → anúncio inativo).
   */
  private readonly salasAnunciadas = new Set<string>();
  /** Trava da renovação: a rodada seguinte não começa enquanto a anterior não terminou. */
  private renovando = false;
  /** Identidade desta réplica nas linhas de presença do banco (a mesma dos ZSETs). Público para os testes. */
  idReplica = ID_REPLICA;
  private timerBatimento?: ReturnType<typeof setInterval>;
  /** Salas que esta réplica gravou no banco (sala esvaziada → linha apagada). */
  private readonly salasNoBanco = new Set<string>();
  private _estadoComp?: EstadoCompartilhado | null;
  /** Tela inteira do computador (forma B): ajudante do PC no socket, quadros e comandos. */
  readonly telaPc = new TelaPcNoSocket(() => this.server);
  /** Tela do console: presença dos consoles, sala da sessão, repasse e comandos (e a ponte para a forma B). */
  readonly tela = new TelaNoSocket(() => this.server, this.telaPc);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  /** Estado compartilhado (banco) para o batimento da presença; null sem Prisma (testes antigos). */
  private get estadoComp(): EstadoCompartilhado | null {
    if (this._estadoComp === undefined) this._estadoComp = this.prisma ? new EstadoCompartilhado(this.prisma as any) : null;
    return this._estadoComp;
  }

  /**
   * Batimento no banco: grava as salas vigiadas com socket local e apaga as que esvaziaram. Nunca lança.
   * (Roda sempre, não só com o Redis fora: quando ele cai, o banco já tem o retrato recente.)
   */
  async batimentoNoBanco(): Promise<void> {
    const estado = this.estadoComp;
    if (!estado) return;
    try {
      const rooms: Map<string, Set<string>> | undefined = this.server?.of('/')?.adapter?.rooms;
      for (const [sala, ids] of rooms ?? []) {
        if (!salaVigiada(sala) || !ids?.size) continue;
        await estado.definir(`${prefixoPresencaBanco(sala)}${this.idReplica}`, { em: Date.now() }, BATIMENTO_BANCO_TTL_MS);
        this.salasNoBanco.add(sala);
      }
      for (const sala of [...this.salasNoBanco]) {
        if (this.locaisNaSala(sala) > 0) continue;
        this.salasNoBanco.delete(sala);
        await estado.remover(`${prefixoPresencaBanco(sala)}${this.idReplica}`);
      }
    } catch (err: any) {
      this.logger.warn(`Batimento da presença no banco falhou: ${err?.message ?? err}`);
    }
  }

  /** Outra réplica gravou batimento recente nesta sala? Banco com erro → false. */
  private async outrasReplicasNoBanco(sala: string): Promise<boolean> {
    const estado = this.estadoComp;
    if (!estado) return false;
    try {
      const linhas = await estado.listarPorPrefixo(prefixoPresencaBanco(sala));
      return linhas.some((l) => !l.chave.endsWith(`:${this.idReplica}`));
    } catch {
      return false;
    }
  }

  /**
   * Liga a tela ao SuporteTelaService (por token, sem importar a classe: ciclo de import pelo
   * SuporteConversasService) e passa a ser a presença dos consoles dele. Sem o serviço (testes antigos), nada.
   */
  onModuleInit(): void {
    this.ligarTela();
  }

  private ligarTela(): void {
    const pegar = <T>(token: unknown): T | null => {
      try {
        return (this.moduleRef?.get(token as any, { strict: false }) as T) ?? null;
      } catch {
        return null;
      }
    };
    const servico = pegar<ServicoTela & ServicoTelaPc>(SUPORTE_TELA);
    const auditoria = pegar<AuditoriaService>(AuditoriaService);
    this.tela.ligar(servico, auditoria);
    this.telaPc.ligar(servico, auditoria);
  }

  async afterInit(server?: Server) {
    // O timer sobe antes do Redis: a revogação das sessões não pode esperar a conexão.
    this.timer = setInterval(() => void this.reconferirConexoes(), RECONFERIR_MS);
    this.timer.unref?.();
    if (this.estadoComp && process.env['NODE_ENV'] !== 'test') {
      this.timerBatimento = setInterval(() => void this.batimentoNoBanco(), BATIMENTO_BANCO_MS);
      this.timerBatimento.unref?.();
    }
    const alvo = server ?? this.server;
    const decisao = (async () => {
      const redis = await criarAdaptadorRedis(process.env['REDIS_URL']);
      if (redis && alvo) {
        alvo.adapter(redis.adaptador);
        this.presenca = new PresencaRedis(redis.redis);
        // O mesmo cliente (node-redis) guarda os consoles abertos num hash por condomínio.
        this.tela.usarRedis(redis.redis as unknown as ClienteConsoles);
        this.timerPresenca = setInterval(() => void this.renovarPresenca(), RENOVAR_PRESENCA_MS);
        this.timerPresenca.unref?.();
      }
    })();
    this.adaptadorPendente = decisao.catch(() => undefined);
    try {
      await decisao;
    } finally {
      this.adaptadorPendente = null;
    }
  }

  /** Espera a decisão do adaptador (com teto) antes de entrar nas salas. Nunca lança. */
  private async esperarAdaptador(): Promise<void> {
    const pendente = this.adaptadorPendente;
    if (!pendente) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const teto = new Promise<void>((r) => {
      timer = setTimeout(r, ESPERA_ADAPTADOR_MS);
      timer.unref?.();
    });
    try {
      await Promise.race([pendente, teto]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.tela.parar().catch(() => undefined);
    this.telaPc.parar();
    if (this.timerPresenca) clearInterval(this.timerPresenca);
    this.timerPresenca = undefined;
    if (this.timerBatimento) clearInterval(this.timerBatimento);
    this.timerBatimento = undefined;
    // Sai da presença antes de parar (best-effort, teto de 2 s por sala): a outra réplica não espera os 15 s do TTL.
    const presenca = this.presenca;
    if (!presenca) return;
    this.presenca = null;
    const salas = [...this.salasAnunciadas];
    this.salasAnunciadas.clear();
    try {
      await presenca.encerrar(salas);
    } catch (err: any) {
      this.logger.warn(`Presença no encerramento falhou: ${err?.message ?? err}`);
    }
  }

  /** Quantos sockets DESTA réplica estão na sala (as salas do adaptador são sempre locais). */
  private locaisNaSala(sala: string): number {
    return this.server?.of('/')?.adapter?.rooms?.get(sala)?.size ?? 0;
  }

  /** Anuncia a sala vigiada como ocupada nesta réplica, logo depois do join. Nunca lança. */
  private async anunciarEntrada(sala: string): Promise<void> {
    if (!this.presenca || !salaVigiada(sala)) return;
    this.salasAnunciadas.add(sala);
    await this.presenca.anunciar(sala, true);
  }

  /** Tira do Set as salas anunciadas que ficaram sem socket local e devolve os anúncios de saída (em paralelo). */
  private retiradasVazias(presenca: PresencaRedis): Promise<void>[] {
    const saidas: Promise<void>[] = [];
    for (const sala of [...this.salasAnunciadas]) {
      if (this.locaisNaSala(sala) > 0) continue;
      this.salasAnunciadas.delete(sala);
      saidas.push(presenca.anunciar(sala, false));
    }
    return saidas;
  }

  /**
   * Renovação periódica (RENOVAR_PRESENCA_MS): reanuncia toda sala vigiada com socket local — inclusive alguma
   * que o join não anunciou (presença ligada depois, anúncio que falhou) — e retira as que esvaziaram, tudo em
   * paralelo. Uma rodada por vez: com o Redis travado, o timer não empilha comandos. Nunca lança.
   */
  async renovarPresenca(): Promise<void> {
    const presenca = this.presenca;
    if (!presenca || this.renovando) return;
    this.renovando = true;
    try {
      const rooms: Map<string, Set<string>> | undefined = this.server?.of('/')?.adapter?.rooms;
      const comandos: Promise<void>[] = [];
      for (const [sala, ids] of rooms ?? []) {
        if (!salaVigiada(sala) || !ids?.size) continue;
        this.salasAnunciadas.add(sala);
        comandos.push(presenca.anunciar(sala, true));
      }
      comandos.push(...this.retiradasVazias(presenca));
      comandos.push(this.tela.renovar());
      await Promise.allSettled(comandos);
    } catch (err: any) {
      this.logger.warn(`Renovação da presença falhou: ${err?.message ?? err}`);
    } finally {
      this.renovando = false;
    }
  }

  /** O JwtStrategy do AuthModule, sem importar o módulo (este é global e os serviços do AuthModule usam o gateway). */
  private estrategia(): JwtStrategy | null {
    if (this.strategy) return this.strategy;
    // Não achou: registra o erro e tenta de novo na próxima conexão. Antes o nulo ficava guardado para sempre, e o
    // socket seguia só com jwt.verify até o processo reiniciar.
    let erro = 'sem ModuleRef';
    try {
      this.strategy = this.moduleRef?.get(JwtStrategy, { strict: false }) ?? null;
    } catch (err: any) {
      this.strategy = null;
      erro = err?.message ?? String(err);
    }
    if (!this.strategy) this.logger.error(`JwtStrategy indisponível no socket; revogação não conferida (${erro}).`);
    return this.strategy ?? null;
  }

  /**
   * Assinatura, validade e a mesma revogação das rotas REST. Lança se a sessão não vale mais; lança
   * SemConferencia quando não deu para conferir (banco fora, JwtStrategy indisponível) — quem decide o que
   * fazer com isso é quem chama (handshake novo recusa; socket já aceito fica).
   */
  private async conferir(token: string): Promise<JwtPayload> {
    const payload = this.jwt.verify<JwtPayload>(token);
    const estrategia = this.estrategia();
    if (estrategia) {
      try {
        await estrategia.validate(payload as any);
      } catch (err) {
        if (err instanceof ConferenciaIndisponivelException) throw new SemConferencia('sessão não conferida (banco indisponível)');
        throw err;
      }
    }
    // O token do operador enxerga vários condomínios: sem a JwtStrategy (ativo + cred), a assinatura
    // sozinha não basta. Fail-closed, ao contrário dos tokens de condomínio.
    else if (payload?.papel === 'operador_central') throw new SemConferencia('operador da central sem conferência de revogação');
    if (payload?.role === 'crm_admin') await this.conferirCrm(payload);
    return payload;
  }

  /**
   * Token do CRM: a mesma regra do CrmAdminGuard (o admin segue ativo no banco; o token vale 365 dias). Sem
   * Prisma nenhum: fail-closed. Banco em modo mock (dev, sem conexão): aceita, como o guard.
   */
  private async conferirCrm(payload: JwtPayload): Promise<void> {
    const prisma = this.prisma;
    if (!prisma) throw new SemConferencia('CRM sem banco para conferir o admin');
    if (!prisma.isConnected) return;
    const id = Number(payload.sub);
    if (!Number.isInteger(id) || id <= 0) throw new Error('token do CRM sem admin');
    let admin: { id: number } | null;
    try {
      admin = await prisma.crm_Admins.findFirst({ where: { id, ativo: 1 }, select: { id: true } });
    } catch (err: any) {
      throw new SemConferencia(`admin do CRM não conferido (${err?.message ?? err})`);
    }
    if (!admin) throw new Error('conta do CRM desativada');
  }

  /** Quem está no console, pelo JWT: porteiro (Funcionarios_Portaria.id) ou síndico (Users.id). Outro: null. */
  private consoleDoToken(payload: JwtPayload, idCondominio: number): ConsoleDoSocket | null {
    const u: any = payload;
    const nome = (padrao: string) => String(u?.nome || u?.user?.nome || u?.user?.name || padrao).slice(0, 120);
    const idPorteiro = idFuncionarioPortariaDoToken(payload);
    if (idPorteiro) return { idCondominio, tipo: 'funcionario_portaria', id: idPorteiro, nome: nome('Portaria') };
    if (isSindicoEstrito(payload)) {
      const id = idUsuarioDoToken(payload);
      if (id) return { idCondominio, tipo: 'sindico', id, nome: nome('Síndico') };
    }
    return null;
  }

  async handleConnection(client: Socket) {
    // Ajudante da tela inteira do PC (forma B): token curto da sessão, sem JWT, sem sala de condomínio e fora
    // da reconferência (não tem data.token). Só a sala tela-pc:<sid>.
    const tokenPc = client.handshake?.auth?.['tela_pc'];
    if (tokenPc !== undefined) {
      try {
        if (await this.telaPc.conectar(client, tokenPc, () => this.esperarAdaptador())) return;
        this.logger.warn('Conexão WS do ajudante de tela recusada: token inválido ou sessão não ativa');
      } catch (err: any) {
        this.logger.warn(`Conexão WS do ajudante de tela recusada: ${err?.message ?? err}`);
      }
      client.disconnect(true);
      return;
    }
    try {
      const token =
        (client.handshake.auth?.['token'] as string | undefined) ??
        (client.handshake.query?.['token'] as string | undefined);
      if (!token) throw new Error('sem token');

      const payload = await this.conferir(token);
      // Entra nas salas só no adaptador definitivo (ver adaptadorPendente).
      await this.esperarAdaptador();
      // Caiu durante a espera: join agora deixaria o id órfão nas salas do adaptador.
      if (client.disconnected) return;
      // CRM: nenhuma sala aqui; só a da sessão de tela, pelo tela:entrar (dona da sessão ativa).
      if (payload?.role === 'crm_admin') {
        const crm: OperadoraDoSocket = { id: Number(payload.sub), nome: String(payload.nome ?? 'Operador').slice(0, 120) };
        client.data = { ...(client.data ?? {}), token, crm };
        return;
      }
      if (payload?.papel === 'operador_central' && !payload?.id_condominio) {
        // Senha temporária ainda não trocada: nenhuma rota da central vale (operadorDoToken), o socket também não.
        if (payload.trocar_senha) throw new Error('operador da central precisa trocar a senha');
        client.data = { ...(client.data ?? {}), token };
        client.join(SALA_CENTRAL);
        await this.anunciarEntrada(SALA_CENTRAL);
        return;
      }
      const idCondominio = payload?.id_condominio;
      if (!idCondominio) throw new Error('token sem id_condominio (console apenas)');

      const console_ = this.consoleDoToken(payload, Number(idCondominio));
      client.data = { ...(client.data ?? {}), token, ...(console_ ? { console: console_ } : {}) };
      client.join(`condominio:${idCondominio}`);
      // Interfone: sala só dos porteiros (o síndico no console não atende o
      // interfone). É ela que diz se há "porteiro online" para transferir.
      if (payload?.tipo_sub === 'funcionario_portaria') {
        const sala = salaPortaria(Number(idCondominio));
        client.join(sala);
        const idPorteiro = idFuncionarioPortariaDoToken(payload);
        if (idPorteiro) client.join(salaPorteiro(idPorteiro));
        await this.anunciarEntrada(sala);
        if (idPorteiro) await this.anunciarEntrada(salaPorteiro(idPorteiro));
      }
    } catch (err: any) {
      this.logger.warn(`Conexão WS recusada: ${err?.message ?? err}`);
      client.disconnect(true);
    }
  }

  /**
   * Derruba as conexões abertas cuja sessão foi revogada (ou venceu) depois de conectar. "Não deu para
   * conferir" (banco fora) não derruba quem já foi aceito: senão uma queda do banco tirava todos os
   * operadores da central de uma vez; a próxima rodada confere de novo.
   */
  async reconferirConexoes() {
    const sockets: Map<string, Socket> | undefined = (this.server as any)?.sockets?.sockets;
    if (!sockets) return;
    for (const client of sockets.values()) {
      const token = client.data?.token as string | undefined;
      if (!token) continue;
      try {
        await this.conferir(token);
      } catch (err: any) {
        if (err instanceof SemConferencia) {
          this.logger.warn(`Conexão WS mantida sem reconferência: ${err.message}`);
          continue;
        }
        this.logger.warn(`Conexão WS encerrada: ${err?.message ?? err}`);
        client.disconnect(true);
      }
    }
  }

  /**
   * O socket.io já tirou o client das salas; aqui se retira o anúncio da sala que ficou vazia e o console da
   * presença (com a graça da sessão de tela, se ele era o alvo). Nunca lança.
   */
  async handleDisconnect(client?: Socket): Promise<void> {
    // O ajudante do PC não é console nem está em sala vigiada: só a graça dele.
    if (client?.data?.pc) return this.telaPc.aoDesconectar(client);
    if (client) await this.tela.aoDesconectar(client);
    const presenca = this.presenca;
    if (!presenca) return;
    try {
      await Promise.allSettled(this.retiradasVazias(presenca));
    } catch (err: any) {
      this.logger.warn(`Presença no disconnect falhou: ${err?.message ?? err}`);
    }
  }

  /**
   * Há alguém na sala: local primeiro; vazia aqui, a presença das outras réplicas no Redis. Redis sem
   * resposta (ou não configurado) = "desconhecido", não "ninguém": aí vale o batimento no banco. Nunca lança.
   */
  private async alguemNaSala(sala: string): Promise<boolean> {
    try {
      if (this.locaisNaSala(sala) > 0) return true;
      const presenca = this.presenca;
      if (presenca) {
        if (await presenca.outrasReplicasNaSala(sala)) return true;
        if (presenca.redisDisponivel !== false) return false;
      }
      return await this.outrasReplicasNoBanco(sala);
    } catch {
      return false;
    }
  }

  emitToCondominio(idCondominio: number, event: string, payload: unknown) {
    this.server?.to(`condominio:${idCondominio}`).emit(event, payload);
  }

  /** Evento só para os porteiros conectados no console do condomínio (interfone). */
  emitirPortaria(idCondominio: number, evento: string, dados: unknown) {
    this.server?.to(salaPortaria(idCondominio)).emit(evento, dados);
  }

  /** Evento só para um porteiro (todas as abas dele): a escuta da IA da chamada que ele atendeu. */
  emitirPorteiro(idFuncionario: number, evento: string, dados: unknown): void {
    if (!Number.isInteger(idFuncionario) || idFuncionario <= 0) return;
    this.server?.to(salaPorteiro(idFuncionario)).emit(evento, dados);
  }

  /**
   * Evento só para os porteiros escolhidos (todas as abas de cada um), numa emissão só: o toque do facial
   * direcionado. Ids inválidos ficam de fora; lista vazia não emite (quem chama decide o "todos").
   */
  emitirPorteiros(idsFuncionarios: number[], evento: string, dados: unknown): void {
    const salas = [...new Set((idsFuncionarios ?? []).filter((id) => Number.isInteger(id) && id > 0))].map(salaPorteiro);
    if (!salas.length) return;
    this.server?.to(salas).emit(evento, dados);
  }

  /** Há ao menos um porteiro com o console aberto neste condomínio (em qualquer réplica)? Nunca lança. */
  async porteirosOnline(idCondominio: number): Promise<boolean> {
    return this.alguemNaSala(salaPortaria(idCondominio));
  }

  /** Este porteiro está com o console aberto (em qualquer réplica)? Nunca lança. */
  async porteiroOnline(idFuncionario: number): Promise<boolean> {
    if (!Number.isInteger(idFuncionario) || idFuncionario <= 0) return false;
    return this.alguemNaSala(salaPorteiro(idFuncionario));
  }

  /** Evento só para os operadores da central conectados. */
  emitirCentral(evento: string, dados: unknown): void {
    this.server?.to(SALA_CENTRAL).emit(evento, dados);
  }

  // ------------------------------------------------------------ tela do console (tela.gateway-parte.ts)
  // Sem guard global aqui (o Nest não aplica APP_GUARD nos gateways): quem é quem vem do handshake
  // (client.data.console / client.data.crm). Cada handler nunca lança e responde no ack { ok, erro? }.

  /** Console: `console:onde {rota}` ao conectar e a cada troca de rota (presença). */
  @SubscribeMessage('console:onde')
  consoleOnde(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.registrarConsole(client, dados);
  }

  /** Console: `tela:retomar {sid}` depois do F5 ou de reconectar (socket novo). */
  @SubscribeMessage('tela:retomar')
  telaRetomar(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.retomar(client, dados);
  }

  /** Console → operadora: lote de eventos da gravação (a cada 200 ms). */
  @SubscribeMessage('tela:eventos')
  telaEventos(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.eventos(client, dados);
  }

  /** Console → operadora: snapshot completo em pedaços. */
  @SubscribeMessage('tela:snapshot')
  telaSnapshot(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.snapshot(client, dados);
  }

  /** CRM: entra na sala da sessão ativa dela. */
  @SubscribeMessage('tela:entrar')
  telaEntrar(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.entrar(client, dados);
  }

  /** CRM: sai da sala da sessão (fechou o visor). */
  @SubscribeMessage('tela:sair')
  telaSair(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.sair(client, dados);
  }

  /** CRM → console: destacar, clicar, digitar, rolar. */
  @SubscribeMessage('tela:comando')
  telaComando(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.tela.comando(client, dados);
  }

  // ------------------------------------------------------------ tela inteira do computador (tela-pc.gateway-parte.ts)
  // O ajudante do PC é quem tem client.data.pc (handshake com auth.tela_pc); a operadora, client.data.crm.

  /** Ajudante → operadora: `tela:quadro (meta, buf)` com ack (o Nest entrega [meta, buf]). */
  @SubscribeMessage('tela:quadro')
  telaQuadro(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.telaPc.quadro(client, dados);
  }

  /** Ajudante → operadora: posição do cursor e a janela sob ele. */
  @SubscribeMessage('tela:cursor')
  telaCursor(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.telaPc.cursor(client, dados);
  }

  /** Ajudante → operadora: tela bloqueada (bloqueio, UAC) ou de volta; ou comando descartado pela entrada local. */
  @SubscribeMessage('tela:pc-estado')
  telaPcEstado(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.telaPc.pcEstado(client, dados);
  }

  /** Ajudante: o porteiro clicou Encerrar na faixa. */
  @SubscribeMessage('tela:encerrar-pc')
  telaEncerrarPc(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.telaPc.encerrarPc(client, dados);
  }

  /** CRM → ajudante: mover, clicar, rolar, tecla, texto, destacar. */
  @SubscribeMessage('tela:comando-pc')
  telaComandoPc(@ConnectedSocket() client: Socket, @MessageBody() dados: unknown) {
    return this.telaPc.comando(client, dados);
  }

  /** Há ao menos um operador da central conectado (em qualquer réplica)? Nunca lança. */
  async centralOnline(): Promise<boolean> {
    return this.alguemNaSala(SALA_CENTRAL);
  }
}
