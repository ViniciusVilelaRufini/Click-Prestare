import { BadRequestException, Logger } from '@nestjs/common';
import { randomInt } from 'crypto';
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import { idsAlheiosDoDevice } from '../facial/credenciais-facial.repo';
import { horaBrasilia, intervaloHojeBrasilia } from './hora-brasilia.util';

const logger = new Logger('VisitaPassagem');

/** O mínimo da AuditoriaService que o encerramento automático usa (opcional nos chamadores). */
export type AuditoriaDoEncerramento = { registrar(d: any): Promise<unknown> } | null | undefined;

/** Vencidas fechadas de uma vez (a Pessoa na unidade raramente tem mais de uma). */
const VENCIDAS_MAX = 20;

/**
 * A janela da visita já acabou (término no passado)? Sem término = vencida (segurança 11/12, A1:
 * nenhum acesso vale para sempre; a visita nasce com término padrão — `terminoPadraoVisita`).
 */
export function janelaVencida(v: { data_hora_termino?: Date | string | null }, agora = Date.now()): boolean {
  return !v.data_hora_termino || new Date(v.data_hora_termino).getTime() < agora;
}

const DIA_MS = 24 * 60 * 60 * 1000;
/** Visita sem término criada a partir desta hora (Brasília) vale até o fim do dia seguinte. */
const HORA_CORTE_FIM_DO_DIA = 22;
/** Validade padrão do prestador sem término (a mesma "sempre" = 1 ano do interfone: `janelaDaValidade`). */
export const DIAS_PADRAO_PRESTADOR = 365;

/** Teto do término de qualquer acesso de visitante/prestador (segurança 11/12, E2). */
export const TETO_TERMINO_DIAS = 365;
export const MSG_TETO_TERMINO = `O término não pode passar de ${TETO_TERMINO_DIAS} dias a partir de hoje. Escolha uma data mais próxima.`;

/** Último instante aceito como término: fim do dia (Brasília) daqui a 365 dias. */
export function tetoTermino(agora = Date.now()): Date {
  return intervaloHojeBrasilia(new Date(agora + TETO_TERMINO_DIAS * DIA_MS)).fim;
}

/**
 * Recusa (400) término acima do teto — criar E editar visita/prestador/vaga/convite. Nulo passa
 * (quem chama decide o padrão). Data inválida também é recusada: nunca pula a conferência.
 */
export function assertTerminoNoTeto(termino: Date | string | null | undefined, agora = Date.now()): void {
  if (termino == null || termino === '') return;
  const t = termino instanceof Date ? termino.getTime() : new Date(termino).getTime();
  if (Number.isNaN(t)) throw new BadRequestException('Data de término inválida.');
  if (t > tetoTermino(agora).getTime()) throw new BadRequestException(MSG_TETO_TERMINO);
}

/**
 * Término a gravar numa visita (Visitas ou a legada Visitantes). Segurança 11/12 (A1): término nulo
 * deixava PIN, rosto e `liberado=1` valendo para sempre. Sem término informado: visitante → fim de
 * hoje em Brasília (a partir das 22:00, fim de amanhã); prestador OU visita recorrente (`dias_semana`
 * preenchido: babá seg-sex, cuidadora) → fim do dia daqui a 365 dias. Com início no futuro (agendada para
 * outro dia), a conta parte do início — senão a janela nasceria terminando antes de começar.
 */
export function terminoPadraoVisita(
  termino: Date | string | null | undefined,
  isPrestador: number | boolean | null | undefined,
  agora = Date.now(),
  inicio?: Date | string | null,
  diasSemana?: string | null,
): Date {
  if (termino) {
    const t = new Date(termino);
    // Segurança 11/12 (E2): término informado tem teto (365 dias a partir de agora). Acima → 400.
    assertTerminoNoTeto(t, agora);
    return t;
  }
  const prestador = isPrestador === 1 || isPrestador === true;
  // Regressão 11/12 (C2): recorrente sem término vale 1 ano, como o prestador.
  const recorrente = String(diasSemana ?? '').trim() !== '';
  const base = Math.max(agora, inicio ? new Date(inicio).getTime() || 0 : 0);
  if (prestador || recorrente) {
    // Agendado para o futuro: o padrão de 365 dias a partir do início nunca passa do teto.
    const padrao = intervaloHojeBrasilia(new Date(base + DIAS_PADRAO_PRESTADOR * DIA_MS)).fim;
    const teto = tetoTermino(agora);
    return padrao.getTime() > teto.getTime() ? teto : padrao;
  }
  // Regressões 11/12 (ponto 8): a partir das 22:00 (Brasília) o "fim de hoje" duraria minutos — o
  // convidado que chega depois da meia-noite seria negado. Vale até o fim do dia seguinte.
  const dias = horaBrasilia(new Date(base)) >= HORA_CORTE_FIM_DO_DIA ? 1 : 0;
  return intervaloHojeBrasilia(new Date(base + dias * DIA_MS)).fim;
}

