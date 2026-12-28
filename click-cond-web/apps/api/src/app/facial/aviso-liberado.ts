import type { PrismaService } from '../prisma/prisma.service';
import type { EstadoCompartilhado } from '../common/estado-compartilhado';
import type { OrigemEvento, RefsEvento } from '../common/evento-acesso.util';
import { unidadeDaPessoa, type Unidade } from '../monitoramento/unidade-da-pessoa';
import { IDADE_MAX_MS, quem } from './aviso-reconhecido';

/** Tag, placa e controle do Guarita ficam de fora: dizem de quem é o carro, não quem está a pé diante da câmera. */
const ORIGEM: Partial<Record<OrigemEvento, string>> = {
  facial: 'rosto',
  pin: 'pin', pin_facial: 'pin',
  qrcode: 'qr', qrcode_dinamico: 'qr', qr_facial: 'qr',
  manual: 'porteiro', portaria_interfone: 'porteiro',
  portaria_virtual: 'portaria_virtual', morador_interfone: 'morador', interfone_direto: 'interfone', delivery_portao: 'delivery',
};
const ABRIU = ['entrada', 'saida', 'acionado_auto', 'acionado_manual'];
/** Leitor só lê: quem abre (e avisa) é a botoeira ou catraca que ele aciona. */
const SO_LEEM = ['qrcode_reader', 'tag_reader', 'lpr'];
/** O que o histórico acrescenta ao nome. */
const OBSERVACAO = / \((?:Suspeita de anti-passback\)|acionado por |DTMF\)).*$/;

interface Evento {
  evento: string;
  /** Sentido da leitura que acionou a porta; sem ele, só `entrada`/`saida` do próprio evento. */
  sentido?: string | null;
  face_id?: string | null;
  tipo_pessoa: string;
  nome_pessoa: string;
  timestamp?: Date;
  refs?: RefsEvento | null;
}

type Tabela = 'visitas' | 'interfone_Pedidos' | 'interfone_Chamadas' | 'deliveryAtendimentos';

async function unidadeEm(prisma: PrismaService, idCondominio: number, tabela: Tabela, id: number): Promise<Unidade | null> {
  try {
    const r = await (prisma as any)[tabela].findFirst({
      where: { id, id_condominio: idCondominio },
      select: { apartamento: { select: { bloco: true, apto: true } } },
    });
    const [bloco, apto] = [r?.apartamento?.bloco, r?.apartamento?.apto].map((v) => String(v ?? '').trim() || null);
    return bloco || apto ? { bloco, apto } : null;
  } catch {
    return null;
  }
}

/** Quem passou e de onde ler a unidade. null = abriram sem dizer para quem. */
function passou(prisma: PrismaService, idCondominio: number, e: Evento): { chave: string; unidade: () => Promise<Unidade | null> } | null {
  const r = e.refs ?? {};
  const em = (tabela: Tabela, id: number) => () => unidadeEm(prisma, idCondominio, tabela, id);
  const p = quem(r);
  if (p) return { chave: `${p.tipo}:${p.id}`, unidade: r.id_visita ? em('visitas', r.id_visita) : () => unidadeDaPessoa(prisma, idCondominio, p.tipo, p.id) };
  // Sem cadastro, mas com o nome dito na chamada ou na página de entregas.
  if (r.origem === 'portaria_virtual' && r.id_pedido) return { chave: `pedido:${r.id_pedido}`, unidade: em('interfone_Pedidos', r.id_pedido) };
  if ((r.origem === 'portaria_interfone' || r.origem === 'morador_interfone') && r.id_chamada) return { chave: `chamada:${r.id_chamada}`, unidade: em('interfone_Chamadas', r.id_chamada) };
  const entrega = r.origem === 'delivery_portao' && /^delivery:(\d+)$/.exec(e.face_id ?? '');
  return entrega ? { chave: `entrega:${entrega[1]}`, unidade: em('deliveryAtendimentos', Number(entrega[1])) } : null;
}

async function ehOUnicoTerminal(prisma: PrismaService, d: { id: number; id_condominio: number }): Promise<boolean> {
  try {
    const faciais = await prisma.facial_Devices.findMany({ where: { id_condominio: d.id_condominio, ativo: 1, tipo: 'facial' }, select: { id: true }, take: 2 });
    return faciais.length === 1 && faciais[0].id === d.id;
  } catch {
    return false;
  }
}

/**
 * Conta à portaria que uma porta abriu e para quem, para o Monitoramento ligar o acesso à pessoa que a câmera vê.
 * A mesma pessoa na mesma porta avisa uma vez a cada 10 s (o porteiro libera e o terminal ainda lê o rosto). Nunca lança.
 */
export async function avisarLiberado(
  prisma: PrismaService,
  realtime: { emitirPortaria(idCondominio: number, evento: string, dados: unknown): void } | null | undefined,
  estado: Pick<EstadoCompartilhado, 'criarSeAusente'>,
  dispositivo: { id: number; id_condominio: number; tipo?: string },
  e: Evento,
  agora = Date.now(),
): Promise<void> {
  try {
    const origem = e.refs?.origem && ORIGEM[e.refs.origem];
    if (!realtime || !origem || !ABRIU.includes(e.evento)) return;
    const passagem = e.evento === 'entrada' || e.evento === 'saida';
    if (passagem && SO_LEEM.includes(dispositivo.tipo ?? '')) return;
    const em = e.timestamp ?? new Date(agora);
    if (!(Math.abs(agora - em.getTime()) <= IDADE_MAX_MS)) return;
    const p = passou(prisma, dispositivo.id_condominio, e);
    if (!(await estado.criarSeAusente(`acesso:liberado:${dispositivo.id}:${p?.chave ?? origem}`, 1, IDADE_MAX_MS))) return;
    const [unidade, unico] = await Promise.all([p ? p.unidade() : null, ehOUnicoTerminal(prisma, dispositivo)]);
    realtime.emitirPortaria(dispositivo.id_condominio, 'acesso:liberado', {
      id_device: dispositivo.id,
      // É o único terminal do condomínio: o que a tela mostra.
      unico,
      em: em.toISOString(),
      sentido: passagem ? e.evento : (e.sentido ?? null),
      origem,
      pessoa: p && {
        chave: p.chave,
        tipo: e.tipo_pessoa === 'entregador' ? 'entrega' : e.tipo_pessoa,
        nome: e.nome_pessoa.replace(OBSERVACAO, ''),
        unidade,
      },
    });
  } catch {
    /* só enfeita a tela: a porta já abriu e o acesso já foi gravado */
  }
}
