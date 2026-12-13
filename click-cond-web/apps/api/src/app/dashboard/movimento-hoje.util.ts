import { origemEfetiva } from '../common/evento-acesso.util';
import { formatarDataHoraBrasilia, horaBrasilia } from '../common/hora-brasilia.util';
import { type EventoComIdPolimorfico, espacoDoEvento } from '../common/acesso-facial-visitante-lookup.util';
import { alvoMorador, alvoPrestador } from './alvo-evento.util';

/**
 * Painel expandido "Movimento de hoje" do console (01/12): quem entrou e saiu hoje, por hora, tipo e
 * método, com a comparação com ontem e com a média dos 7 dias anteriores. Funções puras; a consulta
 * fica em DashboardService.movimentoHoje.
 */

export const CATEGORIAS_MOVIMENTO = ['visitante', 'prestador', 'entregador', 'morador'] as const;
export type CategoriaMovimento = (typeof CATEGORIAS_MOVIMENTO)[number];

export type MetodoMovimento = 'facial' | 'pin' | 'qr' | 'interfone' | 'manual' | 'tag' | 'placa' | 'entrega';
export type DirecaoMovimento = 'entrada' | 'saida';

export type PorCategoria = Record<CategoriaMovimento, number[]>;

/** Tipo do evento → categoria do painel. Operador (o porteiro acionando o portão) não é pessoa entrando. */
export function categoriaDoEvento(tipoPessoa: string | null | undefined): CategoriaMovimento | null {
  switch (tipoPessoa) {
    case 'visitante': return 'visitante';
    case 'prestador':
    case 'funcionario': return 'prestador';
    case 'entregador': return 'entregador';
    case 'morador': return 'morador';
    default: return null;
  }
}

/** Abertura (auto/manual) conta como entrada; negado e falha ao acionar não são passagem. */
export function direcaoDoEvento(evento: string | null | undefined): DirecaoMovimento | null {
  switch (evento) {
    case 'entrada':
    case 'acionado_auto':
    case 'acionado_manual': return 'entrada';
    case 'saida': return 'saida';
    default: return null;
  }
}

const POR_ORIGEM: Record<string, { metodo: MetodoMovimento; label: string }> = {
  facial: { metodo: 'facial', label: 'Reconhecimento facial' },
  pin: { metodo: 'pin', label: 'PIN' },
  qrcode: { metodo: 'qr', label: 'QR Code' },
  qrcode_dinamico: { metodo: 'qr', label: 'QR Code dinâmico' },
  pin_facial: { metodo: 'pin', label: 'PIN no facial' },
  qr_facial: { metodo: 'qr', label: 'QR no facial' },
  tag: { metodo: 'tag', label: 'Tag RFID' },
  placa: { metodo: 'placa', label: 'Placa (LPR)' },
  guarita: { metodo: 'tag', label: 'Guarita (controle/tag)' },
  manual: { metodo: 'manual', label: 'Portaria (manual)' },
  portaria_virtual: { metodo: 'interfone', label: 'Portaria virtual' },
  portaria_interfone: { metodo: 'interfone', label: 'Interfone · portaria' },
  morador_interfone: { metodo: 'interfone', label: 'Interfone · morador' },
  interfone_direto: { metodo: 'interfone', label: 'Interfone' },
  delivery_portao: { metodo: 'entrega', label: 'Passe de entrega' },
};

/** Método da passagem: a coluna `origem`; evento antigo pelo marcador do `face_id` e pelo tipo do dispositivo. */
export function metodoDoEvento(a: {
  origem?: string | null;
  face_id?: string | null;
  tipo_dispositivo?: string | null;
  evento?: string | null;
  id_chamada?: number | null;
  id_pedido?: number | null;
}): { metodo: MetodoMovimento; label: string } {
  if (a.origem && POR_ORIGEM[a.origem]) return POR_ORIGEM[a.origem];
  const o = origemEfetiva(a);
  switch (o?.tipo) {
    case 'pedido_interfone': return POR_ORIGEM['portaria_virtual'];
    case 'portaria_interfone': return POR_ORIGEM['portaria_interfone'];
    case 'morador_interfone': return POR_ORIGEM['morador_interfone'];
    case 'interfone': return POR_ORIGEM['interfone_direto'];
    case 'credencial': return POR_ORIGEM['qrcode_dinamico'];
    case 'delivery': return POR_ORIGEM['delivery_portao'];
  }
  if ((a.face_id ?? '').trim() === 'trigger_manual' || a.evento === 'acionado_manual') return POR_ORIGEM['manual'];
  switch (a.tipo_dispositivo) {
    case 'tag_reader': return POR_ORIGEM['tag'];
    case 'qrcode_reader': return POR_ORIGEM['qrcode'];
    case 'lpr': return POR_ORIGEM['placa'];
    case 'botoeira': return { metodo: 'manual', label: 'Botoeira' };
    default: return POR_ORIGEM['facial'];
  }
}