/**
 * `dias_semana` que conta como recorrência na nova passagem: só quando a janela original passava de
 * um dia (ou não tinha término). O interfone "hoje" grava o dia de hoje em `dias_semana` com janela
 * até 23:59 — isso não é recorrência e não pode virar 1 ano na próxima passagem.
 */
function diasDaRecorrencia(ref: any): string | null {
  const dias = String(ref?.dias_semana ?? '').trim();
  if (!dias) return null;
  if (!ref.data_hora_termino) return dias;
  // Mesma regra da saída (ehJanelaRecorrente, dono 11/12): janela de até 24 h não é recorrência.
  return ehJanelaRecorrente(ref) ? dias : null;
}

/** Entrou, não saiu e a janela já acabou: a visita "esquecida aberta" (produção 02/12, visita 1000092). */
function vencidaComEntrada(v: any, agora: number): boolean {
  // Só com término de fato: a linha legada sem término (A1) com alguém dentro não é fechada às
  // cegas (a saída ficaria inventada); o portão já a trata como vencida para ENTRAR.
  return !!v?.data_entrada && !v.data_saida && !!v.data_hora_termino && janelaVencida(v, agora);
}

/**
 * Fecha UMA visita vencida com entrada e sem saída: saída = fim da janela dela (nunca antes da
 * entrada), sem liberação, PIN nem autorização remota — o estado da baixa de uma visita avulsa.
 * Escrita condicional (só se continua sem saída). Auditoria "encerrada automaticamente — nova
 * visita", autor 'sistema'. true se fechou.
 */
async function encerrarVisitaVencida(prisma: any, v: any, auditoria: AuditoriaDoEncerramento): Promise<boolean> {
  const entrada = v.data_entrada ? new Date(v.data_entrada) : null;
  // Sem término (legado, A1): vencida; a saída fica na própria entrada.
  const fim = v.data_hora_termino ? new Date(v.data_hora_termino) : (entrada ?? new Date());
  const saida = entrada && entrada.getTime() > fim.getTime() ? entrada : fim;
  const w = await prisma.visitas.updateMany({
    where: { id: Number(v.id), data_saida: null },
    data: {
      data_saida: saida,
      liberado: 0,
      codigo_acesso: null,
      auth_status: null,
      auth_solicitado_em: null,
      auth_respondido_em: null,
      auth_respondido_por: null,
    },
  });
  if (w?.count !== 1) return false;
  const nome = v.pessoa?.nome ? `"${v.pessoa.nome}"` : `#${v.id}`;
  const unidade = v.apartamento ? ` (${rotuloAptoBloco(v.apartamento.apto, v.apartamento.bloco)})` : '';
  const quando = saida.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  logger.log(`Visita ${v.id} (pessoa ${v.id_pessoa}) encerrada automaticamente — nova visita na unidade ${v.id_apartamento}.`);
  try {
    await auditoria?.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: 'Sistema',
      manterNome: true,
      autor_id: null,
      autor_tipo: 'sistema',
      acao: 'CHECK_OUT',
      modulo: 'visitas',
      entidade_id: Number(v.id),
      descricao: `Visita de ${nome}${unidade} encerrada automaticamente — nova visita. Saída registrada no fim da janela (${quando}).`,
      detalhes: {
        origem: 'encerramento_automatico',
        motivo: 'nova_visita',
        id_pessoa: v.id_pessoa,
        id_apartamento: v.id_apartamento,
        data_entrada: entrada ? entrada.toISOString() : null,
        data_saida: saida.toISOString(),
      },
    });
  } catch (e: any) {
    logger.warn(`Encerramento automático da visita ${v.id} não auditado: ${e?.message ?? e}`);
  }
  return true;
}

