import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { escutaPorteiroVazia, inicioDasFalasNovas, marcaDaFala, ouvirFala, type EstadoEscutaPorteiro } from './escuta-porteiro';
import { entregaNaFala, juntarSugestao, sugestoesDaFala } from './fala-escutada';
import { iaAtende } from './ia-portao';
import { InterfoneService, ehResponsavelDaChamada } from './interfone.service';
import { InterfoneFotoService } from './interfone-foto.service';
import { INTERFONE_VERSAO_ESCUTA } from './interfone-push.service';
import { InterfoneVersaoAtendeuService } from './interfone-versao-atendeu.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { formatarApto } from '../common/formatar-apto.util';
import { PrismaService } from '../prisma/prisma.service';
import { facialAtendeBloco } from './regras';
import { acharUnidade, lerUnidadeFalada, textoSimples, type AptoDoCondominio } from './unidade-falada';

/** Estado da escuta mostrado ao porteiro: "IA ouvindo", "escuta indisponível", "escuta encerrada". */
export type EstadoEscuta = 'ouvindo' | 'indisponivel' | 'encerrada';

/** Teto do trecho que o serviço de voz manda (a janela dele é de 600 caracteres). */
export const TRECHO_MAX = 1000;

/** Motivo do fim (serviço de voz) → estado no painel do porteiro. */
const ESTADO_DO_FIM: Record<string, EstadoEscuta> = {
  lotada: 'indisponivel',
  erro: 'indisponivel',
  tempo: 'encerrada',
  porteiro: 'encerrada',
  chamada: 'encerrada',
};

/** Espera antes de reconferir um fim por `erro` com a chamada ainda atendida (o visitante pode ter desligado). */
export const RECONFERIR_ERRO_MS = 1_500;

/** Por quanto tempo um fim de escuta é lembrado para descartar trechos atrasados. */
const FIM_LEMBRADO_MS = 10 * 60_000;

/** Escuta do morador guardada depois do fim (o CPF completo some junto). */
export const MORADOR_DEPOIS_DO_FIM_MS = 10 * 60_000;
/** Teto de uma escuta do morador sem o fim (o serviço de voz caiu): a conversa dura no máximo 3 min. */
export const MORADOR_TETO_MS = 30 * 60_000;
/** Revisão 17/12: o estado da escuta do porteiro vence 10 min depois da última fala gravada (sem o fim). */
export const PORTEIRO_ESTADO_TTL_MS = 10 * 60_000;
/** Gravação do estado do porteiro em conflito (outra instância gravou no meio): relê e reprocessa até isto. */
const PORTEIRO_TENTATIVAS = 3;
/** A janela do serviço de voz: com isto de caracteres ou mais, a 1ª linha pode ter vindo cortada. */
const JANELA_VOZ_CARACTERES = 600;

/** O que o app do morador que atendeu lê da escuta (CPF completo: só a API usa, nunca vai ao app). */
export interface EscutaDoMorador {
  escuta: EstadoEscuta;
  nome: string | null;
  cpf: string | null;
  /** O que o visitante disse que veio fazer (curto, sem dígitos de documento). */
  motivo: string | null;
  /** A fala foi de entrega (fica marcado até o fim). */
  entrega: boolean;
  /** Empresa da entrega (iFood...), se dita. */
  empresa: string | null;
}

interface EscutaMoradorGuardada extends EscutaDoMorador {
  uid: number;
  /** Auditoria 30/11: o nome/CPF já foi ouvido em dois trechos (a primeira sugestão confirmada fica). */
  nome_confirmado?: boolean;
  cpf_confirmado?: boolean;
  desde: number;
  /** Quando some (fim + 10 min); null enquanto ouve. */
  expira: number | null;
}

const chaveFim = (id: number) => `interfone:escuta:fim:${id}`;
const chaveMorador = (id: number) => `interfone:escuta:morador:${id}`;
/** Escuta do porteiro (17/12): o que a chamada já ouviu (nome, CPF e dígitos dele), sem texto de fala. */
const chavePorteiro = (id: number) => `interfone:escuta:porteiro:${id}`;
/**
 * O que fica guardado da escuta do porteiro: o que a chamada ouviu e as marcas (sha256 curto) das falas da
 * última janela processada, para saber quais linhas do trecho são novas. Nunca o texto; as marcas nunca vão a log.
 */
