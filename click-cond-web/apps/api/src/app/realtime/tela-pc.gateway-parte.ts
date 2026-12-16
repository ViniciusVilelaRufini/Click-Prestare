import { Logger } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import type { RegistrarAuditoriaDto } from '../auditoria/auditoria.service';
// Só tipos: o serviço importa o SuporteConversasService, que importa o gateway (ciclo de import).
import type { SessaoTela, SuporteTelaService, TransicaoTela } from '../suporte-tela/suporte-tela.service';
import { BOTOES_PC, MODS_PC, MOTIVO_PC_CAIU, TECLAS_PC, TIPOS_COMANDO_PC, TipoComandoPc } from '../suporte-tela/tela-pc';
import {
  AuditoriaTela,
  EstadoAjudantePc,
  EstadoTela,
  GRACA_CONSOLE_MS,
  OperadoraDoSocket,
  PcNaTela,
  comTeto,
  estadoDe,
  rotuloValido,
  salaTela,
  sidValido,
} from './tela.gateway-parte';

/**
 * A parte do RealtimeGateway que cuida da tela inteira do computador (suporte remoto, forma B):
 *
 *  - o ajudante do PC entra no socket com `auth.tela_pc` (token curto da sessão, só o hash no servidor), sem
 *    JWT e sem sala de condomínio: só na sala `tela-pc:<sid>` (uma conexão viva por vez);
 *  - quadros (JPEG do retângulo que mudou), cursor e estado de bloqueio vão do ajudante para a operadora
 *    (sala `tela:<sid>`), só de sessão `pc` ativa e dentro dos limites;
 *  - comandos de mouse e teclado vão da operadora dona da sessão para o ajudante, auditados (texto só pelo
 *    tamanho; clique sempre com a janela, ou "janela não identificada"). A auditoria é a garantia (LGPD): se o
 *    registro falhar, o comando auditado NÃO vai e a operadora recebe "auditoria indisponível";
 *  - 30 s de graça quando o ajudante cai.
 *
 * Nada da tela é guardado: a API só repassa.
 */

export const PREFIXO_TELA_PC = 'tela-pc:';
export const salaTelaPc = (sid: number) => `${PREFIXO_TELA_PC}${sid}`;

export const MAX_QUADRO_BYTES = 1024 * 1024;
export const MAX_LADO_QUADRO = 1280;
export const QUADROS_POR_SEGUNDO = 8;
export const COMANDOS_POR_SEGUNDO = 40;
export const CURSORES_POR_SEGUNDO = 10;
export const MAX_TEXTO_PC = 200;
export const MAX_DELTA_PC = 20;
/** O marcador do ajudante é renovado pelos quadros, no máximo uma escrita a cada 10 s por sessão. */
export const MARCA_A_CADA_MS = 10_000;
/** Rolar é auditado no máximo uma vez a cada 10 s por sessão. */
export const ROLAR_AUDITA_A_CADA_MS = 10_000;
export const SEM_JANELA = 'janela não identificada';
export const ERRO_AUDITORIA = 'auditoria indisponível: comando não enviado';

const CACHE_SESSAO_MS = 2_000;
const TETO_ADAPTADOR_MS = 2_000;

export type ServicoTelaPc = Pick<
  SuporteTelaService,
  'porId' | 'conectarAjudante' | 'marcarAjudante' | 'estadoAjudante' | 'encerrar' | 'encerrarPeloPc'
>;

/** O ajudante do PC, tirado do token no handshake (client.data.pc). */
export interface AjudanteDoSocket {
  sid: number;
  idCondominio: number;
}

type Resposta = { ok: boolean; erro?: string };
const NAO: Resposta = { ok: false };
const recusa = (erro: string): Resposta => ({ ok: false, erro });

/** Contador por janela de 1 s. */
class Janela {
  private readonly contas = new Map<string, { inicio: number; n: number }>();
  /** true = ainda cabe (e conta). */
  cabe(chave: string, limite: number): boolean {
    const agora = Date.now();
    const c = this.contas.get(chave);
    if (!c || agora - c.inicio >= 1_000) {
      if (this.contas.size > 2_000) this.contas.clear();
      this.contas.set(chave, { inicio: agora, n: 1 });
      return true;
    }
    c.n++;
    return c.n <= limite;
  }
  esquecer(chave: string): void {
    this.contas.delete(chave);
  }
}

