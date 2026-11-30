import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import {
  type EventoComIdPolimorfico,
  type InfoVisitanteDoEvento,
  infoDoEvento,
  resolverInfoVisitantesPorIdAcessoFacial,
} from '../common/acesso-facial-visitante-lookup.util';
import { autorOcorrencia } from '../ocorrencias/autor-ocorrencia.util';
import { formatarApto } from '../common/formatar-apto.util';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { formatarDataHoraBrasilia, horaBrasilia } from '../common/hora-brasilia.util';
import { STATUS_SOLUCIONADO } from '../common/status-ocorrencia.util';
import { origemEfetiva } from '../common/evento-acesso.util';
import {
  ehAberturaPeloInterfone,
  eventoEhDaPessoa,
  idDoEventoEhDaVisita,
  mesmoDonoDoEvento,
} from '../common/acesso-facial-espaco-id.util';
import {
  ABERTURA_DIRETA_ANTES_MS,
  ABERTURA_DIRETA_DEPOIS_MS,
  autorizadoPorDoPedido,
  chamadaDaAberturaDireta,
  fotoDaChamada,
  fotoDoEvento,
  labelDispositivo,
  naoAbriu,
  labelMetodoDispositivo,
  reconhecimentoDoEvento,
  statusDoEvento,
} from './evento-facial.util';

export interface DashboardSummary {
  visitantesAtivos: number;
  prestadoresAtivos: number;
  /** Ocorrências abertas: status diferente de Solucionado, a mesma definição do app. */
  ocorrenciasPendentes: number;
  /** Das abertas, as com prazo vencido ou prioridade alta/crítica (selo "urgente"). */
  ocorrenciasUrgentes?: number;
  /** Das abertas, as com prazo (SLA) vencido: o motivo "N atrasadas" do selo. */
  ocorrenciasAtrasadas?: number;
  /** Das abertas, as de categoria crítica (prioridade 1): o motivo "crítica" do selo. */
  ocorrenciasCriticas?: number;
  encomendasAguardando: number;
  comunicadosRecentes: number;
  totalApartamentos: number;
  totalMoradores: number;
  /** Entradas de visitantes de hoje por hora (0–23), no horário de Brasília. */
  movimentoHoje?: number[];
  /** Totais por dia dos últimos 7 dias (o último é hoje), no horário de Brasília. */
  tendencia7d?: { visitantes: number[]; encomendas: number[]; ocorrencias: number[] };
  ultimosEventos: {
    tipo: string;
    descricao: string;
    quando: string;
    direcao?: 'entrada' | 'saida' | 'negado' | 'bloqueado' | 'offline' | 'online';
    detalhes: {
      id: number;
      nome?: string;
      documento?: string;
      blocoApto?: string;
      tipoPessoa?: 'morador' | 'visitante' | 'prestador' | 'funcionario';
      dataEntrada?: string | null;
      dataSaida?: string;
      autorizadoPor?: string;
      status?: string;
      recebidoDe?: string;
      retiradoPor?: string;
      recebidoPor?: string;
      descricao?: string;
      resposta?: string;
      fotoPessoa?: string;
      fotoDocumento?: string;
      // Novos para Visitante / Acesso Facial
      metodoLiberacao?: 'facial' | 'pin' | 'manual';
      metodoLabel?: string;
      // Texto do subtítulo conforme o tipo de dispositivo do acesso
      // (ex.: "Reconhecido pelo terminal facial", "Lido pelo leitor de tag RFID").
      reconhecimentoLabel?: string;
      tipoDispositivo?: string;
      confianca?: number;
      terminalNome?: string;
      historicoAcessos?: {
        evento: 'entrada' | 'saida' | 'negado';
        timestamp: string;
        metodo: 'facial' | 'pin' | 'manual';
        metodoLabel: string;
        confianca?: number;
        terminalNome?: string;
      }[];
    };
  }[];
}

/**
 * Documento como o card do painel mostra: sempre mascarado (`***.***.*47-25`),
 * para qualquer papel. O CPF inteiro só sai pelas rotas auditadas de revelar.
 */
function documentoDoCard(doc: string | null | undefined): string | undefined {
  const d = (doc ?? '').trim();
  return d ? mascararDocumento(d) : undefined;
}

/**
 * Pessoa no caminho legado (Visitantes, uma linha por visita): documento;
 * sem documento, o nome — cópia da chave privada de VisitantesService.
 */
