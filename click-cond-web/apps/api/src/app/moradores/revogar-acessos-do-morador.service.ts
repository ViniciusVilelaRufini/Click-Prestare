import { subirVersaoSessao } from '../auth/sessao-versao.util';
import { comRostoOuCredencial, pessoasDasVisitasComCredencial } from '../facial/credenciais-facial.repo';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FacialService } from '../facial/facial.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { GuaritaOperacoesService } from '../guarita/guarita-operacoes.service';

/** Unidade que a conta deixou de ter (Apartamentos_Users apagado ou trocado). */
export interface UnidadePerdida {
  idApto: number;
  idCondominio: number;
}

/**
 * O que a conta deixou valendo nas unidades que perdeu. Lido ANTES de qualquer DELETE de Users
 * (a FK fk_visita_user vira NULL na exclusão da conta e o autor some) e aplicado depois.
 */
export interface PlanoRevogacao {
  idUser: number;
  unidades: UnidadePerdida[];
  visitas: Array<{ id: number; id_condominio: number }>;
  visitantes: Array<{ id: number; id_condominio: number; face_id: string | null }>;
  vagas: Array<{ id: number; id_condominio: number }>;
  convites: Array<{ id: number; id_condominio: number }>;
  /** F3-1: veículos (placa abre a câmera LPR; a tag, o leitor/Guarita) dele naquela unidade. */
  veiculos?: Array<{ id: number; id_condominio: number; id_tag: number | null }>;
}

/**
 * Princípio do dono: nenhum acesso pode continuar valendo depois que deveria acabar.
 *
 * Quando o morador perde o vínculo com uma unidade (unidade tirada ou trocada no console, morador
 * removido, conta excluída), tudo que ELE cadastrou para AQUELA unidade e ainda vale é revogado:
 * visitas (Visitas e o legado Visitantes) com `user` = ele, vagas cedidas por ele, convites/links
 * públicos dele. O rosto sai pelo mesmo sync da revogação normal (`facial.syncVisitante`, que
 * reconcilia a pessoa com a visita já sem liberação). Best-effort fora do banco: falha de terminal
 * não desfaz a revogação gravada (o tick de fantasmas é a rede de segurança).
 */
@Injectable()
export class RevogarAcessosDoMoradorService {
  private readonly logger = new Logger(RevogarAcessosDoMoradorService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly facial?: FacialService,
    @Optional() private readonly auditoria?: AuditoriaService,
    // F3-1: tag do veículo gravada num Guarita sai pela mesma fila da exclusão do veículo (VeiculosService.remove).
    @Optional() private readonly guarita?: GuaritaOperacoesService,
  ) {}

