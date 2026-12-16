import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaAutorTipo, AuditoriaService } from '../auditoria/auditoria.service';
import { SuporteConversasService } from '../suporte-conversas/suporte-conversas.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { comLock, executarComLock } from '../common/lock-distribuido';
import {
  AlvoPc,
  InicioPc,
  MarcaAjudante,
  MOTIVO_PC_ATENDIDO,
  MOTIVO_PC_BLOQUEADA,
  MOTIVO_PC_CAIU,
  CODIGO_ACESSO_DIRETO_DESLIGADO,
  CODIGO_PC_NAO_LIBERADA,
  proibidoTela,
  MOTIVO_PC_ENCERROU,
  MOTIVO_PC_NAO_RESPONDEU,
  PC_NUNCA_CONECTOU_MS,
  REENTREGA_PC_MIN_MS,
  PC_DESCONECTADO_MS,
  PC_PENDENTE_TTL_MS,
  PC_TOKEN_FOLGA_MS,
  TEXTO_PC_COMECOU,
  TEXTO_PC_NAO_LIBERADA,
  alvoSocketPc,
  chavePcConectou,
  chavePcPendente,
  chavePcSidToken,
  chavePcToken,
  gerarTokenPc,
  hashTokenPc,
  nomeAlvoPc,
  tokenPcBemFormado,
} from './tela-pc';

/**
 * Sessões de tela do suporte remoto: forma A (console web) e forma B (tela inteira do computador da
 * portaria, `forma='pc'`, ver tela-pc.ts).
 *
 * O porteiro pede pelo chat ("pedida") e a operadora abre o visor ("ativa"), ou a Prestare entra direto
 * ("ativa" de saída) quando a chave do síndico permite. Encerrar é idempotente e sempre vence.
 *
 * Este serviço NÃO conhece o socket: cada transição sai por `transicoes$` e o gateway (RealtimeGateway)
 * repassa para a sala `tela:<sid>` e para o console alvo. A presença dos consoles também vem do gateway,
 * por `definirPresenca` (ou pelo provider `PRESENCA_CONSOLES`). Assim não há ciclo entre os módulos.
 */

export type StatusTela = 'pedida' | 'ativa' | 'encerrada';
export type EncerradaPor = 'porteiro' | 'operadora' | 'servidor';
export type QuemConsole = { tipo: 'funcionario_portaria' | 'sindico'; id: number; nome: string };
export type Operadora = { id: number; nome: string };

/** Console aberto (presença no socket), como o gateway o conhece. */
export interface ConsoleAberto {
  socketId: string;
  tipo: 'funcionario_portaria' | 'sindico';
  id: number;
  nome: string;
  /** Rota atual do console (ex.: '/portaria'). */
  rota?: string | null;
  /** Desde quando o console está aberto (ISO). */
  desde?: string | null;
}

/** Presença dos consoles abertos no socket. Implementada pelo gateway (Task 2). */
export interface PresencaConsoles {
  listar(idCondominio: number): Promise<ConsoleAberto[]>;
  existe(idCondominio: number, socketId: string): Promise<boolean>;
}

/** Token do provider de presença. O padrão não vê nenhum console (antes do gateway existir). */
export const PRESENCA_CONSOLES = 'PRESENCA_CONSOLES';
export const PRESENCA_VAZIA: PresencaConsoles = {
  listar: async () => [],
  existe: async () => false,
};

/** O que o gateway recebe a cada transição (sala `tela:<sid>` e console `alvoSocketId`). */
export interface TransicaoTela {
  sid: number;
  idCondominio: number;
  alvoSocketId: string;
  status: StatusTela;
  controle: boolean;
  /** Nome da operadora (null enquanto pedida). */
  operadora: string | null;
  /** 'pc' = tela inteira do computador: o gateway manda também para o ajudante (sala `tela-pc:<sid>`). */
  forma: 'console' | 'pc';
  motivo?: string;
}

export interface SessaoTela {
  id: number;
  id_condominio: number;
  forma: string;
  origem: string;
  id_conversa: number | null;
  alvo_tipo: string;
  alvo_id: number | null;
  alvo_nome: string;
  alvo_socket: string;
  operador_id: number | null;
  operador_nome: string | null;
  status: StatusTela;
  controle: boolean;
  criada_em: Date;
  inicio: Date | null;
  teto_em: Date | null;
  fim: Date | null;
  encerrada_por: string | null;
  motivo_fim: string | null;
}

export const PEDIDO_EXPIRA_MS = 15 * 60_000;
export const SEM_SINAL_MS = 10 * 60_000;
export const TETO_MS = 60 * 60_000;
export const TICK_MS = 30_000;
/** Validade do último sinal guardado (folga sobre os 10 min). */
const SINAL_TTL_MS = 15 * 60_000;

export const TEXTO_COMECOU = 'A Prestare começou a ver sua tela';
export const TEXTO_ENCERRADA = 'Sessão de tela encerrada';
export const MOTIVO_CHAVE_DESLIGADA = 'o síndico desligou o acesso direto';
export const MOTIVO_PEDIDO_EXPIROU = 'pedido sem resposta por 15 min';
export const MOTIVO_SEM_SINAL = 'visor sem sinal por 10 min';
export const MOTIVO_TETO = 'teto de 60 min';
export const MOTIVO_OPERADORA = 'encerrada pelo suporte da Prestare';

const ABERTAS: StatusTela[] = ['pedida', 'ativa'];
const MAX_NOME = 120;
const MAX_MOTIVO = 120;

function paraSessao(l: any): SessaoTela {
  return {
    id: l.id,
    id_condominio: l.id_condominio,
    forma: l.forma,
    origem: l.origem,
    id_conversa: l.id_conversa ?? null,
    alvo_tipo: l.alvo_tipo,
    alvo_id: l.alvo_id ?? null,
    alvo_nome: l.alvo_nome,
    alvo_socket: l.alvo_socket,
    operador_id: l.operador_id ?? null,
    operador_nome: l.operador_nome ?? null,
    status: l.status,
    controle: Number(l.controle) === 1,
    criada_em: l.criada_em,
    inicio: l.inicio ?? null,
    teto_em: l.teto_em ?? null,
    fim: l.fim ?? null,
    encerrada_por: l.encerrada_por ?? null,
    motivo_fim: l.motivo_fim ?? null,
  };
}