export interface PontoMovimento {
  quando: Date;
  direcao: DirecaoMovimento;
  categoria: CategoriaMovimento;
}

const vazio = (): PorCategoria => ({
  visitante: new Array<number>(24).fill(0),
  prestador: new Array<number>(24).fill(0),
  entregador: new Array<number>(24).fill(0),
  morador: new Array<number>(24).fill(0),
});

/** "AAAA-MM-DD" do dia em Brasília. */
function diaBrasilia(d: Date): string {
  const t = formatarDataHoraBrasilia(d); // dd/MM/aaaa HH:mm
  return `${t.slice(6, 10)}-${t.slice(3, 5)}-${t.slice(0, 2)}`;
}

/**
 * Entradas e saídas de hoje por categoria e hora; `ontem` e `media7d` (os 7 dias antes de hoje, uma
 * casa decimal) contam só entradas. Tudo no calendário de Brasília (o servidor roda em UTC).
 */
export function agregarMovimento(pontos: PontoMovimento[], agora: Date) {
  const hoje = diaBrasilia(agora);
  const indiceDia = new Map<string, number>(); // dia → quantos dias antes de hoje (1..7)
  for (let k = 1; k <= 7; k++) indiceDia.set(diaBrasilia(new Date(agora.getTime() - k * 86400_000)), k);

  const entradas = vazio();
  const saidas = vazio();
  const ontem = vazio();
  const soma7 = vazio();
  for (const p of pontos) {
    const dia = diaBrasilia(p.quando);
    const h = horaBrasilia(p.quando);
    if (dia === hoje) {
      (p.direcao === 'entrada' ? entradas : saidas)[p.categoria][h]++;
      continue;
    }
    if (p.direcao !== 'entrada') continue;
    const k = indiceDia.get(dia);
    if (k === undefined) continue;
    soma7[p.categoria][h]++;
    if (k === 1) ontem[p.categoria][h]++;
  }
  const media7d = vazio();
  for (const c of CATEGORIAS_MOVIMENTO) {
    media7d[c] = soma7[c].map((v) => Math.round((v / 7) * 10) / 10);
  }
  return { dia: hoje, horaAtual: horaBrasilia(agora), entradas, saidas, ontem, media7d };
}

/** As `n` unidades que mais receberam gente hoje: entradas de não moradores, por unidade. */
export function topUnidades(
  eventos: { direcao: DirecaoMovimento; categoria: CategoriaMovimento; unidade?: string | null; idApartamento?: number | null }[],
  n = 5,
): { idApartamento: number | null; unidade: string; total: number }[] {
  const porUnidade = new Map<string, { idApartamento: number | null; unidade: string; total: number }>();
  for (const e of eventos) {
    if (e.direcao !== 'entrada' || e.categoria === 'morador') continue;
    const unidade = (e.unidade ?? '').trim();
    if (!unidade && e.idApartamento == null) continue;
    const chave = e.idApartamento != null ? `id:${e.idApartamento}` : `u:${unidade.toLowerCase()}`;
    const atual = porUnidade.get(chave) ?? { idApartamento: e.idApartamento ?? null, unidade, total: 0 };
    atual.total++;
    porUnidade.set(chave, atual);
  }
  return [...porUnidade.values()]
    .sort((a, b) => b.total - a.total || a.unidade.localeCompare(b.unidade, 'pt', { numeric: true }))
    .slice(0, n);
}

/**
 * Mesma passagem: a mesma pessoa, na mesma direção, a menos de 2 min do primeiro registro (o facial
 * descarta o reconhecimento nessa janela — JANELA_MESMA_PASSAGEM_MS em facial.service).
 */
export const JANELA_PASSAGEM_MS = 120 * 1000;

/**
 * Check-in da visita depois da abertura do interfone para a mesma pessoa: o porteiro registra a
 * entrada depois de abrir (às vezes minutos depois). Até 10 min, é a mesma entrada.
 */
export const JANELA_CHECKIN_DEPOIS_DO_INTERFONE_MS = 10 * 60_000;

const ORIGENS_DO_INTERFONE = ['pedido_interfone', 'portaria_interfone', 'morador_interfone', 'interfone'];

