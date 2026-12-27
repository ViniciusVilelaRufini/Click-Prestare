import { BadRequestException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { autorDoToken, idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { IaClient } from '../chat-ia/ia.client';
import { consumirCotaDiaria, limiteCota } from '../common/cota-ia';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { formatarApto } from '../common/formatar-apto.util';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { STATUS_SOLUCIONADO } from '../common/status-ocorrencia.util';
import { consultarDispositivos } from '../dashboard/dispositivos-dashboard';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { PrismaService } from '../prisma/prisma.service';
import { AvisoPorteiro, JANELA_NEGADAS_MS, avisoForaDoHabito, avisoNaoSaiu, avisoNegadas } from './avisos-regras';
import { DIAS_DE_HISTORICO, DIA_MS, HORA_MS } from './calendario';
import { ResumoVisitante, resumirVisitante } from './resumo-visitante';
import { INSTRUCAO_TURNO, NumerosTurno, textoDaIaConferido, textoDoTurno } from './turno-regras';

const VISTO_TTL_MS = 12 * HORA_MS;
const MAX_AVISOS = 20;
const MAX_NOMES = 5;
const JANELA_SAIDAS_MS = 30 * DIA_MS;
/** Com menos entradas que isto, a falta de saídas não prova que o condomínio não as registra. */
const MIN_ENTRADAS_SEM_SAIDA = 5;
export const MAX_RECADO = 1000;
/** Resumos de turno por IA, por condomínio e dia. Sobrescreve: TURNO_IA_COTA_CONDOMINIO_DIA. */
const COTA_TURNO_CONDOMINIO_DIA = 30;
const CHAVE_AVISO = /^(nao_saiu|fora_do_habito|negadas):[\w:-]{1,60}$/;

export interface PessoaDoTurno { nome: string; unidade: string; quando: string }
export interface Passagem { id: number; nome: string; recado: string | null; resumo: string; criado_em: string }
export interface PainelTurno {
  geradoEm: string;
  numeros: NumerosTurno;
  texto: string;
  semSaida: PessoaDoTurno[];
  esperados: PessoaDoTurno[];
  aparelhosFora: string[];
  /** Passagens anteriores, da mais nova para a mais antiga. */
  passagens: Passagem[];
}

const unidadeDe = (a?: { apto: string | null; bloco: string | null } | null) => formatarApto(a?.apto, a?.bloco);

/** Ajuda ao porteiro: resumo do visitante, avisos e passagem de turno. Só informa; nada aqui abre portão. */
@Injectable()
export class AjudaPorteiroService {
  private readonly logger = new Logger(AjudaPorteiroService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly ia?: IaClient,
    @Optional() private readonly agente?: AgentBridgeService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  /** null = não há o que resumir (pessoa de outro condomínio ou banco sem Pessoas/Visitas). */
  async resumoVisitante(idCondominio: number, idPessoa: number, agora = new Date()): Promise<ResumoVisitante | null> {
    if (!pessoasMigrationEnabled(this.prisma)) return null;
    const pessoa = await this.prisma.pessoas.findFirst({ where: { id: idPessoa, id_condominio: idCondominio }, select: { id: true } });
    if (!pessoa) return null;
    const desde = new Date(agora.getTime() - DIAS_DE_HISTORICO * DIA_MS);
    const apartamento = { select: { apto: true, bloco: true } };
    const [visitas, eventos, autorizada] = await Promise.all([
      this.prisma.visitas.findMany({
        where: { id_condominio: idCondominio, id_pessoa: idPessoa, data_entrada: { gte: desde, lte: agora } },
        select: { data_entrada: true, apartamento },
        orderBy: { data_entrada: 'desc' },
        take: 500,
      }),
      this.prisma.acessos_Facial.findMany({
        where: {
          id_condominio: idCondominio,
          evento: 'entrada',
          timestamp: { gte: desde, lte: agora },
          OR: [{ id_pessoa_ref: idPessoa }, { visita: { id_pessoa: idPessoa } }],
        },
        select: { timestamp: true, visita: { select: { apartamento } } },
        orderBy: { timestamp: 'desc' },
        take: 1000,
      }),
      this.prisma.visitas.findFirst({
        where: {
          id_condominio: idCondominio, id_pessoa: idPessoa, auth_status: 'autorizado',
          auth_respondido_por: { not: null }, auth_respondido_em: { gte: desde },
        },
        select: { auth_respondido_em: true, auth_respondido_por: true },
        orderBy: { auth_respondido_em: 'desc' },
      }),
    ]);
    const quem = autorizada?.auth_respondido_por
      ? await this.prisma.users.findUnique({ where: { id: autorizada.auth_respondido_por }, select: { name: true } })
      : null;
    return resumirVisitante(
      [
        ...visitas.map((v) => ({ quando: v.data_entrada as Date, unidade: unidadeDe(v.apartamento) || null })),
        ...eventos.map((e) => ({ quando: e.timestamp, unidade: unidadeDe(e.visita?.apartamento) || null })),
      ],
      quem?.name && autorizada?.auth_respondido_em ? { nome: quem.name, em: autorizada.auth_respondido_em } : null,
    );
  }

  async avisos(idCondominio: number, agora = new Date()): Promise<AvisoPorteiro[]> {
    const migrado = pessoasMigrationEnabled(this.prisma);
    const [parados, foraDoHabito, negadas] = await Promise.all([
      migrado ? this.naoSairam(idCondominio, agora) : [],
      migrado ? this.foraDoHabito(idCondominio, agora) : [],
      this.negadas(idCondominio, agora),
    ]);
    const candidatos = [...parados, ...foraDoHabito];
    const vistos = await Promise.all(candidatos.map((a) => this.estado.obter(this.chaveVisto(idCondominio, a.chave))));
    return [...negadas, ...candidatos.filter((_, i) => !vistos[i])].slice(0, MAX_AVISOS);
  }

  /** "Visto": some do painel para todos os consoles por 12 h. */
  async marcarVisto(idCondominio: number, chave: unknown): Promise<{ ok: true }> {
    if (typeof chave !== 'string' || !CHAVE_AVISO.test(chave)) throw new BadRequestException('Aviso inválido.');
    await this.estado.definir(this.chaveVisto(idCondominio, chave), Date.now(), VISTO_TTL_MS);
    return { ok: true };
  }

  private chaveVisto(idCondominio: number, chave: string): string {
    return `ajuda-aviso:${idCondominio}:${chave}`;
  }

  private async naoSairam(idCondominio: number, agora: Date): Promise<AvisoPorteiro[]> {
    const visitas = await this.prisma.visitas.findMany({
      where: {
        id_condominio: idCondominio,
        data_saida: null,
        data_entrada: { gte: new Date(agora.getTime() - 14 * DIA_MS), lte: agora },
        OR: [{ data_hora_termino: { lt: agora } }, { is_prestador: 1 }],
      },
      select: {
        id: true, data_entrada: true, data_hora_termino: true, is_prestador: true,
        pessoa: { select: { nome: true } },
        apartamento: { select: { apto: true, bloco: true } },
      },
      orderBy: { data_entrada: 'desc' },
      take: 50,
    });
    if (!visitas.length || !(await this.registraSaidas(idCondominio, agora))) return [];
    // Quem entra de novo pela mesma visita só deixa o evento: "dentro desde" vale a entrada mais nova.
    const ultimas = await this.prisma.acessos_Facial.groupBy({
      by: ['id_visita'],
      where: { id_condominio: idCondominio, evento: 'entrada', id_visita: { in: visitas.map((v) => v.id) } },
      _max: { timestamp: true },
    });
    const ultimaPorVisita = new Map(ultimas.map((u) => [u.id_visita, u._max.timestamp]));
    return visitas
      .map((v) => {
        const daVisita = v.data_entrada as Date;
        const doFacial = ultimaPorVisita.get(v.id);
        return avisoNaoSaiu(
          {
            id: v.id, nome: v.pessoa.nome, unidade: unidadeDe(v.apartamento), prestador: v.is_prestador === 1,
            entrada: doFacial && doFacial > daVisita ? doFacial : daVisita, termino: v.data_hora_termino,
          },
          agora,
        );
      })
      .filter((a): a is AvisoPorteiro => !!a);
  }

  /** Sem leitor de saída nem baixa manual, todo mundo pareceria preso lá dentro: o aviso não diria nada. */
  private async registraSaidas(idCondominio: number, agora: Date): Promise<boolean> {
    const janela = { gte: new Date(agora.getTime() - JANELA_SAIDAS_MS), lte: agora };
    const [entradas, saidas] = await Promise.all([
      this.prisma.visitas.count({ where: { id_condominio: idCondominio, data_entrada: janela } }),
      this.prisma.visitas.count({ where: { id_condominio: idCondominio, data_saida: janela } }),
    ]);
    return saidas > 0 || entradas < MIN_ENTRADAS_SEM_SAIDA;
  }

  /** Prestador da administração (Prestadores_servico) e prestador de unidade (Pessoa com visita). */
  private async foraDoHabito(idCondominio: number, agora: Date): Promise<AvisoPorteiro[]> {
    const { inicio } = intervaloHojeBrasilia(agora);
    const base = { id_condominio: idCondominio, evento: 'entrada' };
    const [eventosHoje, visitasHoje] = await Promise.all([
      this.prisma.acessos_Facial.findMany({
        where: { ...base, timestamp: { gte: inicio, lte: agora }, OR: [{ id_prestador: { not: null } }, { visita: { is_prestador: 1 } }] },
        select: { id_prestador: true, id_visita: true, visita: { select: { id_pessoa: true } } },
        take: 300,
      }),
      this.prisma.visitas.findMany({
        where: { id_condominio: idCondominio, is_prestador: 1, data_entrada: { gte: inicio, lte: agora } },
        select: { id: true, id_pessoa: true },
        take: 300,
      }),
    ]);
    const servicos = [...new Set(eventosHoje.map((e) => e.id_prestador).filter((x): x is number => x != null))];
    const visitaDaPessoa = new Map<number, number>();
    for (const e of eventosHoje) if (e.id_prestador == null && e.visita && e.id_visita) visitaDaPessoa.set(e.visita.id_pessoa, e.id_visita);
    for (const v of visitasHoje) visitaDaPessoa.set(v.id_pessoa, v.id);
    const pessoas = [...visitaDaPessoa.keys()];
    if (!servicos.length && !pessoas.length) return [];

    const janela = { gte: new Date(agora.getTime() - DIAS_DE_HISTORICO * DIA_MS), lte: agora };
    const [cadastros, nomes, deServico, dePessoa, visitas] = await Promise.all([
      this.prisma.prestadores_servico.findMany({ where: { id: { in: servicos }, id_condominio: idCondominio }, select: { id: true, nome: true } }),
      this.prisma.pessoas.findMany({ where: { id: { in: pessoas }, id_condominio: idCondominio }, select: { id: true, nome: true } }),
      this.prisma.acessos_Facial.findMany({
        where: { ...base, timestamp: janela, id_prestador: { in: servicos } },
        select: { timestamp: true, id_prestador: true },
        orderBy: { timestamp: 'desc' },
        take: 5000,
      }),
      this.prisma.acessos_Facial.findMany({
        where: { ...base, timestamp: janela, visita: { id_pessoa: { in: pessoas } } },
        select: { timestamp: true, visita: { select: { id_pessoa: true } } },
        orderBy: { timestamp: 'desc' },
        take: 5000,
      }),
      this.prisma.visitas.findMany({
        where: { id_condominio: idCondominio, id_pessoa: { in: pessoas }, data_entrada: janela },
        select: { data_entrada: true, id_pessoa: true },
        orderBy: { data_entrada: 'desc' },
        take: 5000,
      }),
    ]);
    return [
      ...cadastros.map((c) => ({
        chave: `s${c.id}`, nome: c.nome, idVisita: null as number | null,
        chegadas: deServico.filter((e) => e.id_prestador === c.id).map((e) => e.timestamp),
      })),
      ...nomes.map((p) => ({
        chave: `p${p.id}`, nome: p.nome, idVisita: visitaDaPessoa.get(p.id) ?? null,
        chegadas: [
          ...dePessoa.filter((e) => e.visita?.id_pessoa === p.id).map((e) => e.timestamp),
          ...visitas.filter((v) => v.id_pessoa === p.id).map((v) => v.data_entrada as Date),
        ],
      })),
    ]
      .map((p) => avisoForaDoHabito(p, agora))
      .filter((a): a is AvisoPorteiro => !!a);
  }

  private async negadas(idCondominio: number, agora: Date): Promise<AvisoPorteiro[]> {
    const linhas = await this.prisma.acessos_Facial.findMany({
      where: {
        id_condominio: idCondominio,
        evento: 'negado',
        timestamp: { gte: new Date(agora.getTime() - JANELA_NEGADAS_MS), lte: agora },
        // Carro sem cadastro passando na rua é negado a toda hora e não é tentativa.
        dispositivo: { tipo: { not: 'lpr' } },
      },
      select: { id_device: true, timestamp: true, dispositivo: { select: { nome: true } } },
      take: 500,
    });
    const porAparelho = new Map<number, { nome: string; quando: Date[] }>();
    for (const l of linhas) {
      const a = porAparelho.get(l.id_device) ?? { nome: l.dispositivo.nome, quando: [] };
      a.quando.push(l.timestamp);
      porAparelho.set(l.id_device, a);
    }
    const avisos = await Promise.all(
      [...porAparelho].map(async ([id, a]) => {
        // Depois do "Visto" só contam as novas: a segunda leva de tentativas avisa de novo.
        const visto = (await this.estado.obter<number>(this.chaveVisto(idCondominio, `negadas:${id}`)))?.valor ?? 0;
        return avisoNegadas(id, a.nome, a.quando.filter((q) => q.getTime() > visto));
      }),
    );
    return avisos.filter((a): a is AvisoPorteiro => !!a);
  }

  async turno(idCondominio: number, agora = new Date()): Promise<PainelTurno> {
    const migrado = pessoasMigrationEnabled(this.prisma);
    const cond = { id_condominio: idCondominio };
    const dentro = { ...cond, data_entrada: { not: null }, data_saida: null };
    const vencidas = { ...dentro, data_hora_termino: { lt: agora } };
    const esperadas = {
      ...cond, data_entrada: null, data_saida: null, liberado: 1, bloqueado: 0,
      data_hora_inicio: { gte: intervaloHojeBrasilia(agora).inicio, lte: new Date(agora.getTime() + 12 * HORA_MS) },
      data_hora_termino: { gte: agora },
    };
    const pessoasDe = (where: any) =>
      migrado
        ? this.prisma.visitas.findMany({
            where,
            distinct: ['id_pessoa'],
            select: {
              data_entrada: true, data_hora_inicio: true,
              pessoa: { select: { nome: true, tipo_pessoa: true } },
              apartamento: { select: { apto: true, bloco: true } },
            },
            orderBy: { data_hora_inicio: 'asc' },
          })
        : Promise.resolve([]);
    const abertas = { ...cond, status: { notIn: [...STATUS_SOLUCIONADO] } };
    const [pessoas, semSaida, esperados, encomendas, encomendasParadas, ocorrencias, ocorrenciasVencidas, disp, passagens] = await Promise.all([
      pessoasDe(dentro),
      pessoasDe(vencidas),
      pessoasDe(esperadas),
      this.prisma.encomendas.count({ where: { ...cond, status: 'Aguardando' } }),
      this.prisma.encomendas.count({ where: { ...cond, status: 'Aguardando', recebido_em: { lt: new Date(agora.getTime() - 3 * DIA_MS) } } }),
      this.prisma.ocorrencias.count({ where: abertas }),
      this.prisma.ocorrencias.count({ where: { ...abertas, prazo: { lt: agora } } }),
      consultarDispositivos(this.prisma, this.agente, idCondominio, agora),
      this.passagens(idCondominio),
    ]);
    // Mesma conta do cartão "Visitantes" do Dashboard: vale o tipo atual da Pessoa.
    const visitantes = pessoas.filter((p) => p.pessoa.tipo_pessoa === 'visitante').length;
    const fora = [...disp.faciais, ...disp.antenas].filter((d) => d.estado === 'offline' || d.estado === 'sem_sinal').map((d) => d.nome);
    const numeros: NumerosTurno = {
      visitantesDentro: visitantes,
      prestadoresDentro: pessoas.length - visitantes,
      semSaida: semSaida.length,
      esperados: esperados.length,
      encomendas,
      encomendasParadas,
      ocorrencias,
      ocorrenciasVencidas,
      aparelhos: disp.resumo.total,
      aparelhosFora: fora.length,
    };
    const lista = (l: typeof pessoas, quando: 'data_entrada' | 'data_hora_inicio') =>
      l.slice(0, MAX_NOMES).map((p) => ({ nome: p.pessoa.nome, unidade: unidadeDe(p.apartamento), quando: p[quando]?.toISOString() ?? '' }));
    return {
      geradoEm: agora.toISOString(),
      numeros,
      texto: textoDoTurno(numeros, fora.slice(0, MAX_NOMES)),
      semSaida: lista(semSaida, 'data_entrada'),
      esperados: lista(esperados, 'data_hora_inicio'),
      aparelhosFora: fora.slice(0, MAX_NOMES),
      passagens,
    };
  }

  /** Resumo escrito pela IA quando os números dela conferem; senão o da regra fixa. */
  async resumoTurno(idCondominio: number): Promise<{ texto: string; ia: boolean }> {
    const { numeros, texto } = await this.turno(idCondominio);
    if (!this.ia?.isConfigured) return { texto, ia: false };
    try {
      await consumirCotaDiaria(this.estado, [
        { prefixo: `turno-ia:cota:condominio:${idCondominio}`, limite: limiteCota('TURNO_IA_COTA_CONDOMINIO_DIA', COTA_TURNO_CONDOMINIO_DIA) },
      ]);
      // Sem nome de pessoa nem de aparelho: para a IA só vão as contagens.
      const fatos = textoDoTurno(numeros);
      const conferido = textoDaIaConferido(await this.ia.gerarCurto(INSTRUCAO_TURNO, fatos), fatos, numeros);
      if (conferido) return { texto: conferido, ia: true };
      this.logger.warn(`resumo do turno: texto da IA recusado na conferência (cond#${idCondominio})`);
    } catch (e: any) {
      this.logger.warn(`resumo do turno sem IA (cond#${idCondominio}): ${e?.name ?? 'erro'} ${e?.status ?? ''}`);
    }
    return { texto, ia: false };
  }

  async passarTurno(idCondominio: number, user: JwtPayload, recado: unknown): Promise<Passagem> {
    const texto = typeof recado === 'string' ? recado.trim() : '';
    if (texto.length > MAX_RECADO) throw new BadRequestException(`O recado pode ter até ${MAX_RECADO} letras.`);
    // O retrato é refeito aqui: o que fica gravado nunca vem do navegador.
    const painel = await this.turno(idCondominio);
    const nome = String(user?.nome ?? user?.user?.nome ?? user?.user?.name ?? 'Portaria').slice(0, 120);
    let linha: any;
    try {
      linha = await (this.prisma as any).turno_Passagens.create({
        data: {
          id_condominio: idCondominio, id_funcionario: idFuncionarioPortariaDoToken(user), nome,
          recado: texto || null, resumo: painel.texto, numeros: painel.numeros,
        },
      });
    } catch (e: any) {
      this.logger.error(`passagem de turno não gravada (cond#${idCondominio}): ${e?.code ?? e?.message ?? e}`);
      throw new ServiceUnavailableException('Não foi possível gravar a passagem de turno agora. Tente de novo.');
    }
    await this.auditoria.registrar({
      id_condominio: idCondominio, usuario_nome: nome, ...autorDoToken(user),
      acao: 'CREATE', modulo: 'turno', descricao: 'Passou o turno da portaria', detalhes: { id: linha.id },
    });
    return this.paraPassagem(linha);
  }

  private paraPassagem(l: any): Passagem {
    return { id: l.id, nome: l.nome, recado: l.recado ?? null, resumo: l.resumo, criado_em: new Date(l.criado_em).toISOString() };
  }

  /** As últimas. Tabela ainda não criada = nenhuma: o painel do turno continua abrindo. */
  async passagens(idCondominio: number, quantas = 10): Promise<Passagem[]> {
    try {
      const linhas = await (this.prisma as any).turno_Passagens.findMany({
        where: { id_condominio: idCondominio },
        orderBy: { id: 'desc' },
        take: quantas,
      });
      return linhas.map((l: any) => this.paraPassagem(l));
    } catch (e: any) {
      this.logger.error(`passagens de turno não lidas (cond#${idCondominio}): ${e?.code ?? e?.message ?? e}`);
      return [];
    }
  }
}
