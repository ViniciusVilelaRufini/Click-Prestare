import type { PrismaService } from '../prisma/prisma.service';
import type { RefsEvento } from '../common/evento-acesso.util';
import type { TipoPessoaColecao } from '../diagnostico/rostos/colecao-rekognition';
import { unidadeDaPessoa } from '../monitoramento/unidade-da-pessoa';

/** Evento mais velho que isto (reenvio do agente depois de uma queda) não diz quem está ali agora. */
export const IDADE_MAX_MS = 10_000;

interface Evento {
  evento: string;
  tipo_pessoa: string;
  nome_pessoa: string;
  timestamp?: Date;
  refs?: RefsEvento | null;
}

export function quem(r: RefsEvento | null | undefined): { tipo: TipoPessoaColecao; id: number } | null {
  if (r?.id_morador) return { tipo: 'morador', id: r.id_morador };
  if (r?.id_pessoa_ref) return { tipo: 'pessoa', id: r.id_pessoa_ref };
  if (r?.id_prestador) return { tipo: 'prestador', id: r.id_prestador };
  if (r?.id_visitante) return { tipo: 'visitante', id: r.id_visitante };
  return null;
}

/**
 * Conta à portaria quem o terminal acabou de reconhecer pelo rosto, para o Monitoramento pôr o nome na pessoa.
 * `unico` = o condomínio tem um facial só: com mais de um, a tela não sabe se é o que está mostrando. Nunca lança.
 */
export async function avisarReconhecido(
  prisma: PrismaService,
  realtime: { emitirPortaria(idCondominio: number, evento: string, dados: unknown): void } | null | undefined,
  dispositivo: { id: number; id_condominio: number },
  e: Evento,
  agora = Date.now(),
): Promise<void> {
  try {
    const p = quem(e.refs);
    if (!realtime || !p || e.refs?.origem !== 'facial' || (e.evento !== 'entrada' && e.evento !== 'saida')) return;
    const em = e.timestamp ?? new Date(agora);
    if (Math.abs(agora - em.getTime()) > IDADE_MAX_MS) return;
    const [unidade, faciais] = await Promise.all([
      unidadeDaPessoa(prisma, dispositivo.id_condominio, p.tipo, p.id),
      prisma.facial_Devices.count({ where: { id_condominio: dispositivo.id_condominio, ativo: 1, tipo: 'facial' } }),
    ]);
    realtime.emitirPortaria(dispositivo.id_condominio, 'acesso:reconhecido', {
      id_device: dispositivo.id,
      unico: faciais === 1,
      em: em.toISOString(),
      pessoa: { chave: `${p.tipo}:${p.id}`, tipo: e.tipo_pessoa, nome: e.nome_pessoa, unidade },
    });
  } catch {
    /* só enfeita a tela: o registro do acesso já foi gravado */
  }
}