interface EscutaPorteiroGuardada {
  ouvido: EstadoEscutaPorteiro;
  janela: string[];
}

function escutaVazia(escuta: EstadoEscuta): EscutaDoMorador {
  return { escuta, nome: null, cpf: null, motivo: null, entrega: false, empresa: null };
}

const PISTA_UNIDADE = /\b(apto|apt|ap|apartamento|casa|unidade|bloco|bl|torre|predio|edificio|quadra|lote)\b|\b(pro|pra|para)\s+(o\s+|a\s+)?\d/;

/**
 * Falas do trecho, já sem CPF/telefone (sequências longas de dígitos), com a marca de ter pista de unidade
 * (palavra de unidade/bloco, "pro 106" ou número de 3 dígitos ou mais). "tenho 30 anos" não é unidade.
 */
function linhasComPista(texto: string): { texto: string; pista: boolean }[] {
  return texto
    .split(/\r?\n/)
    .map((l) => l.replace(/\d[\d.\s()-]{7,}\d/g, ' '))
    .filter((l) => l.trim())
    .map((l) => ({ texto: l, pista: PISTA_UNIDADE.test(textoSimples(l)) || /\d{3,}/.test(l) }));
}

/**
 * Payload de `interfone:sugestao` para o porteiro. Escuta 17/12: o nome vai completo (com o sobrenome dito em
 * outra fala) e o nome e o CPF só vão quando mudaram na chamada.
 */
export interface SugestaoPorteiro {
  id: number;
  nome?: string;
  cpf?: string;
  empresa?: string;
  unidade?: { id_apartamento: number; rotulo: string };
}

interface ChamadaEscuta {
  id?: number;
  id_facial?: number | null;
  id_condominio: number;
  tipo: string;
  estado: string;
  atendida_por_tipo?: string | null;
  atendida_por_id?: number | null;
  ia_iniciada_em?: Date | null;
  /** portaria_facial: o porteiro que ligou do console. */
  id_porteiro_origem?: number | null;
  /** unidade_facial ("Ver portão"): o morador que ligou do app. */
  id_user_origem?: number | null;
  condominio?: { central_contratada?: number | null; ia_portao_ativa?: number | null } | null;
  ia_responsavel_motivo?: string | null;
  ia_responsaveis_tocados?: string | null;
  id_apartamento?: number | null;
}

/**
 * Facial atendido pelo porteiro — sem olhar o estado. Inclui a ligação do console para o facial (portaria_facial,
 * 01/12), em que quem "atendeu" é o porteiro que ligou (e só ele: o da origem).
 */
function doPorteiro(c: ChamadaEscuta): boolean {
  if (c.atendida_por_tipo !== 'portaria') return false;
  if (c.tipo === 'portaria_facial') return c.id_porteiro_origem != null && c.id_porteiro_origem === c.atendida_por_id;
  return ['facial_unidade', 'facial_portaria'].includes(c.tipo);
}

/**
 * Facial atendido pelo morador no app (30/11): facial_unidade tocando na unidade, ou a chamada que a IA da
 * portaria virtual passou ao morador (chamar_morador; `ia_iniciada_em` preenchido, e o tipo pode ser
 * facial_portaria). O mesmo POST /atender grava a versão do aparelho (R-versao) nos dois caminhos.
 * "Ver portão" (unidade_facial, 01/12): o morador ligou do app para o facial; quem "atendeu" é quem ligou (e só
 * ele: o da origem). A versão do aparelho vem no ligar-portao.
 */
function doMorador(c: ChamadaEscuta): boolean {
  if (c.atendida_por_tipo !== 'morador') return false;
  if (c.tipo === 'unidade_facial') return c.id_user_origem != null && c.id_user_origem === c.atendida_por_id;
  return c.tipo === 'facial_unidade' || (c.tipo === 'facial_portaria' && !!c.ia_iniciada_em);
}