function inteiroNaoNegativo(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** Coordenada normalizada de 0 a 1. */
function fracao(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function tamanhoDoBuffer(b: unknown): number | null {
  if (Buffer.isBuffer(b)) return b.length;
  if (b instanceof ArrayBuffer) return b.byteLength;
  if (ArrayBuffer.isView(b)) return b.byteLength;
  return null;
}

/** Meta do quadro: inteiros ≥ 0, lados até 1280, retângulo dentro da imagem. null = inválida. */
function metaValida(m: any, sid: number): Record<string, unknown> | null {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (m.sid !== sid) return null;
  const campos = ['seq', 'x', 'y', 'w', 'h', 'larg', 'alt'] as const;
  if (!campos.every((c) => inteiroNaoNegativo(m[c]))) return null;
  if (m.larg < 1 || m.alt < 1 || m.larg > MAX_LADO_QUADRO || m.alt > MAX_LADO_QUADRO) return null;
  if (m.w < 1 || m.h < 1 || m.x + m.w > m.larg || m.y + m.h > m.alt) return null;
  if (typeof m.completo !== 'boolean') return null;
  return { sid, seq: m.seq, x: m.x, y: m.y, w: m.w, h: m.h, larg: m.larg, alt: m.alt, completo: m.completo };
}

const pct = (v: number) => Math.round(v * 1000) / 10;

const NOME_MOD: Record<string, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win' };

export class TelaPcNoSocket implements PcNaTela {
  logger: Pick<Logger, 'warn' | 'log' | 'error'> = new Logger('TelaPcNoSocket');
  private servico: ServicoTelaPc | null = null;
  private auditoria: AuditoriaTela | null = null;
  /** sid → timer da graça do ajudante que caiu. */
  private readonly gracas = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly cache = new Map<number, { s: SessaoTela | null; em: number }>();
  private readonly taxaQuadros = new Janela();
  private readonly taxaComandos = new Janela();
  private readonly taxaCursor = new Janela();
  /** sid → última renovação do marcador por esta réplica. */
  private readonly marcadoEm = new Map<number, number>();
  /** sid → última auditoria de rolar. */
  private readonly rolouEm = new Map<number, number>();
  /** sid → bloqueada, como o ajudante conectado NESTA réplica disse. */
  private readonly bloqueadas = new Map<number, boolean>();

  constructor(private readonly servidor: () => Server | undefined) {}

  ligar(servico: ServicoTelaPc | null, auditoria: AuditoriaTela | null): void {
    this.auditoria = auditoria ?? this.auditoria;
    if (servico && typeof servico.conectarAjudante === 'function') this.servico = servico;
  }

  parar(): void {
    for (const t of this.gracas.values()) clearTimeout(t);
    this.gracas.clear();
  }

  // ------------------------------------------------------------ apoio

  private async sessao(sid: number, fresca = false): Promise<SessaoTela | null> {
    const servico = this.servico;
    if (!servico) return null;
    const c = this.cache.get(sid);
    if (!fresca && c && Date.now() - c.em < CACHE_SESSAO_MS) return c.s;
    let s: SessaoTela | null;
    try {
      s = await servico.porId(sid);
    } catch (err: any) {
      this.logger.warn(`Sessão de tela ${sid}: ${err?.message ?? err}`);
      return null;
    }
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(sid, { s, em: Date.now() });
    return s;
  }

  private ajudante(client: Socket): AjudanteDoSocket | null {
    return (client.data?.pc as AjudanteDoSocket | undefined) ?? null;
  }

  /** Sessão de PC ativa do ajudante deste socket (cache de 2 s). Encerrada → derruba o ajudante. */
  private async sessaoDoAjudante(client: Socket, sid: unknown): Promise<SessaoTela | null> {
    const pc = this.ajudante(client);
    if (!pc || sid !== pc.sid) return null;
    const s = await this.sessao(pc.sid);
    if (!s || s.forma !== 'pc' || s.id_condominio !== pc.idCondominio) return null;
    if (s.status !== 'ativa') {
      if (s.status === 'encerrada') client.disconnect(true);
      return null;
    }
    return s;
  }

  private locaisNaSala(sala: string): string[] {
    const ids = this.servidor()?.of('/')?.adapter?.rooms?.get(sala);
    return ids ? [...ids] : [];
  }

  private socketLocal(id: string): Socket | undefined {
    return (this.servidor() as any)?.sockets?.sockets?.get(id);
  }

  private estadoPc(s: SessaoTela, pc: EstadoAjudantePc): EstadoTela {
    return { ...estadoDe(s), pc };
  }

  // ------------------------------------------------------------ handshake

  /**
   * `auth.tela_pc`: token → sessão de PC ativa. Entra só na sala `tela-pc:<sid>` (a conexão anterior da mesma
   * sessão cai), marca o ajudante como conectado, cancela a graça e avisa a operadora. false = recusar.
   */
  async conectar(client: Socket, token: unknown, esperarAdaptador?: () => Promise<void>): Promise<boolean> {
    const servico = this.servico;
    if (!servico || typeof token !== 'string') return false;
    const r = await servico.conectarAjudante(token);
    if (!r) return false;
    await esperarAdaptador?.();
    if (client.disconnected) return true;
    const sala = salaTelaPc(r.sid);
    const srv = this.servidor();
    // Uma conexão viva por vez: a anterior (desta réplica) cai sem marcar desconexão nem abrir graça.
    for (const id of this.locaisNaSala(sala)) {
      if (id === client.id) continue;
      const velho = this.socketLocal(id);
      if (velho) {
        velho.data = { ...(velho.data ?? {}), substituido: true };
        velho.disconnect(true);
      }
    }
    // E a de outra réplica, pelo adaptador (o socket novo ainda não está na sala).
    try {
      srv?.in(sala).disconnectSockets(true);
    } catch (err: any) {
      this.logger.warn(`Derrubar o ajudante anterior da sessão ${r.sid}: ${err?.message ?? err}`);
    }
    client.data = { ...(client.data ?? {}), pc: { sid: r.sid, idCondominio: r.idCondominio } };
    client.join(sala);
    this.cancelarGraca(r.sid);
    this.bloqueadas.set(r.sid, false);
    await servico.marcarAjudante(r.sid, true, { socket: client.id, bloqueada: false });
    this.marcadoEm.set(r.sid, Date.now());
    const s = await this.sessao(r.sid, true);
    if (s && s.status === 'ativa') {
      const estado = this.estadoPc(s, 'conectado');
      srv?.to(salaTela(r.sid)).emit('tela:estado', estado);
      client.emit('tela:estado', estado);
    }
    return true;
  }

  // ------------------------------------------------------------ ajudante → operadora

  /** `tela:quadro (meta, buf)`: repassa (volatile) só de sessão de PC ativa, ≤ 1 MB e ≤ 8/s por socket. */
  async quadro(client: Socket, dados: unknown): Promise<Resposta> {
    const pc = this.ajudante(client);
    if (!pc) return NAO;
    if (!this.taxaQuadros.cabe(client.id, QUADROS_POR_SEGUNDO)) return recusa('quadros demais');
    const [metaBruta, buf] = Array.isArray(dados) ? dados : [undefined, undefined];
    const tamanho = tamanhoDoBuffer(buf);
    if (tamanho === null || tamanho < 1 || tamanho > MAX_QUADRO_BYTES) return recusa('quadro inválido');
    const meta = metaValida(metaBruta, pc.sid);
    if (!meta) return recusa('quadro inválido');
    const s = await this.sessaoDoAjudante(client, meta['sid']);
    if (!s) return NAO;
    this.servidor()?.to(salaTela(pc.sid)).volatile.emit('tela:quadro', meta, buf);
    this.renovarMarca(client, pc.sid);
    return { ok: true };
  }

  /** O marcador do ajudante acompanha os quadros (vale para a graça em outra réplica): ≤ 1 escrita a cada 10 s. */
  private renovarMarca(client: Socket, sid: number): void {
    const agora = Date.now();
    if (agora - (this.marcadoEm.get(sid) ?? 0) < MARCA_A_CADA_MS) return;
    this.marcadoEm.set(sid, agora);
    void Promise.resolve(this.servico?.marcarAjudante(sid, true, { socket: client.id })).catch(() => undefined);
  }

  /** `tela:cursor {sid, x, y, processo?, titulo?}` → operadora (volatile). */
  async cursor(client: Socket, dados: any): Promise<Resposta> {
    const pc = this.ajudante(client);
    if (!pc || !this.taxaCursor.cabe(client.id, CURSORES_POR_SEGUNDO)) return NAO;
    if (!fracao(dados?.x) || !fracao(dados?.y)) return NAO;
    if (!(await this.sessaoDoAjudante(client, dados?.sid))) return NAO;
    const c: Record<string, unknown> = { sid: pc.sid, x: dados.x, y: dados.y };
    const processo = rotuloValido(dados?.processo);
    const titulo = rotuloValido(dados?.titulo);
    if (processo) c['processo'] = processo;
    if (titulo) c['titulo'] = titulo;
    this.servidor()?.to(salaTela(pc.sid)).volatile.emit('tela:cursor', c);
    return { ok: true };
  }

  /**
   * `tela:pc-estado {sid, bloqueada}`: tela de bloqueio/UAC. Vai à operadora e fica no marcador.
   * `tela:pc-estado {sid, local:true, mouse, teclado}`: o ajudante descartou um comando porque o porteiro está
   * usando o mouse ou o teclado (a entrada local tem prioridade). Só um aviso volatile à operadora.
   */
  async pcEstado(client: Socket, dados: any): Promise<Resposta> {
    const pc = this.ajudante(client);
    if (pc && dados?.local === true) {
      if (!this.taxaCursor.cabe(client.id, CURSORES_POR_SEGUNDO)) return NAO;
      if (!(await this.sessaoDoAjudante(client, dados?.sid))) return NAO;
      this.servidor()
        ?.to(salaTela(pc.sid))
        .volatile.emit('tela:pc-estado', { sid: pc.sid, local: true, mouse: dados.mouse === true, teclado: dados.teclado === true });
      return { ok: true };
    }
    if (!pc || typeof dados?.bloqueada !== 'boolean') return NAO;
    const s = await this.sessaoDoAjudante(client, dados?.sid);
    if (!s) return NAO;
    const bloqueada = dados.bloqueada === true;
    this.bloqueadas.set(pc.sid, bloqueada);
    await this.servico?.marcarAjudante(pc.sid, true, { socket: client.id, bloqueada });
    this.marcadoEm.set(pc.sid, Date.now());
    const srv = this.servidor();
    srv?.to(salaTela(pc.sid)).emit('tela:pc-estado', { sid: pc.sid, bloqueada });
    srv?.to(salaTela(pc.sid)).emit('tela:estado', this.estadoPc(s, bloqueada ? 'bloqueada' : 'conectado'));
    return { ok: true };
  }

  /** `tela:encerrar-pc {sid}`: o porteiro clicou Encerrar na faixa (ou a faixa fechou). */
  async encerrarPc(client: Socket, dados: any): Promise<Resposta> {
    const pc = this.ajudante(client);
    const servico = this.servico;
    if (!pc || !servico || dados?.sid !== pc.sid) return NAO;
    try {
      await servico.encerrarPeloPc(pc.sid);
      return { ok: true };
    } catch (err: any) {
      this.logger.warn(`Encerrar pelo PC a sessão ${pc.sid}: ${err?.message ?? err}`);
      return NAO;
    }
  }

  // ------------------------------------------------------------ operadora → ajudante

  /**
   * `tela:comando-pc`: da operadora dona da sessão de PC ativa (relida a cada comando) para o ajudante. Fora
   * `destacar`, só com o controle ligado. ≤ 40/s por socket. Audita sem o texto digitado; `mover` não audita.
   */
  async comando(client: Socket, dados: any): Promise<Resposta> {
    const op = client.data?.crm as OperadoraDoSocket | undefined;
    if (!op) return recusa('só o CRM');
    if (!this.taxaComandos.cabe(client.id, COMANDOS_POR_SEGUNDO)) return recusa('comandos demais');
    const sid = sidValido(dados?.sid);
    const tipo = dados?.tipo as TipoComandoPc;
    if (!sid || !TIPOS_COMANDO_PC.includes(tipo)) return recusa('comando inválido');
    const limpo = this.limpar(sid, tipo, dados);
    if (!limpo) return recusa('comando inválido');
    const s = await this.sessao(sid, true);
    if (!s || s.forma !== 'pc' || s.status !== 'ativa' || s.operador_id !== op.id) return recusa('sessão não é sua ou não está ativa');
    if (tipo !== 'destacar' && !s.controle) return recusa('controle desligado');
    if (!(await this.auditarComando(s, op, tipo, limpo, dados?.rotulo))) return recusa(ERRO_AUDITORIA);
    this.servidor()?.to(salaTelaPc(sid)).emit('tela:comando-pc', limpo);
    return { ok: true };
  }

  /** Monta o comando só com os campos do tipo, validados. null = inválido. */
  private limpar(sid: number, tipo: TipoComandoPc, d: any): Record<string, unknown> | null {
    const c: Record<string, unknown> = { sid, tipo };
    const ponto = () => {
      if (!fracao(d?.x) || !fracao(d?.y)) return false;
      c['x'] = d.x;
      c['y'] = d.y;
      return true;
    };
    const mods = () => {
      if (d?.mods === undefined || d?.mods === null) return true;
      if (!Array.isArray(d.mods) || d.mods.length > MODS_PC.length || !d.mods.every((m: unknown) => (MODS_PC as readonly unknown[]).includes(m))) return false;
      const unicos = [...new Set(d.mods as string[])];
      if (unicos.length) c['mods'] = unicos;
      return true;
    };
    switch (tipo) {
      case 'mover':
      case 'destacar':
        return ponto() ? c : null;
      case 'clicar': {
        if (!ponto() || !mods()) return null;
        const botao = d?.botao ?? 'esquerdo';
        if (!(BOTOES_PC as readonly unknown[]).includes(botao)) return null;
        if (d?.duplo !== undefined && typeof d.duplo !== 'boolean') return null;
        c['botao'] = botao;
        c['duplo'] = d?.duplo === true;
        return c;
      }
      case 'rolar': {
        const delta = d?.delta;
        if (!ponto() || typeof delta !== 'number' || !Number.isFinite(delta) || Math.abs(delta) > MAX_DELTA_PC) return null;
        c['delta'] = delta;
        return c;
      }
      case 'tecla':
        if (typeof d?.tecla !== 'string' || !TECLAS_PC.includes(d.tecla) || !mods()) return null;
        c['tecla'] = d.tecla;
        return c;
      case 'texto':
        if (typeof d?.texto !== 'string' || d.texto.length < 1 || d.texto.length > MAX_TEXTO_PC) return null;
        c['texto'] = d.texto;
        return c;
      default:
        return null;
    }
  }

  /**
   * Auditoria do comando de PC: nunca o texto; clique sempre com a janela; mover não; rolar ≤ 1 a cada 10 s.
   * true = pode seguir (auditado, ou não precisava). false = o registro falhou (ou não há auditoria): o comando
   * não vai. Usa o `registrarObrigatorio` (a falha propaga) — o `registrar` comum engole o erro.
   */
  private async auditarComando(s: SessaoTela, op: OperadoraDoSocket, tipo: TipoComandoPc, c: Record<string, unknown>, rotuloBruto: unknown): Promise<boolean> {
    if (tipo === 'mover') return true;
    const agora = Date.now();
    if (tipo === 'rolar' && agora - (this.rolouEm.get(s.id) ?? 0) < ROLAR_AUDITA_A_CADA_MS) return true;
    const detalhes: Record<string, unknown> = { sessao: s.id, evento: 'comando_pc', tipo };
    let acao: string;
    if (tipo === 'clicar') {
      const janela = rotuloValido(rotuloBruto) ?? SEM_JANELA;
      const botao = c['botao'] === 'direito' ? ' com o botão direito' : c['botao'] === 'meio' ? ' com o botão do meio' : '';
      acao = `clicou${c['duplo'] ? ' duas vezes' : ''}${botao} em «${janela}»`;
      Object.assign(detalhes, { x: pct(c['x'] as number), y: pct(c['y'] as number), botao: c['botao'], duplo: c['duplo'], janela });
      if (c['mods']) detalhes['mods'] = c['mods'];
    } else if (tipo === 'tecla') {
      const nome = [...((c['mods'] as string[] | undefined) ?? []).map((m) => NOME_MOD[m] ?? m), String(c['tecla'])].join('+');
      acao = `apertou a tecla ${nome}`;
      Object.assign(detalhes, { tecla: c['tecla'], ...(c['mods'] ? { mods: c['mods'] } : {}) });
    } else if (tipo === 'texto') {
      const n = String(c['texto']).length;
      acao = `digitou ${n} ${n === 1 ? 'caractere' : 'caracteres'}`;
      detalhes['caracteres'] = n;
    } else if (tipo === 'destacar') {
      acao = 'destacou um ponto';
      Object.assign(detalhes, { x: pct(c['x'] as number), y: pct(c['y'] as number) });
    } else {
      acao = 'rolou a tela';
    }
    const auditoria = this.auditoria;
    const registro: RegistrarAuditoriaDto = {
      id_condominio: s.id_condominio,
      usuario_nome: op.nome,
      autor_id: op.id,
      autor_tipo: 'crm_admin',
      acao: 'SUPORTE_REMOTO',
      modulo: 'suporte-tela',
      entidade_id: s.id,
      descricao: `Suporte da Prestare (${op.nome}) ${acao} na tela do computador ${s.alvo_nome}`,
      detalhes,
    };
    try {
      if (!auditoria) throw new Error('auditoria não ligada');
      await (auditoria.registrarObrigatorio ? auditoria.registrarObrigatorio(registro) : auditoria.registrar(registro));
    } catch (err: any) {
      this.logger.warn(`Auditoria do comando ${tipo} da sessão de PC ${s.id} falhou; comando não enviado: ${err?.message ?? err}`);
      return false;
    }
    if (tipo === 'rolar') {
      if (this.rolouEm.size > 500) this.rolouEm.clear();
      this.rolouEm.set(s.id, agora);
    }
    return true;
  }

  // ------------------------------------------------------------ PcNaTela (TelaNoSocket)

  pedirQuadroCompleto(sid: number): void {
    this.servidor()?.to(salaTelaPc(sid)).emit('tela:quadro-pedido', { sid });
  }

  async estadoAjudante(sid: number): Promise<EstadoAjudantePc> {
    const m = await this.servico?.estadoAjudante(sid).catch(() => null);
    if (!m || !m.conectado) return 'aguardando';
    return m.bloqueada ? 'bloqueada' : 'conectado';
  }

  /** Transição de sessão de PC: operadora e ajudante; encerrada esvazia a sala e derruba o ajudante. */
  aoTransicionar(t: TransicaoTela, estado: EstadoTela): void {
    this.cache.delete(t.sid);
    try {
      const srv = this.servidor();
      const local = this.locaisNaSala(salaTelaPc(t.sid)).length > 0;
      const e: EstadoTela = local && t.status === 'ativa' ? { ...estado, pc: this.bloqueadas.get(t.sid) ? 'bloqueada' : 'conectado' } : estado;
      srv?.to([salaTela(t.sid), salaTelaPc(t.sid)]).emit('tela:estado', e);
      if (t.status === 'encerrada') {
        // Limitadores zerados: a operadora (e um ajudante novo) começam a próxima sessão livres.
        for (const id of this.locaisNaSala(salaTela(t.sid))) this.taxaComandos.esquecer(id);
        for (const id of this.locaisNaSala(salaTelaPc(t.sid))) {
          this.taxaQuadros.esquecer(id);
          this.taxaCursor.esquecer(id);
        }
        this.cancelarGraca(t.sid);
        this.marcadoEm.delete(t.sid);
        this.rolouEm.delete(t.sid);
        this.bloqueadas.delete(t.sid);
        srv?.in(salaTela(t.sid)).socketsLeave(salaTela(t.sid));
        srv?.in(salaTelaPc(t.sid)).disconnectSockets(true);
      }
    } catch (err: any) {
      this.logger.warn(`tela:estado da sessão de PC ${t.sid}: ${err?.message ?? err}`);
    }
  }

  // ------------------------------------------------------------ desconexão e graça

  /**
   * O ajudante caiu: marca (sem apagar a marca de um socket mais novo), avisa a operadora e dá 30 s para voltar.
   * Derrubado por uma conexão nova da mesma sessão: nada. Nunca lança.
   */
  async aoDesconectar(client: Socket): Promise<void> {
    const pc = this.ajudante(client);
    if (!pc) return;
    this.taxaQuadros.esquecer(client.id);
    this.taxaCursor.esquecer(client.id);
    if (client.data?.substituido) return;
    const servico = this.servico;
    if (!servico) return;
    try {
      const s = await this.sessao(pc.sid, true);
      if (!s || s.status !== 'ativa' || s.forma !== 'pc') return;
      // Outro socket desta réplica já é o ajudante (reconectou antes de este cair): nada a fazer.
      if (this.locaisNaSala(salaTelaPc(pc.sid)).some((id) => id !== client.id)) return;
      // Reconectou por outra réplica antes de este cair: a marca já é do socket novo. Avisar "aguardando" aqui
      // prenderia o aviso sobre a imagem ao vivo, e a graça não tem o que esperar.
      const marca = await servico.estadoAjudante(pc.sid).catch(() => null);
      if (marca?.conectado && marca.socket && marca.socket !== client.id) return;
      await servico.marcarAjudante(pc.sid, false, { socket: client.id });
      this.marcadoEm.delete(pc.sid);
      this.servidor()?.to(salaTela(pc.sid)).emit('tela:estado', this.estadoPc(s, 'aguardando'));
      this.agendarGraca(pc.sid, client.id);
    } catch (err: any) {
      this.logger.warn(`Desconexão do ajudante da sessão ${pc.sid}: ${err?.message ?? err}`);
    }
  }

  private agendarGraca(sid: number, socketAntigo: string): void {
    this.cancelarGraca(sid);
    const timer = setTimeout(() => {
      this.gracas.delete(sid);
      void this.encerrarSeNaoVoltou(sid, socketAntigo);
    }, GRACA_CONSOLE_MS);
    timer.unref?.();
    this.gracas.set(sid, timer);
  }

  private cancelarGraca(sid: number): void {
    const t = this.gracas.get(sid);
    if (t) clearTimeout(t);
    this.gracas.delete(sid);
  }

  /**
   * Fim da graça: voltou se há socket na sala nesta réplica, se o adaptador acha um em outra (teto de 2 s) ou,
   * quando o adaptador não sabe (Redis sem contagem entre réplicas), se o marcador diz conectado por outro socket.
   */
  private async encerrarSeNaoVoltou(sid: number, socketAntigo: string): Promise<void> {
    const servico = this.servico;
    if (!servico) return;
    try {
      const s = await servico.porId(sid);
      if (!s || s.status !== 'ativa' || s.forma !== 'pc') return;
      const sala = salaTelaPc(sid);
      if (this.locaisNaSala(sala).length > 0) return;
      const remotos = await comTeto(
        Promise.resolve()
          .then(() => this.servidor()?.in(sala).fetchSockets())
          .catch(() => null),
        TETO_ADAPTADOR_MS,
      );
      if (Array.isArray(remotos) && remotos.length > 0) return;
      const marca = await servico.estadoAjudante(sid);
      if (marca?.conectado && marca.socket && marca.socket !== socketAntigo) return;
      await servico.encerrar(sid, 'servidor', MOTIVO_PC_CAIU);
    } catch (err: any) {
      this.logger.warn(`Encerrar sessão de PC ${sid} (ajudante caiu): ${err?.message ?? err}`);
    }
  }
}
