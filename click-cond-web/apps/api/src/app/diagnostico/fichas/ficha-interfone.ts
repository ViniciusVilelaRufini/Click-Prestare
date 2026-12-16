import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InterfoneService } from '../../interfone/interfone.service';
import { INTERFONE_VERSAO_APP, INTERFONE_VERSAO_PEDIDO, InterfonePushService } from '../../interfone/interfone-push.service';
import { ResponsaveisService } from '../../plantao/responsaveis.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { MailService } from '../../common/mail/mail.service';
import { chaveUnidade } from '../../common/rotulo-bloco.util';
import { formatarDataHoraBrasilia } from '../../common/hora-brasilia.util';
import { EnviosService, quandoBrasilia } from '../envios.service';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, EstadoVerificacao, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';
import { PRAZO_CONSULTA_MS, comPrazo, diaHora, plural, primeiroNome, textoFalha, unidadeDe, verif } from './ficha-pessoa';
import { CORPO_TESTE, textoDoTeste } from './ficha-app';

const DIA_MS = 86_400_000;
const JANELA_DIAS = 7;
const LIMITE_CHAMADAS = 20;
const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };
const ROTEIRO_CHAMADAS = 'ver-chamadas-interfone';
const refUnidade = (idApto: number) => `unidade_sem_app:${idApto}`;

/** Ordem fixa das verificações (sem o módulo ligado, todas depois dele viram `nao_se_aplica`). */
const CODIGOS: Array<[string, string]> = [
  ['moradores', 'Moradores com conta'], ['quem_atende', 'Quem atende'], ['pedido', 'Tela do pedido'],
  ['iphone_voip', 'iPhone'], ['monitores', 'Monitores'], ['chamadas', 'Chamadas'], ['pedidos', 'Pedidos'],
  ['portaria', 'Portaria'], ['plantao', 'Plantão'],
];

const RESULTADO: Record<string, [string, string]> = {
  atendida_morador: ['atendida pelo morador', 'atendidas pelo morador'],
  atendida_portaria: ['atendida pela portaria', 'atendidas pela portaria'],
  atendida_central: ['atendida pela central', 'atendidas pela central'],
  atendida_ia: ['atendida pela IA', 'atendidas pela IA'],
  nao_atendida: ['não atendida', 'não atendidas'],
  recusada: ['recusada', 'recusadas'],
  falha: ['com falha', 'com falha'],
  cancelada: ['cancelada', 'canceladas'],
};
const MOTIVO_PORTARIA: Record<string, string> = {
  nao_atendeu: 'ninguém atendeu no app',
  recusou: 'recusada no app',
  sem_app: 'sem app para tocar',
  portaria: 'chamada direto à portaria',
};
const ESTADO_PEDIDO: Record<string, [string, string]> = {
  pendente: ['pendente', 'pendentes'],
  autorizado: ['autorizado', 'autorizados'],
  negado: ['negado', 'negados'],
  expirado: ['expirado', 'expirados'],
};

