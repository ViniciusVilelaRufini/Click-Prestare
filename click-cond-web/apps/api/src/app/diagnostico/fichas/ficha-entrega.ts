import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ALCANCAVEL_PELO_AVISO, EncomendasService, whereDaUnidade } from '../../encomendas/encomendas.service';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';
import { comPrazo, diaHora, PRAZO_CONSULTA_MS, unidadeDe } from './ficha-pessoa';

/** Delivery esperando resposta ou saída há mais que isto vira alerta. */
const PARADO_ALERTA_MIN = 10;

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };

const ROTULO_STATUS_DELIVERY: Record<string, string> = {
  AGENDADA: 'Agendada',
  CHEGOU: 'Entregador chegou',
  AGUARDANDO_AUTORIZACAO: 'Aguardando autorização do morador',
  AUTORIZADA: 'Autorizada',
  RETIRADA_NA_PORTARIA: 'Para retirar na portaria',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
  RECUSADA: 'Recusada',
};
const ATIVOS_PARADOS = ['CHEGOU', 'AGUARDANDO_AUTORIZACAO'];
const ATIVOS = ['AGENDADA', 'CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA'];

const minutosDesde = (d: Date | string | null | undefined): number | null => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 60_000));
};
const duracao = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);
const diaMes = (d: Date | string) =>
  new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

/** Operador mínimo para o serviço de encomendas: só nome e o condomínio da conversa (nunca id de Users). */
function operadorDe(quem: QuemAge, idCondominio: number): JwtPayload {
  return { sub: quem.id ?? 0, nome: quem.nome, id_condominio: idCondominio };
}

@Injectable()
export class FichaEntrega implements Ficha {
  readonly id = 'entrega' as const;
  readonly alvos: TipoAlvo[] = ['encomenda', 'delivery'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly encomendas: EncomendasService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    const rotulo = alvo.tipo === 'delivery' ? 'Delivery' : 'Encomenda';
    if (alvo.id == null) return this.naoEncontrada(rotulo);
    return alvo.tipo === 'delivery' ? this.conferirDelivery(ctx, alvo.id) : this.conferirEncomenda(ctx, alvo.id);
  }

  private naoEncontrada(rotulo: string): ResultadoFicha {
    const texto = `Não encontrei ${rotulo === 'Delivery' ? 'esse delivery' : 'essa encomenda'} neste condomínio.`;
    return {
      rotulo,
      verificacoes: [{ codigo: 'alvo', titulo: rotulo, estado: 'nao_verificado', texto }],
      achados: [texto],
      correcoes: [ESCALAR],
    };
  }

  private semConsulta(rotulo: string): ResultadoFicha {
    return {
      rotulo,
      verificacoes: [{ codigo: 'alvo', titulo: rotulo, estado: 'nao_verificado', texto: 'Não consegui consultar agora.' }],
      achados: [`Não consegui consultar ${rotulo === 'Delivery' ? 'o delivery' : 'a encomenda'} agora; tente de novo em instantes.`],
      correcoes: [ESCALAR],
    };
  }

  /** Quantos moradores a unidade tem e quantos podem receber aviso no app (só contagem, sem nomes). */
  private async contarUnidade(
    onde: any[],
  ): Promise<{ moradores: number; comApp: number } | null> {
    const [tot, app] = await Promise.all([
      comPrazo(() => this.prisma.users.count({ where: { OR: onde } }), PRAZO_CONSULTA_MS),
      comPrazo(() => this.prisma.users.count({ where: { OR: onde, notif_encomendas: 1, AND: [ALCANCAVEL_PELO_AVISO] } as any }), PRAZO_CONSULTA_MS),
    ]);
    if (!tot.ok || !app.ok) return null;
    return { moradores: tot.valor, comApp: app.valor };
  }