/** Porteiro ou morador que atendeu, em condomínio da portaria virtual — sem olhar o estado. */
function noEscopo(c: ChamadaEscuta): boolean {
  const uid = Number(c.atendida_por_id);
  return Number.isInteger(uid) && uid > 0 && (doPorteiro(c) || doMorador(c)) && iaAtende(c);
}

/** A escuta pode existir nesta chamada agora? */
export function escutaPermitida(c: ChamadaEscuta): boolean {
  return c.estado === 'atendida' && noEscopo(c);
}

/**
 * Escuta da IA na chamada do porteiro (serviço de voz → API). Nada é gravado no cadastro: a fala nova vira, no
 * máximo, uma sugestão de nome/CPF emitida só na sala `porteiro:<atendida_por_id>`; nenhum trecho vai para log,
 * auditoria ou outra sala. Fora do escopo (escutaPermitida) nada é emitido. Escuta 17/12: o que a chamada já
 * ouviu (nome, CPF e dígitos dele; nunca o texto) fica no EstadoCompartilhado até o fim da escuta.
 *
 * Morador que atendeu no app (30/11): sem socket. O estado e a última sugestão (nome, CPF, motivo e
 * entrega/empresa, melhorias de 30/11) ficam em memória desta
 * réplica, por chamada, e o app os lê no estado da chamada (escutaDoMorador). O CPF completo só existe
 * aqui e some no fim da escuta (o resto, 10 min depois do fim; tudo 30 min depois do início, se o fim não chegar).
 */
@Injectable()
export class InterfoneEscutaService {
  /** Diagnóstico do trecho do porteiro: só metadados (id, tamanho, campos achados), nunca o texto ou o que foi ouvido. */
  private readonly logger = new Logger(InterfoneEscutaService.name);
  /** Público para os testes zerarem a espera. */
  reconferirErroMs = RECONFERIR_ERRO_MS;
  /**
   * Fins de escuta (trecho atrasado depois do fim é descartado) e escuta do morador por chamada: entre
   * as instâncias, no EstadoCompartilhado do núcleo (o trecho chega numa, o app lê na outra). O CPF
   * completo sai da linha já no fim da escuta (revisão M4); sem fim, a linha vence com MORADOR_TETO_MS.
   */
  private _estadoComp?: EstadoCompartilhado;
  private get estadoComp(): EstadoCompartilhado {
    return (this._estadoComp ??= this.nucleo.estadoComp ?? new EstadoCompartilhado(null));
  }
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();

