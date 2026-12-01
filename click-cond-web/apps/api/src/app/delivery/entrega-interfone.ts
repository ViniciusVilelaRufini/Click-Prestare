/**
 * Entrega liberada numa chamada do interfone (bancada 01/12): regras puras usadas pelo
 * DeliveryService.registrarEntregaDoInterfone. Sem Nest/Prisma.
 */
import { empresaDeEntregaNoTexto } from '../interfone/fala-escutada';
import { textoSimples } from '../interfone/unidade-falada';

/** Por onde a entrega foi liberada (texto da linha do tempo e quem "pede" ao morador). */
export type CanalEntregaInterfone = 'portaria_virtual' | 'central' | 'chamada_morador' | 'chamada_portaria';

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

/** Mensagem do evento AUTORIZADA, por canal. */
export const MSG_LIBERADA: Record<CanalEntregaInterfone, string> = {
  portaria_virtual: 'Entrega liberada pela portaria virtual: o morador autorizou no app.',
  central: 'Entrega liberada pela central: o morador autorizou no app.',
  chamada_morador: 'Entrega liberada pelo morador na chamada do interfone.',
  chamada_portaria: 'Entrega liberada pela portaria na chamada do interfone.',
};
