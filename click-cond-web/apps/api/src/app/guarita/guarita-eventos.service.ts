import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AlertaPlantaoService } from '../plantao/alerta-plantao.service';
import { AlarmePlantaoService } from '../plantao/alarme-plantao.service';
import { chaveDoAlertaGuarita } from '../plantao/alarme-regras';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { ESTADO_TAG, SIGLA_TIPO } from './guarita.constantes';
import {
  EventoGuarita,
  byteParaBloco,
  chaveDedupEvento,
  dataDoEvento,
  decodificarDispositivo,
  decodificarEvento,
} from './guarita-frame.util';
import { unidadeGuaritaDoTexto } from './guarita-comum.util';
import type { GuaritaDoAgente } from './guarita-agente.service';
import { TIPOS_ALERTA_SEGURANCA, registrarAlertaSegurancaGuarita } from './guarita-alerta-seguranca';

/** Máximo de eventos por POST (o agente manda em lotes; o Guarita guarda 8.192). */
const MAX_EVENTOS_POR_LOTE = 2000;
/** Bateria fraca: no máximo um alerta por dispositivo a cada 7 dias. */
const BATERIA_INTERVALO_MS = 7 * 24 * 60 * 60 * 1000;

/** Tipo de alerta da portaria (`Guarita_Alertas.tipo`): nomes curtos, minúsculos, sem acento. */
export const TIPOS_ALERTA = {
  panico: 'panico',
  clonagem: 'clonagem',
  receptoresDesatualizados: 'receptores_desatualizados',
  portaViolada: 'porta_violada',
  portaAberta: 'porta_aberta',
  canalInibido: 'canal_inibido',
  despertaPorteiro: 'desperta_porteiro',
  sdRemovido: 'sd_removido',
  bateriaFraca: 'bateria_fraca',
} as const;

function alertaDoEvento(e: EventoGuarita): { tipo: string; titulo: string } | null {
  switch (e.tipo) {
    case 0x9:
      return { tipo: TIPOS_ALERTA.panico, titulo: e.flags1 === 0xff ? 'Pânico não atendido' : 'Pânico acionado' };
    case 0x8:
      return { tipo: TIPOS_ALERTA.clonagem, titulo: 'Tentativa de clonagem' };
    case 0x7:
      return { tipo: TIPOS_ALERTA.receptoresDesatualizados, titulo: 'Receptores não atualizados' };
    case 0x3:
      return { tipo: TIPOS_ALERTA.despertaPorteiro, titulo: e.flags1 === 0xff ? 'Desperta porteiro não atendido' : 'Desperta porteiro' };
    case 0xa:
      return { tipo: TIPOS_ALERTA.sdRemovido, titulo: e.flags1 === 0xff ? 'Cartão SD do Guarita cheio' : 'Cartão SD do Guarita removido' };
    case 0xc:
      if (e.flags1 === 0xf9) return { tipo: TIPOS_ALERTA.portaViolada, titulo: 'Porta violada' };
      if (e.flags1 === 0xff) return { tipo: TIPOS_ALERTA.portaAberta, titulo: 'Porta aberta' };
      if (e.flags1 === 0xc0) return { tipo: TIPOS_ALERTA.canalInibido, titulo: 'Canal inibido' };
      return null;
    default:
      return null;
  }
}

/** Alertas que também vão ao celular dos responsáveis de plantão. */
const TITULO_PLANTAO: Record<string, string> = {
  [TIPOS_ALERTA.panico]: 'Pânico acionado',
  [TIPOS_ALERTA.portaViolada]: 'Porta violada',
  [TIPOS_ALERTA.portaAberta]: 'Porta aberta',
};
/** Alertas que tocam como alarme que acorda (com "Ciente"); D5: "porta aberta" fica como aviso comum. */
const ALARME_QUE_ACORDA: ReadonlySet<string> = new Set([TIPOS_ALERTA.panico, TIPOS_ALERTA.portaViolada]);
/**
 * Só o evento ao vivo e recente avisa o plantão (revisão final F12): a recuperação relê a memória do
 * Guarita (até 8.192 eventos) e um pânico de dias atrás não pode acordar ninguém de madrugada.
 */
const PLANTAO_EVENTO_RECENTE_MS = 10 * 60_000;
/**
 * N6b (dono 11/12): o mesmo serial abrindo em dois receptores diferentes (outro Guarita ou outro CAN)
 * em menos disto é "possível clone". O mesmo receptor com outro botão não conta (controle de 2 botões).
 */