/** Autor da auditoria para cada tipo de ator. */
type Autor = { nome: string; autor_id: number | null; autor_tipo: AuditoriaAutorTipo };

function autorConsole(q: QuemConsole): Autor {
  return { nome: q.nome, autor_id: q.id, autor_tipo: q.tipo === 'sindico' ? 'user' : 'funcionario_portaria' };
}
function autorOperadora(op: Operadora): Autor {
  return { nome: op.nome, autor_id: op.id, autor_tipo: 'crm_admin' };
}
const AUTOR_SERVIDOR: Autor = { nome: 'Sistema', autor_id: null, autor_tipo: 'sistema' };

@Injectable()
export class SuporteTelaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SuporteTelaService.name);
  private readonly estado: EstadoCompartilhado;
  private readonly transicoes = new Subject<TransicaoTela>();
  /** Transições das sessões; o gateway assina e repassa para o socket. */
  readonly transicoes$ = this.transicoes.asObservable();
  private presenca: PresencaConsoles;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly conversas?: SuporteConversasService,
    @Optional() @Inject(PRESENCA_CONSOLES) presenca?: PresencaConsoles,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
    this.presenca = presenca ?? PRESENCA_VAZIA;
  }

  /** O gateway registra a presença real dos consoles aqui (sem o serviço importar o gateway). */
  definirPresenca(p: PresencaConsoles | null): void {
    this.presenca = p ?? PRESENCA_VAZIA;
  }

  /** O timer só nasce aqui (os testes não chamam onModuleInit). */
  onModuleInit(): void {
    this.timer = setInterval(() => void executarComLock(this.prisma, 'suporte-tela:tick', () => this.tick()), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.transicoes.complete();
  }

  // ---------------------------------------------------------------- leitura

  async porId(id: number): Promise<SessaoTela | null> {
    const l = await this.prisma.suporte_Telas.findFirst({ where: { id } });
    return l ? paraSessao(l) : null;
  }

  /** Sessão pedida ou ativa deste console (socket), ou null. */
  async atualDoConsole(idCondominio: number, socketId: string): Promise<SessaoTela | null> {
    const l = await this.prisma.suporte_Telas.findFirst({
      where: { id_condominio: idCondominio, alvo_socket: socketId, status: { in: ABERTAS } },
    });
    return l ? paraSessao(l) : null;
  }

  /** Pedidas e ativas do condomínio (o CRM mostra os pedidos dos porteiros). */
  async listarAbertas(idCondominio: number): Promise<SessaoTela[]> {
    const linhas = await this.prisma.suporte_Telas.findMany({
      where: { id_condominio: idCondominio, status: { in: ABERTAS } },
      orderBy: { id: 'asc' },
    });
    return linhas.map(paraSessao);
  }

  /** Chave do síndico. null = condomínio não existe. */
  async acessoDireto(idCondominio: number): Promise<boolean | null> {
    const c = await this.prisma.condominios.findFirst({ where: { id: idCondominio }, select: { tela_acesso_direto: true } });
    return c ? Number(c.tela_acesso_direto) === 1 : null;
  }

  /** Liberação da tela inteira do computador (interruptor do CRM). null = condomínio não existe. */
  async pcLiberada(idCondominio: number): Promise<boolean | null> {
    const c = await this.chavesTela(idCondominio);
    return c ? c.pc : null;
  }

  /** As duas chaves numa leitura: acesso direto (síndico) e tela inteira liberada (CRM). */
  private async chavesTela(idCondominio: number): Promise<{ acesso: boolean; pc: boolean } | null> {
    const c = await this.prisma.condominios.findFirst({
      where: { id: idCondominio },
      select: { tela_acesso_direto: true, tela_pc_liberada: true },
    });
    return c ? { acesso: Number(c.tela_acesso_direto) === 1, pc: Number(c.tela_pc_liberada) === 1 } : null;
  }

  /** Consoles abertos no condomínio (presença do gateway). */
  consoles(idCondominio: number): Promise<ConsoleAberto[]> {
    return this.presenca.listar(idCondominio);
  }

  // ---------------------------------------------------------------- transições

  /** O porteiro (ou síndico) pede pelo chat. Só no próprio console. Já havendo sessão aberta nele, devolve-a. */
  async pedirPeloConsole(idCondominio: number, quem: QuemConsole, alvoSocketId: string, idConversa?: number | null): Promise<SessaoTela> {
    const console_ = await this.consoleDo(idCondominio, alvoSocketId);
    if (!console_ || console_.tipo !== quem.tipo || Number(console_.id) !== quem.id) {
      throw new NotFoundException('console não encontrado');
    }
    if (idConversa != null) {
      const c = await this.conversas?.porId(idConversa);
      if (!c || c.id_condominio !== idCondominio || c.aberta_por_tipo !== quem.tipo || c.aberta_por_id !== quem.id) {
        throw new NotFoundException('conversa não encontrada');
      }
    }
    const { sessao, nova } = await this.travadoNoConsole(idCondominio, alvoSocketId, async () => {
      const aberta = await this.atualDoConsole(idCondominio, alvoSocketId);
      if (aberta) return { sessao: aberta, nova: false };
      const l = await this.prisma.suporte_Telas.create({
        data: {
          id_condominio: idCondominio,
          forma: 'console',
          origem: 'porteiro',
          id_conversa: idConversa ?? null,
          alvo_tipo: quem.tipo,
          alvo_id: quem.id,
          alvo_nome: String(quem.nome).slice(0, MAX_NOME),
          alvo_socket: alvoSocketId,
          status: 'pedida',
          controle: 0,
          criada_em: new Date(),
        },
      });
      return { sessao: paraSessao(l), nova: true };
    });
    if (nova) {
      this.emitir(sessao);
      await this.auditar(sessao, autorConsole(quem), quem.tipo === 'sindico' ? 'Síndico pediu para o suporte da Prestare ver a tela' : 'Portaria pediu para o suporte da Prestare ver a tela', {
        evento: 'pedida',
      });
    }
    return sessao;
  }

  /**
   * A Prestare entra direto no console (já 'ativa'). Se o porteiro já tinha pedido naquele console, a
   * operadora só abre o visor da sessão pedida (vale mesmo com a chave desligada).
   */
  async iniciarPelaPrestare(idCondominio: number, operador: Operadora, alvoSocketId: string, idConversa?: number | null): Promise<SessaoTela> {
    const acesso = await this.acessoDireto(idCondominio);
    if (acesso === null) throw new NotFoundException('condomínio não encontrado');
    const console_ = await this.consoleDo(idCondominio, alvoSocketId);
    if (!console_) throw new NotFoundException('console não está aberto');
    let conversaDoAlvo: number | null = null;
    if (idConversa != null) {
      const c = await this.conversas?.porId(idConversa);
      if (!c || c.id_condominio !== idCondominio) throw new NotFoundException('conversa não encontrada');
      // Só a conversa aberta pela pessoa do console alvo recebe as mensagens de sistema; outra é ignorada.
      if (c.aberta_por_tipo === console_.tipo && c.aberta_por_id === Number(console_.id)) conversaDoAlvo = idConversa;
    }
    const r = await this.travadoNoConsole(idCondominio, alvoSocketId, async () => {
      const aberta = await this.atualDoConsole(idCondominio, alvoSocketId);
      if (aberta?.status === 'pedida') return { pedida: aberta };
      if (aberta) {
        if (aberta.operador_id !== operador.id) throw new ConflictException('outra operadora já está vendo este console');
        return { sessao: aberta, nova: false };
      }
      if (!acesso) throw proibidoTela(CODIGO_ACESSO_DIRETO_DESLIGADO, MOTIVO_CHAVE_DESLIGADA);
      // Relida dentro do lock, logo antes de criar: o síndico pode ter desligado a chave no meio do caminho.
      if (!(await this.acessoDireto(idCondominio))) throw proibidoTela(CODIGO_ACESSO_DIRETO_DESLIGADO, MOTIVO_CHAVE_DESLIGADA);
      const agora = new Date();
      const l = await this.prisma.suporte_Telas.create({
        data: {
          id_condominio: idCondominio,
          forma: 'console',
          origem: 'prestare',
          id_conversa: conversaDoAlvo,
          alvo_tipo: console_.tipo,
          alvo_id: Number(console_.id) || null,
          alvo_nome: String(console_.nome ?? '').slice(0, MAX_NOME) || 'Console',
          alvo_socket: alvoSocketId,
          operador_id: operador.id,
          operador_nome: String(operador.nome).slice(0, MAX_NOME),
          status: 'ativa',
          controle: 0,
          criada_em: agora,
          inicio: agora,
          teto_em: new Date(agora.getTime() + TETO_MS),
        },
      });
      return { sessao: paraSessao(l), nova: true };
    });
    if ('pedida' in r && r.pedida) return this.abrirVisor(r.pedida.id, operador);
    const { sessao, nova } = r as { sessao: SessaoTela; nova: boolean };
    await this.guardarSinal(sessao.id);
    if (nova) {
      this.emitir(sessao);
      await this.auditar(sessao, autorOperadora(operador), `Suporte da Prestare (${operador.nome}) entrou direto na tela do console`, { evento: 'ativa', origem: 'prestare' });
      await this.avisarChat(sessao, TEXTO_COMECOU);
    }
    return sessao;
  }

  // ---------------------------------------------------------------- tela inteira do computador (forma B)

  /**
   * A operadora entra na tela inteira do PC da portaria (sessão do Windows `alvo.sessao`), já 'ativa'.
   * Só em condomínio liberado no CRM (`tela_pc_liberada`), mesmo com pedido do porteiro. Sem pedido, exige a
   * chave do síndico; com `idSessaoPedida` (pedido de console do porteiro, pedido ou ativo), vale com a chave
   * desligada e herda origem e conversa; o pedido ainda 'pedida' é encerrado como atendido.
   * O início vai ao agente pelo poll (`pegarIniciosPc`), com o token do ajudante gerado na entrega.
   */
  async iniciarPc(
    idCondominio: number,
    operador: Operadora,
    alvo: AlvoPc,
    opts: { idSessaoPedida?: number | null; idConversa?: number | null } = {},
  ): Promise<SessaoTela> {
    const sessaoWin = Number(alvo?.sessao);
    if (!Number.isInteger(sessaoWin) || sessaoWin <= 0) throw new NotFoundException('sessão do Windows não encontrada');
    const chaves = await this.chavesTela(idCondominio);
    if (!chaves) throw new NotFoundException('condomínio não encontrado');
    const idPedido = opts.idSessaoPedida ?? null;
    let pedido: SessaoTela | null = null;
    let idConversa: number | null = null;
    if (idPedido != null) {
      pedido = await this.pedidoDoPorteiro(idCondominio, idPedido);
      if (pedido.status === 'ativa' && pedido.operador_id !== operador.id) throw new ConflictException('outra operadora está neste pedido');
      idConversa = pedido.id_conversa;
    } else if (opts.idConversa != null) {
      const c = await this.conversas?.porId(opts.idConversa);
      if (!c || c.id_condominio !== idCondominio) throw new NotFoundException('conversa não encontrada');
      idConversa = opts.idConversa;
    }
    if (!chaves.pc) throw proibidoTela(CODIGO_PC_NAO_LIBERADA, TEXTO_PC_NAO_LIBERADA);
    if (!pedido && !chaves.acesso) throw proibidoTela(CODIGO_ACESSO_DIRETO_DESLIGADO, MOTIVO_CHAVE_DESLIGADA);
    const alvoSocket = alvoSocketPc(alvo.maquina, sessaoWin);
    const alvoNome = nomeAlvoPc({ ...alvo, sessao: sessaoWin });
    const r = await comLock(
      this.prisma,
      `suporte-tela:${idCondominio}:${alvoSocket}`,
      async () => {
        // Relidas dentro do lock, logo antes de criar: a operadora ou o síndico podem ter desligado no caminho.
        const agoraChaves = await this.chavesTela(idCondominio);
        if (!agoraChaves) throw new NotFoundException('condomínio não encontrado');
        if (!agoraChaves.pc) throw proibidoTela(CODIGO_PC_NAO_LIBERADA, TEXTO_PC_NAO_LIBERADA);
        const aberta = await this.prisma.suporte_Telas.findFirst({
          where: { id_condominio: idCondominio, forma: 'pc', alvo_socket: alvoSocket, status: { in: ABERTAS } },
        });
        if (aberta) {
          if (aberta.operador_id !== operador.id) throw new ConflictException('outra operadora já está vendo este computador');
          return { sessao: paraSessao(aberta), nova: false };
        }
        if (pedido) await this.pedidoDoPorteiro(idCondominio, pedido.id);
        else if (!agoraChaves.acesso) throw proibidoTela(CODIGO_ACESSO_DIRETO_DESLIGADO, MOTIVO_CHAVE_DESLIGADA);
        const agora = new Date();
        const l = await this.prisma.suporte_Telas.create({
          data: {
            id_condominio: idCondominio,
            forma: 'pc',
            origem: pedido ? 'porteiro' : 'prestare',
            id_conversa: idConversa,
            alvo_tipo: 'pc',
            alvo_id: sessaoWin,
            alvo_nome: alvoNome,
            alvo_socket: alvoSocket,
            operador_id: operador.id,
            operador_nome: String(operador.nome).slice(0, MAX_NOME),
            status: 'ativa',
            controle: 0,
            criada_em: agora,
            inicio: agora,
            teto_em: new Date(agora.getTime() + TETO_MS),
          },
        });
        return { sessao: paraSessao(l), nova: true };
      },
      { esperaSegundos: 5 },
    );
    if (!r.obtido) throw new ConflictException('outra ação de tela está em andamento neste computador; tente de novo');
    const { sessao, nova } = r.valor;
    await this.guardarSinal(sessao.id);
    if (!nova) {
      // A operadora reabriu e o ajudante nunca conectou (o início pode ter se perdido no caminho até o agente):
      // entrega de novo no próximo poll, com token novo, em vez de esperar o tick de 90 s encerrar.
      const desde = new Date(sessao.inicio ?? (sessao as any).criada_em ?? 0).getTime();
      const subindo = Number.isFinite(desde) && Date.now() - desde < REENTREGA_PC_MIN_MS;
      if (!subindo && (await this.ajudanteNuncaConectou(sessao.id))) await this.porNaFilaDoPoll(idCondominio, sessao.id);
      return sessao;
    }
    await this.porNaFilaDoPoll(idCondominio, sessao.id);
    this.emitir(sessao);
    await this.auditar(sessao, autorOperadora(operador), `Suporte da Prestare (${operador.nome}) entrou na tela inteira do computador ${sessao.alvo_nome}`, {
      evento: 'ativa',
      origem: sessao.origem,
      maquina: String(alvo.maquina ?? '').slice(0, 64),
      usuario_windows: String(alvo.usuario ?? '').slice(0, 64),
      sessao_windows: sessaoWin,
      ...(pedido ? { pedido: pedido.id } : {}),
    });
    await this.avisarChat(sessao, TEXTO_PC_COMECOU);
    if (pedido?.status === 'pedida') {
      // O pedido do console foi atendido pela tela inteira: fecha sem o "Sessão de tela encerrada" no chat.
      await this.encerrar(pedido.id, 'operadora', MOTIVO_PC_ATENDIDO, operador, undefined, { semChat: true }).catch((e: any) =>
        this.logger.warn(`Encerrar o pedido ${pedido!.id} atendido pelo PC: ${e?.message ?? e}`),
      );
    }
    return sessao;
  }

  /** Pedido de console do porteiro, aberto, deste condomínio; senão 404. */
  private async pedidoDoPorteiro(idCondominio: number, id: number): Promise<SessaoTela> {
    const p = Number.isInteger(id) && id > 0 ? await this.porId(id) : null;
    if (!p || p.id_condominio !== idCondominio || p.forma !== 'console' || p.origem !== 'porteiro' || !ABERTAS.includes(p.status)) {
      throw new NotFoundException('pedido do porteiro não encontrado');
    }
    return p;
  }

  /** Põe o sid na lista que o poll do agente consome (TTL 2 min). Falha só loga: o tick encerra em 90 s. */
  private async porNaFilaDoPoll(idCondominio: number, sid: number): Promise<void> {
    const chave = chavePcPendente(idCondominio);
    try {
      const r = await comLock(
        this.prisma,
        chave,
        async () => {
          const atual = (await this.estado.obter<number[]>(chave))?.valor;
          const lista = Array.isArray(atual) ? atual.filter((n) => Number.isInteger(n) && n !== sid) : [];
          lista.push(sid);
          await this.estado.definir(chave, lista.slice(-20), PC_PENDENTE_TTL_MS);
        },
        { esperaSegundos: 5 },
      );
      if (!r.obtido) this.logger.warn(`Início da tela do PC ${sid}: fila do poll ocupada`);
    } catch (e: any) {
      this.logger.warn(`Início da tela do PC ${sid} na fila do poll: ${e?.message ?? e}`);
    }
  }

  /**
   * O poll estourou o teto depois de consumir o início: devolve o sid à fila para o próximo poll (o token
   * novo, gerado na próxima entrega, substitui o que não chegou ao agente). Nunca lança.
   */
  async reenfileirarInicioPc(idCondominio: number, sid: number): Promise<void> {
    await this.porNaFilaDoPoll(idCondominio, sid);
  }

  /**
   * Poll do agente: consome (uma vez, sob lock) os inícios pendentes do condomínio e devolve cada um com um
   * token novo. Só o hash do token fica guardado, até o teto da sessão + 5 min. Nunca lança: erro → [].
   */
  async pegarIniciosPc(idCondominio: number): Promise<InicioPc[]> {
    const chave = chavePcPendente(idCondominio);
    try {
      // Leitura barata antes do lock: o poll roda a cada ~2 s e quase sempre não há nada.
      const previa = (await this.estado.obter<number[]>(chave))?.valor;
      if (!Array.isArray(previa) || previa.length === 0) return [];
      if ((await this.pcLiberada(idCondominio)) !== true) return [];
      const r = await comLock(this.prisma, chave, async () => {
        const e = (await this.estado.obter<number[]>(chave))?.valor;
        await this.estado.remover(chave);
        return Array.isArray(e) ? e : [];
      });
      if (!r.obtido) return [];
      const sids = [...new Set(r.valor.filter((n) => Number.isInteger(n) && n > 0))];
      const out: InicioPc[] = [];
      for (const sid of sids) {
        const s = await this.porId(sid);
        if (!s || s.status !== 'ativa' || s.forma !== 'pc' || s.id_condominio !== idCondominio) continue;
        const token = gerarTokenPc();
        await this.gravarTokenPc(s, hashTokenPc(token));
        out.push({ sid, sessao: Number(s.alvo_id) || 0, operadora: s.operador_nome ?? 'Prestare', controle: s.controle, token });
      }
      return out;
    } catch (e: any) {
      this.logger.warn(`Inícios da tela do PC (condomínio ${idCondominio}): ${e?.message ?? e}`);
      return [];
    }
  }

  /** Handshake do ajudante: token → sessão de PC ativa. Qualquer outra coisa → null. Nunca lança. */
  async conectarAjudante(token: string): Promise<{ sid: number; idCondominio: number } | null> {
    if (!tokenPcBemFormado(token)) return null;
    try {
      const e = (await this.estado.obter<{ sid: number; idCondominio: number }>(chavePcToken(hashTokenPc(token))))?.valor;
      if (!e || !Number.isInteger(e.sid)) return null;
      const s = await this.porId(e.sid);
      if (!s || s.status !== 'ativa' || s.forma !== 'pc' || s.id_condominio !== e.idCondominio) return null;
      return { sid: s.id, idCondominio: s.id_condominio };
    } catch (err: any) {
      this.logger.warn(`Conferir o token do ajudante: ${err?.message ?? err}`);
      return null;
    }
  }

  /**
   * Marcador do ajudante no socket (`pc-conectou`): existe = conectou alguma vez (o tick não encerra por "não
   * respondeu"). A desconexão de um socket velho não apaga a marca de um socket novo. Nunca lança.
   */
  async marcarAjudante(sid: number, conectado: boolean, extra: { socket?: string | null; bloqueada?: boolean } = {}): Promise<void> {
    try {
      const s = await this.porId(sid);
      if (!s || s.status !== 'ativa' || s.forma !== 'pc') return;
      const chave = chavePcConectou(sid);
      const atual = (await this.estado.obter<MarcaAjudante>(chave))?.valor ?? null;
      const socket = extra.socket ?? null;
      if (!conectado && atual?.conectado && socket && atual.socket && atual.socket !== socket) return;
      const mesmoSocket = !!atual && atual.socket === (socket ?? atual.socket);
      const marca: MarcaAjudante = {
        conectado: conectado === true,
        socket: socket ?? atual?.socket ?? null,
        em: Date.now(),
      };
      const bloqueada = extra.bloqueada ?? (mesmoSocket ? atual?.bloqueada : undefined);
      if (bloqueada !== undefined) marca.bloqueada = bloqueada === true;
      await this.estado.definir(chave, marca, this.ttlTokenPc(s));
    } catch (e: any) {
      this.logger.warn(`Marcador do ajudante da sessão ${sid}: ${e?.message ?? e}`);
    }
  }

  /** Sem marcador nenhum (nunca conectou). Leitura que falhou não conta: na dúvida, não reentrega. */
  private async ajudanteNuncaConectou(sid: number): Promise<boolean> {
    try {
      return !(await this.estado.obter<MarcaAjudante>(chavePcConectou(sid)))?.valor;
    } catch {
      return false;
    }
  }

  /** O que o marcador diz do ajudante (null = nunca conectou ou leitura falhou). */
  async estadoAjudante(sid: number): Promise<MarcaAjudante | null> {
    try {
      return (await this.estado.obter<MarcaAjudante>(chavePcConectou(sid)))?.valor ?? null;
    } catch {
      return null;
    }
  }

  /** O porteiro clicou Encerrar na faixa do PC (ou o processo da faixa morreu). */
  async encerrarPeloPc(sid: number): Promise<SessaoTela> {
    const s = await this.sessaoOu404(sid);
    if (s.forma !== 'pc') throw new NotFoundException('sessão de tela não encontrada');
    return this.encerrar(sid, 'porteiro', MOTIVO_PC_ENCERROU);
  }

  /**
   * Interruptor "Tela inteira do computador" (só a operadora da Prestare, no CRM). Audita só quando muda.
   * Desligado, encerra na hora as sessões de PC abertas do condomínio, de qualquer origem.
   */
  async definirPcLiberada(idCondominio: number, ligado: boolean, operador: Operadora): Promise<{ pc_liberada: boolean }> {
    const antes = await this.pcLiberada(idCondominio);
    if (antes === null) throw new NotFoundException('condomínio não encontrado');
    const quer = ligado === true;
    if (antes !== quer) {
      const r = await this.prisma.condominios.updateMany({ where: { id: idCondominio }, data: { tela_pc_liberada: quer ? 1 : 0 } });
      if (Number(r?.count ?? 0) !== 1) throw new NotFoundException('condomínio não encontrado');
      await this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: operador.nome,
          ...this.autorIds(autorOperadora(operador)),
          acao: 'SUPORTE_REMOTO',
          modulo: 'suporte-tela',
          descricao: `Suporte da Prestare (${operador.nome}) ${quer ? 'liberou' : 'bloqueou'} a tela inteira do computador neste condomínio`,
          detalhes: { evento: 'pc_liberada', pc_liberada: quer },
        })
        .catch((e: any) => this.logger.warn(`Auditoria da liberação da tela do PC: ${e?.message ?? e}`));
    }
    if (!quer) {
      const abertas = await this.prisma.suporte_Telas.findMany({
        where: { id_condominio: idCondominio, forma: 'pc', status: { in: ABERTAS } },
      });
      for (const s of abertas) {
        await this.encerrar(s.id, 'servidor', MOTIVO_PC_BLOQUEADA).catch((e: any) =>
          this.logger.warn(`Encerrar sessão de PC ${s.id} (tela inteira bloqueada): ${e?.message ?? e}`),
        );
      }
    }
    return { pc_liberada: quer };
  }

  /** Validade do token e do marcador: até o teto da sessão + 5 min. */
  private ttlTokenPc(s: SessaoTela): number {
    const teto = s.teto_em ? new Date(s.teto_em).getTime() : Date.now() + TETO_MS;
    return Math.max(60_000, teto - Date.now() + PC_TOKEN_FOLGA_MS);
  }

  /** Grava o hash do token novo (e apaga o anterior da mesma sessão). */
  private async gravarTokenPc(s: SessaoTela, hash: string): Promise<void> {
    const ttl = this.ttlTokenPc(s);
    const velho = (await this.estado.obter<string>(chavePcSidToken(s.id)))?.valor;
    if (typeof velho === 'string' && velho !== hash) await this.estado.remover(chavePcToken(velho));
    await this.estado.definir(chavePcToken(hash), { sid: s.id, idCondominio: s.id_condominio }, ttl);
    await this.estado.definir(chavePcSidToken(s.id), hash, ttl);
  }

  /** "Continuar": o token e o marcador acompanham o teto novo. */
  private async renovarTokenPc(s: SessaoTela): Promise<void> {
    try {
      const ttl = this.ttlTokenPc(s);
      const hash = (await this.estado.obter<string>(chavePcSidToken(s.id)))?.valor;
      if (typeof hash === 'string') {
        const e = (await this.estado.obter<{ sid: number; idCondominio: number }>(chavePcToken(hash)))?.valor;
        if (e) await this.estado.definir(chavePcToken(hash), e, ttl);
        await this.estado.definir(chavePcSidToken(s.id), hash, ttl);
      }
      const marca = (await this.estado.obter<MarcaAjudante>(chavePcConectou(s.id)))?.valor;
      if (marca) await this.estado.definir(chavePcConectou(s.id), marca, ttl);
    } catch (e: any) {
      this.logger.warn(`Renovar o token da sessão de PC ${s.id}: ${e?.message ?? e}`);
    }
  }

  /** Encerrada: o token deixa de valer na hora. */
  private async limparPc(sid: number): Promise<void> {
    try {
      const hash = (await this.estado.obter<string>(chavePcSidToken(sid)))?.valor;
      if (typeof hash === 'string') await this.estado.remover(chavePcToken(hash));
      await this.estado.remover(chavePcSidToken(sid));
      await this.estado.remover(chavePcConectou(sid));
    } catch (e: any) {
      this.logger.warn(`Apagar o token da sessão de PC ${sid}: ${e?.message ?? e}`);
    }
  }

  // ---------------------------------------------------------------- visor

  /** A operadora abre o visor: 'pedida' → 'ativa'. A mesma operadora pode reabrir (F5); outra → 409. */
  async abrirVisor(id: number, operador: Operadora): Promise<SessaoTela> {
    const s = await this.sessaoOu404(id);
    if (s.status === 'encerrada') throw new ConflictException('sessão encerrada');
    if (s.status === 'ativa') {
      if (s.operador_id !== operador.id) throw new ConflictException('outra operadora já está nesta sessão');
      await this.guardarSinal(id);
      return s;
    }
    const agora = new Date();
    const r = await this.prisma.suporte_Telas.updateMany({
      where: { id, status: 'pedida' },
      data: {
        status: 'ativa',
        operador_id: operador.id,
        operador_nome: String(operador.nome).slice(0, MAX_NOME),
        inicio: agora,
        teto_em: new Date(agora.getTime() + TETO_MS),
      },
    });
    if (Number(r?.count ?? 0) !== 1) {
      // Outra operadora (ou o encerrar) passou na frente: relê e decide pelo estado novo.
      const atual = await this.sessaoOu404(id);
      if (atual.status === 'ativa' && atual.operador_id === operador.id) return atual;
      throw new ConflictException(atual.status === 'encerrada' ? 'sessão encerrada' : 'outra operadora já está nesta sessão');
    }
    const ativa = await this.sessaoOu404(id);
    await this.guardarSinal(id);
    this.emitir(ativa);
    await this.auditar(ativa, autorOperadora(operador), `Suporte da Prestare (${operador.nome}) começou a ver a tela do console`, { evento: 'ativa', origem: ativa.origem });
    await this.avisarChat(ativa, TEXTO_COMECOU);
    return ativa;
  }

  /**
   * Encerra (idempotente): a primeira chamada grava o fim, emite, audita e avisa o chat; as seguintes só
   * devolvem a sessão como está.
   */
  async encerrar(
    id: number,
    por: EncerradaPor,
    motivo: string,
    quem?: QuemConsole | Operadora,
    /** Só encerra se a operadora da sessão ainda for esta (null = sem operadora). Ausente = qualquer. */
    seOperador?: number | null,
    /** semChat: não grava "Sessão de tela encerrada" na conversa (o pedido atendido pela tela inteira). */
    opcoes: { semChat?: boolean } = {},
  ): Promise<SessaoTela> {
    const antes = await this.sessaoOu404(id);
    if (antes.status === 'encerrada') return antes;
    const motivoFim = String(motivo ?? '').trim().slice(0, MAX_MOTIVO) || 'encerrada';
    const r = await this.prisma.suporte_Telas.updateMany({
      where: { id, status: { in: ABERTAS }, ...(seOperador !== undefined ? { operador_id: seOperador } : {}) },
      data: { status: 'encerrada', fim: new Date(), encerrada_por: por, motivo_fim: motivoFim },
    });
    const depois = await this.sessaoOu404(id);
    if (Number(r?.count ?? 0) !== 1) return depois;
    await this.removerSinal(id);
    if (depois.forma === 'pc') await this.limparPc(id);
    this.emitir(depois, motivoFim);
    const autor = !quem ? AUTOR_SERVIDOR : 'tipo' in quem ? autorConsole(quem) : autorOperadora(quem);
    const quemTexto = por === 'porteiro' ? 'pela portaria' : por === 'operadora' ? 'pelo suporte da Prestare' : 'pelo sistema';
    await this.auditar(depois, por === 'servidor' ? AUTOR_SERVIDOR : autor, `Sessão de tela encerrada ${quemTexto} (${motivoFim})`, {
      evento: 'encerrada',
      por,
      motivo: motivoFim,
      controle: antes.controle,
    });
    if (!opcoes.semChat) await this.avisarChat(depois, TEXTO_ENCERRADA);
    return depois;
  }

  /**
   * Encerrar pelo CRM: só a operadora dona da sessão. A pedida ainda sem operadora qualquer uma encerra.
   * O update é condicional à operadora vista, então quem abriu o visor no meio do caminho não perde a sessão.
   */
  async encerrarPelaOperadora(id: number, operador: Operadora): Promise<SessaoTela> {
    const s = await this.sessaoOu404(id);
    if (s.status === 'encerrada') return s;
    if (s.operador_id != null && s.operador_id !== operador.id) throw new ConflictException('outra operadora está nesta sessão');
    const depois = await this.encerrar(id, 'operadora', MOTIVO_OPERADORA, operador, s.operador_id);
    if (depois.status !== 'encerrada') throw new ConflictException('outra operadora está nesta sessão');
    return depois;
  }

  /**
   * O console reconectou (F5 ou queda da rede) com outro socket: a sessão aberta passa para o socket novo.
   * Condicional ao socket antigo; devolve null se não conferiu ou se a sessão já não está aberta.
   */
  async trocarSocket(id: number, antigo: string, novo: string): Promise<SessaoTela | null> {
    const r = await this.prisma.suporte_Telas.updateMany({
      where: { id, alvo_socket: antigo, status: { in: ABERTAS } },
      data: { alvo_socket: novo },
    });
    if (Number(r?.count ?? 0) !== 1) return null;
    return this.porId(id);
  }

  /** Sinal do visor da operadora (a cada 30 s enquanto aberto e visível). Guardado entre instâncias. */
  async sinal(id: number, operador: Operadora): Promise<{ ok: true; teto_em: Date | null }> {
    const s = await this.ativaDaOperadora(id, operador);
    await this.guardarSinal(id);
    return { ok: true, teto_em: s.teto_em };
  }

  /** Liga ou desliga o controle (clicar e digitar). Repetir o mesmo valor não emite nem audita. */
  async ligarControle(id: number, operador: Operadora, ligado: boolean): Promise<SessaoTela> {
    const s = await this.ativaDaOperadora(id, operador);
    const quer = ligado === true;
    if (s.controle === quer) return s;
    const r = await this.prisma.suporte_Telas.updateMany({
      where: { id, status: 'ativa', operador_id: operador.id },
      data: { controle: quer ? 1 : 0 },
    });
    if (Number(r?.count ?? 0) !== 1) throw new ConflictException('sessão não está mais ativa');
    const depois = await this.sessaoOu404(id);
    this.emitir(depois);
    await this.auditar(depois, autorOperadora(operador), `Suporte da Prestare (${operador.nome}) ${quer ? 'ligou' : 'desligou'} o controle da tela`, {
      evento: 'controle',
      ligado: quer,
    });
    return depois;
  }

  /** "Continuar": renova o teto de 60 min a partir de agora. */
  async continuar(id: number, operador: Operadora): Promise<SessaoTela> {
    await this.ativaDaOperadora(id, operador);
    const teto = new Date(Date.now() + TETO_MS);
    const r = await this.prisma.suporte_Telas.updateMany({ where: { id, status: 'ativa', operador_id: operador.id }, data: { teto_em: teto } });
    if (Number(r?.count ?? 0) !== 1) throw new ConflictException('sessão não está mais ativa');
    const depois = await this.sessaoOu404(id);
    await this.guardarSinal(id);
    if (depois.forma === 'pc') await this.renovarTokenPc(depois);
    await this.auditar(depois, autorOperadora(operador), `Suporte da Prestare (${operador.nome}) renovou a sessão de tela por mais 60 min`, { evento: 'continuar' });
    return depois;
  }

  /**
   * Chave do síndico ("Permitir que a Prestare acesse a tela sem pedir"). Desligada, encerra na hora as
   * sessões abertas em que a Prestare entrou direto (as pedidas pelo porteiro continuam).
   */
  async definirAcessoDireto(idCondominio: number, ligado: boolean, quem: QuemConsole): Promise<{ acesso_direto: boolean }> {
    const antes = await this.acessoDireto(idCondominio);
    if (antes === null) throw new NotFoundException('condomínio não encontrado');
    const quer = ligado === true;
    if (antes !== quer) {
      const r = await this.prisma.condominios.updateMany({ where: { id: idCondominio }, data: { tela_acesso_direto: quer ? 1 : 0 } });
      if (Number(r?.count ?? 0) !== 1) throw new NotFoundException('condomínio não encontrado');
      await this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: quem.nome,
          ...this.autorIds(autorConsole(quem)),
          acao: 'SUPORTE_REMOTO',
          modulo: 'suporte-tela',
          descricao: quer
            ? 'Síndico ligou o acesso direto da Prestare à tela do console'
            : 'Síndico desligou o acesso direto da Prestare à tela do console',
          detalhes: { evento: 'chave', acesso_direto: quer },
        })
        .catch(() => undefined);
    }
    if (!quer) {
      const diretas = await this.prisma.suporte_Telas.findMany({
        where: { id_condominio: idCondominio, origem: 'prestare', status: { in: ABERTAS } },
      });
      for (const s of diretas) {
        await this.encerrar(s.id, 'servidor', MOTIVO_CHAVE_DESLIGADA).catch((e: any) =>
          this.logger.warn(`Encerrar sessão de tela ${s.id} (chave desligada): ${e?.message ?? e}`),
        );
      }
    }
    return { acesso_direto: quer };
  }

  /**
   * A cada 30 s (uma instância por vez, via executarComLock): expira o pedido sem resposta (15 min), a
   * sessão ativa sem sinal do visor (10 min) e a ativa acima do teto.
   */
  async tick(): Promise<void> {
    const agora = Date.now();
    const abertas = await this.prisma.suporte_Telas.findMany({ where: { status: { in: ABERTAS } } });
    for (const l of abertas) {
      const s = paraSessao(l);
      let motivo: string | null = null;
      if (s.status === 'pedida') {
        if (agora - new Date(s.criada_em).getTime() > PEDIDO_EXPIRA_MS) motivo = MOTIVO_PEDIDO_EXPIROU;
      } else if (s.teto_em && agora > new Date(s.teto_em).getTime()) {
        motivo = MOTIVO_TETO;
      } else {
        if (s.forma === 'pc') motivo = await this.motivoDoAjudante(s, agora);
        if (!motivo) {
          const ultimo = (await this.estado.obter<number>(this.chaveSinal(s.id)))?.valor;
          const base = typeof ultimo === 'number' ? ultimo : new Date(s.inicio ?? s.criada_em).getTime();
          if (agora - base > SEM_SINAL_MS) motivo = MOTIVO_SEM_SINAL;
        }
      }
      if (!motivo) continue;
      await this.encerrar(s.id, 'servidor', motivo).catch((e: any) => this.logger.warn(`Expirar sessão de tela ${s.id}: ${e?.message ?? e}`));
    }
  }

  /**
   * Sessão de PC no tick: o ajudante nunca entrou no socket em 90 s (agente fora, sem ajudante na sessão, token
   * não entregue) ou está marcado como desconectado há mais de 90 s (a réplica que cuidava da graça morreu).
   */
  private async motivoDoAjudante(s: SessaoTela, agora: number): Promise<string | null> {
    const marca = (await this.estado.obter<MarcaAjudante>(chavePcConectou(s.id)))?.valor ?? null;
    if (!marca) return agora - new Date(s.inicio ?? s.criada_em).getTime() > PC_NUNCA_CONECTOU_MS ? MOTIVO_PC_NAO_RESPONDEU : null;
    if (!marca.conectado && typeof marca.em === 'number' && agora - marca.em > PC_DESCONECTADO_MS) return MOTIVO_PC_CAIU;
    return null;
  }

  // ---------------------------------------------------------------- apoio

  private async consoleDo(idCondominio: number, socketId: string): Promise<ConsoleAberto | null> {
    if (!socketId) return null;
    const lista = await this.presenca.listar(idCondominio);
    return lista.find((c) => c.socketId === socketId) ?? null;
  }

  private async sessaoOu404(id: number): Promise<SessaoTela> {
    const s = await this.porId(id);
    if (!s) throw new NotFoundException('sessão de tela não encontrada');
    return s;
  }

  private async ativaDaOperadora(id: number, operador: Operadora): Promise<SessaoTela> {
    const s = await this.sessaoOu404(id);
    if (s.status !== 'ativa') throw new ConflictException(s.status === 'encerrada' ? 'sessão encerrada' : 'abra o visor antes');
    if (s.operador_id !== operador.id) throw new ConflictException('outra operadora está nesta sessão');
    return s;
  }

  /** Uma sessão aberta por console: a criação passa por um lock por (condomínio, socket). */
  private async travadoNoConsole<T>(idCondominio: number, socketId: string, fn: () => Promise<T>): Promise<T> {
    const r = await comLock(this.prisma, `suporte-tela:${idCondominio}:${socketId}`, fn, { esperaSegundos: 5 });
    if (!r.obtido) throw new ConflictException('outra ação de tela está em andamento neste console; tente de novo');
    return r.valor;
  }

  private chaveSinal(id: number): string {
    return `suporte-tela:sinal:${id}`;
  }

  private async guardarSinal(id: number): Promise<void> {
    await this.estado.definir(this.chaveSinal(id), Date.now(), SINAL_TTL_MS).catch((e: any) =>
      this.logger.warn(`Sinal da sessão de tela ${id}: ${e?.message ?? e}`),
    );
  }

  private async removerSinal(id: number): Promise<void> {
    await this.estado.remover(this.chaveSinal(id)).catch(() => undefined);
  }

  /** Avisa o gateway; nunca lança (o REST é a fonte). */
  private emitir(s: SessaoTela, motivo?: string): void {
    try {
      const t: TransicaoTela = {
        sid: s.id,
        idCondominio: s.id_condominio,
        alvoSocketId: s.alvo_socket,
        status: s.status,
        controle: s.controle,
        operadora: s.operador_nome,
        forma: s.forma === 'pc' ? 'pc' : 'console',
      };
      if (motivo) t.motivo = motivo;
      this.transicoes.next(t);
    } catch (e: any) {
      this.logger.warn(`Transição da sessão de tela ${s.id}: ${e?.message ?? e}`);
    }
  }

  private autorIds(a: Autor): { autor_id: number | null; autor_tipo: AuditoriaAutorTipo } {
    return { autor_id: a.autor_id, autor_tipo: a.autor_tipo };
  }

  private async auditar(s: SessaoTela, autor: Autor, descricao: string, detalhes: Record<string, unknown>): Promise<void> {
    await this.auditoria
      .registrar({
        id_condominio: s.id_condominio,
        usuario_nome: autor.nome,
        ...this.autorIds(autor),
        acao: 'SUPORTE_REMOTO',
        modulo: 'suporte-tela',
        entidade_id: s.id,
        descricao,
        detalhes: {
          sessao: s.id,
          forma: s.forma,
          origem: s.origem,
          alvo: s.alvo_nome,
          operadora: s.operador_nome,
          ...detalhes,
        },
      })
      .catch((e: any) => this.logger.warn(`Auditoria da sessão de tela ${s.id}: ${e?.message ?? e}`));
  }

  /** Mensagem de sistema na conversa ligada à sessão (quando há). Best-effort. */
  private async avisarChat(s: SessaoTela, texto: string): Promise<void> {
    if (!s.id_conversa || !this.conversas) return;
    try {
      await this.conversas.gravarSistema(s.id_conversa, texto);
      const c = await this.conversas.porId(s.id_conversa);
      if (c) this.conversas.avisarConsole(c);
    } catch (e: any) {
      this.logger.warn(`Mensagem de sistema da sessão de tela ${s.id}: ${e?.message ?? e}`);
    }
  }
}
