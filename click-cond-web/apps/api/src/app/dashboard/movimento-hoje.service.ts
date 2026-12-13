import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { espacoDoEvento, infoDoEvento, resolverInfoVisitantesPorIdAcessoFacial } from '../common/acesso-facial-visitante-lookup.util';
import { formatarApto } from '../common/formatar-apto.util';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { origemEfetiva } from '../common/evento-acesso.util';
import { alvoMorador, alvoPrestador, alvoVisitante } from './alvo-evento.util';
import { labelDispositivo, reconhecimentoDoEvento, statusDoEvento } from './evento-facial.util';
import {
  CategoriaMovimento,
  DirecaoMovimento,
  MetodoMovimento,
  PorCategoria,
  Passagem,
  agregarMovimento,
  categoriaDaVisita,
  metodoDoEvento,
  passagensDoMovimento,
  topUnidades,
} from './movimento-hoje.util';

/** Uma passagem de hoje na linha do tempo do painel expandido. */
export interface EventoMovimento {
  /** `f:<id do Acessos_Facial>`, `ve:<id da visita>` (entrada) ou `vs:<id da visita>` (saída). */
  chave: string;
  quando: string;
  direcao: DirecaoMovimento;
  categoria: CategoriaMovimento;
  metodo: MetodoMovimento;
  metodoLabel: string;
  nome: string;
  /** Chave em `fotos` (a mesma pessoa aparece várias vezes no dia; a foto vai uma vez só). */
  foto?: string;
  unidade?: string;
  idApartamento?: number;
  /** Visita (Visitas.id migrado; Visitantes.id legado): abre a ficha completa na tela de Visitantes. */
  idVisita?: number;
  terminal?: string;
  confianca?: number;
  /** Texto do status do evento (o mesmo do card "Acesso Facial"). */
  status?: string;
  /** Subtítulo da ficha ("Reconhecido pelo terminal facial", "Liberado pela portaria virtual"...). */
  subtitulo?: string;
  autorizadoPor?: string;
}

export interface MovimentoHoje {
  /** "AAAA-MM-DD" de hoje em Brasília. */
  dia: string;
  /** Hora atual (0–23) em Brasília: a comparação "até agora" vai até ela. */
  horaAtual: number;
  entradas: PorCategoria;
  saidas: PorCategoria;
  /** Entradas de ontem, por hora. */
  ontem: PorCategoria;
  /** Média das entradas dos 7 dias anteriores a hoje, por hora (uma casa decimal). */
  media7d: PorCategoria;
  /** Passagens de hoje, da mais recente para a mais antiga. */
  eventos: EventoMovimento[];
  /** Linha do tempo cortada em MAX_EVENTOS (os agregados contam tudo). */
  truncado: boolean;
  fotos: Record<string, string>;
  topUnidades: { idApartamento: number | null; unidade: string; total: number }[];
}

/** Teto da linha do tempo do dia (os agregados contam tudo). */
export const MAX_EVENTOS = 1500;

const EVENTOS_DE_PASSAGEM = ['entrada', 'saida', 'acionado_auto', 'acionado_manual'];

export type Facial = {
  id: number; timestamp: Date; evento: string; tipo_pessoa: string; id_pessoa: number | null; nome_pessoa: string;
  face_id: string | null; origem: string | null; tipo_dispositivo: string | null; id_device: number; confianca: number | null;
  id_chamada: number | null; id_pedido: number | null; id_morador: number | null; id_pessoa_ref: number | null;
  id_visita: number | null; id_visitante: number | null; id_prestador: number | null;
};

export type VisitaLinha = {
  id: number; id_pessoa?: number | null; id_apartamento: number | null; is_prestador: number | null;
  data_entrada: Date | null; data_saida: Date | null; categoria: CategoriaMovimento;
  nome: string; foto: string | null; tipo: string | null; unidade: string; autor: string | null;
};

function vazio(agora: Date): MovimentoHoje {
  const base = agregarMovimento([], agora);
  return { ...base, eventos: [], truncado: false, fotos: {}, topUnidades: [] };
}