/**
 * Produção 02/12 (Vinícius, visitas 1000092 e 1000096): a visita da portaria virtual de ontem (janela
 * até 23:59, entrou, nunca saiu) ficava aberta para sempre e a de hoje nascia ao lado — dois cards
 * "No local" no app. Antes de criar a visita nova da Pessoa na unidade, as visitas DELA NESTA
 * UNIDADE já vencidas, com entrada e sem saída, são fechadas no fim da janela (com auditoria). Outras
 * unidades, a vencida sem entrada (não há saída a registrar), a vigente e a sem término ficam.
 * Nunca lança (na falha, só o log): a visita nova não pode depender disto. Ids fechadas.
 */
export async function encerrarVencidasComEntrada(
  prisma: any,
  alvo: { idPessoa: number; idApartamento: number; agoraMs?: number; exceto?: number },
  auditoria?: AuditoriaDoEncerramento,
): Promise<number[]> {
  const agora = alvo.agoraMs ?? Date.now();
  try {
    const vencidas = await prisma.visitas.findMany({
      where: {
        id_pessoa: Number(alvo.idPessoa),
        id_apartamento: Number(alvo.idApartamento),
        data_entrada: { not: null },
        data_saida: null,
        data_hora_termino: { lt: new Date(agora) },
        ...(alvo.exceto != null ? { id: { not: Number(alvo.exceto) } } : {}),
      },
      include: { pessoa: { select: { nome: true } }, apartamento: { select: { apto: true, bloco: true } } },
      orderBy: { id: 'asc' },
      take: VENCIDAS_MAX,
    });
    const fechadas: number[] = [];
    for (const v of vencidas ?? []) {
      if (await encerrarVisitaVencida(prisma, v, auditoria)) fechadas.push(Number(v.id));
    }
    return fechadas;
  } catch (e: any) {
    logger.warn(`Visitas vencidas da pessoa ${alvo.idPessoa} na unidade ${alvo.idApartamento} não encerradas: ${e?.message ?? e}`);
    return [];
  }
}

/**
 * Visita sobre a qual uma nova liberação (Solicitar, Liberar, vaga) vai agir,
 * sem apagar histórico. Essas ações zeravam data_entrada/data_saida: numa
 * visita já USADA (entrou e saiu) isso sumia com a passagem real do registro;
 * numa visita EM CURSO (pessoa dentro) apagava a entrada de quem ainda está
 * no prédio.
 *  - pessoa dentro → recusa (dar baixa antes);
 *  - visita encerrada → cria uma visita nova, igual à antiga, sem entrada,
 *    saída nem PIN; a tag RFID migra para a nova, para a credencial resolver
 *    a visita ativa;
 *  - visita ainda não usada → a própria.
 */
