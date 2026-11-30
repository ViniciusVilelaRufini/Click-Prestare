import { BadRequestException } from '@nestjs/common';
import { randomInt } from 'crypto';

/**
 * Visita sobre a qual uma nova liberação (Solicitar, Liberar, vaga) vai agir,
 * sem apagar histórico. Essas ações zeravam data_entrada/data_saida: numa
 * visita já USADA (entrou e saiu) isso sumia com a passagem real do registro;
 * numa visita EM CURSO (pessoa dentro) apagava a entrada de quem ainda está
 * no prédio.
 *  - pessoa dentro → recusa (dar baixa antes);
 *  - visita encerrada → cria uma visita nova, igual à antiga, sem entrada,
 *    saída nem PIN; a tag RFID migra para a nova, para a credencial resolver
 *    a visita ativa;
 *  - visita ainda não usada → a própria.
 */
export async function visitaParaNovaPassagem(
  prisma: any,
  ref: any,
  opts: { idApartamento?: number | null } = {},
): Promise<number> {
  if (ref.data_entrada && !ref.data_saida) {
    throw new BadRequestException(
      'Este visitante já está no condomínio. Dê baixa antes de registrar uma nova passagem.',
    );
  }
  if (!ref.data_entrada && !ref.data_saida) return Number(ref.id);
  // Visita longa (saiu, segue liberada com término no futuro, PIN mantido): é a
  // própria — uma cópia deixaria DUAS visitas liberadas da mesma Pessoa na
  // mesma unidade, cada uma com um PIN (onda DADOS, item 3). Para outra unidade
  // não: a liberação é desta.
  const mesmaUnidade = opts.idApartamento == null || Number(opts.idApartamento) === Number(ref.id_apartamento);
  if (mesmaUnidade && pinSobreviveASaida(ref)) return Number(ref.id);

  const nova = await prisma.visitas.create({
    data: {
      id_pessoa: ref.id_pessoa,
      id_condominio: ref.id_condominio,
      id_apartamento: ref.id_apartamento,
      user: ref.user ?? null,
      is_visitante: ref.is_visitante,
      is_prestador: ref.is_prestador,
      data_hora_inicio: ref.data_hora_inicio,
      data_hora_termino: ref.data_hora_termino,
      data_entrada: null,
      data_saida: null,
      codigo_acesso: null,
      liberado: 0,
      bloqueado: ref.bloqueado ?? 0,
      avisar: ref.avisar ?? 1,
      tag_rfid: ref.tag_rfid ?? null,
      dias_semana: ref.dias_semana ?? null,
      categorias: ref.categorias ?? null,
    },
  });
  if (ref.tag_rfid) {
    await prisma.visitas.update({ where: { id: Number(ref.id) }, data: { tag_rfid: null } });
  }
  return nova.id;
}

/**
 * Visita nova da mesma pessoa em OUTRA unidade, para um pedido de autorização
 * a uma unidade que ela ainda não visitou. Antes a visita de referência era
 * movida de apartamento — levando junto a liberação/PIN da unidade original.
 * Nasce sem entrada, saída, PIN, tag, liberação nem autor (user).
 */
export async function novaVisitaEmOutraUnidade(prisma: any, ref: any, idApartamento: number): Promise<number> {
  if (ref.data_entrada && !ref.data_saida) {
    throw new BadRequestException(
      'Este visitante já está no condomínio. Dê baixa antes de registrar uma nova passagem.',
    );
  }
  const nova = await prisma.visitas.create({
    data: {
      id_pessoa: ref.id_pessoa,
      id_condominio: ref.id_condominio,
      id_apartamento: Number(idApartamento),
      // Quem convidou na unidade de origem não convidou nesta (coluna opcional).
      user: null,
      is_visitante: ref.is_visitante,
      is_prestador: ref.is_prestador,
      data_hora_inicio: ref.data_hora_inicio,
      data_hora_termino: ref.data_hora_termino,
      data_entrada: null,
      data_saida: null,
      codigo_acesso: null,
      liberado: 0,
      bloqueado: ref.bloqueado ?? 0,
      avisar: ref.avisar ?? 1,
      tag_rfid: null,
      dias_semana: ref.dias_semana ?? null,
      categorias: ref.categorias ?? null,
    },
  });
  return nova.id;
}

/**
 * A visita que sai e continua liberada com término no futuro (recorrente, "Esta semana"/"Sempre que
 * vier" do interfone, vaga vigente) mantém o PIN: ele vale na volta (rodada de correções 30/11, I2).
 */
export function pinSobreviveASaida(v: { liberado?: number | null; data_hora_termino?: Date | string | null }, agora = Date.now()): boolean {
  return v.liberado === 1 && !!v.data_hora_termino && new Date(v.data_hora_termino).getTime() > agora;
}

/**
 * PIN de 6 dígitos sem colisão com nenhuma visita/visitante em aberto — nem com a visita que já
 * saiu mas segue liberada com término no futuro (ela guarda o PIN para voltar).
 */
export async function gerarPinUnicoVisita(prisma: any): Promise<string> {
  for (;;) {
    const pin = randomInt(100000, 1000000).toString();
    const [emVisitas, emVisitantes] = await Promise.all([
      prisma.visitas.findFirst({
        where: { codigo_acesso: pin, OR: [{ data_saida: null }, { liberado: 1, data_hora_termino: { gt: new Date() } }] },
      }),
      prisma.visitantes.findFirst({ where: { codigo_acesso: pin, data_saida: null } }),
    ]);
    if (!emVisitas && !emVisitantes) return pin;
  }
}