/** Colunas de `Acessos_Facial` que a regra das passagens usa (o cartão do dashboard). */
const COLUNAS_DA_REGRA = {
  id: true, timestamp: true, evento: true, tipo_pessoa: true, id_pessoa: true, face_id: true, origem: true,
  id_chamada: true, id_pedido: true, id_morador: true, id_pessoa_ref: true, id_visita: true, id_visitante: true, id_prestador: true,
};
/** O painel mostra também o nome, o terminal e a confiança. */
const COLUNAS_DO_PAINEL = { ...COLUNAS_DA_REGRA, nome_pessoa: true, tipo_dispositivo: true, id_device: true, confianca: true };

/** Tipos de evento que podem ser de visita (o cartão do dashboard só precisa destes). */
const TIPOS_DE_VISITA = ['visitante', 'prestador', 'entregador'];

/**
 * Passagens dos 8 dias (hoje e os 7 anteriores, calendário de Brasília) pela regra única de
 * `passagensDoMovimento`: a mesma fonte do cartão "Movimento de hoje" do dashboard (as entradas de
 * visitante) e do painel expandido. `soDeVisita` (o cartão, consultado a cada 4 s): só os eventos
 * de visitante/prestador/entregador, só as colunas da regra (sem foto, unidade, autor) e só as
 * entradas das visitas — as entradas de visitante saem iguais às do painel. As saídas no leitor
 * continuam: o eco da ponte na saída depende delas.
 */