export async function visitaParaNovaPassagem(
  prisma: any,
  ref: any,
  opts: { idApartamento?: number | null; auditoria?: AuditoriaDoEncerramento } = {},
): Promise<number> {
  // Produção 02/12: a de ontem que ficou com entrada e sem saída (janela vencida) não é "pessoa
  // dentro" para sempre — fecha no fim da janela e a passagem nova nasce como de uma encerrada.
  if (vencidaComEntrada(ref, Date.now()) && (await encerrarVisitaVencida(prisma, ref, opts.auditoria))) {
    const fimRef = ref.data_hora_termino ? new Date(ref.data_hora_termino) : new Date(ref.data_entrada);
    ref = { ...ref, data_saida: fimRef, liberado: 0, codigo_acesso: null };
  }
  if (ref.data_entrada && !ref.data_saida) {
    throw new BadRequestException(
      'Este visitante já está no condomínio. Dê baixa antes de registrar uma nova passagem.',
    );
  }
  // Regressões 11/12 (ponto 4): a janela de ontem não é copiada/reaproveitada — com término no
  // passado (ou sem término), a passagem nova vale a janela padrão a partir de agora.
  const agoraMs = Date.now();
  const janelaNova = janelaVencida(ref, agoraMs)
    ? { data_hora_inicio: new Date(agoraMs), data_hora_termino: terminoPadraoVisita(null, ref.is_prestador, agoraMs, null, diasDaRecorrencia(ref)) }
    : null;
  if (!ref.data_entrada && !ref.data_saida) {
    if (janelaNova) await prisma.visitas.update({ where: { id: Number(ref.id) }, data: janelaNova });
    return Number(ref.id);
  }
  // Visita longa (saiu, segue liberada com término no futuro, PIN mantido): é a
  // própria — uma cópia deixaria DUAS visitas liberadas da mesma Pessoa na
  // mesma unidade, cada uma com um PIN (onda DADOS, item 3). Para outra unidade
  // não: a liberação é desta.
  const mesmaUnidade = opts.idApartamento == null || Number(opts.idApartamento) === Number(ref.id_apartamento);
  if (mesmaUnidade && pinSobreviveASaida(ref)) return Number(ref.id);

  const nova = await prisma.visitas.create({
    data: {
      id_pessoa: ref.id_pessoa,
      id_condominio: ref.id_condominio,
      id_apartamento: ref.id_apartamento,
      user: ref.user ?? null,
      is_visitante: ref.is_visitante,
      is_prestador: ref.is_prestador,
      data_hora_inicio: janelaNova?.data_hora_inicio ?? ref.data_hora_inicio,
      data_hora_termino: janelaNova?.data_hora_termino ?? ref.data_hora_termino,
      data_entrada: null,
      data_saida: null,
      codigo_acesso: null,
      liberado: 0,
      bloqueado: ref.bloqueado ?? 0,
      avisar: ref.avisar ?? 1,
      tag_rfid: ref.tag_rfid ?? null,
      dias_semana: ref.dias_semana ?? null,
      categorias: ref.categorias ?? null,
    },
  });
  if (ref.tag_rfid) {
    await prisma.visitas.update({ where: { id: Number(ref.id) }, data: { tag_rfid: null } });
  }
  return nova.id;
}

/**
 * Visita nova da mesma pessoa em OUTRA unidade, para um pedido de autorização
 * a uma unidade que ela ainda não visitou. Antes a visita de referência era
 * movida de apartamento — levando junto a liberação/PIN da unidade original.
 * Nasce sem entrada, saída, PIN, tag, liberação nem autor (user).
 */
export async function novaVisitaEmOutraUnidade(prisma: any, ref: any, idApartamento: number): Promise<number> {
  if (ref.data_entrada && !ref.data_saida) {
    throw new BadRequestException(
      'Este visitante já está no condomínio. Dê baixa antes de registrar uma nova passagem.',
    );
  }
  const nova = await prisma.visitas.create({
    data: {
      id_pessoa: ref.id_pessoa,
      id_condominio: ref.id_condominio,
      id_apartamento: Number(idApartamento),
      // Quem convidou na unidade de origem não convidou nesta (coluna opcional).
      user: null,
      is_visitante: ref.is_visitante,
      is_prestador: ref.is_prestador,
      data_hora_inicio: ref.data_hora_inicio,
      data_hora_termino: ref.data_hora_termino,
      data_entrada: null,
      data_saida: null,
      codigo_acesso: null,
      liberado: 0,
      bloqueado: ref.bloqueado ?? 0,
      avisar: ref.avisar ?? 1,
      tag_rfid: null,
      dias_semana: ref.dias_semana ?? null,
      categorias: ref.categorias ?? null,
    },
  });
  return nova.id;
}

/**
 * Visita RECORRENTE = a janela da visita (término − início) passa de 24 horas ("Esta semana",
 * "Sempre que vier", prestador mensal). Janela de até 24 h é de um dia, MESMO atravessando a
 * meia-noite: na saída perde a liberação e o PIN (decisão do dono 11/12/2026, vinculante).
 * Substitui a regra anterior `valeAlemDeHoje` (término depois do fim de hoje), que tratava como
 * recorrente a janela padrão de 4 h do console aberta à noite (produção 11/12 22:01: prestador
 * liberado 22:01 → 02:01 saiu às 22:08 e seguiu liberado).
 * Sem início, conta a partir do `created_at`; sem término (ou sem início e sem `created_at`), NÃO é
 * recorrente — na dúvida, a saída revoga.
 */
