import {
  ConflictException,
  ForbiddenException,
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

/**
 * Sessões de tela do suporte remoto (forma A: console web).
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
      if (!acesso) throw new ForbiddenException(MOTIVO_CHAVE_DESLIGADA);
      // Relida dentro do lock, logo antes de criar: o síndico pode ter desligado a chave no meio do caminho.
      if (!(await this.acessoDireto(idCondominio))) throw new ForbiddenException(MOTIVO_CHAVE_DESLIGADA);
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
    this.emitir(depois, motivoFim);
    const autor = !quem ? AUTOR_SERVIDOR : 'tipo' in quem ? autorConsole(quem) : autorOperadora(quem);
    const quemTexto = por === 'porteiro' ? 'pela portaria' : por === 'operadora' ? 'pelo suporte da Prestare' : 'pelo sistema';
    await this.auditar(depois, por === 'servidor' ? AUTOR_SERVIDOR : autor, `Sessão de tela encerrada ${quemTexto} (${motivoFim})`, {
      evento: 'encerrada',
      por,
      motivo: motivoFim,
      controle: antes.controle,
    });
    await this.avisarChat(depois, TEXTO_ENCERRADA);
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
        const ultimo = (await this.estado.obter<number>(this.chaveSinal(s.id)))?.valor;
        const base = typeof ultimo === 'number' ? ultimo : new Date(s.inicio ?? s.criada_em).getTime();
        if (agora - base > SEM_SINAL_MS) motivo = MOTIVO_SEM_SINAL;
      }
      if (!motivo) continue;
      await this.encerrar(s.id, 'servidor', motivo).catch((e: any) => this.logger.warn(`Expirar sessão de tela ${s.id}: ${e?.message ?? e}`));
    }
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
