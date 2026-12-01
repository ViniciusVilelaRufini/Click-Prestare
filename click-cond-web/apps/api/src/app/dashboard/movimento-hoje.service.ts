import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { infoDoEvento, resolverInfoVisitantesPorIdAcessoFacial } from '../common/acesso-facial-visitante-lookup.util';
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
  PontoMovimento,
  agregarMovimento,
  categoriaDoEvento,
  direcaoDoEvento,
  metodoDoEvento,
  topUnidades,
  visitaJaTemEvento,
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

type Facial = {
  id: number; timestamp: Date; evento: string; tipo_pessoa: string; id_pessoa: number | null; nome_pessoa: string;
  face_id: string | null; origem: string | null; tipo_dispositivo: string | null; id_device: number; confianca: number | null;
  id_chamada: number | null; id_pedido: number | null; id_morador: number | null; id_pessoa_ref: number | null;
  id_visita: number | null; id_visitante: number | null; id_prestador: number | null;
};

type VisitaLinha = {
  id: number; id_pessoa?: number | null; id_apartamento: number | null; is_prestador: number | null;
  data_entrada: Date | null; data_saida: Date | null;
  nome: string; foto: string | null; tipo: string | null; unidade: string; autor: string | null;
};

function vazio(agora: Date): MovimentoHoje {
  const base = agregarMovimento([], agora);
  return { ...base, eventos: [], truncado: false, fotos: {}, topUnidades: [] };
}

/** Chaves da pessoa do evento para casar com a visita (ids de espaços diferentes nunca se misturam). */
function chavesDoFacial(a: Facial): string[] {
  const c: string[] = [];
  if (a.id_visita != null) c.push(`visita:${a.id_visita}`);
  if (a.id_pessoa_ref != null) c.push(`pessoa:${a.id_pessoa_ref}`);
  if (a.id_visitante != null) c.push(`visitante:${a.id_visitante}`);
  if (!c.length && a.id_morador == null && a.id_prestador == null && a.id_pessoa != null) {
    // Linha antiga: `id_pessoa` pode ser de qualquer um dos três espaços.
    c.push(`visita:${a.id_pessoa}`, `pessoa:${a.id_pessoa}`, `visitante:${a.id_pessoa}`);
  }
  return c;
}

export async function consultarMovimentoHoje(prisma: any, idCondominio: number, agora: Date = new Date()): Promise<MovimentoHoje> {
  if (!prisma?.isConnected) return vazio(agora);

  const { inicio: inicioHoje } = intervaloHojeBrasilia(agora);
  const { inicio } = intervaloHojeBrasilia(new Date(agora.getTime() - 7 * 86400_000));
  const migrado = pessoasMigrationEnabled(prisma);
  const janelaVisita = { id_condominio: idCondominio, OR: [{ data_entrada: { gte: inicio } }, { data_saida: { gte: inicio } }] };

  const [faciais, visitasBrutas] = await Promise.all([
    prisma.acessos_Facial.findMany({
      where: { id_condominio: idCondominio, timestamp: { gte: inicio }, evento: { in: EVENTOS_DE_PASSAGEM } },
      select: {
        id: true, timestamp: true, evento: true, tipo_pessoa: true, id_pessoa: true, nome_pessoa: true, face_id: true,
        origem: true, tipo_dispositivo: true, id_device: true, confianca: true, id_chamada: true, id_pedido: true,
        id_morador: true, id_pessoa_ref: true, id_visita: true, id_visitante: true, id_prestador: true,
      },
      orderBy: { timestamp: 'desc' },
    }) as Promise<Facial[]>,
    migrado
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

  const visitas: VisitaLinha[] = (visitasBrutas as any[]).map((v) => ({
    id: v.id,
    id_pessoa: v.id_pessoa ?? v.pessoa?.id ?? null,
    id_apartamento: v.id_apartamento ?? null,
    is_prestador: v.is_prestador ?? null,
    data_entrada: v.data_entrada ?? null,
    data_saida: v.data_saida ?? null,
    nome: v.pessoa?.nome ?? v.nome ?? '',
    foto: v.pessoa?.foto_pessoa ?? v.foto_pessoa ?? null,
    tipo: v.pessoa?.tipo_pessoa ?? null,
    unidade: v.apartamento ? formatarApto(v.apartamento.apto, v.apartamento.bloco) : '',
    autor: v.criadoPor?.name ?? null,
  }));

  // Passagens do dispositivo (8 dias): as que são de pessoa entram nos agregados.
  const pontos: PontoMovimento[] = [];
  const passagensFacial: { chaves: string[]; direcao: DirecaoMovimento; ms: number }[] = [];
  const faciaisHoje: { a: Facial; direcao: DirecaoMovimento; categoria: CategoriaMovimento }[] = [];
  for (const a of faciais) {
    const direcao = direcaoDoEvento(a.evento);
    const categoria = categoriaDoEvento(a.tipo_pessoa);
    if (!direcao || !categoria) continue;
    pontos.push({ quando: a.timestamp, direcao, categoria });
    passagensFacial.push({ chaves: chavesDoFacial(a), direcao, ms: a.timestamp.getTime() });
    if (a.timestamp >= inicioHoje) faciaisHoje.push({ a, direcao, categoria });
  }

  // Passagens gravadas só na visita (check-in/baixa na portaria): as que o dispositivo não registrou.
  const visitasHoje: { v: VisitaLinha; direcao: DirecaoMovimento; quando: Date; categoria: CategoriaMovimento }[] = [];
  for (const v of visitas) {
    const categoria: CategoriaMovimento =
      v.tipo === 'prestador' || (v.tipo == null && v.is_prestador === 1) ? 'prestador' : 'visitante';
    const chaves = migrado ? [`visita:${v.id}`, ...(v.id_pessoa != null ? [`pessoa:${v.id_pessoa}`] : [])] : [`visitante:${v.id}`];
    for (const [direcao, quando] of [['entrada', v.data_entrada], ['saida', v.data_saida]] as const) {
      if (!quando || quando < inicio) continue;
      if (visitaJaTemEvento(passagensFacial, chaves, direcao, quando.getTime())) continue;
      pontos.push({ quando, direcao, categoria });
      if (quando >= inicioHoje) visitasHoje.push({ v, direcao, quando, categoria });
    }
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
            faciaisHoje.filter(({ a }) => a.id_visita == null).map(({ a }) => a),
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
    let categoriaAtual = categoria;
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
      const c = categoriaDoEvento(v.pessoa?.tipo_pessoa);
      if (c === 'visitante' || c === 'prestador') categoriaAtual = c;
      idVisita = a.id_visita;
    } else if (idVis != null) {
      const v = visitanteDoEvento(a);
      foto = v?.foto_pessoa;
      idApartamento = v?.id_apartamento ?? undefined;
      unidade = v?.apartamento ? formatarApto(v.apartamento.apto, v.apartamento.bloco) : '';
      const c = categoriaDoEvento(v?.tipo_pessoa);
      if (c === 'visitante' || c === 'prestador') categoriaAtual = c;
      if (a.id_visita != null) idVisita = a.id_visita;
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
      categoria: categoriaAtual,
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
      subtitulo: reconhecimentoDoEvento(a.evento, a.tipo_dispositivo, origem, null, null),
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
  const agregados = agregarMovimento(pontos, agora);
  return {
    ...agregados,
    eventos: eventos.slice(0, MAX_EVENTOS),
    truncado: eventos.length > MAX_EVENTOS,
    fotos,
    topUnidades: topUnidades(eventos),
  };
}