  /** Unidades (id_apto) que a conta tem neste condomínio agora. */
  async unidadesNoCondominio(idUser: number, idCondominio: number): Promise<number[]> {
    const vs = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: idUser, apartamento: { id_condominio: idCondominio } },
      select: { id_apto: true },
    });
    return [...new Set((vs ?? []).map((v: any) => Number(v.id_apto)))];
  }

  /** Todas as unidades da conta, em qualquer condomínio (exclusão da conta). */
  async todasAsUnidades(idUser: number): Promise<UnidadePerdida[]> {
    const vs = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: idUser },
      select: { id_apto: true, apartamento: { select: { id_condominio: true } } },
    });
    const out = new Map<number, UnidadePerdida>();
    for (const v of vs ?? []) {
      const idCond = (v as any).apartamento?.id_condominio;
      if (idCond != null) out.set(Number(v.id_apto), { idApto: Number(v.id_apto), idCondominio: Number(idCond) });
    }
    return [...out.values()];
  }

  /**
   * Compara as unidades de antes com as de agora e revoga o que a conta deixou nas que saíram.
   * Nunca lança (a edição/remoção já foi gravada); devolve o plano aplicado.
   */
  async revogarUnidadesPerdidas(
    idUser: number | null | undefined,
    idCondominio: number | null | undefined,
    aptosAntes: number[],
    origem: string,
  ): Promise<PlanoRevogacao | null> {
    if (!idUser || idCondominio == null || aptosAntes.length === 0) return null;
    try {
      const agora = new Set(await this.unidadesNoCondominio(idUser, idCondominio));
      const perdidas = [...new Set(aptosAntes)].filter((a) => !agora.has(a));
      if (perdidas.length === 0) return null;
      const plano = await this.coletar(idUser, perdidas.map((idApto) => ({ idApto, idCondominio })));
      await this.aplicar(plano, origem);
      // F8 (11/12): perdeu a ÚLTIMA unidade deste condomínio → sobe a versão da sessão, e os tokens de 365 dias
      // emitidos antes deixam de valer (o app pede login de novo; quem tem outro vínculo entra normalmente).
      if (agora.size === 0) {
        try {
          await subirVersaoSessao(this.prisma, idUser);
        } catch (e: any) {
          this.logger.warn(`[revogar-acessos] versão da sessão da conta ${idUser}: ${e?.message ?? e}`);
        }
      }
      return plano;
    } catch (err: any) {
      this.logger.error(`[revogar-acessos] conta ${idUser} cond ${idCondominio} (${origem}): ${err?.message ?? err}`);
      // F5 (11/12): a falha fica registrada para o tick (RevogacoesPendentesService) refazer.
      await this.registrarPendente('saida', idUser, idCondominio, aptosAntes, origem, err);
      return null;
    }
  }

  /**
   * F5 (11/12): grava a revogação que falhou em Revogacoes_Pendentes. O tick horário refaz para as
   * unidades em que a conta não tem mais vínculo vigente. Nunca lança.
   */
  async registrarPendente(
    tipo: string,
    idUser: number,
    idCondominio: number,
    aptos: number[],
    origem: string,
    erro?: unknown,
  ): Promise<boolean> {
    try {
      const p: any = this.prisma;
      if (!p.revogacoes_Pendentes) return false;
      const lista = [...new Set(aptos.map(Number))].sort((x, y) => x - y);
      await p.revogacoes_Pendentes.create({
        data: {
          chave: `${tipo}:${idUser}:${idCondominio}:${lista.join(',')}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`.slice(0, 191),
          tipo,
          id_user: idUser,
          id_condominio: idCondominio,
          aptos: lista.join(',').slice(0, 500),
          origem: String(origem).slice(0, 150),
          ultimo_erro: erro ? String((erro as any)?.message ?? erro).slice(0, 500) : null,
        },
      });
      return true;
    } catch (err: any) {
      this.logger.error(`[revogar-acessos] não registrou a pendência da conta ${idUser}: ${err?.message ?? err}`);
      return false;
    }
  }

  /** Lê o que ainda vale e foi cadastrado pela conta nas unidades informadas. */
  async coletar(idUser: number, unidades: UnidadePerdida[]): Promise<PlanoRevogacao> {
    const plano: PlanoRevogacao = { idUser, unidades, visitas: [], visitantes: [], vagas: [], convites: [] };
    if (!idUser || unidades.length === 0) return plano;
    const aptos = unidades.map((u) => u.idApto);
    const agora = new Date();
    const aindaVale = { OR: [{ data_hora_termino: null }, { data_hora_termino: { gt: agora } }] };

    const p: any = this.prisma;
    if (p.visitas) {
      plano.visitas = await p.visitas.findMany({
        where: { user: idUser, id_apartamento: { in: aptos }, ...aindaVale },
        select: { id: true, id_condominio: true },
      });
    }
    if (p.visitantes) {
      plano.visitantes = await p.visitantes.findMany({
        where: { user: idUser, id_apartamento: { in: aptos }, ...aindaVale },
        select: { id: true, id_condominio: true, face_id: true },
      });
    }
    // Vagas: o titular é a linha de Moradores da conta. Cedida por ele na unidade que saiu.
    const linhas = await p.moradores.findMany({ where: { id_user: idUser }, select: { id: true } });
    const idsMorador = (linhas ?? []).map((l: any) => l.id);
    if (idsMorador.length > 0 && p.vagas) {
      plano.vagas = await p.vagas.findMany({
        where: { id_morador_titular: { in: idsMorador }, id_apartamento: { in: aptos }, ativo: 1 },
        select: { id: true, id_condominio: true },
      });
    }
    // F3-1 (11/12): veículos e tags dele naquela unidade. O veículo é da linha de Moradores, não da unidade: vale a
    // linha com o bloco/apto da unidade perdida, ou a linha "Sem unidade" (bloco e apto vazios) no condomínio.
    if (p.veiculos && p.apartamentos) {
      const aptosPerdidos = await p.apartamentos.findMany({
        where: { id: { in: aptos } },
        select: { id: true, id_condominio: true, bloco: true, apto: true },
      });
      const conds = [...new Set(unidades.map((u) => Number(u.idCondominio)))];
      const linhasNoCond = await p.moradores.findMany({
        where: { id_user: idUser, id_condominio: { in: conds } },
        select: { id: true, id_condominio: true, bloco: true, apartamento: true },
      });
      const norm = (v: unknown) => (v == null ? '' : String(v).trim().toLowerCase());
      // Regressão 11/12 (I4): a linha "Sem unidade" (cadastro antigo, unidade só em Apartamentos_Users) só
      // conta como da unidade perdida quando a conta fica sem NENHUMA unidade no condomínio — quem tinha
      // 101 e 102 e perdeu só a 102 continua com placa e tag. As unidades perdidas não contam como
      // restantes (o plano pode ser lido antes do DELETE do vínculo).
      const perdidas = new Set(aptos.map(Number));
      const condsComUnidade = new Set<number>();
      if (p.apartamentos_Users?.findMany) {
        for (const c of conds) {
          const vs = await p.apartamentos_Users.findMany({
            where: { id_user: idUser, apartamento: { id_condominio: c } },
            select: { id_apto: true },
          });
          if ((vs ?? []).some((v: any) => !perdidas.has(Number(v.id_apto)))) condsComUnidade.add(c);
        }
      }
      const daUnidadePerdida = (l: any) =>
        (!norm(l.bloco) && !norm(l.apartamento) && !condsComUnidade.has(Number(l.id_condominio))) ||
        (aptosPerdidos ?? []).some(
          (a: any) =>
            Number(a.id_condominio) === Number(l.id_condominio) && norm(a.bloco) === norm(l.bloco) && norm(a.apto) === norm(l.apartamento),
        );
      const idsLinhas = (linhasNoCond ?? []).filter(daUnidadePerdida).map((l: any) => l.id);
      if (idsLinhas.length > 0) {
        plano.veiculos = await p.veiculos.findMany({
          where: { id_morador: { in: idsLinhas }, ativo: 1 },
          select: { id: true, id_condominio: true, id_tag: true },
        });
      }
    }
    if (p.convites_Visita) {
      plano.convites = await p.convites_Visita.findMany({
        where: {
          id_usuario: idUser,
          id_apartamento: { in: aptos },
          status: { in: ['aguardando', 'preenchido'] },
          expira_em: { gt: agora },
        },
        select: { id: true, id_condominio: true },
      });
    }
    return plano;
  }

  /** Grava a revogação, dispara a remoção do rosto e audita (contagens, sem nomes). */
  async aplicar(plano: PlanoRevogacao, origem: string): Promise<void> {
    // Segurança 11/12 (E3): os prestadores de serviço que ele cadastrou no app para a unidade também.
    await this.revogarPrestadoresDoMorador(plano.idUser, plano.unidades, origem);
    const veiculos = plano.veiculos ?? [];
    const total = plano.visitas.length + plano.visitantes.length + plano.vagas.length + plano.convites.length + veiculos.length;
    if (total === 0) return;
    const agora = new Date();
    const p: any = this.prisma;
    const revogar = { liberado: 0, codigo_acesso: null, data_hora_termino: agora };
    const ops: any[] = [];
    if (plano.visitas.length) {
      ops.push(p.visitas.updateMany({ where: { id: { in: plano.visitas.map((v) => v.id) } }, data: revogar }));
      // N1 (11/12): rosto a reconciliar marcado na mesma transação — se o processo cair antes do sync,
      // o retry de pendentes refaz a remoção.
      if (p.pessoas) {
        // PIN/QR no facial: quem só tem o usuário do PIN no aparelho também fica pendente.
        const comCredencial = await pessoasDasVisitasComCredencial(p, plano.visitas.map((v) => v.id));
        ops.push(
          p.pessoas.updateMany({
            where: {
              ...comRostoOuCredencial(comCredencial),
              visitas: { some: { id: { in: plano.visitas.map((v) => v.id) } } },
            },
            data: { face_sync_status: 'pending' },
          }),
        );
      }
    }
    if (plano.visitantes.length) {
      ops.push(p.visitantes.updateMany({ where: { id: { in: plano.visitantes.map((v) => v.id) } }, data: revogar }));
    }
    if (plano.vagas.length) {
      ops.push(p.vagas.updateMany({ where: { id: { in: plano.vagas.map((v) => v.id) } }, data: { ativo: 0, fim: agora } }));
    }
    if (plano.convites.length) {
      ops.push(
        p.convites_Visita.updateMany({
          where: { id: { in: plano.convites.map((c) => c.id) } },
          data: { status: 'recusado', respondido_em: agora, expira_em: agora },
        }),
      );
    }
    // F3-1: veículo desativado (a câmera de placa só abre para veículo ativo) e a tag dele bloqueada (o leitor só
    // aceita tag ativa; reativar volta a ser do síndico).
    const idsTags = [...new Set(veiculos.map((v) => v.id_tag).filter((t): t is number => t != null))];
    // Lido antes de bloquear: a fila do Guarita decide pela tag como está gravada.
    const tagsDoGuarita: number[] = [];
    if (this.guarita) {
      for (const t of idsTags) {
        try {
          if (await this.guarita.ehTagDeGuarita(t)) tagsDoGuarita.push(t);
        } catch (err: any) {
          this.logger.warn(`[revogar-acessos] tag ${t} no Guarita: ${err?.message ?? err}`);
        }
      }
    }
    if (veiculos.length) {
      ops.push(p.veiculos.updateMany({ where: { id: { in: veiculos.map((v) => v.id) } }, data: { ativo: 0 } }));
    }
    if (idsTags.length) {
      ops.push(p.tags.updateMany({ where: { id: { in: idsTags } }, data: { ativo: 0 } }));
    }
    await p.$transaction(ops);

    // Guarita: a remoção entra na mesma fila da exclusão do veículo. Best-effort, como o rosto.
    for (const t of tagsDoGuarita) {
      Promise.resolve(this.guarita?.enfileirarRemocao(t, 'Sistema (morador saiu da unidade)')).catch((err: any) =>
        this.logger.warn(`[revogar-acessos] remoção da tag ${t} no Guarita: ${err?.message ?? err}`),
      );
    }

    // Rosto: o mesmo sync da revogação normal (vagas.revogar, visitantes): com a visita sem
    // liberação, o sync tira a pessoa dos terminais (ou mantém, se ela tem outra visita válida).
    if (this.facial) {
      for (const v of plano.visitas) {
        this.facial.syncVisitante(v.id).catch((err: any) =>
          this.logger.warn(`[revogar-acessos] sync facial visita ${v.id}: ${err?.message ?? err}`),
        );
      }
      const migrado = pessoasMigrationEnabled(this.prisma);
      for (const v of plano.visitantes) {
        const tarefa = migrado
          ? v.face_id
            ? this.facial.unsyncVisitante(v.id, v.face_id, v.id_condominio)
            : Promise.resolve(true)
          : this.facial.syncVisitante(v.id);
        Promise.resolve(tarefa).catch((err: any) =>
          this.logger.warn(`[revogar-acessos] sync facial visitante ${v.id}: ${err?.message ?? err}`),
        );
      }
    }

    if (this.auditoria) {
      const conds = new Set<number>(plano.unidades.map((u) => u.idCondominio));
      for (const idCond of conds) {
        const doCond = <T extends { id_condominio: number }>(xs: T[]) => xs.filter((x) => Number(x.id_condominio) === idCond).length;
        const contagens = {
          visitas: doCond(plano.visitas),
          visitantes: doCond(plano.visitantes),
          vagas: doCond(plano.vagas),
          convites: doCond(plano.convites),
          veiculos: doCond(plano.veiculos ?? []),
        };
        if (contagens.visitas + contagens.visitantes + contagens.vagas + contagens.convites + contagens.veiculos === 0) continue;
        await this.auditoria.registrar({
          id_condominio: idCond,
          usuario_nome: 'Sistema',
          autor_tipo: 'sistema',
          acao: 'MORADOR_SAIU_ACESSOS_REVOGADOS',
          modulo: 'moradores',
          entidade_id: plano.idUser,
          descricao: `Morador saiu da unidade (${origem}): ${contagens.visitas + contagens.visitantes} visita(s), ${contagens.vagas} vaga(s), ${contagens.convites} convite(s) e ${contagens.veiculos} veículo(s) dele revogados.`,
          detalhes: {
            id_user: plano.idUser,
            origem,
            unidades: plano.unidades.filter((u) => u.idCondominio === idCond).map((u) => u.idApto),
            ...contagens,
          },
        });
      }
    }
  }

  /**
   * Segurança 11/12 (E3): `Prestadores_servico` que a conta cadastrou pelo app (id_user = ela) nas unidades
   * que perdeu e ainda valem: término = agora e o rosto sai pelo sync (vencido não vai ao facial). Cadastro da
   * administração (id_user nulo) não é tocado. Nunca lança; devolve quantos revogou.
   */
  async revogarPrestadoresDoMorador(idUser: number, unidades: UnidadePerdida[], origem: string): Promise<number> {
    if (!idUser || unidades.length === 0) return 0;
    try {
      const p: any = this.prisma;
      if (!p.prestadores_servico) return 0;
      const agora = new Date();
      const alvo = await p.prestadores_servico.findMany({
        where: {
          id_user: idUser,
          id_apartamento: { in: unidades.map((u) => u.idApto) },
          OR: [{ data_hora_termino: null }, { data_hora_termino: { gt: agora } }],
        },
        select: { id: true, id_condominio: true },
      });
      if (!alvo?.length) return 0;
      // Status `pending` na mesma escrita (N1): se o processo cair antes do sync, o retry de pendentes refaz.
      await p.prestadores_servico.updateMany({
        where: { id: { in: alvo.map((a: any) => a.id) } },
        data: { data_hora_termino: agora, face_sync_status: 'pending' },
      });
      if (this.facial) {
        for (const a of alvo) {
          this.facial.syncPrestadorServico(a.id).catch((err: any) =>
            this.logger.warn(`[revogar-acessos] sync facial prestador ${a.id}: ${err?.message ?? err}`),
          );
        }
      }
      if (this.auditoria) {
        for (const idCond of new Set<number>(alvo.map((a: any) => Number(a.id_condominio)))) {
          const qtd = alvo.filter((a: any) => Number(a.id_condominio) === idCond).length;
          await this.auditoria.registrar({
            id_condominio: idCond,
            usuario_nome: 'Sistema',
            autor_tipo: 'sistema',
            acao: 'MORADOR_SAIU_ACESSOS_REVOGADOS',
            modulo: 'moradores',
            entidade_id: idUser,
            descricao: `Morador saiu da unidade (${origem}): ${qtd} prestador(es) de serviço dele revogado(s).`,
            detalhes: { id_user: idUser, origem, prestadores: qtd },
          });
        }
      }
      return alvo.length;
    } catch (err: any) {
      this.logger.error(`[revogar-acessos] prestadores da conta ${idUser} (${origem}): ${err?.message ?? err}`);
      return 0;
    }
  }

  /**
   * Aparelhos (FCM/VoIP) da conta: saem quando ela não tem mais nenhum vínculo (unidade, síndico,
   * equipe) em lugar nenhum. Os tokens são da conta, não do condomínio: com vínculo em outro
   * condomínio/unidade, ficam. Nunca lança.
   */
  async limparAparelhosSemVinculo(idUser: number | null | undefined): Promise<boolean> {
    if (!idUser) return false;
    try {
      const p: any = this.prisma;
      const [unidades, sindico, equipe] = await Promise.all([
        p.apartamentos_Users.count({ where: { id_user: idUser } }),
        p.sindicos_Condominios ? p.sindicos_Condominios.count({ where: { id_user: idUser } }) : 0,
        p.funcionarios ? p.funcionarios.count({ where: { id_user: idUser } }) : 0,
      ]);
      if (unidades > 0 || sindico > 0 || equipe > 0) return false;
      await p.users_Devices.deleteMany({ where: { id_user: idUser } });
      return true;
    } catch (err: any) {
      this.logger.warn(`[revogar-acessos] aparelhos da conta ${idUser}: ${err?.message ?? err}`);
      return false;
    }
  }
}
