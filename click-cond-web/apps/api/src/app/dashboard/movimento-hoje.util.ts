import { origemEfetiva } from '../common/evento-acesso.util';
import { formatarDataHoraBrasilia, horaBrasilia } from '../common/hora-brasilia.util';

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

/** Janela para casar a entrada/saída gravada na visita com o evento do dispositivo da mesma pessoa. */
export const JANELA_VISITA_EVENTO_MS = 2 * 60_000;

/**
 * A passagem gravada na visita já aparece como evento do dispositivo (mesma pessoa — alguma chave em
 * comum —, mesma direção, até 2 min de diferença)? Então a linha da visita não entra de novo.
 */
export function visitaJaTemEvento(
  eventos: { chaves: string[]; direcao: DirecaoMovimento; ms: number }[],
  chavesDaVisita: string[],
  direcao: DirecaoMovimento,
  ms: number,
): boolean {
  return eventos.some(
    (e) =>
      e.direcao === direcao &&
      Math.abs(e.ms - ms) <= JANELA_VISITA_EVENTO_MS &&
      e.chaves.some((c) => chavesDaVisita.includes(c)),
  );
}
