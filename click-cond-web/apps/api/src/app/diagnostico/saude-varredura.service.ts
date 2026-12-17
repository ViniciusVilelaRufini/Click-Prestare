import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { executarComLock } from '../common/lock-distribuido';
import { horaBrasilia } from '../common/hora-brasilia.util';
import { ehFotoSoDeRegistro } from '../common/foto-registro.util';
import { lerBiometriaAutorizada } from '../consentimentos/consentimentos.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeService } from './foto-qualidade.service';
import { SaudeService, MAPA_ITEM, resolverCodigo } from './saude.service';
import { refFoto } from './envios.service';
import { comPrazo } from './fichas/ficha-pessoa';
import { baseDoMorador } from './base-morador';
import { RostosColecaoService } from './rostos/rostos-colecao.service';

/** A regra da base do morador mora em `base-morador.ts` (a coleção de rostos a usa sem importar a varredura). */
export { baseDoMorador };

export interface ResumoPassada {
  candidatas: number; semBase: number; iguais: number; avaliadas: number; doCache: number; ruins: number;
  naoVerificadas: number; voltas: number;
  /** Pessoas indexadas na coleção de rostos nesta passada (Entrega C; só vai ao log). */
  indexadas: number;
  parou: 'teto' | 'tempo' | 'teto_dia' | 'desligada' | 'erro' | null;
}

/** 01:00 ≤ hora de Brasília < 05:00. */
export function naJanela(agora: Date): boolean {
  const h = horaBrasilia(agora);
  return h >= 1 && h < 5;
}

const MIN = 60_000;
const ESPERA_BOOT_MS = 10 * MIN;
const PERIODO_MS = 10 * MIN;
const DURACAO_LOCK_MS = 9 * MIN;
/** Teto de relógio de uma passada (o tick tem 10 min e o lock 9). */
const TEMPO_PASSADA_MS = 6 * MIN;
/** Quem rodou há menos disto não é escolhido de novo (uma passada por noite). */
const INTERVALO_MIN_MS = 20 * 60 * MIN;
/** O interruptor do síndico é relido a cada tantas pessoas. */
const RELER_INTERRUPTOR_A_CADA = 20;
const CONCORRENCIA = 2;
const PRAZO_CONSULTA_MS = 4_000;
const PREFIXO_TETO_DIA = 'limite de conferências do dia';

function tetoPorPassada(): number {
  const bruto = (process.env.SAUDE_VARREDURA_POR_COND ?? '').trim();
  const n = Number(bruto);
  return bruto !== '' && Number.isInteger(n) && n >= 0 ? n : 150;
}

type PessoaTipo = 'morador' | 'pessoa' | 'prestador' | 'visitante';
interface Candidata {
  tipo: PessoaTipo; id: number; foto: string;
  /** Base de consentimento: true/false, ou uma consulta (terceiros, um por vez) que pode falhar. */
  base: boolean | (() => Promise<boolean>);
}

/**
 * Varredura noturna (R5): em rodízio, um condomínio por tick, entre 01:00 e 05:00 de Brasília. Avalia no Rekognition só
 * fotos novas ou trocadas de quem tem base de consentimento (spec 8.1: sem base a foto nunca é baixada) e guarda o
 * veredito em `saude_fotos`. Não sincroniza nada: o painel lê ao vivo e o `tickSyncRetry` refaz os pendentes.
 */