  private verificacaoApp(c: { moradores: number; comApp: number } | null): Verificacao {
    if (!c) return { codigo: 'app_unidade', titulo: 'App da unidade', estado: 'nao_verificado', texto: 'Não consegui consultar os moradores da unidade.' };
    if (c.moradores === 0) return { codigo: 'app_unidade', titulo: 'App da unidade', estado: 'nao_se_aplica', texto: 'A unidade não tem moradores cadastrados.' };
    if (c.comApp === 0) return { codigo: 'app_unidade', titulo: 'App da unidade', estado: 'problema', texto: 'Ninguém da unidade recebe o aviso (app ou WhatsApp).' };
    return { codigo: 'app_unidade', titulo: 'App da unidade', estado: 'ok', texto: `${c.comApp} de ${c.moradores} moradores da unidade podem receber o aviso de encomendas.` };
  }

  // ---------- encomenda ----------

  private async conferirEncomenda(ctx: ContextoFicha, id: number): Promise<ResultadoFicha> {
    const r = await comPrazo(
      () => this.prisma.encomendas.findFirst({
        where: { id, id_condominio: ctx.idCondominio },
        select: { id: true, status: true, recebido_em: true, notificado: true, notificado_em: true, destinatario_apto: true, destinatario_bloco: true, id_condominio: true },
      }),
      PRAZO_CONSULTA_MS,
    );
    if (!r.ok) return this.semConsulta('Encomenda');
    const e = r.valor;
    if (!e) return this.naoEncontrada('Encomenda');

    const verificacoes: Verificacao[] = [];
    const achados: string[] = [];
    const correcoes: CorrecaoOferecida[] = [];
    let problema = false;

    // status
    const aguardando = e.status === 'Aguardando';
    verificacoes.push({
      codigo: 'status', titulo: 'Situação da encomenda',
      estado: 'ok', texto: aguardando ? 'A encomenda está aguardando retirada.' : e.status === 'Retirada' ? 'A encomenda já foi retirada.' : `Situação: ${e.status}.`,
    });

    // aviso
    if (aguardando) {
      if (e.notificado === 1) {
        verificacoes.push({ codigo: 'aviso', titulo: 'Aviso ao morador', estado: 'ok', texto: e.notificado_em ? `O morador foi avisado em ${diaHora(e.notificado_em)}.` : 'O morador foi avisado.' });
      } else {
        problema = true;
        verificacoes.push({ codigo: 'aviso', titulo: 'Aviso ao morador', estado: 'problema', texto: 'Nenhum aviso chegou ao morador.' });
        achados.push('A encomenda nunca foi avisada ao morador.');
      }
    } else {
      verificacoes.push({ codigo: 'aviso', titulo: 'Aviso ao morador', estado: 'nao_se_aplica', texto: 'Não há aviso a conferir nesta situação.' });
    }

    // unidade + app
    const onde = whereDaUnidade(e as any);
    const [apto, contagem] = await Promise.all([
      comPrazo(
        () => this.prisma.apartamentos.findFirst({
          where: { id_condominio: ctx.idCondominio, apto: e.destinatario_apto, ...(e.destinatario_bloco ? { bloco: e.destinatario_bloco } : {}) },
          select: { id: true },
        }),
        PRAZO_CONSULTA_MS,
      ),
      this.contarUnidade(onde),
    ]);
    if (!apto.ok || !contagem) {
      verificacoes.push({ codigo: 'unidade', titulo: 'Unidade', estado: 'nao_verificado', texto: 'Não consegui consultar a unidade.' });
    } else if (!apto.valor) {
      problema = true;
      verificacoes.push({ codigo: 'unidade', titulo: 'Unidade', estado: 'problema', texto: 'A unidade da encomenda não existe neste condomínio.' });
      achados.push('A unidade da encomenda não existe; provavelmente foi lançada errada.');
    } else if (contagem.moradores === 0) {
      problema = true;
      verificacoes.push({ codigo: 'unidade', titulo: 'Unidade', estado: 'problema', texto: 'A unidade não tem moradores cadastrados.' });
      achados.push('A unidade da encomenda não tem moradores cadastrados.');
    } else {
      verificacoes.push({ codigo: 'unidade', titulo: 'Unidade', estado: 'ok', texto: 'A unidade existe e tem moradores.' });
    }
    verificacoes.push(this.verificacaoApp(contagem));

    if (aguardando && contagem && contagem.moradores > 0 && contagem.comApp === 0) {
      problema = true;
      achados.push('Ninguém da unidade tem o app; avise pelo interfone.');
    }

    if (aguardando && contagem && contagem.comApp > 0) {
      correcoes.push({
        codigo: 'reenviar_aviso', titulo: 'Reenviar o aviso ao morador', autonomia: 'confirmar',
        executar: (q) => this.reenviar(ctx, id, q),
      });
    }
    if ((e.status === 'Aguardando' || e.status === 'Esperando') && apto.ok && (!apto.valor || (contagem && contagem.moradores === 0))) {
      correcoes.push({ codigo: 'corrigir_unidade', titulo: 'Corrigir a unidade da encomenda', autonomia: 'guia', roteiroId: 'corrigir-unidade-encomenda' });
    }
    if (problema) correcoes.push(ESCALAR);

    const un = unidadeDe(e.destinatario_bloco, e.destinatario_apto);
    const desde = aguardando && e.recebido_em ? `aguardando desde ${diaMes(e.recebido_em)}` : e.status === 'Retirada' ? 'retirada' : String(e.status ?? '').toLowerCase();
    const rotuloEnc = ['Encomenda', [un, desde].filter(Boolean).join(', ')].filter(Boolean).join(' — ');
    return { rotulo: rotuloEnc, verificacoes, achados, correcoes };
  }