/** Abertura pelo interfone: a coluna `origem` (com o marcador do `face_id` no evento antigo). */
export function aberturaPeloInterfone(a: {
  origem?: string | null; face_id?: string | null; id_chamada?: number | null; id_pedido?: number | null;
}): boolean {
  return ORIGENS_DO_INTERFONE.includes(origemEfetiva(a)?.tipo ?? '');
}

/** Evento de `Acessos_Facial` que pode ser uma passagem (as colunas que a regra usa). */
export type EventoDePassagem = EventoComIdPolimorfico & {
  timestamp: Date;
  tipo_pessoa: string | null;
  face_id?: string | null;
  origem?: string | null;
  id_chamada?: number | null;
  id_pedido?: number | null;
};

/** Visita com a categoria da Pessoa (visitante, prestador ou entregador). */
export interface VisitaDePassagem {
  id: number;
  id_pessoa?: number | null;
  data_entrada: Date | null;
  data_saida?: Date | null;
  categoria: CategoriaMovimento;
}

/** Uma passagem contada: o registro que a representa (o do dispositivo, se houver) e o instante dele. */
export type Passagem<A, V> = { quando: Date; direcao: DirecaoMovimento; categoria: CategoriaMovimento } & (
  | { fonte: 'evento'; a: A }
  | { fonte: 'visita'; v: V }
);

/** Categoria da visita: o tipo da Pessoa (migrado) ou `is_prestador` (legado). */
export function categoriaDaVisita(tipoPessoa: string | null | undefined, isPrestador: number | null | undefined): CategoriaMovimento {
  if (tipoPessoa === 'prestador' || tipoPessoa === 'entregador') return tipoPessoa;
  if (tipoPessoa == null && isPrestador === 1) return 'prestador';
  return 'visitante';
}

/** Tipos que têm visita (a data_entrada/data_saida que o porteiro registra). */
const CATEGORIAS_DE_VISITA: readonly CategoriaMovimento[] = ['visitante', 'prestador'];

/**
 * Passagens (entradas e saídas) por pessoa: a regra única do cartão "Movimento de hoje" do
 * dashboard e do painel expandido (revisão 01/12 — os dois mostravam números diferentes). Fontes,
 * as mesmas do "Histórico de entradas, saídas e recusas" do visitante: os eventos de
 * `Acessos_Facial` e a data_entrada/data_saida atual da visita (a do PIN mantido sobrescreve a
 * data_entrada na reentrada: só os eventos guardam as passagens anteriores).
 *
 * Regras (Task 8):
 *  - eco da ponte do leitor: o `acionado_auto` que não veio do interfone a até 2 min de uma
 *    passagem no leitor da mesma pessoa é a mesma passagem — na entrada e também na SAÍDA (leitor
 *    de saída), onde contaria uma entrada a mais;
 *  - abertura (interfone, porteiro) sem a pessoa identificada, de visitante/prestador: não conta.
 *    A visita tem a data_entrada que o porteiro registra depois (às vezes minutos depois), e não
 *    dá para juntar as duas. Entregador sem pessoa (pedido do interfone, passe de entrega) não tem
 *    visita: conta;
 *  - a mesma pessoa na mesma direção a menos de 2 min do primeiro registro é uma passagem (dois
 *    terminais, facial + leitor, interfone + a data_entrada que ele marcou); a reentrada na mesma
 *    visita, depois, é outra;
 *  - a data_entrada da visita registrada até 10 min depois de uma abertura pelo interfone da
 *    mesma pessoa é o check-in daquela abertura (uma entrada só);
 *  - a categoria do evento de visita é a da Pessoa da visita (o facial grava 'visitante' também
 *    para o entregador cadastrado).
 *
 * Os ids de `id_pessoa` vêm em dois espaços (migrado; ver acesso-facial-espaco-id.util): os dois
 * viram a mesma chave de pessoa pela visita (`p:<Pessoa>`); sem a flag, tudo é id de `Visitantes`.
 */