  constructor(
    private readonly nucleo: InterfoneService,
    private readonly realtime: RealtimeGateway,
    /** Caça do rosto enquanto a escuta está ligada (30/11): começa no início, para no fim. */
    @Optional() private readonly fotos?: InterfoneFotoService,
    /** R-versao: a versão do aparelho do morador que atendeu (sem o serviço, como antes: testes). */
    @Optional() private readonly versoes?: InterfoneVersaoAtendeuService,
    /** Unidade falada (15/12): lê as unidades do condomínio só quando o trecho cita número/bloco. */
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  async inicio(id: number): Promise<{ ok: true } | { ok: false; motivo: 'fora_do_escopo' }> {
    const c = await this.chamada(id);
    if (!escutaPermitida(c)) return { ok: false, motivo: 'fora_do_escopo' };
    // Defesa a mais: o responsável de plantão (sem vínculo com a unidade) nunca tem escuta, só atende e abre.
    if (doMorador(c) && (await this.responsavelSemVinculo(c))) return { ok: false, motivo: 'fora_do_escopo' };
    // R-versao (auditoria 30/11): o app antigo do morador fica sem escuta (nem caça do rosto, nem sugestão).
    if (doMorador(c) && this.versoes && (await this.versoes.daChamada(id, Number(c.atendida_por_id))) < INTERFONE_VERSAO_ESCUTA) {
      return { ok: false, motivo: 'fora_do_escopo' };
    }
    await this.estadoComp.remover(chaveFim(id));
    if (doMorador(c)) {
      // Revisão I3: a caça do rosto só nas chamadas atendidas pelo morador (o porteiro tem o "Foto").
      this.fotos?.iniciarCacaDoRosto(id);
      await this.guardarMorador(id, { uid: Number(c.atendida_por_id), ...escutaVazia('ouvindo'), desde: this.agora(), expira: null });
      return { ok: true };
    }
    // Escuta nova do porteiro começa sem o que a anterior ouviu.
    await this.estadoComp.remover(chavePorteiro(id));
    this.emitirEstado(c, id, 'ouvindo');
    return { ok: true };
  }

  async trecho(id: number, texto: unknown): Promise<{ ok: true }> {
    if (typeof texto !== 'string' || texto.length > TRECHO_MAX) throw new BadRequestException('Trecho inválido.');
    const c = await this.chamada(id);
    const descartado = !escutaPermitida(c) ? 'escopo' : (await this.terminou(id)) ? 'fim' : null;
    if (descartado) {
      // Diagnóstico (só metadados): o trecho do porteiro chegou, mas não virou sugestão.
      if (!doMorador(c)) this.logger.log(`escuta porteiro chamada=${id} tamanho=${texto.length} descartado=${descartado}`);
      return { ok: true };
    }
    if (doMorador(c)) {
      const s = sugestoesDaFala(texto);
      const m = await this.moradorAtivo(id, Number(c.atendida_por_id));
      if (m) {
        // Auditoria 30/11: a primeira sugestão confirmada (ouvida em dois trechos) fica.
        const nome = juntarSugestao({ valor: m.nome, confirmada: !!m.nome_confirmado }, s.nome);
        m.nome = nome.valor;
        m.nome_confirmado = nome.confirmada;
        const cpf = juntarSugestao({ valor: m.cpf, confirmada: !!m.cpf_confirmado }, s.cpf);
        m.cpf = cpf.valor;
        m.cpf_confirmado = cpf.confirmada;
        if (s.motivo) m.motivo = s.motivo;
        if (s.entrega) {
          m.entrega = true;
          if (s.entrega.empresa) m.empresa = s.entrega.empresa;
        }
        await this.guardarMorador(id, m);
      }
      return { ok: true };
    }
    const dados: SugestaoPorteiro = { id, ...(await this.ouvirFalasNovas(id, texto)) };
    const porteiro = Number(c.atendida_por_id);
    // Nome, CPF e empresa saem já; a unidade (leitura no banco) vai num segundo evento, que o console junta.
    if (dados.nome || dados.cpf || dados.empresa) this.realtime.emitirPorteiro(porteiro, 'interfone:sugestao', dados);
    const unidade = await this.unidadeFalada(c, id, texto);
    if (unidade) this.realtime.emitirPorteiro(porteiro, 'interfone:sugestao', { id, unidade });
    // Bancada 15/12 ("só uma de três registrou o nome"): saber se o trecho chegou e o que rendeu, sem conteúdo.
    this.logger.log(
      `escuta porteiro chamada=${id} tamanho=${texto.length} nome=${!!dados.nome} cpf=${!!dados.cpf} empresa=${!!dados.empresa} unidade=${!!unidade}`,
    );
    return { ok: true };
  }

  /**
   * Escuta 17/12: o trecho é a janela das últimas falas (uma por linha); entram só as falas que vêm DEPOIS da
   * sobreposição com a última janela processada (revisão 17/12, inicioDasFalasNovas): reenvio e trecho atrasado
   * não entram de novo, e as falas de um POST perdido entram junto com a seguinte. Sem estado (primeiro trecho),
   * todas. Cada fala nova passa por ouvirFala (nome, sobrenome, dígitos do CPF; escuta-porteiro.ts). Devolve o
   * nome completo e o CPF só quando mudaram, e a empresa da entrega dita numa fala nova.
   *
   * Duas instâncias: grava com troca condicional (criarSeAusente no primeiro trecho, substituirSe depois); em
   * conflito relê e reprocessa, até 3 vezes. O estado vence em 10 min e some no início e no fim da escuta. Banco
   * com erro na leitura: ouve a janela toda sem estado e não grava.
   */
  private async ouvirFalasNovas(id: number, texto: string): Promise<Pick<SugestaoPorteiro, 'nome' | 'cpf' | 'empresa'>> {
    const linhas = texto.split(/\r?\n/).filter((l) => l.trim());
    // Revisão final 17/12 (m-3): janela cheia, 1ª linha talvez cortada no começo ("ome é Ana"): fica de fora.
    if (texto.length >= JANELA_VOZ_CARACTERES && linhas.length > 1) linhas.shift();
    const marcas = linhas.map(marcaDaFala);
    const chave = chavePorteiro(id);
    for (let tentativa = 0; tentativa < PORTEIRO_TENTATIVAS; tentativa++) {
      let lido: EscutaPorteiroGuardada | null;
      try {
        // Num conflito, a escuta pode ter acabado no meio: o trecho não recria o estado.
        if (tentativa > 0 && (await this.terminou(id))) return {};
        lido = (await this.estadoComp.obter<EscutaPorteiroGuardada>(chave))?.valor ?? null;
      } catch {
        this.logger.warn(`escuta porteiro chamada=${id} estado indisponível`);
        return this.ouvirLinhas(escutaPorteiroVazia(), linhas).r;
      }
      // Guardado num formato antigo (antes da janela): recomeça, trocando a linha lida.
      const guardado = lido?.ouvido && Array.isArray(lido.janela) ? lido : null;
      const desde = inicioDasFalasNovas(guardado?.janela ?? null, marcas);
      if (guardado && desde >= linhas.length) return {};
      const { estado, r } = this.ouvirLinhas(guardado?.ouvido ?? escutaPorteiroVazia(), linhas.slice(desde));
      const novo: EscutaPorteiroGuardada = { ouvido: estado, janela: marcas };
      try {
        const gravou = lido
          ? await this.estadoComp.substituirSe(chave, lido, novo, PORTEIRO_ESTADO_TTL_MS)
          : await this.estadoComp.criarSeAusente(chave, novo, PORTEIRO_ESTADO_TTL_MS);
        if (gravou) {
          // Revisão final 17/12 (m-2): o fim chegou enquanto este trecho gravava: some com o estado e não sugere.
          if (await this.terminou(id)) {
            await this.esquecerPorteiro(id);
            return {};
          }
          return r;
        }
      } catch {
        this.logger.warn(`escuta porteiro chamada=${id} estado não gravado`);
        return r;
      }
    }
    this.logger.warn(`escuta porteiro chamada=${id} estado em conflito tentativas=${PORTEIRO_TENTATIVAS}`);
    return {};
  }

  /** As falas novas, em ordem, sobre o que a chamada já ouviu (sem banco). */
  private ouvirLinhas(inicial: EstadoEscutaPorteiro, falas: string[]): { estado: EstadoEscutaPorteiro; r: Pick<SugestaoPorteiro, 'nome' | 'cpf' | 'empresa'> } {
    let estado = inicial;
    const r: Pick<SugestaoPorteiro, 'nome' | 'cpf' | 'empresa'> = {};
    const agora = this.agora();
    for (const fala of falas) {
      const ouvido = ouvirFala(estado, fala, agora);
      estado = ouvido.estado;
      if (ouvido.nome) r.nome = ouvido.nome;
      if (ouvido.cpf) r.cpf = ouvido.cpf;
      const empresa = entregaNaFala(fala)?.empresa;
      if (empresa) r.empresa = empresa;
    }
    return { estado, r };
  }

  /** Unidades do condomínio visíveis ao portão da chamada, guardadas 60 s por chamada. */
  private readonly unidadesDaChamada = new Map<number, { ate: number; todos: AptoDoCondominio[]; aptos: AptoDoCondominio[] }>();

  /** Guarda o cache da chamada, descartando vencidos e limitando o tamanho (o mais antigo sai primeiro). */
  private guardarUnidades(id: number, cache: { ate: number; todos: AptoDoCondominio[]; aptos: AptoDoCondominio[] }): void {
    const agora = this.agora();
    for (const [k, v] of this.unidadesDaChamada) if (v.ate < agora) this.unidadesDaChamada.delete(k);
    this.unidadesDaChamada.delete(id);
    this.unidadesDaChamada.set(id, cache);
    while (this.unidadesDaChamada.size > 200) {
      const antigo = this.unidadesDaChamada.keys().next().value;
      if (antigo === undefined) break;
      this.unidadesDaChamada.delete(antigo);
    }
  }

  /** A unidade dita no trecho, só se for exatamente uma das que o portão da chamada atende. */
  private async unidadeFalada(c: ChamadaEscuta, id: number, texto: string): Promise<SugestaoPorteiro['unidade'] | null> {
    if (!this.prisma) return null;
    const linhas = linhasComPista(texto);
    // O resultado só é usado quando a ÚLTIMA fala tem pista de unidade.
    if (!linhas[linhas.length - 1]?.pista) return null;
    try {
      let cache = this.unidadesDaChamada.get(id);
      if (!cache || cache.ate < this.agora()) {
        const facial = c.id_facial
          ? await this.prisma.facial_Devices.findFirst({ where: { id: c.id_facial }, select: { interfone_blocos: true } })
          : null;
        const todos = await this.prisma.apartamentos.findMany({
          where: { id_condominio: c.id_condominio },
          select: { id: true, apto: true, bloco: true },
          orderBy: { id: 'asc' },
          take: 5000,
        });
        cache = { ate: this.agora() + 60_000, todos, aptos: todos.filter((a) => facialAtendeBloco(facial?.interfone_blocos ?? null, a.bloco)) };
        this.guardarUnidades(id, cache);
      }
      const tenta = (t: string) => acharUnidade(t, cache!.aptos, { blocosDoCondominio: cache!.todos.map((a) => a.bloco) });
      // A última fala vale mais ("não, desculpa, 107"); só o bloco dito antes se junta ao número dito depois.
      const ultima = linhas[linhas.length - 1];
      let r = ultima.pista ? tenta(ultima.texto) : null;
      if (r && r.tipo !== 'achou') {
        for (let i = linhas.length - 2; i >= 0; i--) {
          const bloco = lerUnidadeFalada(linhas[i].texto).bloco;
          if (bloco) {
            r = tenta(`bloco ${bloco} ${ultima.texto}`);
            break;
          }
        }
      }
      if (!r || r.tipo !== 'achou') return null;
      return { id_apartamento: r.apto.id, rotulo: formatarApto(r.apto.apto, r.apto.bloco) };
    } catch {
      return null;
    }
  }

  async fim(id: number, motivo: unknown): Promise<{ ok: true }> {
    const mapeado = typeof motivo === 'string' && Object.prototype.hasOwnProperty.call(ESTADO_DO_FIM, motivo) ? ESTADO_DO_FIM[motivo] : null;
    if (!mapeado) throw new BadRequestException('Motivo inválido.');
    let c = await this.chamada(id);
    // A caça do rosto para com a escuta, seja qual for o estado da chamada agora.
    this.fotos?.pararCacaDoRosto(id);
    this.unidadesDaChamada.delete(id);
    // O que a escuta do porteiro ouviu (o CPF e os dígitos dele) some com o fim, seja qual for o escopo agora.
    await this.esquecerPorteiro(id);
    if (!noEscopo(c)) return { ok: true };
    await this.lembrarFim(id);
    // Revisão 17/12: de novo depois do lembrarFim — um trecho em andamento pode ter gravado entre os dois.
    await this.esquecerPorteiro(id);
    let estado: EstadoEscuta = mapeado;
    // O snoop pode cair antes da origem quando o visitante desliga: o `erro` chega com a chamada ainda
    // atendida e o encerramento logo atrás. Reconfere uma vez para mostrar "escuta encerrada".
    if (motivo === 'erro' && c.estado === 'atendida' && this.reconferirErroMs >= 0) {
      await new Promise<void>((r) => setTimeout(r, this.reconferirErroMs).unref?.());
      c = (await this.nucleo.carregar(id)) ?? c;
    }
    if (c.estado !== 'atendida') estado = 'encerrada';
    if (doMorador(c)) {
      const uid = Number(c.atendida_por_id);
      const m = (await this.moradorAtivo(id, uid)) ?? { uid, ...escutaVazia(estado), desde: this.agora(), expira: null };
      m.escuta = estado;
      // Revisão M4: o CPF completo sai da memória já no fim da escuta (não só quando a guardada vence);
      // o nome fica para a tela do morador. Cadastrar depois disso vai sem CPF (cpf_descartado).
      m.cpf = null;
      m.expira = this.agora() + MORADOR_DEPOIS_DO_FIM_MS;
      await this.guardarMorador(id, m);
      return { ok: true };
    }
    this.emitirEstado(c, id, estado);
    return { ok: true };
  }

  /**
   * A escuta da chamada para o morador que a atendeu (estado e última sugestão, com o CPF completo —
   * quem chama nunca o manda ao app). null para outro morador, sem escuta ou depois do prazo.
   */
  async escutaDoMorador(id: number, uid: number): Promise<EscutaDoMorador | null> {
    const m = await this.moradorAtivo(id, uid);
    return m ? { escuta: m.escuta, nome: m.nome, cpf: m.cpf, motivo: m.motivo, entrega: m.entrega, empresa: m.empresa } : null;
  }

  /** A guardada da chamada, se é deste morador e ainda vale (a vencida é apagada aqui). */
  private async moradorAtivo(id: number, uid: number): Promise<EscutaMoradorGuardada | null> {
    const m = (await this.estadoComp.obter<EscutaMoradorGuardada>(chaveMorador(id)))?.valor ?? null;
    if (!m) return null;
    if (this.venceu(m)) {
      await this.estadoComp.remover(chaveMorador(id));
      return null;
    }
    return m.uid === uid ? m : null;
  }

  /** Grava a escuta do morador (a linha vence sozinha; o prazo lógico é o `venceu`). */
  private guardarMorador(id: number, m: EscutaMoradorGuardada): Promise<void> {
    return this.estadoComp.definir(chaveMorador(id), m, MORADOR_TETO_MS);
  }

  private venceu(m: EscutaMoradorGuardada): boolean {
    const agora = this.agora();
    return (m.expira !== null && agora >= m.expira) || agora - m.desde >= MORADOR_TETO_MS;
  }

  /** Quem atendeu foi tocado como responsável e não mora na unidade da chamada? Banco com erro: sim. */
  private async responsavelSemVinculo(c: ChamadaEscuta): Promise<boolean> {
    const uid = Number(c.atendida_por_id);
    if (!ehResponsavelDaChamada(c, uid)) return false;
    if (!c.id_apartamento) return true;
    try {
      return !(await this.nucleo.moradoresDaUnidade(c.id_apartamento)).includes(uid);
    } catch {
      return true;
    }
  }

  private async chamada(id: number) {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    return c;
  }

  private emitirEstado(c: ChamadaEscuta, id: number, estado: EstadoEscuta): void {
    this.realtime.emitirPorteiro(Number(c.atendida_por_id), 'interfone:escuta', { id, estado });
  }

  private async terminou(id: number): Promise<boolean> {
    return (await this.estadoComp.obter(chaveFim(id))) !== null;
  }

  /** Apaga o estado da escuta do porteiro; erro no banco não impede o fim (o estado vence em 10 min). */
  private async esquecerPorteiro(id: number): Promise<void> {
    try {
      await this.estadoComp.remover(chavePorteiro(id));
    } catch {
      this.logger.warn(`escuta porteiro chamada=${id} estado não removido`);
    }
  }

  private lembrarFim(id: number): Promise<void> {
    return this.estadoComp.definir(chaveFim(id), true, FIM_LEMBRADO_MS);
  }
}