@Injectable()
export class SaudeVarreduraService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SaudeVarreduraService.name);
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  /** Relógio da passada (injetável nos testes). */
  agoraMs: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fotos: FotoQualidadeService,
    private readonly terceiros: ConsentimentosTerceirosService,
    private readonly diagnostico: DiagnosticoService,
    private readonly saude: SaudeService,
    @Optional() private readonly colecao?: RostosColecaoService,
  ) {}

  onModuleInit(): void {
    if ((process.env.SAUDE_VARREDURA ?? '').trim() === '0') {
      this.logger.log('Varredura noturna das fotos desligada (SAUDE_VARREDURA=0).');
      return;
    }
    const rodar = () =>
      void executarComLock(this.prisma, 'saude:varredura', async () => {
        await this.tick();
      }, { duracaoMaximaMs: DURACAO_LOCK_MS });
    const boot = setTimeout(rodar, ESPERA_BOOT_MS);
    boot.unref?.();
    const ciclo = setInterval(rodar, PERIODO_MS);
    ciclo.unref?.();
    this.timers.push(boot, ciclo);
  }

  onModuleDestroy(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers = [];
  }

  /** Janela + escolha do condomínio + passada. Nunca lança. */
  async tick(agora: Date = new Date()): Promise<void> {
    try {
      if (!naJanela(agora)) return;
      const id = await this.escolher(agora);
      if (id == null) return;
      const r = await this.passada(id, agora);
      this.logger.log(`Varredura das fotos no condomínio ${id}: ${r.avaliadas} avaliadas, ${r.iguais} iguais, ${r.semBase} sem base, ${r.ruins} ruins, ${r.indexadas} na coleção de rostos, parou=${r.parou ?? 'fim'}.`);
    } catch (e: any) {
      this.logger.warn(`Varredura das fotos falhou: ${e?.message ?? e}`);
    }
  }

  /** Condomínio ativo, com a varredura ligada (R16) e facial ativo, com a passada mais antiga (nunca rodou primeiro). */
  private async escolher(agora: Date): Promise<number | null> {
    const conds: Array<{ id: number }> = await this.prisma.condominios.findMany({
      where: { ativo: 1, saude_varredura: 1, facialDevices: { some: { ativo: 1, tipo: 'facial' } } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (!conds.length) return null;
    const ids = conds.map((c) => c.id);
    const passadas: Array<{ id_condominio: number; iniciada_em: Date }> = await this.prisma.saude_Varreduras.findMany({
      where: { id_condominio: { in: ids } },
      select: { id_condominio: true, iniciada_em: true },
    });
    const ultima = new Map<number, number>();
    for (const p of passadas) {
      const t = new Date(p.iniciada_em).getTime();
      if (t > (ultima.get(p.id_condominio) ?? -Infinity)) ultima.set(p.id_condominio, t);
    }
    const limite = agora.getTime() - INTERVALO_MIN_MS;
    const elegiveis = ids.filter((id) => !ultima.has(id) || ultima.get(id)! < limite);
    if (!elegiveis.length) return null;
    elegiveis.sort((a, b) => (ultima.get(a) ?? -Infinity) - (ultima.get(b) ?? -Infinity) || a - b);
    return elegiveis[0];
  }

  private async ligada(idCondominio: number): Promise<boolean> {
    const c = await this.prisma.condominios.findFirst({ where: { id: idCondominio }, select: { saude_varredura: true } });
    return Number(c?.saude_varredura ?? 0) === 1;
  }

  /** Interruptor lido no meio da passada: erro de leitura conta como desligado (falha fechada, nada fica guardado). */
  private async ligadaOuFecha(idCondominio: number): Promise<boolean> {
    try {
      return await this.ligada(idCondominio);
    } catch (e: any) {
      this.logger.warn(`Varredura: interruptor do condomínio ${idCondominio} ilegível; tratado como desligado: ${e?.message ?? e}`);
      return false;
    }
  }

  async passada(idCondominio: number, agora: Date = new Date()): Promise<ResumoPassada> {
    const r: ResumoPassada = {
      candidatas: 0, semBase: 0, iguais: 0, avaliadas: 0, doCache: 0, ruins: 0, naoVerificadas: 0, voltas: 0, indexadas: 0, parou: null,
    };
    const inicio = this.agoraMs();
    let idLinha: number | null = null;
    let erro: string | null = null;
    try {
      const linha = await this.prisma.saude_Varreduras.create({ data: { id_condominio: idCondominio, iniciada_em: agora }, select: { id: true } });
      idLinha = linha.id;
      await this.percorrer(idCondominio, agora, inicio, r);
      if (r.parou !== 'desligada') {
        r.voltas = await this.marcarVoltas(idCondominio, agora);
      }
    } catch (e: any) {
      r.parou = 'erro';
      erro = String(e?.message ?? e).slice(0, 255);
      this.logger.warn(`Passada da varredura no condomínio ${idCondominio} falhou: ${erro}`);
    }
    if (idLinha != null) {
      await this.prisma.saude_Varreduras.update({
        where: { id: idLinha },
        data: {
          terminada_em: new Date(agora.getTime() + (this.agoraMs() - inicio)),
          candidatas: r.candidatas, sem_base: r.semBase, iguais: r.iguais, avaliadas: r.avaliadas, do_cache: r.doCache,
          ruins: r.ruins, nao_verificadas: r.naoVerificadas, voltas: r.voltas, parou: r.parou ?? 'fim', erro,
        },
      }).catch((e: any) => this.logger.warn(`Não consegui fechar a passada ${idLinha}: ${e?.message ?? e}`));
    }
    return r;
  }

  private async percorrer(idCondominio: number, agora: Date, inicio: number, r: ResumoPassada): Promise<void> {
    const candidatas = await this.candidatas(idCondominio, agora);
    const existentes: Array<{ id: number; pessoa_tipo: string; pessoa_id: number; ref: string }> = await this.prisma.saude_Fotos.findMany({
      where: { id_condominio: idCondominio },
      select: { id: true, pessoa_tipo: true, pessoa_id: true, ref: true },
    });
    const porChave = new Map(existentes.map((e) => [`${e.pessoa_tipo}:${e.pessoa_id}`, e]));

    // Limpeza: linha de pessoa que não existe mais, sem foto ou com foto só de registro.
    const vivas = new Set(candidatas.map((c) => `${c.tipo}:${c.id}`));
    const orfas = existentes.filter((e) => !vivas.has(`${e.pessoa_tipo}:${e.pessoa_id}`)).map((e) => e.id);
    if (orfas.length) await this.prisma.saude_Fotos.deleteMany({ where: { id: { in: orfas }, id_condominio: idCondominio } });
    // Morador que perdeu a base (revogou, menor sem termo): o veredito antigo sai já; base null (não verificável) não apaga.
    const semBase = candidatas.filter((c) => c.tipo === 'morador' && c.base === false).map((c) => c.id);
    if (semBase.length) {
      await this.prisma.saude_Fotos.deleteMany({ where: { id_condominio: idCondominio, pessoa_tipo: 'morador', pessoa_id: { in: semBase } } });
    }

    const teto = tetoPorPassada();
    // Entrega C: o teto do dia da coleção de rostos para só a coleção; as fotos seguem conferidas.
    const colecao = { parada: !this.colecao };
    let proxima = 0;
    let vistas = 0;
    const parar = (motivo: NonNullable<ResumoPassada['parou']>) => {
      if (!r.parou) r.parou = motivo;
    };

    const trabalhar = async () => {
      while (!r.parou && proxima < candidatas.length) {
        if (vistas % RELER_INTERRUPTOR_A_CADA === 0) {
          vistas++;
          if (!(await this.ligadaOuFecha(idCondominio))) {
            parar('desligada');
            return;
          }
        } else {
          vistas++;
        }
        if (this.agoraMs() - inicio > TEMPO_PASSADA_MS) {
          parar('tempo');
          return;
        }
        // O outro trabalhador pode ter pegado a última enquanto este esperava o interruptor.
        if (r.parou || proxima >= candidatas.length) return;
        const c = candidatas[proxima++];
        try {
          await this.uma(idCondominio, c, porChave.get(`${c.tipo}:${c.id}`), teto, r, parar, colecao);
        } catch (e: any) {
          // Erro numa pessoa não para a passada.
          r.naoVerificadas++;
          this.logger.warn(`Varredura: ${c.tipo} ${c.id} falhou: ${e?.message ?? e}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCORRENCIA }, () => trabalhar()));
    // O síndico pode ter desligado com avaliação em voo: relê sempre; desligada, nada fica guardado.
    if (!(await this.ligadaOuFecha(idCondominio))) r.parou = 'desligada';
    if (r.parou === 'desligada') {
      await this.prisma.saude_Fotos.deleteMany({ where: { id_condominio: idCondominio } });
      return;
    }
    // Entrega C: tira da coleção quem não é mais elegível e os FaceIds órfãos.
    if (this.colecao) {
      try {
        const rec = await this.colecao.reconciliar(idCondominio);
        if (rec.removidas || rec.orfas) {
          this.logger.log(`Coleção de rostos do condomínio ${idCondominio}: ${rec.removidas} removidas, ${rec.orfas} órfãs.`);
        }
      } catch (e: any) {
        this.logger.warn(`Coleção de rostos do condomínio ${idCondominio} não reconciliada: ${e?.name ?? 'Error'}`);
      }
    }
  }

  /** Entrega C: confere a pessoa na coleção de rostos (só com base). Erro vira aviso; `teto` para a coleção na passada. */
  private async conferirNaColecao(c: Candidata, r: ResumoPassada, colecao: { parada: boolean }): Promise<void> {
    if (colecao.parada || !this.colecao) return;
    try {
      const res = await this.colecao.conferirPessoa(c.tipo, c.id);
      if (res === 'indexada') r.indexadas++;
      else if (res === 'teto') colecao.parada = true;
    } catch (e: any) {
      this.logger.warn(`Varredura: coleção de rostos de ${c.tipo} ${c.id} não conferida: ${e?.name ?? 'Error'}`);
    }
  }

  private async uma(
    idCondominio: number, c: Candidata, existente: { id: number; ref: string } | undefined, teto: number,
    r: ResumoPassada, parar: (m: NonNullable<ResumoPassada['parou']>) => void, colecao: { parada: boolean } = { parada: true },
  ): Promise<void> {
    let base: boolean | null;
    if (typeof c.base === 'boolean') base = c.base;
    else {
      const b = await comPrazo(c.base, PRAZO_CONSULTA_MS);
      base = b.ok ? b.valor : null;
    }
    if (base === null) {
      // Não deu para conferir a base: não avalia e não apaga; tenta na próxima noite.
      r.naoVerificadas++;
      return;
    }
    if (!base) {
      r.semBase++;
      if (existente) await this.prisma.saude_Fotos.deleteMany({ where: { id: existente.id, id_condominio: idCondominio } });
      return;
    }
    r.candidatas++;
    const ref = refFoto(c.foto);
    if (existente?.ref === ref) {
      r.iguais++;
      await this.conferirNaColecao(c, r, colecao);
      return;
    }
    if (r.avaliadas >= teto) {
      parar('teto');
      return;
    }
    r.avaliadas++;
    const v = await this.fotos.avaliar(c.foto, { origem: 'varredura', idCondominio });
    if (v.doCache) r.doCache++;
    if (v.estado === 'nao_verificado' || v.estado === 'sem_foto') {
      if (v.estado === 'nao_verificado' && String(v.motivo ?? '').startsWith(PREFIXO_TETO_DIA)) {
        r.avaliadas--; // recusada pelo teto do dia: não foi avaliada
        parar('teto_dia');
      } else r.naoVerificadas++;
      return;
    }
    // O síndico pode ter desligado durante a avaliação: nada é gravado com a varredura desligada.
    if (!(await this.ligadaOuFecha(idCondominio))) {
      parar('desligada');
      return;
    }
    if (v.estado === 'ruim') r.ruins++;
    const dados = {
      id_condominio: idCondominio, ref, hash: v.hash ?? null, estado: v.estado,
      motivo: v.estado === 'ruim' ? v.motivo : null, avaliada_em: new Date(),
    };
    await this.prisma.saude_Fotos.upsert({
      where: { pessoa_tipo_pessoa_id: { pessoa_tipo: c.tipo, pessoa_id: c.id } },
      create: { pessoa_tipo: c.tipo, pessoa_id: c.id, ...dados },
      update: dados,
    });
    await this.conferirNaColecao(c, r, colecao);
  }

  /**
   * Candidatas na ordem da R5: moradores (base em lote: aceite, sem a marca do operador, maior ou menor com termo),
   * depois Pessoas, Prestadores_servico e Visitantes com término ≥ agora (declaração aceita + maior, um por vez).
   * Só quem tem foto que serve de rosto (a foto só de registro fica fora).
   */
  private async candidatas(idCondominio: number, agora: Date): Promise<Candidata[]> {
    const comFoto = { foto_pessoa: { not: null } };
    const [moradores, pessoas, prestadores, visitantes] = await Promise.all([
      this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio, ...comFoto },
        select: { id: true, id_user: true, foto_pessoa: true, face_sync_error: true, data_nascimento: true, extra2: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.pessoas.findMany({
        where: { id_condominio: idCondominio, bloqueado: 0, ...comFoto },
        select: { id: true, foto_pessoa: true, tipo_pessoa: true, doc_identificacao: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.prestadores_servico.findMany({
        where: { id_condominio: idCondominio, bloqueado: 0, ...comFoto, OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }] },
        select: { id: true, foto_pessoa: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.visitantes.findMany({
        where: { id_condominio: idCondominio, bloqueado: 0, ...comFoto, data_hora_termino: { gte: agora } },
        select: { id: true, foto_pessoa: true, is_prestador: true, doc_identificacao: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    const serve = (f: string | null | undefined): f is string => !!f && !!String(f).trim() && !ehFotoSoDeRegistro(f);
    const autorizados = await lerBiometriaAutorizada(this.prisma, (moradores as any[]).filter((m) => serve(m.foto_pessoa)).map((m) => m.id_user));

    const out: Candidata[] = [];
    for (const m of moradores as any[]) {
      if (!serve(m.foto_pessoa)) continue;
      const base = baseDoMorador(m, autorizados.get(Number(m.id_user)) === true);
      out.push({ tipo: 'morador', id: m.id, foto: m.foto_pessoa, base });
    }
    const terceiro = (tipo: PessoaTipo, id: number, tipoPessoa: 'visitante' | 'prestador', doc: string | null) =>
      () => this.terceiros.autorizouBiometria({ idCondominio, tipoPessoa, idPessoa: id, doc });
    for (const p of pessoas as any[]) {
      if (!serve(p.foto_pessoa)) continue;
      out.push({ tipo: 'pessoa', id: p.id, foto: p.foto_pessoa, base: terceiro('pessoa', p.id, p.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante', p.doc_identificacao ?? null) });
    }
    for (const s of prestadores as any[]) {
      if (!serve(s.foto_pessoa)) continue;
      out.push({ tipo: 'prestador', id: s.id, foto: s.foto_pessoa, base: terceiro('prestador', s.id, 'prestador', null) });
    }
    for (const v of visitantes as any[]) {
      if (!serve(v.foto_pessoa)) continue;
      out.push({ tipo: 'visitante', id: v.id, foto: v.foto_pessoa, base: terceiro('visitante', v.id, v.is_prestador === 1 ? 'prestador' : 'visitante', v.doc_identificacao ?? null) });
    }
    return out;
  }

  /** R10 no painel: item aberto cujo problema uma execução deu como resolvido nos 7 dias antes → "voltou". */
  private async marcarVoltas(idCondominio: number, agora: Date): Promise<number> {
    const painel = await this.saude.levantar(idCondominio, { semCache: true });
    let voltas = 0;
    for (const g of painel.grupos) {
      const mapa = MAPA_ITEM[g.tipo];
      if (g.naoVerificado || !mapa || mapa.voltou === false) continue;
      for (const it of g.itens) {
        voltas += await this.diagnostico.marcarVoltaDoPainel(idCondominio, mapa.ficha, it.alvo, resolverCodigo(mapa.codigo, it.alvo), agora);
      }
    }
    return voltas;
  }
}