export function ehJanelaRecorrente(v: {
  data_hora_inicio?: Date | string | null;
  data_hora_termino?: Date | string | null;
  created_at?: Date | string | null;
}): boolean {
  if (!v?.data_hora_termino) return false;
  const base = v.data_hora_inicio ?? v.created_at;
  if (!base) return false;
  const ini = new Date(base).getTime();
  const fim = new Date(v.data_hora_termino).getTime();
  if (Number.isNaN(ini) || Number.isNaN(fim)) return false;
  return fim - ini > DIA_MS;
}

/** Recorrente (janela > 24 h) e ainda não vencida: é o que mantém a liberação na saída. */
export function recorrenteValendo(
  v: { data_hora_inicio?: Date | string | null; data_hora_termino?: Date | string | null; created_at?: Date | string | null },
  agora = Date.now(),
): boolean {
  return ehJanelaRecorrente(v) && new Date(v.data_hora_termino as Date | string).getTime() > agora;
}

/**
 * A visita que sai e continua liberada com término no futuro (recorrente, "Esta semana"/"Sempre que
 * vier" do interfone, vaga vigente) mantém o PIN: ele vale na volta (rodada de correções 30/11, I2).
 */
export function pinSobreviveASaida(v: { liberado?: number | null; data_hora_termino?: Date | string | null }, agora = Date.now()): boolean {
  return v.liberado === 1 && !!v.data_hora_termino && new Date(v.data_hora_termino).getTime() > agora;
}

/**
 * PIN de 6 dígitos sem colisão com nenhuma visita/visitante em aberto — nem com a visita que já
 * saiu e ainda não venceu (término no futuro), MESMO com liberado=0 (segurança 11/12, A5): se ela
 * for religada, o PIN antigo que o visitante guardou no celular não pode abrir para outra pessoa.
 *
 * PIN no facial (o PIN vira o ID do usuário no aparelho): evita também os IDs numéricos que o
 * instalador cadastrou à mão nos faciais do condomínio (`Facial_Devices.ids_alheios`) e os IDs com
 * credencial nossa que ainda pode estar em algum aparelho ('gravada'/'erro', não removida). Sem
 * conseguir ler essas tabelas (banco antigo) segue sem elas: o agente ainda recusa por conflito.
 */
export async function gerarPinUnicoVisita(prisma: any, opts: { idCondominio?: number | null } = {}): Promise<string> {
  const alheios = await idsAlheiosDoCondominio(prisma, opts.idCondominio);
  for (;;) {
    const pin = randomInt(100000, 1000000).toString();
    if (alheios.has(pin)) continue;
    const [emVisitas, emVisitantes, emCredencial] = await Promise.all([
      prisma.visitas.findFirst({
        where: { codigo_acesso: pin, OR: [{ data_saida: null }, { data_hora_termino: { gt: new Date() } }] },
      }),
      prisma.visitantes.findFirst({ where: { codigo_acesso: pin, data_saida: null } }),
      credencialNoFacial(prisma, pin),
    ]);
    if (!emVisitas && !emVisitantes && !emCredencial) return pin;
  }
}

async function idsAlheiosDoCondominio(prisma: any, idCondominio: number | null | undefined): Promise<Set<string>> {
  if (!idCondominio || !prisma?.facial_Devices?.findMany) return new Set();
  try {
    const devices: any[] = await prisma.facial_Devices.findMany({
      where: { id_condominio: Number(idCondominio), tipo: 'facial' },
      select: { ids_alheios: true },
    });
    const out = new Set<string>();
    for (const d of devices ?? []) for (const id of idsAlheiosDoDevice(d)) out.add(id);
    return out;
  } catch {
    return new Set();
  }
}

async function credencialNoFacial(prisma: any, pin: string): Promise<boolean> {
  if (!prisma?.facial_Credenciais?.findFirst) return false;
  try {
    return !!(await prisma.facial_Credenciais.findFirst({
      where: { id_no_aparelho: pin, status: { in: ['gravada', 'erro'] } },
      select: { id: true },
    }));
  } catch {
    return false;
  }
}