const rotuloRes = (r: string | null, n = 1) => {
  const par = RESULTADO[r ?? ''];
  return par ? par[n === 1 ? 0 : 1] : 'em andamento';
};
/** Contagem de um JSON array guardado em texto (tocou_ids, recusas); nunca os ids. */
const tamanhoJson = (s: unknown): number => {
  try {
    const v = JSON.parse(String(s ?? ''));
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
};
const contar = <T>(xs: T[], chave: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(chave(x), (m.get(chave(x)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

interface Unidade { id: number; rotulo: string }
interface Destaque { idMorador: number; idUser: number | null; nome: string; nomeCompleto: string; unidade: string }
interface Celular { id_user: number; plataforma: string | null; interfone_versao: number | null; voip_token: string | null }
interface Achado { p: number; t: string }
interface Usuario { id: number; fcm_token: string | null; interfone_receber: number | null }

/**
 * O que o banco diz que `podemTocar`/`podemReceberPedido` deveriam devolver (mesma regra: conta com fcm_token,
 * celular Android/iPhone com a versão mínima e, quando conta, o toque ligado). Os dois devolvem `[]` quando
 * falham; esperado não vazio com resposta vazia = não verificado.
 */
function esperados(users: Usuario[], devs: Celular[]) {
  const fcm = new Set(users.filter((u) => String(u.fcm_token ?? '').trim()).map((u) => u.id));
  const recebe = new Set(users.filter((u) => Number(u.interfone_receber ?? 1) === 1).map((u) => u.id));
  const apto = (min: number) => new Set(devs
    .filter((d) => fcm.has(d.id_user) && (d.interfone_versao ?? 0) >= min && ['android', 'ios'].includes(String(d.plataforma ?? '').toLowerCase()))
    .map((d) => d.id_user));
  const todos = apto(INTERFONE_VERSAO_APP);
  return {
    fcm,
    toqueIgnorando: todos,
    toque: new Set([...todos].filter((id) => recebe.has(id))),
    pedido: new Set([...apto(INTERFONE_VERSAO_PEDIDO)].filter((id) => recebe.has(id))),
  };
}

/**
 * Ficha F6 — interfone pelo app e portaria remota de uma unidade. Ao modelo e ao banco vão só contagens
 * e papéis (R9): nunca nome de outro morador, de visitante, `atendida_por_nome`, `nome_falado`, foto ou
 * resumo da IA. Nome só do morador-alvo. Envios (aviso de teste, aviso ao síndico) são `confirmar` e
 * passam pelo EnviosService.
 */
@Injectable()
export class FichaInterfone implements Ficha {
  readonly id = 'interfone' as const;
  readonly alvos: TipoAlvo[] = ['unidade', 'morador'];
  private readonly logger = new Logger(FichaInterfone.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly interfone: InterfoneService,
    private readonly push: InterfonePushService,
    private readonly responsaveis: ResponsaveisService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly envios: EnviosService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    if (alvo.id == null || !this.alvos.includes(alvo.tipo)) {
      return { rotulo: '', verificacoes: [verif('unidade', 'Unidade', 'nao_verificado', 'Não sei qual unidade verificar.')], achados: [], correcoes: [ESCALAR] };
    }
    const idCond = ctx.idCondominio;

    // Unidade (e o morador a destacar), sempre no condomínio da conversa.
    let unidade: Unidade | null = null;
    let destaque: Destaque | null = null;
    if (alvo.tipo === 'unidade') {
      const r = await comPrazo(
        () => this.prisma.apartamentos.findFirst({ where: { id: alvo.id!, id_condominio: idCond }, select: { id: true, bloco: true, apto: true } }),
        PRAZO_CONSULTA_MS,
      );
      if (!r.ok || !r.valor) return this.naoAchei(r.ok ? 'Não achei essa unidade neste condomínio.' : null, r.ok ? null : textoFalha(r, 'ler a unidade'), 'unidade');
      unidade = { id: r.valor.id, rotulo: unidadeDe(r.valor.bloco, r.valor.apto) };
    } else {
      const rm = await comPrazo(
        () => this.prisma.moradores.findFirst({
          where: { id: alvo.id!, id_condominio: idCond },
          select: { id: true, nome: true, bloco: true, apartamento: true, id_user: true },
        }),
        PRAZO_CONSULTA_MS,
      );
      if (!rm.ok || !rm.valor) return this.naoAchei(rm.ok ? 'Não achei esse morador neste condomínio.' : null, rm.ok ? null : textoFalha(rm, 'ler o cadastro'), 'cadastro');
      const m: any = rm.valor;
      const nome = primeiroNome(m.nome);
      const ra = await comPrazo(() => this.unidadeDoMorador(idCond, m.bloco, m.apartamento), PRAZO_CONSULTA_MS);
      if (!ra.ok) return this.naoAchei(null, textoFalha(ra, 'achar a unidade do morador'), 'unidade');
      if (!ra.valor) {
        return {
          rotulo: m.nome,
          verificacoes: [verif('unidade', 'Unidade', 'problema', 'O morador está sem unidade no cadastro.')],
          achados: [`Não achei a unidade de ${nome}: o morador está sem unidade no cadastro, por isso não recebe chamadas do interfone.`],
          correcoes: [ESCALAR],
        };
      }
      unidade = { id: ra.valor.id, rotulo: unidadeDe(ra.valor.bloco, ra.valor.apto) };
      destaque = { idMorador: m.id, idUser: Number(m.id_user) || null, nome, nomeCompleto: m.nome, unidade: unidade.rotulo };
    }
    const un = unidade.rotulo || 'sem número';

    const rCond = await comPrazo(
      () => this.prisma.condominios.findUnique({
        where: { id: idCond },
        select: { nome: true, interfone_contratado: true, interfone_ativo: true, interfone_transferir: true, central_contratada: true, ia_portao_ativa: true },
      }),
      PRAZO_CONSULTA_MS,
    );
    const rotulo = destaque ? `${destaque.nomeCompleto} — ${un}` : `Unidade ${un}`;
    const verificacoes: Verificacao[] = [];
    const achados: Achado[] = [];
    const achar = (p: number, t: string) => achados.push({ p, t });

    // 1. módulo
    if (!rCond.ok || !rCond.valor) {
      verificacoes.push(verif('modulo', 'Interfone pelo app', 'nao_verificado', rCond.ok ? 'Não achei o condomínio.' : textoFalha(rCond, 'ler a configuração do interfone')));
      for (const [c, t] of CODIGOS) verificacoes.push(verif(c, t, 'nao_verificado', 'Sem a configuração do interfone não conferi.'));
      return { rotulo, verificacoes, achados: [], correcoes: [ESCALAR] };
    }
    const cond: any = rCond.valor;
    if (Number(cond.interfone_contratado) !== 1 || Number(cond.interfone_ativo) !== 1) {
      verificacoes.push(verif('modulo', 'Interfone pelo app', 'problema', 'O interfone pelo app não está ligado neste condomínio.'));
      for (const [c, t] of CODIGOS) verificacoes.push(verif(c, t, 'nao_se_aplica', 'O interfone pelo app não está ligado.'));
      return { rotulo, verificacoes, achados: ['O interfone pelo app não está ligado neste condomínio; chame um atendente.'], correcoes: [ESCALAR] };
    }
    verificacoes.push(verif('modulo', 'Interfone pelo app', 'ok', 'O interfone pelo app está ligado.'));
    const condNome = String(cond.nome ?? '').trim() || 'Condomínio';
    const comPortariaVirtual = Number(cond.ia_portao_ativa) === 1 || Number(cond.central_contratada) === 1;
    const transfere = Number(cond.interfone_transferir) === 1;
    const temCentral = Number(cond.central_contratada) === 1;

    // 2. moradores com conta ligada à unidade
    const rIds = await comPrazo(() => this.interfone.moradoresDaUnidade(unidade!.id), PRAZO_CONSULTA_MS);
    const ids = rIds.ok ? [...new Set(rIds.valor)] : [];
    if (!rIds.ok) {
      verificacoes.push(verif('moradores', 'Moradores com conta', 'nao_verificado', textoFalha(rIds, 'ler os moradores da unidade')));
    } else if (!ids.length) {
      verificacoes.push(verif('moradores', 'Moradores com conta', 'problema', 'Ninguém com conta ligado à unidade; ninguém recebe as chamadas.'));
      achar(0, `Ninguém com conta no app está ligado à unidade ${un}; ninguém recebe as chamadas do interfone.`);
    } else {
      verificacoes.push(verif('moradores', 'Moradores com conta', 'ok', `${plural(ids.length, 'morador com conta ligado', 'moradores com conta ligados')} à unidade.`));
    }
    // O morador-alvo só é destacado se a conta dele está ligada à unidade.
    const alvoNaUnidade = !!destaque?.idUser && ids.includes(destaque.idUser);
    const alvoEfetivo: Alvo | undefined = destaque && !alvoNaUnidade ? { tipo: 'unidade', id: unidade.id } : undefined;

    // Consultas em paralelo.
    const agora = new Date();
    const desde = new Date(agora.getTime() - JANELA_DIAS * DIA_MS);
    const vazio = <T>(v: T) => Promise.resolve({ ok: true as const, valor: v });
    const [rTocam, rTocamTodos, rPedido, rUsers, rDevs, rMon, rCham, rPed, rPorteiro, rPlantao] = await Promise.all([
      ids.length ? comPrazo(() => this.push.podemTocar(ids), PRAZO_CONSULTA_MS) : vazio<number[]>([]),
      ids.length ? comPrazo(() => this.push.podemTocar(ids, { ignorarPreferencia: true }), PRAZO_CONSULTA_MS) : vazio<number[]>([]),
      ids.length ? comPrazo(() => this.push.podemReceberPedido(ids), PRAZO_CONSULTA_MS) : vazio<number[]>([]),
      ids.length
        ? comPrazo(() => this.prisma.users.findMany({
          where: { id: { in: ids } }, select: { id: true, fcm_token: true, interfone_receber: true },
        }) as Promise<Usuario[]>, PRAZO_CONSULTA_MS)
        : vazio<Usuario[]>([]),
      ids.length
        ? comPrazo(() => this.prisma.users_Devices.findMany({
          where: { id_user: { in: ids } }, select: { id_user: true, plataforma: true, interfone_versao: true, voip_token: true },
        }) as Promise<Celular[]>, PRAZO_CONSULTA_MS)
        : vazio<Celular[]>([]),
      comPrazo(() => this.prisma.interfone_Monitores.count({ where: { id_condominio: idCond, id_apartamento: unidade!.id, ativo: 1 } }), PRAZO_CONSULTA_MS),
      comPrazo(() => this.prisma.interfone_Chamadas.findMany({
        where: { id_condominio: idCond, id_apartamento: unidade!.id, created_at: { gte: desde } },
        orderBy: { created_at: 'desc' },
        take: LIMITE_CHAMADAS,
        // Só o que pode ir à ficha (R9): nada de nome, foto ou resumo.
        select: { tipo: true, resultado: true, motivo_portaria: true, atendida_por_tipo: true, created_at: true, tocou_ids: true, recusas: true },
      }), PRAZO_CONSULTA_MS),
      comPrazo(() => this.prisma.interfone_Pedidos.findMany({
        where: { id_condominio: idCond, id_apartamento: unidade!.id, created_at: { gte: desde } },
        orderBy: { created_at: 'desc' },
        take: LIMITE_CHAMADAS,
        select: { estado: true, alcance_apps: true, alcance_antigos: true, created_at: true },
      }), PRAZO_CONSULTA_MS),
      comPrazo(() => this.interfone.porteirosOnline(idCond), PRAZO_CONSULTA_MS),
      comPortariaVirtual ? comPrazo(() => this.responsaveis.daHora(idCond, 'sem_resposta', agora), PRAZO_CONSULTA_MS) : vazio<unknown[] | null>(null),
    ]);

    // 3. quem atende
    let tocam: number[] = [];
    let quemAtendeVerificado = false;
    const comCelular = new Set<number>();
    if (rUsers.ok) for (const u of rUsers.valor) if (String(u.fcm_token ?? '').trim()) comCelular.add(u.id);
    if (rDevs.ok) for (const d of rDevs.valor) comCelular.add(d.id_user);
    if (!ids.length) {
      verificacoes.push(verif('quem_atende', 'Quem atende', rIds.ok ? 'nao_se_aplica' : 'nao_verificado', rIds.ok ? 'Ninguém com conta na unidade.' : 'Sem a lista de moradores não conferi.'));
    } else if (!rTocam.ok || !rTocamTodos.ok || !rUsers.ok || !rDevs.ok) {
      verificacoes.push(verif('quem_atende', 'Quem atende', 'nao_verificado', 'Não consegui conferir quem atende pelo app agora.'));
    } else {
      // podemTocar devolve [] quando falha: se o banco mostra celular apto e ele disse ninguém, não confio.
      const esp = esperados(rUsers.valor, rDevs.valor);
      const fcm = esp.fcm;
      if ((esp.toqueIgnorando.size && !rTocamTodos.valor.length) || (esp.toque.size && !rTocam.valor.length)) {
        verificacoes.push(verif('quem_atende', 'Quem atende', 'nao_verificado', 'Não consegui conferir quem atende pelo app agora.'));
      } else {
        quemAtendeVerificado = true;
        tocam = rTocam.valor.filter((id) => ids.includes(id));
        const todos = new Set(rTocamTodos.valor);
        const desligou = ids.filter((id) => todos.has(id) && !tocam.includes(id));
        const antigo = ids.filter((id) => !todos.has(id) && fcm.has(id));
        const semCelular = ids.filter((id) => !todos.has(id) && !fcm.has(id));
        const partes = [`${tocam.length} de ${plural(ids.length, 'morador', 'moradores')} ${tocam.length === 1 ? 'atende' : 'atendem'} pelo app`];
        if (desligou.length) partes.push(`${desligou.length} ${desligou.length === 1 ? 'desligou' : 'desligaram'} o toque`);
        if (antigo.length) partes.push(`${antigo.length} com app antigo`);
        if (semCelular.length) partes.push(`${semCelular.length} sem celular`);
        let texto = partes.join('; ') + '.';
        if (destaque) {
          const id = destaque.idUser ?? -1;
          const sit = !alvoNaUnidade ? 'não tem conta ligada à unidade'
            : tocam.includes(id) ? 'atende pelo app'
              : desligou.includes(id) ? 'desligou o toque'
                : antigo.includes(id) ? 'está com app antigo'
                  : 'está sem celular';
          texto += ` ${destaque.nome} ${sit}.`;
        }
        const estado: EstadoVerificacao = tocam.length === 0 ? 'problema' : desligou.length || antigo.length || semCelular.length ? 'alerta' : 'ok';
        verificacoes.push(verif('quem_atende', 'Quem atende', estado, texto));
        if (!tocam.length) achar(0, `Ninguém da unidade ${un} atende o interfone pelo app agora.`);
        if (desligou.length) {
          const quem = destaque && desligou.includes(destaque.idUser ?? -1) && desligou.length === 1 ? destaque.nome : 'o morador';
          achar(1, `${plural(desligou.length, 'morador desligou', 'moradores desligaram')} o toque: peça ${quem === 'o morador' ? 'ao morador' : `a ${quem}`} para abrir o app e ligar 'Receber chamadas do portão'.`);
        }
        if (antigo.length) achar(2, `${plural(antigo.length, 'morador está', 'moradores estão')} com app antigo, que não toca o interfone: atualize o app.`);
        if (semCelular.length) achar(3, `${plural(semCelular.length, 'morador não tem', 'moradores não têm')} celular registrado: peça para abrir o app e entrar na conta.`);
      }
    }

    // 4. tela do pedido (Autorizar/Negar)
    if (!ids.length) {
      verificacoes.push(verif('pedido', 'Tela do pedido', 'nao_se_aplica', 'Ninguém com conta na unidade.'));
    } else if (!rPedido.ok) {
      verificacoes.push(verif('pedido', 'Tela do pedido', 'nao_verificado', textoFalha(rPedido, 'conferir a tela do pedido')));
    } else if (!rPedido.valor.some((id) => ids.includes(id)) && (!rUsers.ok || !rDevs.ok || esperados(rUsers.valor, rDevs.valor).pedido.size > 0)) {
      // Resposta vazia que o banco não confirma (podemReceberPedido devolve [] quando falha).
      verificacoes.push(verif('pedido', 'Tela do pedido', 'nao_verificado', 'Não consegui conferir quem vê a tela Autorizar/Negar agora.'));
    } else {
      const n = rPedido.valor.filter((id) => ids.includes(id)).length;
      verificacoes.push(verif('pedido', 'Tela do pedido', comPortariaVirtual && n === 0 ? 'alerta' : 'ok',
        `${n} de ${plural(ids.length, 'morador', 'moradores')} ${n === 1 ? 'vê' : 'veem'} a tela Autorizar/Negar.`));
    }

    // 5. iPhone sem VoIP
    if (!ids.length) {
      verificacoes.push(verif('iphone_voip', 'iPhone', 'nao_se_aplica', 'Ninguém com conta na unidade.'));
    } else if (!rDevs.ok) {
      verificacoes.push(verif('iphone_voip', 'iPhone', 'nao_verificado', textoFalha(rDevs, 'ler os celulares')));
    } else {
      const n = rDevs.valor.filter((d) => String(d.plataforma ?? '').toLowerCase() === 'ios' && (d.interfone_versao ?? 0) >= INTERFONE_VERSAO_APP && !d.voip_token).length;
      verificacoes.push(n
        ? verif('iphone_voip', 'iPhone', 'alerta', `${plural(n, 'iPhone', 'iPhones')} ${n === 1 ? 'recebe' : 'recebem'} a chamada como aviso, não como ligação.`)
        : verif('iphone_voip', 'iPhone', 'ok', 'Nenhum iPhone sem o toque de ligação.'));
    }

    // 6. monitores (informativo)
    verificacoes.push(rMon.ok
      ? verif('monitores', 'Monitores', 'ok', rMon.valor ? `${plural(rMon.valor, 'monitor ativo', 'monitores ativos')} na unidade.` : 'Nenhum monitor na unidade.')
      : verif('monitores', 'Monitores', 'nao_verificado', textoFalha(rMon, 'contar os monitores')));

    // 7. chamadas (7 dias, até 20)
    let chamadaRuim = false;
    let portariaSemResposta = false;
    if (!rCham.ok) {
      verificacoes.push(verif('chamadas', 'Chamadas', 'nao_verificado', textoFalha(rCham, 'ler as chamadas')));
    } else if (!rCham.valor.length) {
      verificacoes.push(verif('chamadas', 'Chamadas', 'ok', `Nenhuma chamada nos últimos ${JANELA_DIAS} dias.`));
    } else {
      const cs: any[] = rCham.valor;
      chamadaRuim = cs.some((c) => c.resultado === 'nao_atendida' || c.resultado === 'falha');
      portariaSemResposta = cs.some((c) => c.motivo_portaria && c.resultado === 'nao_atendida');
      const porRes = contar(cs, (c) => c.resultado ?? '').map(([r, n]) => `${n} ${rotuloRes(r || null, n)}`);
      const porMotivo = contar(cs.filter((c) => c.motivo_portaria && MOTIVO_PORTARIA[c.motivo_portaria]), (c) => c.motivo_portaria)
        .map(([m, n]) => `${n} ${MOTIVO_PORTARIA[m]}`);
      const u = cs[0];
      const extra: string[] = [];
      const tocou = tamanhoJson(u.tocou_ids);
      const recusas = tamanhoJson(u.recusas);
      if (tocou) extra.push(`tocou em ${plural(tocou, 'celular', 'celulares')}`);
      if (recusas) extra.push(`${plural(recusas, 'recusa', 'recusas')}`);
      const ultima = `última em ${diaHora(u.created_at)} — ${rotuloRes(u.resultado)}${extra.length ? ` (${extra.join(', ')})` : ''}`;
      const mais = cs.length >= LIMITE_CHAMADAS ? ' ou mais' : '';
      const texto = `Últimos ${JANELA_DIAS} dias: ${plural(cs.length, 'chamada', 'chamadas')}${mais} — ${porRes.join(', ')}; ${ultima}.` +
        (porMotivo.length ? ` Para a portaria: ${porMotivo.join(', ')}.` : '');
      verificacoes.push(verif('chamadas', 'Chamadas', chamadaRuim ? 'alerta' : 'ok', texto));
    }

    // 8. pedidos (7 dias)
    if (!rPed.ok) {
      verificacoes.push(verif('pedidos', 'Pedidos', 'nao_verificado', textoFalha(rPed, 'ler os pedidos')));
    } else if (!rPed.valor.length) {
      verificacoes.push(verif('pedidos', 'Pedidos', 'ok', `Nenhum pedido de autorização nos últimos ${JANELA_DIAS} dias.`));
    } else {
      const ps: any[] = rPed.valor;
      const porEstado = contar(ps, (p) => p.estado).map(([e, n]) => `${n} ${(ESTADO_PEDIDO[e] ?? [e, e])[n === 1 ? 0 : 1]}`);
      const u = ps[0];
      const alcance = u.alcance_apps == null && u.alcance_antigos == null
        ? 'o último ainda não tinha saído para os celulares'
        : `o último alcançou ${plural(Number(u.alcance_apps ?? 0), 'celular', 'celulares')} com a tela do pedido e ${Number(u.alcance_antigos ?? 0)} com app antigo`;
      const expirados = ps.filter((p) => p.estado === 'expirado').length;
      verificacoes.push(verif('pedidos', 'Pedidos', expirados ? 'alerta' : 'ok',
        `Últimos ${JANELA_DIAS} dias: ${plural(ps.length, 'pedido', 'pedidos')} — ${porEstado.join(', ')}; ${alcance}.`));
    }

    // 9. portaria
    const porteiro = rPorteiro.ok ? !!rPorteiro.valor : null;
    if (porteiro === null) {
      verificacoes.push(verif('portaria', 'Portaria', 'nao_verificado', textoFalha(rPorteiro as any, 'ver se há porteiro online')));
    } else if (porteiro) {
      verificacoes.push(verif('portaria', 'Portaria', 'ok', 'Há porteiro com o console aberto agora.'));
      if (portariaSemResposta) {
        achar(4, 'Chamada que foi para a portaria ficou sem resposta; se o console estiver sem som: clique em qualquer lugar da tela do console.');
      }
    } else if (transfere && !temCentral) {
      // porteirosOnline devolve false também quando falha: não dá para afirmar que não há ninguém.
      verificacoes.push(verif('portaria', 'Portaria', 'alerta',
        'Não consegui confirmar se há porteiro no console; se não houver, a chamada que a unidade não atende fica sem destino.'));
      achar(4, 'Não consegui confirmar se há porteiro com o console aberto agora; confira o computador da portaria. Sem porteiro, a chamada que a unidade não atende fica sem destino.');
    } else {
      verificacoes.push(verif('portaria', 'Portaria', 'ok', temCentral ? 'Nenhum porteiro com o console aberto; a central recebe as chamadas.' : 'Nenhum porteiro com o console aberto; a transferência para a portaria está desligada.'));
    }

    // 10. plantão (só com IA no portão ou central)
    let plantaoAgora: number | null = 0;
    if (!comPortariaVirtual) {
      verificacoes.push(verif('plantao', 'Plantão', 'nao_se_aplica', 'O condomínio não usa a portaria virtual.'));
    } else if (!rPlantao.ok) {
      plantaoAgora = null;
      verificacoes.push(verif('plantao', 'Plantão', 'nao_verificado', textoFalha(rPlantao as any, 'ver o plantão')));
    } else {
      plantaoAgora = (rPlantao.valor ?? []).length;
      if (plantaoAgora) {
        verificacoes.push(verif('plantao', 'Plantão', 'ok', `${plural(plantaoAgora, 'responsável', 'responsáveis')} de plantão agora para visitante sem resposta.`));
      } else {
        verificacoes.push(verif('plantao', 'Plantão', 'alerta', 'Ninguém de plantão agora para visitante sem resposta.'));
        achar(5, 'Ninguém está de plantão agora para visitante sem resposta.');
      }
    }

    // ---------------------------------------------------------------- correções
    const correcoes: CorrecaoOferecida[] = [];
    const semConferir: string[] = [];
    const ctxUnidade = { idCond, idApto: unidade.id, un, condNome };

    // Aviso de teste: do morador-alvo, ou dos celulares da unidade.
    if (destaque && alvoNaUnidade && comCelular.has(destaque.idUser!)) {
      const r = await comPrazo(() => this.envios.liberadoEm('push_teste', { tipo: 'usuario', id: destaque!.idUser! }, idCond), PRAZO_CONSULTA_MS);
      if (!r.ok) semConferir.push(`"Mandar aviso de teste ao celular de ${destaque.nome}"`);
      if (r.ok && !r.valor) {
        const d = destaque;
        correcoes.push({
          codigo: 'push_teste',
          titulo: `Mandar aviso de teste ao celular de ${d.nome}`,
          autonomia: 'confirmar',
          executar: (quem) => this.pushMorador(ctx, quem, ctxUnidade, d.idMorador, d.idUser!, d.nome),
        });
      }
    } else if (!destaque || !alvoNaUnidade) {
      const candidatos = ids.filter((id) => comCelular.has(id));
      if (candidatos.length) {
        const livres = await comPrazo(async () => {
          const ls = await Promise.all(candidatos.map((id) => this.envios.liberadoEm('push_teste', { tipo: 'usuario', id }, idCond)));
          return candidatos.filter((_, i) => !ls[i]);
        }, PRAZO_CONSULTA_MS);
        if (!livres.ok) semConferir.push('"Mandar aviso de teste aos celulares da unidade"');
        if (livres.ok && livres.valor.length) {
          correcoes.push({
            codigo: 'push_teste_unidade',
            titulo: 'Mandar aviso de teste aos celulares da unidade',
            autonomia: 'confirmar',
            executar: (quem) => this.pushUnidade(ctx, quem, ctxUnidade, candidatos),
          });
        }
      }
    }

    if (chamadaRuim) {
      correcoes.push({ codigo: 'ver_chamadas', titulo: 'Ver as chamadas do interfone (passo a passo)', autonomia: 'guia', roteiroId: ROTEIRO_CHAMADAS });
    }

    // Avisar o síndico (R10): (a) unidade com moradores e ninguém atende.
    const casoA = quemAtendeVerificado && ids.length > 0 && tocam.length === 0;
    // Caso (b) do R10 (portaria sem ninguém) fica fora: porteirosOnline não distingue "ninguém" de falha.
    const avisos: Array<{ codigo: string; ref: string; titulo: string; descricao: string; corpo: string }> = [];
    if (casoA) {
      avisos.push({
        codigo: 'avisar_sindico',
        ref: refUnidade(unidade.id),
        titulo: `Unidade ${un}: ninguém atende o interfone pelo app`,
        descricao: `A unidade ${un} tem ${plural(ids.length, 'morador', 'moradores')} com conta e nenhum atende o interfone pelo app agora. Quem chama a unidade pelo interfone não é atendido pelo app.`,
        corpo: `Unidade ${un}: ninguém atende o interfone pelo app. Detalhes no e-mail.`,
      });
    }
    for (const a of avisos) {
      const r = await comPrazo(() => this.envios.liberadoEm('aviso_sindico', { tipo: 'condominio', id: idCond }, idCond, a.ref), PRAZO_CONSULTA_MS);
      if (!r.ok) {
        semConferir.push('"Avisar o síndico"');
        continue;
      }
      if (r.valor) {
        achar(6, `O síndico já foi avisado sobre isso; dá para avisar de novo ${quandoBrasilia(r.valor)}.`);
        continue;
      }
      correcoes.push({
        codigo: a.codigo,
        titulo: 'Avisar o síndico',
        autonomia: 'confirmar',
        executar: (quem) => this.avisarSindico(ctx, quem, condNome, a),
      });
    }

    if (semConferir.length) {
      verificacoes.push(verif('envios', 'Envios', 'nao_verificado',
        `Não consegui conferir os envios anteriores; por isso ${semConferir.join(' e ')} não ${semConferir.length === 1 ? 'aparece' : 'aparecem'} agora. Tente de novo em instantes.`));
    }
    if (verificacoes.some((x) => x.estado === 'problema' || x.estado === 'nao_verificado')) correcoes.push(ESCALAR);

    return {
      ...(alvoEfetivo ? { alvo: alvoEfetivo } : {}),
      rotulo,
      verificacoes,
      achados: achados.sort((a, b) => a.p - b.p).map((a) => a.t),
      correcoes,
    };
  }

  // ---------------------------------------------------------------- apoio

  private naoAchei(texto: string | null, falha: string | null, codigo: 'unidade' | 'cadastro'): ResultadoFicha {
    const titulo = codigo === 'unidade' ? 'Unidade' : 'Cadastro';
    return {
      rotulo: '',
      verificacoes: [texto ? verif(codigo, titulo, 'problema', texto) : verif(codigo, titulo, 'nao_verificado', falha ?? 'Não consegui conferir agora.')],
      achados: texto ? [texto] : [],
      correcoes: [ESCALAR],
    };
  }

  /** Unidade do morador pelo bloco e apto do cadastro (mesma chave das outras telas), no condomínio. */
  private async unidadeDoMorador(idCond: number, bloco: string | null, apto: string | null): Promise<{ id: number; bloco: string | null; apto: string | null } | null> {
    const a = String(apto ?? '').trim();
    if (!a) return null;
    const rows: any[] = await this.prisma.apartamentos.findMany({
      where: { id_condominio: idCond, apto: { contains: a } },
      select: { id: true, bloco: true, apto: true },
      take: 50,
    });
    const chave = chaveUnidade(bloco, apto);
    return rows.find((r) => chaveUnidade(r.bloco, r.apto) === chave) ?? null;
  }

  /** Ids da unidade agora, com a unidade relida no condomínio da conversa (nunca um id vindo de fora). */
  private async idsDaUnidadeAgora(idCond: number, idApto: number): Promise<number[] | null> {
    const a = await this.prisma.apartamentos.findFirst({ where: { id: idApto, id_condominio: idCond }, select: { id: true } });
    if (!a) return null;
    return this.interfone.moradoresDaUnidade(idApto);
  }

  private pushMorador(
    ctx: ContextoFicha, quem: QuemAge, u: { idCond: number; idApto: number; condNome: string }, idMorador: number, idUser: number, nome: string,
  ): Promise<{ ok: boolean; texto: string }> {
    return this.envios.enviar('push_teste', { tipo: 'usuario', id: idUser }, { ...ctx, quem }, async () => {
      // O cadastro do morador-alvo, relido no condomínio, ainda aponta para a mesma conta (como na ficha app).
      const m: any = await this.prisma.moradores.findFirst({ where: { id: idMorador, id_condominio: u.idCond }, select: { id_user: true } });
      if (Number(m?.id_user) !== idUser) return { resultado: 'falhou', texto: 'O cadastro mudou ou não está mais neste condomínio; confira de novo.' };
      const ids = await this.idsDaUnidadeAgora(u.idCond, u.idApto);
      if (!ids?.includes(idUser)) return { resultado: 'falhou', texto: 'O cadastro mudou ou não está mais nesta unidade; confira de novo.' };
      const r = await this.notifications.testarAparelhosDoUsuario(idUser, `${u.condNome}: aviso de teste`, CORPO_TESTE);
      return { ...textoDoTeste(r, nome), idUser };
    });
  }

  private async pushUnidade(
    ctx: ContextoFicha, quem: QuemAge, u: { idCond: number; idApto: number; condNome: string }, candidatos: number[],
  ): Promise<{ ok: boolean; texto: string }> {
    let ids: number[] | null;
    try {
      ids = await this.idsDaUnidadeAgora(u.idCond, u.idApto);
    } catch (e: any) {
      this.logger.warn(`Aviso de teste da unidade: não li a unidade: ${e?.message ?? e}`);
      return { ok: false, texto: 'Não consegui ler a unidade agora; tente de novo em instantes.' };
    }
    if (!ids) return { ok: false, texto: 'Não achei essa unidade neste condomínio.' };
    const alvos = candidatos.filter((id) => ids!.includes(id));
    let receberam = 0;
    let fora = 0;
    let falharam = 0;
    let celulares = 0;
    let mortos = 0;
    let iphone = false;
    for (const id of alvos) {
      let livre = false;
      try {
        livre = !(await this.envios.liberadoEm('push_teste', { tipo: 'usuario', id }, u.idCond));
      } catch {
        livre = false;
      }
      if (!livre) {
        fora++;
        continue;
      }
      const r = await this.envios.enviar('push_teste', { tipo: 'usuario', id }, { ...ctx, quem }, async () => {
        const res = await this.notifications.testarAparelhosDoUsuario(id, `${u.condNome}: aviso de teste`, CORPO_TESTE);
        celulares += res.filter((x) => x.resultado === 'ok').length;
        mortos += res.filter((x) => x.resultado === 'morto').length;
        if (res.some((x) => String(x.plataforma ?? '').toLowerCase() === 'ios')) iphone = true;
        return { ...textoDoTeste(res, 'o morador'), idUser: id };
      });
      if (r.ok) receberam++;
      else falharam++;
    }
    const partes: string[] = [];
    partes.push(receberam
      ? `${plural(receberam, 'morador recebeu', 'moradores receberam')} o aviso de teste em ${plural(celulares, 'celular', 'celulares')}; pergunte se chegou.`
      : 'O aviso de teste não saiu para nenhum morador.');
    if (fora) partes.push(`${plural(fora, 'ficou', 'ficaram')} de fora (teste enviado há pouco).`);
    if (falharam) partes.push(`Não saiu para ${plural(falharam, 'morador', 'moradores')}.`);
    if (mortos) partes.push(`${plural(mortos, 'celular não está', 'celulares não estão')} mais registrado${mortos === 1 ? '' : 's'}: peça para abrir o app e entrar de novo.`);
    if (iphone) partes.push('Atenção: o toque do interfone no iPhone usa outro caminho; se o aviso chega e a chamada não, chame um atendente.');
    return { ok: receberam > 0, texto: partes.join(' ') };
  }

  private avisarSindico(
    ctx: ContextoFicha, quem: QuemAge, condNome: string,
    a: { codigo: string; ref: string; titulo: string; descricao: string; corpo: string },
  ): Promise<{ ok: boolean; texto: string }> {
    const idCond = ctx.idCondominio;
    const motivo = a.ref.split(':')[0];
    return this.envios.enviar('aviso_sindico', { tipo: 'condominio', id: idCond }, { ...ctx, quem }, async () => {
      const sindicos = await this.responsaveis.sindicosDoCondominio(idCond);
      if (!sindicos.length) {
        return { resultado: 'sem_aparelho', texto: 'O condomínio não tem síndico cadastrado; chame um atendente.', motivo };
      }
      const contas: any[] = await this.prisma.users.findMany({
        where: { id: { in: sindicos.map((s) => s.id) } },
        select: { id: true, email: true, login: true },
      });
      const quando = formatarDataHoraBrasilia(new Date());
      let porApp = 0;
      let porEmail = 0;
      for (const s of sindicos) {
        try {
          const r = await this.notifications.enviarParaUsuario(s.id, `${condNome}: aviso do suporte`, a.corpo, { type: 'aviso_suporte' });
          if (r.entregues > 0) porApp++;
        } catch (e: any) {
          this.logger.warn(`Aviso ao síndico pelo app falhou: ${e?.message ?? e}`);
        }
        const c = contas.find((x) => x.id === s.id);
        const email = [c?.email, c?.login].map((x) => String(x ?? '').trim()).find((x) => x.includes('@'));
        if (!email) continue;
        try {
          await this.mail.sendAvisoSuporte(email, String(s.name ?? '').trim() || 'síndico', condNome, a.titulo, a.descricao, quando);
          porEmail++;
        } catch (e: any) {
          this.logger.warn(`Aviso ao síndico por e-mail falhou: ${e?.message ?? e}`);
        }
      }
      if (!porApp && !porEmail) {
        return { resultado: 'falhou', texto: 'Não consegui avisar o síndico agora (nem pelo app, nem por e-mail); chame um atendente.', motivo };
      }
      const meios = [porApp ? 'pelo app' : '', porEmail ? 'por e-mail' : ''].filter(Boolean).join(' e ');
      return {
        resultado: 'enviado',
        texto: `Síndico avisado ${meios}${sindicos.length > 1 ? ` (${sindicos.length} síndicos)` : ''}.`,
        motivo,
      };
    }, a.ref);
  }
}