export const CLONE_JANELA_MS = 30_000;
/** Um alerta de possível clone por serial a cada 10 min (o resto das aberturas só registra). */
const CLONE_ALERTA_INTERVALO_MS = 10 * 60_000;

/**
 * Eventos do Guarita (frames de 16 bytes repassados pelo agente).
 *
 *  - Guarita_Eventos: um por conteúdo (índice único device+chave; a chave
 *    ignora o bit "lido") — duplicata, inclusive de outra instância, é ignorada;
 *  - tipos 0 (acionado) e 1 (passagem) → histórico em Acessos_Facial;
 *  - pânico, clonagem, receptores desatualizados, porta violada/aberta, canal
 *    inibido, desperta porteiro, SD removido e bateria fraca → Guarita_Alertas;
 *  - o resto (ligado, programação pelo PC, acionamento pelo PC...) fica só bruto.
 *
 * Este serviço NÃO depende do FacialService nem da ponte de comandos: nada
 * daqui chega a runWebhook/processAgentEvent/triggerRelay. O Guarita já
 * decidiu e abriu o portão — aqui só se registra.
 *
 * NÃO validado em aparelho.
 */

@Injectable()
export class GuaritaEventosService {
  private readonly logger = new Logger(GuaritaEventosService.name);
  private readonly estado: EstadoCompartilhado;
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Avisos de plantão em segundo plano (revisão final F13): o lote do agente não espera push/SMTP. */
  private readonly pendentes = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    /** Aviso `alerta:novo` no console do prédio e na central (RealtimeModule é global; sem ele, só grava). */
    @Optional() private readonly realtime?: RealtimeGateway,
    /** Avisa os responsáveis de plantão (push e e-mail) dos alarmes que pedem gente. */
    @Optional() private readonly plantao?: AlertaPlantaoService,
    /** Visto no console encerra o alarme que acorda (cascata com "Ciente") deste alerta. */
    @Optional() private readonly alarmes?: AlarmePlantaoService,
  ) {
    this.estado = new EstadoCompartilhado(prisma);
  }

  async registrarEventos(device: GuaritaDoAgente, corpo: unknown): Promise<{ aceitos: number; novos: number }> {
    const b = (corpo ?? {}) as Record<string, unknown>;
    if (!Array.isArray(b.eventos)) throw new BadRequestException('Campo "eventos" inválido.');
    if (b.eventos.length > MAX_EVENTOS_POR_LOTE) throw new BadRequestException('Eventos demais num lote.');
    // 0 (ou ausente) = sem correção: o agente manda 0 quando não leu o relógio.
    const delta = typeof b.relogio_delta_s === 'number' && Number.isFinite(b.relogio_delta_s) ? Math.round(b.relogio_delta_s) : 0;
    // 1. Frames válidos do lote, uma vez cada (a chave ignora o bit "lido").
    const doLote = new Map<string, { frame: string; origem: string; evento: EventoGuarita }>();
    for (const item of b.eventos as unknown[]) {
      const ev = (item ?? {}) as Record<string, unknown>;
      const frame = typeof ev.frame_hex === 'string' ? ev.frame_hex.trim().toUpperCase() : '';
      if (!/^[0-9A-F]{32}$/.test(frame)) continue;
      const chave = chaveDedupEvento(device.id, frame);
      if (doLote.has(chave)) continue;
      doLote.set(chave, { frame, origem: ev.origem === 'recuperacao' ? 'recuperacao' : 'ao_vivo', evento: decodificarEvento(frame) });
    }
    const chaves = [...doLote.keys()];
    if (!chaves.length) return { aceitos: 0, novos: 0 };

    // 2. Uma leitura + um INSERT em lote (a recuperação relê até 8.192 eventos:
    //    os já registrados nem viram INSERT). O índice único (id_device, chave)
    //    continua sendo a defesa entre instâncias (skipDuplicates).
    const existentes = await this.prisma.guarita_Eventos.findMany({
      where: { id_device: device.id, chave: { in: chaves } },
      select: { chave: true, id_acesso: true },
    });
    const jaProcessados = new Set(existentes.filter((x: any) => x.id_acesso != null).map((x: any) => x.chave));
    const jaGravados = new Set(existentes.map((x: any) => x.chave));
    const inserir = chaves.filter((c) => !jaGravados.has(c));
    if (inserir.length) {
      await this.prisma.guarita_Eventos.createMany({
        data: inserir.map((chave) => {
          const x = doLote.get(chave) as { frame: string; origem: string; evento: EventoGuarita };
          return {
            id_condominio: device.id_condominio,
            id_device: device.id,
            chave,
            frame_hex: x.frame,
            ocorrido_em: dataDoEvento(x.evento.dataHora, delta),
            origem: x.origem,
          };
        }),
        skipDuplicates: true,
      });
    }

    // 3. Histórico e alertas: cada evento é REIVINDICADO (id_acesso nulo → 0)
    //    por uma instância só. Falhou no meio: volta a nulo e o reenvio refaz
    //    (antes, o P2002 do reenvio deixava o acesso fora do histórico).
    let novos = 0;
    for (const chave of chaves) {
      if (jaProcessados.has(chave)) continue;
      const x = doLote.get(chave) as { frame: string; origem: string; evento: EventoGuarita };
      const r = await this.prisma.guarita_Eventos.updateMany({
        where: { id_device: device.id, chave, id_acesso: null },
        data: { id_acesso: 0 },
      });
      if (r.count !== 1) continue;
      try {
        await this.processar(device, chave, x.frame, x.evento, dataDoEvento(x.evento.dataHora, delta), x.origem);
        novos++;
      } catch (err: any) {
        await this.prisma.guarita_Eventos.updateMany({ where: { id_device: device.id, chave }, data: { id_acesso: null } }).catch(() => undefined);
        this.logger.warn(`Guarita ${device.id}: evento não registrado no histórico: ${err?.message ?? err}`);
      }
    }
    return { aceitos: chaves.length, novos };
  }

  /**
   * Histórico e alertas de UM evento já reivindicado. `Guarita_Eventos.id_acesso`:
   * nulo = ainda não processado; 0 = processado sem acesso no histórico; > 0 =
   * o acesso em Acessos_Facial.
   */
  private async processar(device: GuaritaDoAgente, chave: string, frame: string, e: EventoGuarita, ocorrido: Date | null, origem: string) {
    if ((e.tipo === 0 || e.tipo === 1) && ocorrido) {
      const acesso = await this.registrarAcesso(device, e, ocorrido);
      if (acesso) {
        await this.prisma.guarita_Eventos.updateMany({ where: { id_device: device.id, chave }, data: { id_acesso: acesso } });
      }
    }
    // N6b: abertura ao vivo (acionado, não negado) confere se o mesmo serial abriu há pouco em outro receptor.
    if (e.tipo === 0 && e.flags1 !== 0xaa && ocorrido && origem !== 'recuperacao') {
      await this.conferirPossivelClone(device, e, ocorrido);
    }
    const alerta = alertaDoEvento(e);
    if (alerta) await this.criarAlerta(device, alerta.tipo, alerta.titulo, e, frame, ocorrido, origem);
    // Bateria (bit 7 de flags0) só vale com RF/TA nos tipos 0 e 9 (no tipo 1 o bit é "sem sentido").
    if ((e.tipo === 0 || e.tipo === 9) && (e.receptorTipo === 1 || e.receptorTipo === 2) && e.bateriaFraca) {
      const chave = `guarita:bateria:${device.id}:${e.receptorTipo}:${e.serialHex}`;
      if (await this.estado.criarSeAusente(chave, true, BATERIA_INTERVALO_MS)) {
        await this.criarAlerta(device, TIPOS_ALERTA.bateriaFraca, 'Bateria fraca', e, frame, ocorrido, origem);
      }
    }
  }

  private async registrarAcesso(device: GuaritaDoAgente, e: EventoGuarita, ocorrido: Date): Promise<number | null> {
    // G6: a passagem só é do dono registrado quando a tag está no Guarita pelo
    // Prestare (`gravado`/`ativo`) E a unidade do evento é a do dono — a do
    // morador ou a do frame confirmado. Tag em conflito/ausente/removendo, ou
    // evento de outra unidade (o mesmo serial gravado para outra pessoa):
    // "Não identificado · unidade X".
    const tag = await this.prisma.tags.findFirst({
      where: {
        id_device: device.id,
        guarita_tipo: e.receptorTipo,
        guarita_serial: e.serialHex,
        guarita_estado: { in: [ESTADO_TAG.gravado, ESTADO_TAG.ativo] },
      },
      select: { id: true, id_condominio: true, guarita_frame: true },
    });
    const veiculo = tag
      ? await this.prisma.veiculos.findFirst({ where: { id_tag: tag.id, ativo: 1 }, select: { id_morador: true } })
      : null;
    const dono = veiculo
      ? await this.prisma.moradores.findUnique({
          where: { id: veiculo.id_morador },
          select: { id: true, nome: true, bloco: true, apartamento: true },
        })
      : null;
    const morador = dono && tag && (await this.mesmaUnidadeDoDono(tag, dono, e)) ? dono : null;
    // Receptor no evento: nibble 0..7; no portão (e no console): CAN 1..8.
    const can = e.receptorNum + 1;
    const portoes = await this.prisma.guarita_Portoes.findMany({
      where: { id_device: device.id, tipo_receptor: e.receptorTipo, num_receptor: can },
      orderBy: { id: 'asc' },
    });
    const portao =
      portoes.find((p: any) => p.botao != null && p.botao === e.botao) ?? portoes.find((p: any) => p.botao == null) ?? null;

    let evento = 'entrada';
    if (e.tipo === 0 && e.flags1 === 0xaa) {
      evento = 'negado';
    } else if (e.tipo === 1 && (e.flags0 & 0x80) === 0) {
      // Passagem com sentido: bits 2..0 pares = entrada (E1A, E2A, E1B, E2B), ímpares = saída.
      evento = (e.flags0 & 0x01) === 1 ? 'saida' : 'entrada';
    } else if (portao?.sentido === 'saida') {
      evento = 'saida';
    }
    const sigla = SIGLA_TIPO[e.receptorTipo] ?? `R${e.receptorTipo}`;
    const nomeDispositivo = String(portao?.nome ?? `${device.nome} · ${sigla} ${can}`).slice(0, 100);
    const dados = {
      id_condominio: device.id_condominio,
      id_device: device.id,
      tipo_dispositivo: 'guarita',
      nome_dispositivo: nomeDispositivo,
      face_id: `G${e.receptorTipo}-${e.serialHex}`,
      tipo_pessoa: morador ? 'morador' : 'desconhecido',
      id_pessoa: morador?.id ?? null,
      nome_pessoa: morador?.nome ?? `Não identificado · unidade ${e.unidade} bloco ${e.bloco}`,
      evento,
      confianca: null,
      timestamp: ocorrido,
    };
    let criado: { id?: number } | null;
    try {
      criado = await this.prisma.acessos_Facial.create({
        data: { ...dados, origem: 'guarita', id_morador: morador?.id ?? null },
      });
    } catch (err: any) {
      // FK de id_morador: o morador foi apagado entre a leitura e a gravação. O evento nunca deixa
      // de ser registrado — regrava só com a origem (mesmo critério do facial). Erro em id_device
      // falha de novo e propaga.
      if (err?.code !== 'P2003' || !morador) throw err;
      this.logger.warn(
        `Guarita ${device.id}: morador ${morador.id} apagado no meio do caminho (${err?.meta?.field_name ?? 'FK'}) — evento regravado sem os ids tipados`,
      );
      criado = await this.prisma.acessos_Facial.create({ data: { ...dados, origem: 'guarita' } });
    }
    return criado?.id ?? null;
  }

  /** A unidade/bloco do evento é a do morador dono ou a do frame confirmado da tag? */
  private async mesmaUnidadeDoDono(
    tag: { id_condominio: number; guarita_frame: string | null },
    dono: { bloco: string | null; apartamento: string | null },
    e: EventoGuarita,
  ): Promise<boolean> {
    // Comparação pelo texto do bloco (o mesmo byteParaBloco dos dois lados).
    const iguais = (unidade: number, bloco: string) => unidade === e.unidade && bloco === e.bloco;
    if (tag.guarita_frame) {
      try {
        const d = decodificarDispositivo(tag.guarita_frame);
        if (iguais(d.unidade, d.bloco)) return true;
      } catch {
        /* frame ilegível: confere só pelo morador */
      }
    }
    const aptos = await this.prisma.apartamentos.findMany({ where: { id_condominio: tag.id_condominio }, select: { bloco: true } });
    const semBlocos = aptos.every((a: any) => !String(a.bloco ?? '').trim());
    const u = unidadeGuaritaDoTexto(dono.bloco, dono.apartamento, semBlocos);
    return u.ok && iguais(u.unidade, byteParaBloco(u.bloco));
  }

  private async criarAlerta(
    device: GuaritaDoAgente,
    tipo: string,
    titulo: string,
    e: EventoGuarita,
    frame: string,
    ocorrido: Date | null,
    origem: string,
  ) {
    const sigla = SIGLA_TIPO[e.receptorTipo];
    const quem = sigla ? ` (${sigla} ${e.serialHex}, unidade ${e.unidade} bloco ${e.bloco})` : '';
    const alerta = await this.prisma.guarita_Alertas.create({
      data: {
        id_condominio: device.id_condominio,
        id_device: device.id,
        tipo,
        descricao: `${titulo} no ${device.nome}${quem}`.slice(0, 255),
        dados: JSON.stringify({
          frame_hex: frame,
          tipo_evento: e.tipo,
          serial: e.serialHex,
          receptor_tipo: e.receptorTipo,
          num_receptor: e.receptorNum + 1,
          unidade: e.unidade,
          bloco: e.bloco,
          ocorrido_em: ocorrido ? ocorrido.toISOString() : null,
        }),
      },
    });
    await this.avisarAlerta(alerta);
    // Fora do avisarAlerta: sem realtime (nenhum console aberto) o responsável ainda precisa saber.
    this.avisarPlantao(device, tipo, alerta.descricao, ocorrido, origem, alerta.id);
  }

  /**
   * Pânico e porta violada/aberta chegam ao celular do responsável; os demais tipos ficam no console.
   * Só ao vivo e recente (F12) e em segundo plano (F13): o dedup fica dentro do AlertaPlantaoService.
   */
  private avisarPlantao(device: GuaritaDoAgente, tipo: string, descricao: string, ocorrido: Date | null, origem: string, idAlerta: number): void {
    const titulo = TITULO_PLANTAO[tipo];
    if (!titulo || !this.plantao) return;
    if (origem === 'recuperacao') return;
    if (ocorrido && this.agora() - ocorrido.getTime() >= PLANTAO_EVENTO_RECENTE_MS) return;
    const p = Promise.resolve()
      .then(() =>
        this.plantao!.avisar({
          idCondominio: device.id_condominio,
          chave: chaveDoAlertaGuarita(tipo, device.id),
          titulo,
          corpo: descricao,
          ...(ocorrido ? { quando: ocorrido } : {}),
          // Pânico e porta violada tocam como alarme; "porta aberta" segue aviso comum (decisão D5).
          ...(ALARME_QUE_ACORDA.has(tipo) ? { alarme: 'alarme' as const } : {}),
          origem: { tipo: 'guarita_alerta' as const, id: idAlerta },
        }),
      )
      .then(
        () => undefined,
        (e) => this.logger.warn(`Guarita: aviso de plantão do alerta ${tipo} falhou: ${(e as Error)?.message ?? e}`),
      )
      .finally(() => this.pendentes.delete(p));
    this.pendentes.add(p);
  }

  /**
   * N6b (decisão do dono 11/12, prof-5): o mesmo serial abriu em dois receptores diferentes (outro
   * Guarita do condomínio ou outro CAN) em menos de 30 s → alerta "possível clone" no console e no
   * plantão, em segundo plano. Falha aqui nunca derruba o registro do evento.
   */
  private async conferirPossivelClone(device: GuaritaDoAgente, e: EventoGuarita, ocorrido: Date): Promise<void> {
    const can = e.receptorNum + 1;
    const chave = `guarita:ultima-abertura:${device.id_condominio}:${e.receptorTipo}:${e.serialHex}`;
    const atual = { d: device.id, n: device.nome, r: can, t: ocorrido.getTime() };
    let anterior: typeof atual | undefined;
    try {
      anterior = (await this.estado.obter<typeof atual>(chave))?.valor;
      // Guarda a mais recente (evento atrasado não apaga a mais nova).
      if (!anterior || atual.t >= anterior.t) await this.estado.definir(chave, atual, CLONE_JANELA_MS * 2);
    } catch (err: any) {
      this.logger.warn(`Guarita ${device.id}: conferência de clone indisponível: ${err?.message ?? err}`);
      return;
    }
    if (!anterior || (anterior.d === atual.d && anterior.r === atual.r)) return;
    const intervalo = Math.abs(atual.t - anterior.t);
    if (intervalo >= CLONE_JANELA_MS) return;
    const marca = `guarita:clone-alertado:${device.id_condominio}:${e.receptorTipo}:${e.serialHex}`;
    if (!(await this.estado.criarSeAusente(marca, true, CLONE_ALERTA_INTERVALO_MS).catch(() => false))) return;

    const sigla = SIGLA_TIPO[e.receptorTipo] ?? `R${e.receptorTipo}`;
    const recente = this.agora() - ocorrido.getTime() < PLANTAO_EVENTO_RECENTE_MS;
    const segundos = Math.max(1, Math.round(intervalo / 1000));
    const p = registrarAlertaSegurancaGuarita(
      { prisma: this.prisma, logger: this.logger, realtime: this.realtime, plantao: recente ? this.plantao : undefined },
      device,
      {
        tipo: TIPOS_ALERTA_SEGURANCA.possivelClone,
        titulo: 'Possível clone de controle/TAG',
        descricao:
          `Possível clone: o mesmo ${sigla} ${e.serialHex} abriu em dois receptores diferentes em ${segundos} s ` +
          `(${anterior.n} receptor ${anterior.r} e ${device.nome} receptor ${can}). Confira o dispositivo com o morador.`,
        chave: `guarita:${TIPOS_ALERTA_SEGURANCA.possivelClone}:${e.receptorTipo}:${e.serialHex}`,
        dados: {
          serial: e.serialHex,
          receptor_tipo: e.receptorTipo,
          aberturas: [
            { id_device: anterior.d, num_receptor: anterior.r, em: new Date(anterior.t).toISOString() },
            { id_device: device.id, num_receptor: can, em: ocorrido.toISOString() },
          ],
        },
        quando: ocorrido,
      },
    )
      .then(() => undefined)
      .finally(() => this.pendentes.delete(p));
    this.pendentes.add(p);
  }

  /** Espera os avisos de plantão em segundo plano (testes). */
  async ociosos(): Promise<void> {
    while (this.pendentes.size) await Promise.all([...this.pendentes]);
  }

  /**
   * `alerta:novo` para o console do prédio e, se o condomínio contratou a central, para a sala
   * `central` (o operador vê vários condomínios: vai junto o nome do condomínio). Só o resumo: os
   * dados brutos do frame ficam no banco. Falha aqui nunca derruba o registro do evento.
   */
  private async avisarAlerta(a: { id: number; id_condominio: number; tipo: string; descricao: string; created_at: Date }) {
    if (!this.realtime) return;
    try {
      const cond = await this.prisma.condominios.findUnique({
        where: { id: a.id_condominio },
        select: { nome: true, central_contratada: true },
      });
      const dados = {
        id: a.id,
        id_condominio: a.id_condominio,
        condominio: cond?.nome ?? '',
        tipo: a.tipo,
        descricao: a.descricao,
        created_at: a.created_at,
      };
      this.realtime.emitirPortaria(a.id_condominio, 'alerta:novo', dados);
      if (cond?.central_contratada === 1) this.realtime.emitirCentral('alerta:novo', dados);
    } catch (e) {
      this.logger.warn(`Guarita: aviso do alerta ${a.id} em tempo real falhou: ${(e as Error)?.message ?? e}`);
    }
  }

  // ------------------------------------------------------------- console

  /** `GET condominios/:id/guarita/alertas?pendentes=1`: alertas do condomínio (100 mais novos). */
  async listarAlertas(idCondominio: number, soPendentes: boolean) {
    const linhas = await this.prisma.guarita_Alertas.findMany({
      where: { id_condominio: Number(idCondominio), ...(soPendentes ? { visto_em: null } : {}) },
      orderBy: { id: 'desc' },
      take: 100,
    });
    return linhas.map((a: any) => {
      let dados: unknown = null;
      try {
        dados = a.dados ? JSON.parse(a.dados) : null;
      } catch {
        dados = null;
      }
      return {
        id: a.id,
        id_device: a.id_device,
        tipo: a.tipo,
        descricao: a.descricao,
        dados,
        created_at: a.created_at,
        visto_em: a.visto_em ?? null,
        visto_por: a.visto_por ?? null,
      };
    });
  }

  /** `POST …/alertas/:idAlerta/visto`. */
  async marcarVisto(idCondominio: number, idAlerta: number, quem: string) {
    const alerta = await this.prisma.guarita_Alertas.findFirst({
      where: { id: Number(idAlerta), id_condominio: Number(idCondominio) },
      select: { id: true },
    });
    if (!alerta) throw new NotFoundException('Alerta não encontrado.');
    await this.prisma.guarita_Alertas.updateMany({
      where: { id: alerta.id, visto_em: null },
      data: { visto_em: new Date(), visto_por: quem },
    });
    // O alarme que acorda deste alerta para de tocar ("Visto no console por X"). Nunca lança.
    await this.alarmes?.resolverPorOrigem('guarita_alerta', alerta.id, quem);
    return { ok: true };
  }
}