export function chavePessoaLegado(v: { doc_identificacao?: string | null; nome?: string | null }): string {
  const doc = (v.doc_identificacao ?? '').trim().toLowerCase();
  return doc || `nome:${(v.nome ?? '').trim().toLowerCase()}`;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `incluirFotoDocumento`: a foto do documento (RG) do visitante só sai
   * quando quem pede é síndico (o controller decide pelo token). O padrão é
   * NÃO enviar — quem esquecer de informar o papel não vaza o documento.
   */
  async summary(
    idCondominio: number,
    opts: { incluirFotoDocumento?: boolean; ocorrenciasSoPublicasOuDe?: number } = {},
  ): Promise<DashboardSummary> {
    const incluirFotoDocumento = opts.incluirFotoDocumento === true;
    // Funcionário do app sem a flag `ocorrencias`: as recentes (com descrição e resposta) só
    // públicas + as dele. Os contadores não expõem conteúdo e ficam como estão.
    const recorteOcorrencias =
      opts.ocorrenciasSoPublicasOuDe != null
        ? { OR: [{ publica: true }, { user: opts.ocorrenciasSoPublicasOuDe }] }
        : {};
    const agora = new Date();

    if (!this.prisma.isConnected) {
      return {
        visitantesAtivos: 2,
        prestadoresAtivos: 3,
        ocorrenciasPendentes: 1,
        encomendasAguardando: 2,
        comunicadosRecentes: 0,
        totalApartamentos: 5,
        totalMoradores: 10,
        ultimosEventos: [
          {
            tipo: 'Visitante',
            descricao: 'Carlos Eduardo Pereira entrou — Apto 101A',
            quando: agora.toISOString(),
            detalhes: {
              id: 101,
              nome: 'Carlos Eduardo Pereira',
              documento: 'RG 45.123.890-X',
              blocoApto: 'Apto 101A',
              dataEntrada: agora.toISOString(),
              status: 'No local',
              autorizadoPor: 'Morador',
            }
          },
          {
            tipo: 'Encomenda',
            descricao: 'Pacote Mercado Livre - Caixa Média — Apto 102A',
            quando: agora.toISOString(),
            detalhes: {
              id: 401,
              nome: 'Pacote Mercado Livre - Caixa Média',
              blocoApto: 'Apto 102A',
              recebidoDe: 'Correios / Sedex',
              status: 'Aguardando',
              dataEntrada: agora.toISOString(),
              recebidoPor: 'Sistema',
            }
          }
        ]
      };
    }

    const seteDiasAtras = new Date(agora.getTime() - 7 * 86400_000);
    const oitoDiasAtras = new Date(agora.getTime() - 8 * 86400_000);

    const [
      visitantesAtivos,
      prestadoresAtivos,
      ocorrenciasPendentes,
      ocorrenciasUrgentes,
      ocorrenciasAtrasadas,
      ocorrenciasCriticas,
      encomendasAguardando,
      comunicadosRecentes,
      totalApartamentos,
      totalMoradores,
      ultEntradasVisitantes,
      ultSaidasVisitantes,
      ultEncomendas,
      ultOcorrencias,
      ultAcessosFacial,
      ultAuditLogs,
      entradasRecentes,
      encomendasSemana,
      ocorrenciasSemana,
      passagensFacialSemana,
    ] = await Promise.all([
      // Visitantes ainda no condomínio: entrada registrada mas sem saída registrada, e is_visitante = 1 (ou is_prestador = 0)
      // Conta PESSOAS, não visitas: a mesma pessoa com duas visitas abertas
      // (unidades diferentes) contava 2, e a tela de Visitantes mostra 1
      // "Dentro do condomínio" (agrupa por pessoa).
      pessoasMigrationEnabled(this.prisma)
        ? this.prisma.visitas.findMany({
            select: { id_pessoa: true },
            distinct: ['id_pessoa'],
            where: {
              id_condominio: idCondominio,
              // A Visita preserva o tipo que existia no momento do acesso.
              // Para o dashboard, a classificação atual da Pessoa é a fonte
              // de verdade: um prestador convertido em visitante recorrente
              // precisa aparecer aqui mesmo que a visita antiga tenha
              // `is_prestador = 1`.
              pessoa: { tipo_pessoa: 'visitante' },
              NOT: { data_entrada: null },
              data_saida: null,
            },
          }).then((l) => l.length)
        : this.prisma.visitantes
            .findMany({
              select: { doc_identificacao: true, nome: true },
              where: {
                id_condominio: idCondominio,
                is_prestador: { not: 1 },
                NOT: { data_entrada: null },
                data_saida: null,
              },
            })
            // Mesma chave de pessoa da lista legada (VisitantesService.chavePessoa).
            .then((l) => new Set(l.map(chavePessoaLegado)).size),
      // Prestadores de serviço cadastrados
      this.prisma.prestadores_servico.count({
        where: {
          id_condominio: idCondominio,
        },
      }),
      // Aberta = não solucionada, a mesma conta do app (mobile-auth). Antes só
      // 'Pendente' entrava e o número não batia com o do síndico. Os chamados
      // automáticos de "Dispositivos" continuam contando.
      this.prisma.ocorrencias.count({
        where: { id_condominio: idCondominio, status: { notIn: [...STATUS_SOLUCIONADO] } },
      }),
      // "urgente" só quando há aberta com prazo vencido ou de categoria
      // crítica (prioridade exatamente 1 na escala de Ocorrencias_Categorias;
      // 0 é o padrão de categoria sem valor e 2 é "alta" — nenhum dos dois acende).
      this.prisma.ocorrencias.count({
        where: {
          id_condominio: idCondominio,
          status: { notIn: [...STATUS_SOLUCIONADO] },
          OR: [{ prazo: { lt: agora } }, { categoria: { prioridade: 1 } }],
        },
      }),
      // O selo diz o motivo: as duas contas abaixo separam o prazo vencido da prioridade crítica.
      this.prisma.ocorrencias.count({
        where: { id_condominio: idCondominio, status: { notIn: [...STATUS_SOLUCIONADO] }, prazo: { lt: agora } },
      }),
      this.prisma.ocorrencias.count({
        where: { id_condominio: idCondominio, status: { notIn: [...STATUS_SOLUCIONADO] }, categoria: { prioridade: 1 } },
      }),
      this.prisma.encomendas.count({
        where: { id_condominio: idCondominio, status: 'Aguardando' },
      }),
      this.prisma.comunicados.count({
        where: { id_condominio: idCondominio, created_at: { gte: seteDiasAtras } },
      }),
      this.prisma.apartamentos.count({ where: { id_condominio: idCondominio } }),
      this.prisma.moradores.count({ where: { id_condominio: idCondominio } }),
      // Entradas recentes
      pessoasMigrationEnabled(this.prisma)
        ? this.prisma.visitas.findMany({
            where: {
              id_condominio: idCondominio,
              NOT: { data_entrada: null },
            },
            orderBy: { data_entrada: 'desc' },
            take: 15,
            include: {
              pessoa: true,
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          })
        : this.prisma.visitantes.findMany({
            where: {
              id_condominio: idCondominio,
              NOT: { data_entrada: null },
            },
            orderBy: { data_entrada: 'desc' },
            take: 15,
            include: {
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          }),
      // Saídas recentes
      pessoasMigrationEnabled(this.prisma)
        ? this.prisma.visitas.findMany({
            where: {
              id_condominio: idCondominio,
              NOT: { data_saida: null },
            },
            orderBy: { data_saida: 'desc' },
            take: 15,
            include: {
              pessoa: true,
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          })
        : this.prisma.visitantes.findMany({
            where: {
              id_condominio: idCondominio,
              NOT: { data_saida: null },
            },
            orderBy: { data_saida: 'desc' },
            take: 15,
            include: {
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          }),
      this.prisma.encomendas.findMany({
        where: { id_condominio: idCondominio },
        orderBy: { recebido_em: 'desc' },
        take: 15,
        include: {
          recebidoPor: { select: { name: true } },
          entreguePor: { select: { name: true } },
        },
      }),
      this.prisma.ocorrencias.findMany({
        where: { id_condominio: idCondominio, ...recorteOcorrencias },
        orderBy: { created_at: 'desc' },
        take: 15,
        include: {
          criadoPor: { select: { name: true } },
          categoria: { select: { nome: true } },
          funcionarioPortaria: { select: { nome: true } },
        },
      }),
      // Acessos faciais recentes (terminal facial)
      this.prisma.acessos_Facial.findMany({
        where: { id_condominio: idCondominio },
        orderBy: { timestamp: 'desc' },
        take: 15,
      }),
      // Logs de status dos dispositivos
      this.prisma.auditLog.findMany({
        where: { id_condominio: idCondominio, modulo: 'dispositivos' },
        orderBy: { created_at: 'desc' },
        take: 15,
      }),
      // 8 dias cobrem hoje e os 6 anteriores no calendário de Brasília; o gráfico
      // de hoje e as tendências descartam o que fica de fora.
      pessoasMigrationEnabled(this.prisma)
        ? this.prisma.visitas.findMany({
            where: {
              id_condominio: idCondominio,
              pessoa: { tipo_pessoa: 'visitante' },
              data_entrada: { gte: oitoDiasAtras },
            },
            select: { id: true, id_pessoa: true, data_entrada: true },
          })
        : this.prisma.visitantes.findMany({
            where: {
              id_condominio: idCondominio,
              is_prestador: { not: 1 },
              data_entrada: { gte: oitoDiasAtras },
            },
            select: { id: true, data_entrada: true },
          }),
      this.prisma.encomendas.findMany({
        // `Esperando` é só o aviso do morador: não chegou à portaria.
        where: { id_condominio: idCondominio, recebido_em: { gte: oitoDiasAtras }, status: { not: 'Esperando' } },
        select: { recebido_em: true },
      }),
      this.prisma.ocorrencias.findMany({
        where: { id_condominio: idCondominio, created_at: { gte: oitoDiasAtras } },
        select: { created_at: true },
      }),
      // Passagens de entrada de visitante no facial/leitor e aberturas para ele (interfone,
      // ponte do leitor): a mesma fonte do "Histórico de entradas, saídas e recusas" do
      // visitante. A reentrada na mesma visita só existe aqui (a data_entrada é sobrescrita).
      this.prisma.acessos_Facial.findMany({
        where: {
          id_condominio: idCondominio,
          tipo_pessoa: 'visitante',
          evento: { in: [...EVENTOS_DE_ENTRADA] },
          timestamp: { gte: oitoDiasAtras },
        },
        select: { id_pessoa: true, id_pessoa_ref: true, evento: true, face_id: true, timestamp: true },
      }),
    ]);
    const entradasDeVisitantes = passagensDeEntradaDeVisitantes(
      passagensFacialSemana,
      entradasRecentes,
      pessoasMigrationEnabled(this.prisma),
    );

    // No caminho migrado, `ultEntradasVisitantes`/`ultSaidasVisitantes` vêm
    // de `Visitas` com a `Pessoa` incluída — achata de volta pro mesmo
    // formato que o resto deste método já espera (nome, doc_identificacao,
    // foto_pessoa, foto_documento na raiz do objeto, como em `Visitantes`),
    // pra não duplicar toda a lógica de montagem de eventos abaixo por causa
    // da fonte. `id` continua sendo o id da própria linha (Visita no
    // caminho migrado, Visitantes no legado) — nunca o `pessoa.id`.
    const flatVisitaRow = (v: any) =>
      v.pessoa
        ? {
            ...v,
            nome: v.pessoa.nome,
            doc_identificacao: v.pessoa.doc_identificacao,
            foto_pessoa: v.pessoa.foto_pessoa,
            foto_documento: v.pessoa.foto_documento,
          }
        : v;
    const entradasVisitantesFlat = ultEntradasVisitantes.map(flatVisitaRow);
    const saidasVisitantesFlat = ultSaidasVisitantes.map(flatVisitaRow);

    const ultimosEventos: DashboardSummary['ultimosEventos'] = [];
    // tipo+id da pessoa de cada evento facial (fora da resposta): chave de agrupamento dos negados.
    const identidadeFacial = new WeakMap<object, string>();

    // Para deduplicar: se um visitante teve um acesso facial (entrada ou saída)
    // dentro de ±15s do data_entrada/data_saida, é o mesmo evento físico —
    // mostra só a versão "Acesso Facial" (mais informativa, tem confiança).
    const DEDUP_WINDOW_MS = 15_000;
    const facialKeys = new Set<string>();
    for (const a of ultAcessosFacial) {
      if (a.tipo_pessoa !== 'visitante' && a.tipo_pessoa !== 'prestador') continue;
      // Arredonda timestamp pra janelas de 15s para gerar chave estável
      const bucket = Math.floor(a.timestamp.getTime() / DEDUP_WINDOW_MS);
      const ev = eventoComoEntrada(a.evento);
      // Colunas tipadas (a visita exata e a Pessoa) além do `id_pessoa` legado, que segue gravado.
      const ids = new Set([a.id_pessoa, (a as any).id_visita, (a as any).id_pessoa_ref, (a as any).id_visitante]);
      for (const id of ids) {
        if (id == null) continue;
        facialKeys.add(`${id}:${ev}:${bucket}`);
        facialKeys.add(`${id}:${ev}:${bucket - 1}`);
        facialKeys.add(`${id}:${ev}:${bucket + 1}`);
      }
    }

    // `Acessos_Facial.id_pessoa` não tem espaço único no caminho migrado
    // (ver `resolverInfoVisitantesPorIdAcessoFacial`) — um evento gravado
    // com o id de Pessoa não batia contra `v.id` (id de Visita, que é o que
    // `entradasVisitantesFlat`/`saidasVisitantesFlat` carregam) e a mesma
    // entrada física aparecia duplicada em `ultimosEventos`, com o card
    // "Acesso Facial" mais informativo faltando e a versão "PIN / Manual"
    // sobrando no lugar. `idPessoaAlt` (= `v.pessoa.id`, disponível via
    // include no caminho migrado) cobre o segundo espaço.
    const isDuplicadoFacial = (
      idVisitante: number,
      evento: 'entrada' | 'saida',
      ts: Date | null,
      idPessoaAlt?: number,
    ) => {
      if (!ts) return false;
      const bucket = Math.floor(ts.getTime() / DEDUP_WINDOW_MS);
      if (facialKeys.has(`${idVisitante}:${evento}:${bucket}`)) return true;
      if (idPessoaAlt != null && facialKeys.has(`${idPessoaAlt}:${evento}:${bucket}`)) return true;
      return false;
    };

    // Busca TODOS os acessos faciais dos visitantes que vão aparecer no
    // dashboard, para montar o histórico completo no modal de detalhes.
    // Mesma união de espaços de id do filtro acima: sem incluir
    // `pessoa.id`, um evento gravado nesse espaço nem seria trazido pela
    // query, e nenhuma checagem no consumidor resolveria isso depois.
    const visitanteIds = [
      ...ultEntradasVisitantes.map((v: any) => v.id),
      ...ultSaidasVisitantes.map((v: any) => v.id),
      ...ultEntradasVisitantes.map((v: any) => v.pessoa?.id).filter((id: any): id is number => id != null),
      ...ultSaidasVisitantes.map((v: any) => v.pessoa?.id).filter((id: any): id is number => id != null),
    ];
    const uniqueVisitanteIds = Array.from(new Set(visitanteIds));
    // Histórico: a coluna tipada da Pessoa (ou do Visitante legado) primeiro; o `id_pessoa` só para as
    // linhas antigas, com a coluna NULL.
    const migrado = pessoasMigrationEnabled(this.prisma);
    const idsPessoaHist = Array.from(new Set(
      [...ultEntradasVisitantes, ...ultSaidasVisitantes].map((v: any) => v.pessoa?.id).filter((id: any): id is number => id != null),
    ));
    const idsVisitaHist = Array.from(new Set([...ultEntradasVisitantes, ...ultSaidasVisitantes].map((v: any) => v.id as number)));

    const [todosAcessosFaciaisDosVisitantes, devicesInfo] = await Promise.all([
      uniqueVisitanteIds.length > 0
        ? this.prisma.acessos_Facial.findMany({
            where: {
              id_condominio: idCondominio,
              OR: [
                ...(idsPessoaHist.length > 0 ? [{ id_pessoa_ref: { in: idsPessoaHist } }] : []),
                ...(migrado ? [{ id_visita: { in: idsVisitaHist } }] : [{ id_visitante: { in: idsVisitaHist } }]),
                {
                  id_pessoa_ref: null,
                  id_visita: null,
                  id_visitante: null,
                  tipo_pessoa: 'visitante',
                  id_pessoa: { in: uniqueVisitanteIds },
                },
              ],
            },
            orderBy: { timestamp: 'asc' },
          })
        : Promise.resolve([]),
      this.prisma.facial_Devices.findMany({
        where: { id_condominio: idCondominio },
        select: { id: true, nome: true },
      }),
    ]);

    const deviceById = new Map(devicesInfo.map((d) => [d.id, d.nome]));

    // Agrupa acessos faciais por dono, com o espaço na chave (`p:` Pessoa, `v:` Visita, `t:`
    // Visitante legado): as colunas tipadas dizem o espaço; a linha antiga (sem coluna) o deduz do
    // próprio evento (chavesDoDonoDoEvento). Um mesmo número em espaços diferentes nunca se mistura.
    type AcessoFacialRow = typeof todosAcessosFaciaisDosVisitantes[number];
    const facialPorVisitante = new Map<string, AcessoFacialRow[]>();
    for (const a of todosAcessosFaciaisDosVisitantes) {
      for (const chave of chavesDoDonoDoEvento(a, migrado)) {
        const list = facialPorVisitante.get(chave) ?? [];
        list.push(a);
        facialPorVisitante.set(chave, list);
      }
    }

    // Busca os acessos faciais de um visitante considerando os dois
    // espaços de id possíveis (Visita.id e, no caminho migrado, Pessoa.id),
    // deduplicando por `a.id` (registro do Acessos_Facial) caso os dois
    // agrupamentos acidentalmente apontem pro mesmo evento.
    //
    // Task 20: o número sozinho não diz de quem é o evento — a Visita deste
    // visitante pode ter o mesmo número da Pessoa de outro (e vice-versa).
    // Com a Pessoa conhecida, só fica o evento cujo id bate no espaço em que
    // ele foi gravado (acesso-facial-espaco-id.util): sem isso o histórico do
    // card mostrava passagens de terceiros.
    // Colunas tipadas: a chave já é a do espaço certo. Linha antiga: o critério de sempre.
    const getFaciaisDoVisitante = (idVisita: number, idPessoaAlt?: number): AcessoFacialRow[] => {
      const porVisita = facialPorVisitante.get(`${migrado ? 'v' : 't'}:${idVisita}`) ?? [];
      if (idPessoaAlt == null) return porVisita;
      const porPessoa = facialPorVisitante.get(`p:${idPessoaAlt}`) ?? [];
      const daVisita = new Set([idVisita]);
      const vistos = new Set<number>();
      const combinados: AcessoFacialRow[] = [];
      for (const a of [...porVisita, ...porPessoa]) {
        if (vistos.has(a.id)) continue;
        vistos.add(a.id);
        if (!eventoTipado(a) && !eventoEhDaPessoa(a, idPessoaAlt, daVisita)) continue;
        combinados.push(a);
      }
      return combinados;
    };

    // Decide se uma entrada/saída foi pelo terminal facial e devolve o registro
    const acessoFacialDe = (
      idVisitante: number,
      evento: 'entrada' | 'saida',
      ts: Date | null,
      idPessoaAlt?: number,
    ) => {
      if (!ts) return undefined;
      const acessos = getFaciaisDoVisitante(idVisitante, idPessoaAlt);
      if (acessos.length === 0) return undefined;
      const tsMs = ts.getTime();
      return acessos.find(
        (a) => eventoComoEntrada(a.evento) === evento && Math.abs(a.timestamp.getTime() - tsMs) <= DEDUP_WINDOW_MS,
      );
    };

    // Constrói o histórico cronológico de acessos do visitante
    const buildHistoricoAcessos = (v: {
      id: number;
      data_entrada: Date | null;
      data_saida: Date | null;
      pessoa?: { id: number };
    }) => {
      const idPessoaAlt = v.pessoa?.id;
      const historico: NonNullable<DashboardSummary['ultimosEventos'][number]['detalhes']['historicoAcessos']> = [];

      // Entradas/Saídas por acesso facial (vem da tabela Acessos_Facial)
      const acessosFaciaisDoV = getFaciaisDoVisitante(v.id, idPessoaAlt);
      const faciaisVistos = new Set<number>();
      for (const a of acessosFaciaisDoV) {
        const evento = eventoDoHistorico(a.evento);
        historico.push({
          evento,
          timestamp: a.timestamp.toISOString(),
          metodo: 'facial',
          metodoLabel: labelMetodoDispositivo(a.tipo_dispositivo),
          confianca: a.confianca ?? undefined,
          terminalNome: deviceById.get(a.id_device) ?? `Terminal #${a.id_device}`,
        });
        faciaisVistos.add(a.id);
      }

      // Se a data_entrada/data_saida do visitante NÃO coincide com nenhum
      // acesso facial, foi por PIN ou manual
      if (v.data_entrada && !acessoFacialDe(v.id, 'entrada', v.data_entrada, idPessoaAlt)) {
        historico.push({
          evento: 'entrada',
          timestamp: v.data_entrada.toISOString(),
          metodo: 'pin',
          metodoLabel: 'PIN / Manual',
        });
      }
      if (v.data_saida && !acessoFacialDe(v.id, 'saida', v.data_saida, idPessoaAlt)) {
        historico.push({
          evento: 'saida',
          timestamp: v.data_saida.toISOString(),
          metodo: 'pin',
          metodoLabel: 'PIN / Manual',
        });
      }

      // Ordena cronologicamente (mais recente primeiro)
      historico.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      return historico;
    };

    // Mapear Entradas
    for (const v of entradasVisitantesFlat) {
      if (isDuplicadoFacial(v.id, 'entrada', v.data_entrada, (v as any).pessoa?.id)) continue;
      const aptoStr = v.apartamento
        ? formatarApto(v.apartamento.apto, v.apartamento.bloco)
        : '';
      const dataEvento = v.data_entrada || v.created_at;
      ultimosEventos.push({
        tipo: v.is_prestador === 1 ? 'Prestador' : 'Visitante',
        descricao: aptoStr ? `${v.nome} entrou — ${aptoStr}` : `${v.nome} entrou`,
        quando: dataEvento.toISOString(),
        direcao: 'entrada',
        detalhes: {
          id: v.id,
          nome: v.nome,
          documento: documentoDoCard(v.doc_identificacao) || 'Não informado',
          blocoApto: aptoStr || 'Não informado',
          tipoPessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
          dataEntrada: v.data_entrada ? v.data_entrada.toISOString() : undefined,
          dataSaida: v.data_saida ? v.data_saida.toISOString() : undefined,
          status: v.data_saida ? 'Saída registrada' : 'No local',
          autorizadoPor: v.criadoPor?.name || 'Não informado',
          fotoPessoa: v.foto_pessoa || undefined,
          // Chave AUSENTE (não `undefined`) para quem não é síndico.
          ...(incluirFotoDocumento && v.foto_documento ? { fotoDocumento: v.foto_documento } : {}),
          metodoLiberacao: 'pin',
          metodoLabel: 'PIN / Manual',
          historicoAcessos: buildHistoricoAcessos(v),
        },
      });
    }

    // Mapear Saídas
    for (const v of saidasVisitantesFlat) {
      if (!v.data_saida) continue;
      if (isDuplicadoFacial(v.id, 'saida', v.data_saida, (v as any).pessoa?.id)) continue;
      const aptoStr = v.apartamento
        ? formatarApto(v.apartamento.apto, v.apartamento.bloco)
        : '';
      ultimosEventos.push({
        tipo: v.is_prestador === 1 ? 'Prestador' : 'Visitante',
        descricao: aptoStr ? `${v.nome} saiu — ${aptoStr}` : `${v.nome} saiu`,
        quando: v.data_saida.toISOString(),
        direcao: 'saida',
        detalhes: {
          id: v.id,
          nome: v.nome,
          documento: documentoDoCard(v.doc_identificacao) || 'Não informado',
          blocoApto: aptoStr || 'Não informado',
          tipoPessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
          dataEntrada: v.data_entrada ? v.data_entrada.toISOString() : undefined,
          dataSaida: v.data_saida.toISOString(),
          status: 'Saiu',
          autorizadoPor: v.criadoPor?.name || 'Não informado',
          fotoPessoa: v.foto_pessoa || undefined,
          // Chave AUSENTE (não `undefined`) para quem não é síndico.
          ...(incluirFotoDocumento && v.foto_documento ? { fotoDocumento: v.foto_documento } : {}),
          metodoLiberacao: 'pin',
          metodoLabel: 'PIN / Manual',
          historicoAcessos: buildHistoricoAcessos(v),
        },
      });
    }

    for (const e of ultEncomendas) {
      const aptoStr = formatarApto(e.destinatario_apto, e.destinatario_bloco);
      ultimosEventos.push({
        tipo: 'Encomenda',
        descricao: `${e.descricao} — ${aptoStr}`,
        quando: e.recebido_em.toISOString(),
        detalhes: {
          id: e.id,
          nome: e.descricao,
          blocoApto: aptoStr,
          recebidoDe: e.recebido_de || 'Não informado',
          status: e.status,
          // `Esperando` = o morador só avisou; ainda não chegou na portaria.
          dataEntrada: (e.status || '').toLowerCase() === 'esperando'
            ? null
            : e.recebido_em.toISOString(),
          dataSaida: e.retirado_em ? e.retirado_em.toISOString() : undefined,
          retiradoPor: e.retirado_por || undefined,
          recebidoPor: e.recebidoPor?.name || 'Sistema',
          autorizadoPor: e.entreguePor?.name || undefined,
        },
      });
    }

    for (const o of ultOcorrencias) {
      ultimosEventos.push({
        tipo: 'Ocorrência',
        descricao: o.descricao ?? '—',
        quando: o.created_at.toISOString(),
        detalhes: {
          id: o.id,
          nome: o.categoria?.nome || 'Geral',
          descricao: o.descricao || 'Sem descrição',
          status: o.status,
          dataEntrada: o.created_at.toISOString(),
          autorizadoPor: autorOcorrencia(o.criadoPor?.name, o.categoria?.nome, o.origem, o.funcionarioPortaria?.nome),
          resposta: o.resposta || undefined,
          dataSaida: o.resposta_at ? o.resposta_at.toISOString() : undefined,
        },
      });
    }

    for (const a of ultAuditLogs) {
      const isOffline = a.acao === 'OFFLINE';
      ultimosEventos.push({
        // "Dispositivo", não "Ocorrência": status de aparelho não é chamado e
        // não deve levar à lista de ocorrências nem dizer "Resolvido".
        tipo: 'Dispositivo',
        descricao: a.descricao,
        quando: a.created_at.toISOString(),
        // Evento de status de dispositivo (não é entrada/saída de pessoa):
        // selo próprio Offline/Online, ver dashboard-page.component.ts#direcaoLabel.
        direcao: isOffline ? 'offline' : 'online',
        detalhes: {
          id: a.id,
          nome: 'Dispositivos',
          descricao: a.descricao,
          status: isOffline ? 'Offline' : 'Online',
          dataEntrada: a.created_at.toISOString(),
          autorizadoPor: 'Monitor de Dispositivos',
        },
      });
    }

    // Mapear Acessos faciais (terminal facial)
    // Pra cada acesso, busca a foto e o apto da pessoa (morador ou visitante)
    if (ultAcessosFacial.length > 0) {
      // Pessoa do evento: a coluna tipada primeiro (id_morador → moradores, inclusive `funcionario`;
      // id_prestador → prestadores; visita/Pessoa/Visitante → mapa de visitantes); linha antiga (colunas
      // NULL) segue por `tipo_pessoa` + `id_pessoa`.
      const idsMorador = ultAcessosFacial
        .map((a) => alvoMorador(a))
        .filter((id): id is number => id !== null);
      const eventosVisitante = ultAcessosFacial.filter((a) => alvoVisitante(a) !== null);
      const idsVisitante = eventosVisitante.map((a) => alvoVisitante(a) as number);
      const idsFuncionario = ultAcessosFacial
        .map((a) => alvoPrestador(a))
        .filter((id): id is number => id !== null);

      // Abertura pelo pedido do interfone (face_id `interfone:pedido:<id>`): quem autorizou.
      const idsPedido = Array.from(
        new Set(
          ultAcessosFacial
            .map((a) => origemEfetiva(a))
            .flatMap((o) => (o?.tipo === 'pedido_interfone' ? [o.idPedido] : [])),
        ),
      );

      // Abertura pelo cadastro do porteiro (face_id `interfone:portaria:<idChamada>`): quem atendeu.
      const idsChamadaPortaria = Array.from(
        new Set(
          ultAcessosFacial
            .map((a) => origemEfetiva(a))
            // E pelo cadastro do morador no app (`interfone:morador:<idChamada>`): o morador que atendeu.
            // Abertura direta com `id_chamada`: a chamada exata (a foto do card), sem janela de tempo.
            .flatMap((o) =>
              o?.tipo === 'portaria_interfone' || o?.tipo === 'morador_interfone' || (o?.tipo === 'interfone' && o.idChamada != null)
                ? [o.idChamada as number]
                : [],
            ),
        ),
      );
      type ChamadaPortaria = { id: number; atendida_por_nome: string | null; porta_aberta_por_nome: string | null; foto?: string | null };
      type PedidoInfo = {
        id: number;
        respondido_por_nome: string | null;
        origem: string;
        foto?: string | null;
        chamada?: { foto: string | null } | null;
      };
      type ChamadaAbertaDireto = { id: number; id_facial: number | null; porta_aberta_em: Date | null; foto: string | null };

      // Abertura direta pelo interfone (marca `interfone`, sem id): a chamada é a do mesmo facial
      // aberta naquele instante (ver chamadaDaAberturaDireta), só para a foto do card.
      const abertosDireto = ultAcessosFacial.filter((a) => {
        const o = origemEfetiva(a);
        return o?.tipo === 'interfone' && o.idChamada == null;
      });
      const tempos = abertosDireto.map((a) => a.timestamp.getTime());

      const [moradoresInfo, visitanteDoEvento, funcionariosInfo, pedidosInfo, chamadasPortariaInfo, chamadasDiretoInfo] = await Promise.all([
        idsMorador.length > 0
          ? this.prisma.moradores.findMany({
              where: { id: { in: idsMorador } },
              select: {
                id: true,
                foto_pessoa: true,
                bloco: true,
                apartamento: true,
                user: { select: { photo: true } },
              },
            })
          : Promise.resolve([]),
        // `Acessos_Facial.id_pessoa` é id da Visita ou da Pessoa conforme o
        // evento (resolverInfoVisitantesPorIdAcessoFacial): a info de cada
        // evento vem do espaço em que ELE gravou o id — o mesmo número na
        // Visita de outra pessoa nunca empresta foto/documento/apto.
        pessoasMigrationEnabled(this.prisma)
          ? resolverInfoVisitantesPorIdAcessoFacial(this.prisma, eventosVisitante, idCondominio).then(
              (r) => (a: EventoComIdPolimorfico) => infoDoEvento(r, a),
            )
          : idsVisitante.length > 0
            ? this.prisma.visitantes.findMany({
                where: { id: { in: idsVisitante }, id_condominio: idCondominio },
                select: {
                  id: true,
                  foto_pessoa: true,
                  doc_identificacao: true,
                  apartamento: { select: { bloco: true, apto: true } },
                },
              }).then((rows) => {
                // Legado: tudo é id de Visitantes (sem tipo_pessoa no cadastro); `id_visitante` primeiro.
                const porId = new Map<number, InfoVisitanteDoEvento>(rows.map((v) => [v.id, { ...v, tipo_pessoa: null }]));
                return (a: EventoComIdPolimorfico) => {
                  const id = alvoVisitante(a);
                  return id == null ? undefined : porId.get(id);
                };
              })
            : Promise.resolve((_a: EventoComIdPolimorfico): InfoVisitanteDoEvento | undefined => undefined),
        idsFuncionario.length > 0
          ? this.prisma.prestadores_servico.findMany({
              where: { id: { in: idsFuncionario } },
              select: {
                id: true,
                foto_pessoa: true,
                apartamento: { select: { bloco: true, apto: true } },
              },
            })
          : Promise.resolve([]),
        idsPedido.length > 0 && (this.prisma as any).interfone_Pedidos
          ? Promise.resolve(
              (this.prisma as any).interfone_Pedidos.findMany({
                where: { id: { in: idsPedido }, id_condominio: idCondominio },
                // A foto da chamada do pedido (o recorte aprovado, ou o snapshot) é a foto do card.
                select: { id: true, respondido_por_nome: true, origem: true, foto: true, chamada: { select: { foto: true } } },
              }),
            ).catch(() => [] as PedidoInfo[])
          : Promise.resolve([] as PedidoInfo[]),
        idsChamadaPortaria.length > 0 && (this.prisma as any).interfone_Chamadas
          ? Promise.resolve(
              (this.prisma as any).interfone_Chamadas.findMany({
                where: { id: { in: idsChamadaPortaria }, id_condominio: idCondominio },
                select: { id: true, atendida_por_nome: true, porta_aberta_por_nome: true, foto: true },
              }),
            ).catch(() => [] as ChamadaPortaria[])
          : Promise.resolve([] as ChamadaPortaria[]),
        abertosDireto.length > 0 && (this.prisma as any).interfone_Chamadas
          ? Promise.resolve(
              (this.prisma as any).interfone_Chamadas.findMany({
                where: {
                  id_condominio: idCondominio,
                  id_facial: { in: Array.from(new Set(abertosDireto.map((a) => a.id_device))) },
                  porta_aberta_em: {
                    gte: new Date(Math.min(...tempos) - ABERTURA_DIRETA_ANTES_MS),
                    lte: new Date(Math.max(...tempos) + ABERTURA_DIRETA_DEPOIS_MS),
                  },
                },
                select: { id: true, id_facial: true, porta_aberta_em: true, foto: true },
              }),
            ).catch(() => [] as ChamadaAbertaDireto[])
          : Promise.resolve([] as ChamadaAbertaDireto[]),
      ]);
      const porteiroDaChamada = new Map<number, string>();
      const fotoPorChamada = new Map<number, string>();
      for (const ch of chamadasPortariaInfo as ChamadaPortaria[]) {
        const nome = (ch.atendida_por_nome ?? '').trim() || (ch.porta_aberta_por_nome ?? '').trim();
        if (nome) porteiroDaChamada.set(ch.id, nome);
        const foto = fotoDaChamada(ch.foto);
        if (foto) fotoPorChamada.set(ch.id, foto);
      }

      const moradorById = new Map(moradoresInfo.map((m) => [m.id, m]));
      const pedidoById = new Map<number, PedidoInfo>((pedidosInfo as PedidoInfo[]).map((p) => [p.id, p]));
      // A foto que o facial tirou na chamada que abriu o portão (o recorte aprovado, se houver).
      const fotoDaAbertura = (a: (typeof ultAcessosFacial)[number], origem: ReturnType<typeof origemEfetiva>): string | null => {
        switch (origem?.tipo) {
          case 'portaria_interfone':
          case 'morador_interfone':
            return fotoPorChamada.get(origem.idChamada) ?? null;
          case 'pedido_interfone': {
            const p = pedidoById.get(origem.idPedido);
            return p ? fotoDaChamada(p.chamada?.foto, p.foto) : null;
          }
          case 'interfone':
            if (origem.idChamada != null) return fotoPorChamada.get(origem.idChamada) ?? null;
            return fotoDaChamada(chamadaDaAberturaDireta(a, chamadasDiretoInfo as ChamadaAbertaDireto[])?.foto);
          default:
            return null;
        }
      };
      const funcionarioById = new Map(funcionariosInfo.map((f) => [f.id, f]));

      for (const a of ultAcessosFacial) {
        const confiancaPct = a.confianca != null ? ` · ${Math.round(a.confianca * 100)}%` : '';
        const acao =
          a.evento === 'saida' ? 'saiu' :
          a.evento === 'negado' ? 'tentou acesso (negado)' :
          a.evento === 'acionado_manual' ? 'acionou manualmente' :
          a.evento === 'falha_acionamento' ? 'tentou acionar (falhou)' :
          'entrou';

        // Label do dispositivo conforme o tipo real do acesso (tipo_dispositivo),
        // para não dizer "terminal facial" quando foi catraca/leitor/botoeira.
        const dispLabel = labelDispositivo(a.tipo_dispositivo);          // ex.: "catraca"
        const dispMetodoLabel = labelMetodoDispositivo(a.tipo_dispositivo); // ex.: "Catraca Eletrônica"
        // Abertura sem reconhecimento (pedido/chamada do interfone, QR/PIN, passe de entrega).
        const origem = origemEfetiva(a);
        const pedido = origem?.tipo === 'pedido_interfone' ? pedidoById.get(origem.idPedido) ?? null : null;
        // "Liberado por" o morador só quando o portão abriu (revisão I1).
        const autorDoPedido = pedido && !naoAbriu(a.evento) ? autorizadoPorDoPedido(pedido) : null;
        // Cadastro e abertura pelo porteiro: "Liberado por" o porteiro, só quando o portão abriu.
        const porteiro =
          origem?.tipo === 'portaria_interfone' && !naoAbriu(a.evento) ? porteiroDaChamada.get(origem.idChamada) ?? null : null;
        // Cadastro e abertura pelo morador no app: "Liberado por" o morador, só quando o portão abriu.
        const moradorDaChamada =
          origem?.tipo === 'morador_interfone' && !naoAbriu(a.evento) ? porteiroDaChamada.get(origem.idChamada) ?? null : null;
        const abriu = a.evento === 'acionado_auto' || a.evento === 'acionado_manual';

        let foto: string | undefined;
        let aptoStr = '';
        let documento: string | undefined;
        let tipoPessoaAtual = a.tipo_pessoa;

        const idMor = alvoMorador(a);
        const idVis = alvoVisitante(a);
        const idPre = alvoPrestador(a);
        if (idMor !== null) {
          const m = moradorById.get(idMor);
          foto = m?.foto_pessoa ?? m?.user?.photo ?? undefined;
          if (m?.bloco || m?.apartamento) {
            aptoStr = formatarApto(m?.apartamento, m?.bloco);
          }
        } else if (idVis !== null) {
          const v = visitanteDoEvento(a);
          foto = v?.foto_pessoa ?? undefined;
          documento = documentoDoCard(v?.doc_identificacao);
          if (v?.tipo_pessoa === 'visitante' || v?.tipo_pessoa === 'prestador') {
            tipoPessoaAtual = v.tipo_pessoa;
          }
          if (v?.apartamento) {
            aptoStr = formatarApto(v.apartamento.apto, v.apartamento.bloco);
          }
        } else if (idPre !== null) {
          const f = funcionarioById.get(idPre);
          foto = f?.foto_pessoa ?? undefined;
          if (f?.apartamento) {
            aptoStr = formatarApto(f.apartamento.apto, f.apartamento.bloco);
          }
        }

        // Abertura pelo interfone: o que a câmera captou naquela entrada; senão a foto da Pessoa.
        foto = fotoDoEvento(fotoDaAbertura(a, origem), foto);

        const terminalNome = deviceById.get(a.id_device) ?? `Terminal #${a.id_device}`;
        // Se for visitante ou prestador, monta o histórico completo
        let historicoAcessos:
          | DashboardSummary['ultimosEventos'][number]['detalhes']['historicoAcessos']
          | undefined;
        if (idVis !== null) {
          const v = visitanteDoEvento(a);
          if (v) {
            // Para usar buildHistoricoAcessos precisamos das datas do visitante;
            // visitanteInfo aqui não tem data_entrada/data_saida — vamos buscar
            // direto dos acessos faciais agrupados
            // Os eventos do mesmo dono, pela chave com o espaço (coluna tipada ou, na linha
            // antiga, o espaço em que o evento gravou o id). Task 20: entre duas linhas antigas,
            // só as do MESMO espaço e rosto (mesmoDonoDoEvento) — o mesmo número pode ser a
            // Visita de um e a Pessoa de outro.
            const vistos = new Set<number>();
            const acessosV: AcessoFacialRow[] = [];
            for (const chave of chavesDoDonoDoEvento(a, migrado)) {
              for (const row of facialPorVisitante.get(chave) ?? []) {
                if (vistos.has(row.id)) continue;
                vistos.add(row.id);
                if (migrado && !eventoTipado(a) && !eventoTipado(row) && !mesmoDonoDoEvento(a, row)) continue;
                acessosV.push(row);
              }
            }
            historicoAcessos = acessosV
              .map((row) => ({
                evento: eventoDoHistorico(row.evento),
                timestamp: row.timestamp.toISOString(),
                metodo: 'facial' as const,
                metodoLabel: labelMetodoDispositivo(row.tipo_dispositivo),
                confianca: row.confianca ?? undefined,
                terminalNome: deviceById.get(row.id_device) ?? `Terminal #${row.id_device}`,
              }))
              .sort((x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime());
          }
        }

        ultimosEventos.push({
          tipo: 'Acesso Facial',
          descricao:
            a.tipo_pessoa === 'operador'
              ? `${a.nome_pessoa} ${acao} ${terminalNome}`
              : origem?.tipo === 'pedido_interfone' && a.evento === 'acionado_auto'
                ? a.tipo_pessoa === 'entregador'
                  ? `${a.nome_pessoa} — entrega liberada · ${autorDoPedido ?? 'pelo morador'}`
                  : `${a.nome_pessoa} entrou — ${autorDoPedido ?? 'liberado pelo morador'}`
                : origem?.tipo === 'portaria_interfone' && a.evento === 'acionado_auto'
                  ? a.tipo_pessoa === 'entregador'
                    ? `${a.nome_pessoa} — entrega liberada · pela portaria${porteiro ? ` (${porteiro})` : ''}`
                    : `${a.nome_pessoa} entrou — liberado pela portaria${porteiro ? ` (${porteiro})` : ''}`
                : origem?.tipo === 'morador_interfone' && a.evento === 'acionado_auto'
                  ? `${a.nome_pessoa} entrou — liberado pelo morador${moradorDaChamada ? ` (${moradorDaChamada})` : ''}`
                : origem?.tipo === 'interfone' && a.evento === 'acionado_auto'
                  ? `${a.nome_pessoa} — portão aberto pelo interfone`
                  : `${a.nome_pessoa} ${acao} pelo ${dispLabel}${confiancaPct}`,
          quando: a.timestamp.toISOString(),
          direcao:
            a.evento === 'saida' ? 'saida' :
            a.evento === 'negado' || a.evento === 'falha_acionamento' ? 'negado' :
            'entrada',
          detalhes: {
            id: a.id,
            nome: a.nome_pessoa,
            documento,
            blocoApto: aptoStr || undefined,
            tipoPessoa: tipoPessoaAtual as any,
            status: statusDoEvento(a.evento, dispLabel, origem, a.tipo_pessoa),
            dataEntrada: a.evento === 'entrada' || abriu ? a.timestamp.toISOString() : undefined,
            dataSaida: a.evento === 'saida' ? a.timestamp.toISOString() : undefined,
            autorizadoPor: autorDoPedido ?? porteiro ?? (moradorDaChamada ? `${moradorDaChamada} (morador)` : null) ?? terminalNome,
            descricao: a.confianca != null
              ? `Reconhecido com ${Math.round(a.confianca * 100)}% de confiança`
              : undefined,
            fotoPessoa: foto,
            metodoLiberacao: 'facial',
            metodoLabel: dispMetodoLabel,
            // Subtítulo do card: "Reconhecido pelo terminal facial" / "Lido pelo leitor de tag RFID" /
            // "Liberado pela portaria virtual · o morador autorizou" etc.
            reconhecimentoLabel: reconhecimentoDoEvento(a.evento, a.tipo_dispositivo, origem, pedido, porteiro ?? moradorDaChamada),
            tipoDispositivo: a.tipo_dispositivo || 'facial',
            confianca: a.confianca ?? undefined,
            terminalNome,
            historicoAcessos,
          },
        });
        if (a.id_pessoa !== null) identidadeFacial.set(ultimosEventos[ultimosEventos.length - 1], `${a.tipo_pessoa}:${a.id_pessoa}`);
      }
    }

    // Os 15 mais recentes no geral (aba "Todos") + os 15 de cada tipo: as abas do card filtram
    // esta lista no front, e cortar só no geral deixava "Encomendas"/"Ocorrências" vazias.
    const sortedEvents = selecionarUltimosEventos(agruparEventosRuidosos(ultimosEventos, (e) => identidadeFacial.get(e) ?? null), 15);

    return {
      visitantesAtivos,
      prestadoresAtivos,
      ocorrenciasPendentes,
      ocorrenciasUrgentes,
      ocorrenciasAtrasadas,
      ocorrenciasCriticas,
      encomendasAguardando,
      comunicadosRecentes,
      totalApartamentos,
      totalMoradores,
      movimentoHoje: entradasPorHora(entradasDeVisitantes, agora),
      tendencia7d: {
        visitantes: totaisPorDia(entradasDeVisitantes, agora),
        encomendas: totaisPorDia(encomendasSemana.map((e) => e.recebido_em), agora),
        ocorrencias: totaisPorDia(ocorrenciasSemana.map((o) => o.created_at), agora),
      },
      ultimosEventos: sortedEvents,
    };
  }
}

/**
 * Eventos de `Acessos_Facial` candidatos a entrada: a passagem no facial/leitor e a abertura
 * automática (só a do interfone conta; ver `passagensDeEntradaDeVisitantes`).
 */
const EVENTOS_DE_ENTRADA = ['entrada', 'acionado_auto'] as const;


/**
 * Mesma passagem: eventos de entrada da mesma pessoa a menos de 2 min do primeiro (o facial
 * descarta o reconhecimento nessa janela — JANELA_MESMA_PASSAGEM_MS em facial.service).
 */
const JANELA_PASSAGEM_MS = 120 * 1000;

/**
 * Instantes de entrada de visitantes (uma por passagem), para o "Movimento de hoje" e a tendência.
 * Exportada para teste.
 *
 * Fontes, as mesmas do histórico do visitante: os eventos de entrada em `Acessos_Facial` e a
 * data_entrada atual da visita (entrada pelo console/PIN sem evento no facial). A visita com PIN
 * mantido reaproveita a mesma linha na reentrada e sobrescreve a data_entrada: só os eventos
 * guardam as passagens anteriores.
 *
 * Os ids de `Acessos_Facial.id_pessoa` vêm em dois espaços (migrado): a passagem do
 * facial/leitor grava o id da Visita, e a abertura (interfone, ponte do leitor) o da Pessoa. Os
 * dois viram a mesma chave de pessoa pela visita; sem a flag, tudo é id de `Visitantes`. Eventos
 * da mesma pessoa a menos de 2 min contam uma vez (a entrada no leitor + a abertura da ponte, o
 * interfone + a data_entrada que ele marcou).
 *
 * Fica de fora (revisão da Task 8):
 *  - evento sem `id_pessoa`: abertura do porteiro/central sem a pessoa identificada. Não dá para
 *    juntar com a data_entrada que o porteiro registra depois (contaria a pessoa 2 vezes); a
 *    abertura pelo pedido da IA ganha o id depois (`completarEvento`);
 *  - `acionado_auto` que não veio do interfone: a ponte do leitor abre também na SAÍDA (leitor de
 *    saída), e na entrada a passagem já está no evento 'entrada' do leitor.
 */
export function passagensDeEntradaDeVisitantes(
  acessos: { id_pessoa: number | null; id_pessoa_ref?: number | null; evento: string; face_id?: string | null; timestamp: Date }[],
  visitas: { id: number; id_pessoa?: number | null; data_entrada: Date | null }[],
  migrado: boolean,
): Date[] {
  const pessoaDaVisita = new Map<number, number>();
  if (migrado) {
    for (const v of visitas) if (v.id_pessoa != null) pessoaDaVisita.set(v.id, v.id_pessoa);
  }
  const chaveDaVisita = (id: number) =>
    migrado ? (pessoaDaVisita.has(id) ? `p:${pessoaDaVisita.get(id)}` : `v:${id}`) : `v:${id}`;

  const instantesPorChave = new Map<string, number[]>();
  const anotar = (chave: string, d: Date) => {
    const lista = instantesPorChave.get(chave) ?? [];
    lista.push(new Date(d).getTime());
    instantesPorChave.set(chave, lista);
  };
  for (const a of acessos) {
    // Coluna tipada da Pessoa (eventos-origem-pessoa): a chave sem adivinhar o espaço do `id_pessoa`.
    const ref = migrado ? a.id_pessoa_ref : null;
    if (ref != null && (a.evento === 'entrada' || (a.evento === 'acionado_auto' && ehAberturaPeloInterfone(a.face_id)))) {
      anotar(`p:${ref}`, a.timestamp);
      continue;
    }
    if (a.id_pessoa == null) continue;
    if (a.evento === 'entrada') {
      anotar(chaveDaVisita(a.id_pessoa), a.timestamp);
    } else if (a.evento === 'acionado_auto' && ehAberturaPeloInterfone(a.face_id)) {
      anotar(migrado ? `p:${a.id_pessoa}` : `v:${a.id_pessoa}`, a.timestamp);
    }
  }
  for (const v of visitas) {
    if (v.data_entrada) anotar(chaveDaVisita(v.id), v.data_entrada);
  }

  const passagens: Date[] = [];
  for (const instantes of instantesPorChave.values()) {
    instantes.sort((x, y) => x - y);
    let inicio: number | null = null;
    for (const t of instantes) {
      if (inicio === null || t - inicio >= JANELA_PASSAGEM_MS) {
        inicio = t;
        passagens.push(new Date(t));
      }
    }
  }
  return passagens.sort((x, y) => x.getTime() - y.getTime());
}

/** Totais por dia dos últimos `dias` dias (o último é hoje), no calendário de Brasília. */
export function totaisPorDia(datas: (Date | null)[], agora: Date, dias = 7): number[] {
  const chave = (d: Date) => formatarDataHoraBrasilia(d).slice(0, 10);
  const indice = new Map<string, number>();
  for (let i = 0; i < dias; i++) {
    indice.set(chave(new Date(agora.getTime() - (dias - 1 - i) * 86400_000)), i);
  }
  const totais = new Array<number>(dias).fill(0);
  for (const d of datas) {
    const i = d ? indice.get(chave(new Date(d))) : undefined;
    if (i !== undefined) totais[i]++;
  }
  return totais;
}

/** Conta as entradas de hoje por hora (0–23), no calendário de Brasília. */
export function entradasPorHora(datas: (Date | null)[], agora: Date): number[] {
  const hoje = formatarDataHoraBrasilia(agora).slice(0, 10);
  const horas = new Array<number>(24).fill(0);
  for (const d of datas) {
    if (d && formatarDataHoraBrasilia(d).slice(0, 10) === hoje) horas[horaBrasilia(new Date(d))]++;
  }
  return horas;
}

type EventoPessoa = {
  tipo_pessoa?: string | null; id_pessoa?: number | null; id_morador?: number | null; id_prestador?: number | null;
  id_visita?: number | null; id_pessoa_ref?: number | null; id_visitante?: number | null;
};
const idOuNull = (n: number | null | undefined): number | null => (typeof n === 'number' ? n : null);

/** Morador do evento: a coluna tipada (vale também para `funcionario`); senão o legado `morador` + `id_pessoa`. */
function alvoMorador(a: EventoPessoa): number | null {
  if (a.id_morador != null) return a.id_morador;
  if (a.id_prestador != null || a.id_visita != null || a.id_pessoa_ref != null || a.id_visitante != null) return null;
  return a.tipo_pessoa === 'morador' ? idOuNull(a.id_pessoa) : null;
}

/** Prestador do evento: `id_prestador`; senão o legado `funcionario` + `id_pessoa` (Prestadores_servico). */
function alvoPrestador(a: EventoPessoa): number | null {
  if (a.id_morador != null) return null;
  if (a.id_prestador != null) return a.id_prestador;
  if (a.id_visita != null || a.id_pessoa_ref != null || a.id_visitante != null) return null;
  return a.tipo_pessoa === 'funcionario' ? idOuNull(a.id_pessoa) : null;
}

/** Visitante/prestador-pessoa do evento: visita exata (apto certo) > Pessoa > Visitante legado > `id_pessoa` antigo. */
function alvoVisitante(a: EventoPessoa): number | null {
  if (a.id_morador != null || a.id_prestador != null) return null;
  const col = a.id_visita ?? a.id_pessoa_ref ?? a.id_visitante;
  if (col != null) return col;
  return a.tipo_pessoa === 'visitante' || a.tipo_pessoa === 'prestador' ? idOuNull(a.id_pessoa) : null;
}

/** O evento tem alguma coluna tipada de pessoa (escrito pela API nova ou pelo backfill)? */
function eventoTipado(a: EventoPessoa): boolean {
  return a.id_pessoa_ref != null || a.id_visita != null || a.id_visitante != null || a.id_morador != null || a.id_prestador != null;
}

/**
 * Chaves do dono de um evento de visitante, com o espaço do id: `p:` Pessoa, `v:` Visita, `t:`
 * Visitante legado. Colunas tipadas quando houver; linha antiga (todas NULL): o `id_pessoa` no
 * espaço em que o evento o gravou (`idDoEventoEhDaVisita` no caminho migrado; sem a flag, sempre
 * `Visitantes`). Exportada para teste.
 */
export function chavesDoDonoDoEvento(
  a: EventoPessoa & { evento?: string | null; nome_pessoa?: string | null },
  migrado: boolean,
): string[] {
  if (eventoTipado(a)) {
    const chaves: string[] = [];
    if (a.id_pessoa_ref != null) chaves.push(`p:${a.id_pessoa_ref}`);
    if (a.id_visita != null) chaves.push(`v:${a.id_visita}`);
    if (a.id_visitante != null) chaves.push(`t:${a.id_visitante}`);
    return chaves;
  }
  if (a.id_pessoa == null) return [];
  if (!migrado) return [`t:${a.id_pessoa}`];
  return [idDoEventoEhDaVisita(a.evento ?? '', a.nome_pessoa) ? `v:${a.id_pessoa}` : `p:${a.id_pessoa}`];
}

/** Evento no histórico do visitante: falha ao acionar não é entrada (revisão I1). */
function eventoDoHistorico(evento: string): 'entrada' | 'saida' | 'negado' {
  if (evento === 'saida') return 'saida';
  if (naoAbriu(evento)) return 'negado';
  return 'entrada';
}

/** Abertura (`acionado_auto`/`acionado_manual`) conta como entrada para casar com a entrada da visita. */
function eventoComoEntrada(evento: string): string {
  return evento === 'acionado_auto' || evento === 'acionado_manual' ? 'entrada' : evento;
}

/**
 * Últimos eventos do card do dashboard: os `n` mais recentes no geral (o front mostra estes na aba
 * "Todos") mais os `n` mais recentes de cada tipo (as abas filtram por tipo no front), sem repetir,
 * em ordem decrescente. Exportada para teste.
 */
export function selecionarUltimosEventos<T extends { tipo: string; quando: string }>(eventos: T[], n: number): T[] {
  const ordenados = [...eventos].sort((a, b) => new Date(b.quando).getTime() - new Date(a.quando).getTime());
  const escolhidos = new Set<T>(ordenados.slice(0, n));
  const porTipo = new Map<string, number>();
  for (const e of ordenados) {
    const k = porTipo.get(e.tipo) ?? 0;
    if (k < n) {
      escolhidos.add(e);
      porTipo.set(e.tipo, k + 1);
    }
  }
  return ordenados.filter((e) => escolhidos.has(e));
}

const JANELA_OSCILACAO_MS = 60_000;
const TETO_OSCILACAO_MS = 10 * 60_000;
const JANELA_NEGADOS_MS = 5 * 60_000;
/** Nomes-padrão do terminal: não identificam ninguém, então nunca agrupam. */
const NOME_PADRAO = /^(desconhecid[oa]|n[aã]o reconhecid[oa]|n[aã]o identificad[oa]|visitante|unknown|stranger|sem nome|-|—)$/i;

/**
 * Tira o ruído de "Últimos eventos". Dispositivo: offline/online ALTERNADOS do mesmo aparelho, com
 * menos de 60 s entre vizinhos e no máximo 10 min por grupo, viram "oscilou (Ns)" (se o último
 * estado for offline, "e segue offline"); dois offline seguidos não são oscilação. Negados: mesma
 * pessoa (`identidadeNegado`, ex. tipo+id; sem ela, o nome, desde que não seja vazio nem padrão) e
 * mesmo motivo em até 5 min viram "N tentativas negadas". Mantém a ordem decrescente; o evento
 * resultante usa o horário e os detalhes do mais recente do grupo. Exportada para teste.
 */
export function agruparEventosRuidosos<
  T extends { tipo: string; descricao: string; quando: string; direcao?: string; detalhes: { nome?: string; status?: string } },
>(eventos: T[], identidadeNegado?: (e: T) => string | null): T[] {
  const ms = (e: T) => new Date(e.quando).getTime();
  const ordenados = [...eventos].sort((a, b) => ms(b) - ms(a));
  const motivoDe = (e: T) => /^.*? \(([^)]*)\) tentou acesso/.exec(e.descricao)?.[1] ?? '';
  const aparelhoDe = (e: T) => /"([^"]+)"/.exec(e.descricao)?.[1];
  const chave = (e: T): string | null => {
    if (e.tipo === 'Dispositivo') {
      const n = aparelhoDe(e);
      return n && (e.direcao === 'offline' || e.direcao === 'online') ? `disp:${n}` : null;
    }
    if (e.tipo === 'Acesso Facial' && e.direcao === 'negado') {
      const nome = (e.detalhes?.nome ?? '').trim();
      if (!nome || NOME_PADRAO.test(nome)) return null;
      const id = identidadeNegado?.(e);
      if (identidadeNegado && id === null) return null; // rosto sem pessoa identificada
      return `neg:${id ?? nome}:${motivoDe(e)}`;
    }
    return null;
  };

  // Do mais antigo ao mais novo, ligando cada evento ao grupo aberto da mesma chave.
  const grupos: T[][] = [];
  const aberto = new Map<string, T[]>();
  for (const e of [...ordenados].reverse()) {
    const k = chave(e);
    if (!k) {
      grupos.push([e]);
      continue;
    }
    const g = aberto.get(k);
    const ult = g?.[g.length - 1];
    const cabe =
      !!g && !!ult &&
      (e.tipo === 'Dispositivo'
        ? ms(e) - ms(ult) < JANELA_OSCILACAO_MS && ms(e) - ms(g[0]) <= TETO_OSCILACAO_MS && e.direcao !== ult.direcao
        : ms(e) - ms(ult) < JANELA_NEGADOS_MS);
    if (cabe) {
      g!.push(e);
    } else {
      const novo = [e];
      aberto.set(k, novo);
      grupos.push(novo);
    }
  }

  const saida = grupos.map((g): T => {
    if (g.length < 2) return g[0];
    const ultimo = g[g.length - 1];
    if (ultimo.tipo === 'Dispositivo') {
      const seg = Math.round((ms(ultimo) - ms(g[0])) / 1000);
      const fim = ultimo.direcao === 'offline' ? ' e segue offline' : '';
      return { ...ultimo, descricao: `O dispositivo "${aparelhoDe(ultimo) ?? ''}" oscilou (${seg}s)${fim}` };
    }
    const motivo = motivoDe(ultimo);
    return {
      ...ultimo,
      descricao: `${ultimo.detalhes.nome} — ${g.length} tentativas negadas${motivo ? ` (${motivo})` : ''}`,
    };
  });
  return saida.sort((a, b) => ms(b) - ms(a));
}