export function passagensDoMovimento<A extends EventoDePassagem, V extends VisitaDePassagem>(
  eventos: readonly A[],
  visitas: readonly V[],
  migrado: boolean,
): Passagem<A, V>[] {
  const pessoaDaVisita = new Map<number, number>();
  if (migrado) for (const v of visitas) if (v.id_pessoa != null) pessoaDaVisita.set(v.id, v.id_pessoa);
  const chaveDaVisita = (id: number) => (migrado && pessoaDaVisita.has(id) ? `p:${pessoaDaVisita.get(id)}` : `v:${id}`);

  const chaveDoEvento = (a: A): string | null => {
    const idMor = alvoMorador(a);
    if (idMor != null) return `m:${idMor}`;
    const idPre = alvoPrestador(a);
    if (idPre != null) return `s:${idPre}`;
    if (migrado) {
      const alvo = espacoDoEvento(a);
      if (alvo) return alvo.espaco === 'visita' ? chaveDaVisita(alvo.id) : `p:${alvo.id}`;
      return a.id_visitante != null ? `t:${a.id_visitante}` : null;
    }
    const id = a.id_visitante ?? (a.id_visita == null && a.id_pessoa_ref == null ? a.id_pessoa : null);
    return id != null ? `v:${id}` : null;
  };

  const categoriaDaChave = new Map<string, CategoriaMovimento>();
  for (const v of visitas) categoriaDaChave.set(chaveDaVisita(v.id), v.categoria);

  const ms = (d: Date) => new Date(d).getTime();
  type Candidato = { ms: number; p: Passagem<A, V> };
  const porChave = new Map<string, Candidato[]>();
  const anotar = (chave: string, p: Passagem<A, V>) => {
    const k = `${chave}|${p.direcao}`;
    const lista = porChave.get(k) ?? [];
    lista.push({ ms: ms(p.quando), p });
    porChave.set(k, lista);
  };
  const passagens: Passagem<A, V>[] = [];

  const doEvento = eventos.map((a) => ({
    a,
    chave: chaveDoEvento(a),
    direcao: direcaoDoEvento(a.evento),
    base: categoriaDoEvento(a.tipo_pessoa),
  }));
  // Passagens no leitor e aberturas do interfone, por pessoa (instantes em ms).
  const leitorPorChave = new Map<string, number[]>();
  const interfonePorChave = new Map<string, number[]>();
  const guardar = (m: Map<string, number[]>, chave: string, t: number) => m.set(chave, [...(m.get(chave) ?? []), t]);
  for (const { a, chave } of doEvento) {
    if (chave == null) continue;
    if (a.evento === 'entrada' || a.evento === 'saida') guardar(leitorPorChave, chave, ms(a.timestamp));
    else if (a.evento === 'acionado_auto' && aberturaPeloInterfone(a)) guardar(interfonePorChave, chave, ms(a.timestamp));
  }

  for (const { a, chave, direcao, base } of doEvento) {
    if (!direcao || !base) continue;
    const abertura = a.evento === 'acionado_auto' || a.evento === 'acionado_manual';
    if (abertura && chave == null && CATEGORIAS_DE_VISITA.includes(base)) continue;
    const ecoDaPonte =
      a.evento === 'acionado_auto' &&
      chave != null &&
      !aberturaPeloInterfone(a) &&
      (leitorPorChave.get(chave) ?? []).some((t) => Math.abs(t - ms(a.timestamp)) <= JANELA_PASSAGEM_MS);
    if (ecoDaPonte) continue;
    const categoria = (CATEGORIAS_DE_VISITA.includes(base) && chave != null && categoriaDaChave.get(chave)) || base;
    const p: Passagem<A, V> = { fonte: 'evento', a, quando: a.timestamp, direcao, categoria };
    if (chave == null) passagens.push(p);
    else anotar(chave, p);
  }
  for (const v of visitas) {
    const chave = chaveDaVisita(v.id);
    for (const [direcao, quando] of [['entrada', v.data_entrada], ['saida', v.data_saida ?? null]] as const) {
      if (!quando) continue;
      const checkinDoInterfone =
        direcao === 'entrada' &&
        (interfonePorChave.get(chave) ?? []).some((t) => {
          const d = ms(quando) - t;
          return d >= 0 && d <= JANELA_CHECKIN_DEPOIS_DO_INTERFONE_MS;
        });
      if (!checkinDoInterfone) anotar(chave, { fonte: 'visita', v, quando, direcao, categoria: v.categoria });
    }
  }

  // Uma passagem por janela de 2 min a partir do primeiro registro; quem a representa é o primeiro
  // registro do dispositivo (método, terminal, foto), senão a linha da visita.
  for (const lista of porChave.values()) {
    lista.sort((x, y) => x.ms - y.ms || (x.p.fonte === 'evento' ? -1 : 1));
    let grupo: Candidato[] = [];
    const fechar = () => {
      if (grupo.length) passagens.push((grupo.find((c) => c.p.fonte === 'evento') ?? grupo[0]).p);
    };
    for (const c of lista) {
      if (grupo.length && c.ms - grupo[0].ms >= JANELA_PASSAGEM_MS) {
        fechar();
        grupo = [];
      }
      grupo.push(c);
    }
    fechar();
  }
  return passagens.sort((x, y) => ms(x.quando) - ms(y.quando));
}