  private async reenviar(ctx: ContextoFicha, id: number, quem: QuemAge): Promise<{ ok: boolean; texto: string }> {
    const atual = await comPrazo(
      () => this.prisma.encomendas.findFirst({ where: { id, id_condominio: ctx.idCondominio }, select: { status: true } }),
      PRAZO_CONSULTA_MS,
    );
    if (!atual.ok) return { ok: false, texto: 'Não consegui conferir a encomenda agora; tente de novo.' };
    if (!atual.valor || atual.valor.status !== 'Aguardando') {
      return { ok: false, texto: 'A encomenda não está mais aguardando retirada.' };
    }
    try {
      const r: any = await this.encomendas.notificar(id, operadorDe(quem, ctx.idCondominio));
      const n = Number(r?.avisados ?? 0);
      if (n > 0) return { ok: true, texto: `Aviso reenviado para ${n} ${n === 1 ? 'morador' : 'moradores'} da unidade.` };
      return { ok: false, texto: 'Ninguém da unidade recebe o aviso (app ou WhatsApp); avise pelo interfone.' };
    } catch (err: any) {
      const msg = typeof err?.message === 'string' ? err.message : '';
      return { ok: false, texto: msg && /retirad|aguardando/i.test(msg) ? msg : 'Não consegui reenviar o aviso agora.' };
    }
  }

  // ---------- delivery ----------

