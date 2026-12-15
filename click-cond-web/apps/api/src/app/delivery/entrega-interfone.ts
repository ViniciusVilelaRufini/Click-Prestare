/**
 * Entrega liberada numa chamada do interfone (bancada 01/12): regras puras usadas pelo
 * DeliveryService.registrarEntregaDoInterfone. Sem Nest/Prisma.
 */
import { categoriaDaEmpresa, empresaDeEntregaNoTexto, textoComparavel as textoSimples, type CanalEntregaInterfone } from '../common/entrega-interfone';

export type { CanalEntregaInterfone };

/**
 * Quanto o aviso do morador combina com a entrega: 2 = cita a mesma empresa ("iFood"); 1 = neutro
 * (sem estabelecimento, sem empresa dita, ou um restaurante); 0 = cita OUTRO aplicativo de entrega
 * conhecido ("Rappi" com a entrega do iFood) — não é esta entrega.
 */
export function compatibilidadeComAviso(estabelecimento: string | null | undefined, empresa: string | null | undefined): 0 | 1 | 2 {
  const emp = String(empresa ?? '').trim();
  const est = String(estabelecimento ?? '').trim();
  if (!emp || !est) return 1;
  const doAviso = empresaDeEntregaNoTexto(est);
  const daEntrega = empresaDeEntregaNoTexto(emp) ?? emp;
  if (doAviso) return textoSimples(doAviso) === textoSimples(daEntrega) ? 2 : 0;
  // Sem aplicativo conhecido no aviso: o nome igual ainda conta ("Loja X" e "Loja X").
  return textoSimples(est).includes(textoSimples(emp)) ? 2 : 1;
}

/** Quem "pede" ao morador na linha do tempo (o morador autoriza em seguida). */
export const AUTOR_DO_CANAL: Record<Exclude<CanalEntregaInterfone, 'chamada_portaria'>, string> = {
  portaria_virtual: 'Portaria virtual',
  central: 'Central',
  chamada_morador: 'Interfone',
};

/**
 * Quanto um pré-registro "a chegar" das Encomendas combina com o pacote: como compatibilidadeComAviso,
 * mas o pré-registro de um aplicativo de COMIDA nunca é de um pacote (0).
 */
export function compatibilidadeComPacote(recebidoDe: string | null | undefined, empresa: string | null | undefined): 0 | 1 | 2 {
  if (categoriaDaEmpresa(recebidoDe) === 'comida') return 0;
  return compatibilidadeComAviso(recebidoDe, empresa);
}

/** Acrescentado à mensagem da liberação quando a entrega fica na portaria. */
export const MSG_NA_PORTARIA = 'Instrução: deixar na portaria.';

/** Mensagem do evento AUTORIZADA, por canal. */
export const MSG_LIBERADA: Record<CanalEntregaInterfone, string> = {
  portaria_virtual: 'Entrega liberada pela portaria virtual: o morador autorizou no app.',
  central: 'Entrega liberada pela central: o morador autorizou no app.',
  chamada_morador: 'Entrega liberada pelo morador na chamada do interfone.',
  chamada_portaria: 'Entrega liberada pela portaria na chamada do interfone.',
};

/**
 * Onda final 15/12: o atendimento foi liberado pelo interfone (o evento AUTORIZADA de uma das mensagens acima).
 * Um atendimento registrado pela portaria com a ligação ao facial só tem a chamada ligada: não conta. Filtro do
 * Prisma (relação `eventos`) e a mesma regra em memória.
 */
export const EVENTO_LIBERADA_PELO_INTERFONE = {
  status_novo: 'AUTORIZADA',
  OR: Object.values(MSG_LIBERADA).map((m) => ({ mensagem: { startsWith: m } })),
};

export function liberadaPeloInterfone(eventos: readonly { status_novo?: unknown; mensagem?: unknown }[] | null | undefined): boolean {
  const msgs = Object.values(MSG_LIBERADA);
  return (eventos ?? []).some(
    (e) => e?.status_novo === 'AUTORIZADA' && typeof e.mensagem === 'string' && msgs.some((m) => (e.mensagem as string).startsWith(m)),
  );
}