export async function consultarPassagensDoMovimento(
  prisma: any,
  idCondominio: number,
  agora: Date,
  opts: { soDeVisita?: boolean } = {},
): Promise<{ migrado: boolean; passagens: Passagem<Facial, VisitaLinha>[] }> {
  const { inicio } = intervaloHojeBrasilia(new Date(agora.getTime() - 7 * 86400_000));
  const migrado = pessoasMigrationEnabled(prisma);
  const janelaVisita = { id_condominio: idCondominio, OR: [{ data_entrada: { gte: inicio } }, { data_saida: { gte: inicio } }] };

  const [faciais, visitasBrutas] = await Promise.all([
    prisma.acessos_Facial.findMany({
      where: {
        id_condominio: idCondominio,
        timestamp: { gte: inicio },
        evento: { in: EVENTOS_DE_PASSAGEM },
        ...(opts.soDeVisita ? { tipo_pessoa: { in: TIPOS_DE_VISITA } } : {}),
      },
      select: opts.soDeVisita ? COLUNAS_DA_REGRA : COLUNAS_DO_PAINEL,
      orderBy: { timestamp: 'desc' },
    }) as Promise<Facial[]>,
    opts.soDeVisita
      ? migrado
        ? prisma.visitas.findMany({
            where: { id_condominio: idCondominio, data_entrada: { gte: inicio } },
            select: { id: true, id_pessoa: true, is_prestador: true, data_entrada: true, pessoa: { select: { tipo_pessoa: true } } },
          })
        : prisma.visitantes.findMany({
            where: { id_condominio: idCondominio, data_entrada: { gte: inicio } },
            select: { id: true, is_prestador: true, data_entrada: true },
          })
      : migrado
        ? prisma.visitas.findMany({
            where: janelaVisita,
            select: {
              id: true, id_pessoa: true, id_apartamento: true, is_prestador: true, data_entrada: true, data_saida: true,
              pessoa: { select: { id: true, nome: true, foto_pessoa: true, tipo_pessoa: true } },
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          })
        : prisma.visitantes.findMany({
            where: janelaVisita,
            select: {
              id: true, nome: true, foto_pessoa: true, id_apartamento: true, is_prestador: true, data_entrada: true, data_saida: true,
              apartamento: { select: { bloco: true, apto: true } },
              criadoPor: { select: { name: true } },
            },
          }),
  ]);

  const visitas: VisitaLinha[] = ((visitasBrutas as any[]) ?? []).map((v) => ({
    id: v.id,
    id_pessoa: v.id_pessoa ?? v.pessoa?.id ?? null,
    id_apartamento: v.id_apartamento ?? null,
    is_prestador: v.is_prestador ?? null,
    data_entrada: v.data_entrada ?? null,
    data_saida: v.data_saida ?? null,
    categoria: categoriaDaVisita(v.pessoa?.tipo_pessoa, v.is_prestador),
    nome: v.pessoa?.nome ?? v.nome ?? '',
    foto: v.pessoa?.foto_pessoa ?? v.foto_pessoa ?? null,
    tipo: v.pessoa?.tipo_pessoa ?? null,
    unidade: v.apartamento ? formatarApto(v.apartamento.apto, v.apartamento.bloco) : '',
    autor: v.criadoPor?.name ?? null,
  }));

  // Só o que cai na janela (a visita aberta há dias tem a data_entrada antiga).
  const naJanela = (d: Date | null) => (d && d >= inicio ? d : null);
  const visitasNaJanela = visitas.map((v) => ({ ...v, data_entrada: naJanela(v.data_entrada), data_saida: naJanela(v.data_saida) }));
  return { migrado, passagens: passagensDoMovimento((faciais as Facial[]) ?? [], visitasNaJanela, migrado) };
}

/** Instantes das entradas de visitante (o cartão "Movimento de hoje" e a tendência de 7 dias). */
export function entradasDeVisitante(passagens: Passagem<unknown, unknown>[]): Date[] {
  return passagens.filter((p) => p.categoria === 'visitante' && p.direcao === 'entrada').map((p) => p.quando);
}

export async function consultarMovimentoHoje(prisma: any, idCondominio: number, agora: Date = new Date()): Promise<MovimentoHoje> {
  if (!prisma?.isConnected) return vazio(agora);

  const { inicio: inicioHoje } = intervaloHojeBrasilia(agora);
  const { migrado, passagens } = await consultarPassagensDoMovimento(prisma, idCondominio, agora);

  // Os números e a linha do tempo são as mesmas passagens (sem o eco da ponte, sem duplicata).
  const faciaisHoje: { a: Facial; direcao: DirecaoMovimento; categoria: CategoriaMovimento }[] = [];
  const visitasHoje: { v: VisitaLinha; direcao: DirecaoMovimento; quando: Date; categoria: CategoriaMovimento }[] = [];
  for (const p of passagens) {
    if (p.quando < inicioHoje) continue;
    if (p.fonte === 'evento') faciaisHoje.push({ a: p.a, direcao: p.direcao, categoria: p.categoria });
    else visitasHoje.push({ v: p.v, direcao: p.direcao, quando: p.quando, categoria: p.categoria });
  }

  // Quem é cada passagem do dispositivo de hoje: foto e unidade.
  const idsMorador = [...new Set(faciaisHoje.map(({ a }) => alvoMorador(a)).filter((x): x is number => x != null))];
  const idsPrestador = [...new Set(faciaisHoje.map(({ a }) => alvoPrestador(a)).filter((x): x is number => x != null))];
  const idsVisitaTipada = [...new Set(faciaisHoje.map(({ a }) => (alvoMorador(a) == null && alvoPrestador(a) == null ? a.id_visita : null)).filter((x): x is number => x != null))];
  const idsVisitanteOutros = [
    ...new Set(faciaisHoje.filter(({ a }) => a.id_visita == null).map(({ a }) => alvoVisitante(a)).filter((x): x is number => x != null)),
  ];
  const idsChamada = [...new Set(faciaisHoje.map(({ a }) => a.id_chamada ?? (origemEfetiva(a) as any)?.idChamada ?? null).filter((x): x is number => x != null))];
  const idsPedido = [...new Set(faciaisHoje.map(({ a }) => a.id_pedido ?? (origemEfetiva(a) as any)?.idPedido ?? null).filter((x): x is number => x != null))];

  const vazioL = Promise.resolve([] as any[]);
  const [devices, moradores, prestadores, visitasTipadas, outrosVisitantes, chamadas, pedidos] = await Promise.all([
    faciaisHoje.length
      ? prisma.facial_Devices.findMany({ where: { id_condominio: idCondominio }, select: { id: true, nome: true } })
      : vazioL,
    idsMorador.length
      ? prisma.moradores.findMany({
          where: { id: { in: idsMorador }, id_condominio: idCondominio },
          select: { id: true, foto_pessoa: true, bloco: true, apartamento: true, user: { select: { photo: true } } },
        })
      : vazioL,
    idsPrestador.length
      ? prisma.prestadores_servico.findMany({
          where: { id: { in: idsPrestador }, id_condominio: idCondominio },
          select: { id: true, foto_pessoa: true, id_apartamento: true, apartamento: { select: { bloco: true, apto: true } } },
        })
      : vazioL,
    idsVisitaTipada.length && migrado
      ? prisma.visitas.findMany({
          where: { id: { in: idsVisitaTipada }, id_condominio: idCondominio },
          select: {
            id: true, id_apartamento: true, apartamento: { select: { bloco: true, apto: true } },
            pessoa: { select: { foto_pessoa: true, tipo_pessoa: true } },
          },
        })
      : vazioL,
    idsVisitanteOutros.length
      ? migrado
        ? // Por evento (Task 20): o id do evento só casa no espaço em que foi gravado (Pessoa x Visita).
          resolverInfoVisitantesPorIdAcessoFacial(
            prisma,
            faciaisHoje.filter(({ a }) => a.id_visita == null && alvoVisitante(a) != null).map(({ a }) => a),
            idCondominio,
          ).then((r) => (a: any) => infoDoEvento(r, a))
        : prisma.visitantes
            .findMany({
              where: { id: { in: idsVisitanteOutros }, id_condominio: idCondominio },
              select: { id: true, foto_pessoa: true, id_apartamento: true, apartamento: { select: { bloco: true, apto: true } } },
            })
            .then((rows: any[]) => {
              const porId = new Map(rows.map((r) => [r.id, r]));
              return (a: any) => porId.get(alvoVisitante(a) as number);
            })
      : Promise.resolve((_a: any) => undefined),
    idsChamada.length && prisma.interfone_Chamadas
      ? Promise.resolve(
          prisma.interfone_Chamadas.findMany({
            where: { id: { in: idsChamada }, id_condominio: idCondominio },
            select: { id: true, id_apartamento: true },
          }),
        ).catch(() => [])
      : vazioL,
    idsPedido.length && prisma.interfone_Pedidos
      ? Promise.resolve(
          prisma.interfone_Pedidos.findMany({
            where: { id: { in: idsPedido }, id_condominio: idCondominio },
            select: { id: true, id_apartamento: true },
          }),
        ).catch(() => [])
      : vazioL,
  ]);

  const aptoDeChamada = new Map<number, number>((chamadas as any[]).filter((c) => c.id_apartamento != null).map((c) => [c.id, c.id_apartamento]));
  const aptoDePedido = new Map<number, number>((pedidos as any[]).filter((p) => p.id_apartamento != null).map((p) => [p.id, p.id_apartamento]));
  const idsAptoInterfone = [...new Set([...aptoDeChamada.values(), ...aptoDePedido.values()])];
  const aptos: any[] = idsAptoInterfone.length
    ? await prisma.apartamentos.findMany({
        where: { id: { in: idsAptoInterfone }, id_condominio: idCondominio },
        select: { id: true, bloco: true, apto: true },
      })
    : [];
  const rotuloApto = new Map<number, string>(aptos.map((a) => [a.id, formatarApto(a.apto, a.bloco)]));

  const deviceNome = new Map<number, string>((devices as any[]).map((d) => [d.id, d.nome]));
  const moradorPorId = new Map<number, any>((moradores as any[]).map((m) => [m.id, m]));
  const prestadorPorId = new Map<number, any>((prestadores as any[]).map((p) => [p.id, p]));
  const visitaPorId = new Map<number, any>((visitasTipadas as any[]).map((v) => [v.id, v]));
  const visitanteDoEvento = outrosVisitantes as (a: any) => any;

  // A mesma foto (pessoa) vai uma vez só no payload.
  const fotos: Record<string, string> = {};
  const chaveDaFoto = new Map<string, string>();
  const registrarFoto = (url: string | null | undefined): string | undefined => {
    if (!url) return undefined;
    let k = chaveDaFoto.get(url);
    if (!k) {
      k = `f${chaveDaFoto.size + 1}`;
      chaveDaFoto.set(url, k);
      fotos[k] = url;
    }
    return k;
  };

  const eventos: EventoMovimento[] = [];
  for (const { a, direcao, categoria } of faciaisHoje) {
    const { metodo, label } = metodoDoEvento(a);
    const origem = origemEfetiva(a);
    let foto: string | null | undefined;
    let unidade = '';
    let idApartamento: number | undefined;
    let idVisita: number | undefined;

    const idMor = alvoMorador(a);
    const idPre = alvoPrestador(a);
    const idVis = alvoVisitante(a);
    if (idMor != null) {
      const m = moradorPorId.get(idMor);
      foto = m?.foto_pessoa ?? m?.user?.photo;
      unidade = m ? formatarApto(m.apartamento, m.bloco) : '';
    } else if (idPre != null) {
      const p = prestadorPorId.get(idPre);
      foto = p?.foto_pessoa;
      idApartamento = p?.id_apartamento ?? undefined;
      unidade = p?.apartamento ? formatarApto(p.apartamento.apto, p.apartamento.bloco) : '';
    } else if (a.id_visita != null && visitaPorId.has(a.id_visita)) {
      const v = visitaPorId.get(a.id_visita);
      foto = v.pessoa?.foto_pessoa;
      idApartamento = v.id_apartamento ?? undefined;
      unidade = v.apartamento ? formatarApto(v.apartamento.apto, v.apartamento.bloco) : '';
      idVisita = a.id_visita;
    } else if (idVis != null) {
      const v = visitanteDoEvento(a);
      foto = v?.foto_pessoa;
      idApartamento = v?.id_apartamento ?? undefined;
      unidade = v?.apartamento ? formatarApto(v.apartamento.apto, v.apartamento.bloco) : '';
      if (a.id_visita != null) idVisita = a.id_visita;
      // Linha antiga no espaço da Visita (passagem no leitor): a ficha abre pela visita.
      else if (migrado && espacoDoEvento(a)?.espaco === 'visita') idVisita = espacoDoEvento(a)!.id;
      else if (!migrado && (a.id_visitante ?? a.id_pessoa) != null) idVisita = (a.id_visitante ?? a.id_pessoa) as number;
    }
    // Sem unidade pela pessoa (entregador, visitante do interfone): a unidade da chamada/pedido que abriu.
    if (!unidade) {
      const idChamada = a.id_chamada ?? (origem as any)?.idChamada;
      const idPedido = a.id_pedido ?? (origem as any)?.idPedido;
      const idA = (idChamada != null ? aptoDeChamada.get(idChamada) : undefined) ?? (idPedido != null ? aptoDePedido.get(idPedido) : undefined);
      if (idA != null) {
        idApartamento = idA;
        unidade = rotuloApto.get(idA) ?? '';
      }
    }

    const terminal = deviceNome.get(a.id_device) ?? (a.id_device != null ? `Terminal #${a.id_device}` : undefined);
    eventos.push({
      chave: `f:${a.id}`,
      quando: a.timestamp.toISOString(),
      direcao,
      categoria,
      metodo,
      metodoLabel: label,
      nome: a.nome_pessoa || '—',
      ...(registrarFoto(foto) ? { foto: registrarFoto(foto) } : {}),
      ...(unidade ? { unidade } : {}),
      ...(idApartamento != null ? { idApartamento } : {}),
      ...(idVisita != null ? { idVisita } : {}),
      ...(terminal ? { terminal } : {}),
      ...(a.confianca != null ? { confianca: a.confianca } : {}),
      status: statusDoEvento(a.evento, labelDispositivo(a.tipo_dispositivo), origem, a.tipo_pessoa),
      subtitulo: reconhecimentoDoEvento(a.evento, a.tipo_dispositivo, origem, null, null, a.origem),
    });
  }

  for (const { v, direcao, quando, categoria } of visitasHoje) {
    eventos.push({
      chave: `${direcao === 'entrada' ? 've' : 'vs'}:${v.id}`,
      quando: quando.toISOString(),
      direcao,
      categoria,
      metodo: 'manual',
      metodoLabel: direcao === 'entrada' ? 'Portaria (check-in)' : 'Portaria (baixa)',
      nome: v.nome || '—',
      ...(registrarFoto(v.foto) ? { foto: registrarFoto(v.foto) } : {}),
      ...(v.unidade ? { unidade: v.unidade } : {}),
      ...(v.id_apartamento != null ? { idApartamento: v.id_apartamento } : {}),
      idVisita: v.id,
      status: direcao === 'entrada' ? 'Entrada registrada na portaria' : 'Saída registrada na portaria',
      subtitulo: 'Registrado na portaria',
      ...(v.autor ? { autorizadoPor: v.autor } : {}),
    });
  }

  eventos.sort((x, y) => y.quando.localeCompare(x.quando));
  const agregados = agregarMovimento(
    passagens.map((p) => ({ quando: p.quando, direcao: p.direcao, categoria: p.categoria })),
    agora,
  );
  return {
    ...agregados,
    eventos: eventos.slice(0, MAX_EVENTOS),
    truncado: eventos.length > MAX_EVENTOS,
    fotos,
    topUnidades: topUnidades(eventos),
  };
}