  private async conferirDelivery(ctx: ContextoFicha, id: number): Promise<ResultadoFicha> {
    const r = await comPrazo(
      () => this.prisma.deliveryAtendimentos.findFirst({
        where: { id, id_condominio: ctx.idCondominio },
        select: { id: true, status: true, id_apartamento: true, created_at: true, updated_at: true, chegou_em: true, estabelecimento: true, entregador: { select: { plataforma: true } } },
      }),
      PRAZO_CONSULTA_MS,
    );
    if (!r.ok) return this.semConsulta('Delivery');
    const d = r.valor;
    if (!d) return this.naoEncontrada('Delivery');

    const [ev, apto] = await Promise.all([
      comPrazo(
        () => this.prisma.deliveryEventos.findMany({
          where: { id_atendimento: id }, orderBy: { created_at: 'desc' }, take: 3,
          select: { status_novo: true, created_at: true },
        }),
        PRAZO_CONSULTA_MS,
      ),
      comPrazo(
        () => this.prisma.apartamentos.findFirst({
          where: { id: d.id_apartamento, id_condominio: ctx.idCondominio }, select: { apto: true, bloco: true },
        }),
        PRAZO_CONSULTA_MS,
      ),
    ]);

    const verificacoes: Verificacao[] = [];
    const achados: string[] = [];
    const correcoes: CorrecaoOferecida[] = [];
    let problema = false;

    const ativo = ATIVOS.includes(d.status);
    const rotuloStatus = ROTULO_STATUS_DELIVERY[d.status] ?? d.status;
    const ultimo = ev.ok && ev.valor[0]?.created_at ? ev.valor[0].created_at : (d.chegou_em ?? d.created_at);
    const parado = minutosDesde(ultimo);
    const parouAlerta = ATIVOS_PARADOS.includes(d.status) && parado != null && parado > PARADO_ALERTA_MIN;

    verificacoes.push({
      codigo: 'status', titulo: 'Situação do delivery',
      estado: parouAlerta ? 'alerta' : 'ok',
      texto: ativo && parado != null ? `${rotuloStatus}, há ${duracao(parado)}.` : `${rotuloStatus}.`,
    });
    if (parouAlerta) achados.push(`O delivery está parado em "${rotuloStatus}" há ${duracao(parado!)}.`);

    if (!ev.ok) {
      verificacoes.push({ codigo: 'linha_do_tempo', titulo: 'Últimos passos', estado: 'nao_verificado', texto: 'Não consegui consultar a linha do tempo.' });
    } else if (!ev.valor.length) {
      verificacoes.push({ codigo: 'linha_do_tempo', titulo: 'Últimos passos', estado: 'ok', texto: 'Ainda não há passos registrados.' });
    } else {
      const linhas = ev.valor.map((e) => `${ROTULO_STATUS_DELIVERY[e.status_novo] ?? e.status_novo} (${diaHora(e.created_at)})`);
      verificacoes.push({ codigo: 'linha_do_tempo', titulo: 'Últimos passos', estado: 'ok', texto: `Do mais recente para o mais antigo: ${linhas.join('; ')}.` });
    }

    if (d.status === 'AGUARDANDO_AUTORIZACAO') {
      if (parouAlerta) {
        verificacoes.push({ codigo: 'autorizacao', titulo: 'Autorização do morador', estado: 'alerta', texto: `O morador ainda não respondeu; faz ${duracao(parado!)}.` });
      } else {
        verificacoes.push({ codigo: 'autorizacao', titulo: 'Autorização do morador', estado: 'ok', texto: 'Aguardando a resposta do morador, dentro do prazo.' });
      }
    } else {
      verificacoes.push({ codigo: 'autorizacao', titulo: 'Autorização do morador', estado: 'nao_se_aplica', texto: 'Não há autorização pendente.' });
    }

    if (!apto.ok) {
      verificacoes.push({ codigo: 'app_unidade', titulo: 'App da unidade', estado: 'nao_verificado', texto: 'Não consegui consultar a unidade.' });
    } else if (!apto.valor) {
      verificacoes.push({ codigo: 'app_unidade', titulo: 'App da unidade', estado: 'nao_verificado', texto: 'Não encontrei a unidade do delivery.' });
    } else {
      const onde = whereDaUnidade({ id_condominio: ctx.idCondominio, destinatario_apto: apto.valor.apto, destinatario_bloco: apto.valor.bloco });
      const c = await this.contarUnidade(onde);
      verificacoes.push(this.verificacaoApp(c));
      if (ativo && c && c.moradores > 0 && c.comApp === 0) {
        problema = true;
        achados.push('Ninguém da unidade tem o app; avise o morador pelo interfone.');
      }
    }

    if (ativo) {
      correcoes.push({ codigo: 'liberar_entrega', titulo: 'Atender a entrega no detalhe do delivery', autonomia: 'guia', roteiroId: 'liberar-entrega-delivery' });
    }
    if (problema || parouAlerta) correcoes.push(ESCALAR);

    const plat = String((d as any).entregador?.plataforma ?? '').trim();
    const unDel = apto.ok && apto.valor ? unidadeDe(apto.valor.bloco, apto.valor.apto) : '';
    const rotuloDel = `Delivery${plat ? ' ' + plat : ''}${unDel ? ' — ' + unDel : ''}`;
    return { rotulo: rotuloDel, verificacoes, achados, correcoes };
  }
}
