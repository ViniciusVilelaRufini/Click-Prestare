import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { loginPortariaDesativadoNoCondominio } from '../auth/login-portaria-desativado.util';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrismaService } from '../prisma/prisma.service';
import { dentroDoPlantao, MotivoResponsavel, ResponsavelEntrada, validarResponsaveis } from './horario-plantao';
import { estadoDoAlarme } from './alarme-estado';
import type { EstadoAlarmeResponsavel } from './alarme-plantao.tipos';

export interface ResponsavelDaHora {
  idUser: number;
  nome: string;
  papel: string;
}

export interface ResponsavelConfig extends ResponsavelEntrada {
  nome: string;
  /** Perdeu o vínculo com o condomínio depois de salvo: não é chamado (daHora) e o console avisa. */
  sem_vinculo: boolean;
  /** Alarme de plantão no celular da pessoa (de Users_Devices): o console avisa quem não vai acordar. */
  alarme_estado: EstadoAlarmeResponsavel;
}

export interface ConfigResponsaveis {
  usando_padrao: boolean;
  itens: ResponsavelConfig[];
  /** Síndicos: quem atende enquanto não há configuração (a tela mostra isso). */
  padrao: (ResponsavelDaHora & { alarme_estado: EstadoAlarmeResponsavel })[];
}

export interface CandidatoResponsavel {
  id_user: number;
  nome: string;
  papel_sugerido: 'sindico' | 'funcionario' | 'morador';
  unidade: string | null;
}

export interface AtorResponsaveis {
  nome: string;
  autor_id: number | null;
  autor_tipo: string | null;
}

@Injectable()
export class ResponsaveisService {
  private readonly logger = new Logger(ResponsaveisService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  async listar(idCondominio: number): Promise<ConfigResponsaveis> {
    const linhas = await this.prisma.portaria_Responsaveis.findMany({
      where: { id_condominio: idCondominio },
      orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    });
    const sindicos = await this.sindicosPadrao(idCondominio, 'emergencia');
    const alarme = await this.estadosDoAlarme([...linhas.map((l) => l.id_user), ...sindicos.map((p) => p.idUser)]);
    const padrao = sindicos.map((p) => ({ ...p, alarme_estado: alarme(p.idUser) }));
    if (linhas.length === 0) return { usando_padrao: true, itens: [], padrao };
    const users = await this.prisma.users.findMany({
      where: { id: { in: linhas.map((l) => l.id_user) } },
      select: { id: true, name: true },
    });
    const nomes = new Map(users.map((u) => [u.id, u.name]));
    const vinculados = await this.comVinculo(idCondominio, linhas.map((l) => l.id_user));
    const itens: ResponsavelConfig[] = linhas.map((l) => ({
      id_user: l.id_user,
      nome: nomes.get(l.id_user) || 'Responsável',
      sem_vinculo: !vinculados.has(l.id_user),
      alarme_estado: alarme(l.id_user),
      papel: l.papel,
      ordem: l.ordem,
      emergencia: l.emergencia === 1,
      condominio: l.condominio === 1,
      sem_resposta: l.sem_resposta === 1,
      alarmes: l.alarmes === 1,
      dias: l.dias,
      hora_inicio: l.hora_inicio ?? null,
      hora_fim: l.hora_fim ?? null,
      ativo: l.ativo === 1,
    }));
    return { usando_padrao: false, itens, padrao };
  }

  /** Estado do alarme de cada pessoa, numa consulta só aos aparelhos. */
  private async estadosDoAlarme(ids: number[]): Promise<(idUser: number) => EstadoAlarmeResponsavel> {
    const unicos = [...new Set(ids)];
    const aparelhos = unicos.length
      ? await this.prisma.users_Devices.findMany({
          where: { id_user: { in: unicos } },
          select: { id_user: true, alarme_versao: true, alarme_pronto: true },
        })
      : [];
    return (idUser) => estadoDoAlarme(aparelhos.filter((a) => a.id_user === idUser));
  }

  /** Quem o síndico pode escolher: só gente ligada ao condomínio (síndico > funcionário > morador, sem repetir). */
  async candidatos(idCondominio: number): Promise<CandidatoResponsavel[]> {
    const mapa = new Map<number, CandidatoResponsavel>();
    const incluir = (c: CandidatoResponsavel) => {
      if (!mapa.has(c.id_user)) mapa.set(c.id_user, c);
    };

    for (const u of await this.sindicosAtuais(idCondominio)) {
      incluir({ id_user: u.id, nome: u.name || 'Síndico', papel_sugerido: 'sindico', unidade: null });
    }

    const funcs = await this.prisma.funcionarios.findMany({ where: { id_condominio: idCondominio } });
    for (const f of funcs) {
      incluir({ id_user: f.id_user, nome: f.nome || 'Funcionário', papel_sugerido: 'funcionario', unidade: null });
    }

    const moradores = await this.prisma.apartamentos_Users.findMany({
      where: { apartamento: { id_condominio: idCondominio } },
      include: { apartamento: true, user: { select: { id: true, name: true } } },
    });
    for (const m of moradores) {
      const apto = (m as any).apartamento;
      const bloco = apto?.bloco ? `Bloco ${apto.bloco} · ` : '';
      incluir({
        id_user: m.id_user,
        nome: (m as any).user?.name || 'Morador',
        papel_sugerido: 'morador',
        unidade: apto?.apto ? `${bloco}Apto ${apto.apto}` : null,
      });
    }

    return [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  /** Troca a lista inteira. Lista vazia volta ao padrão (síndicos). */
  async salvar(idCondominio: number, corpo: unknown, ator: AtorResponsaveis): Promise<ConfigResponsaveis> {
    const v = validarResponsaveis(corpo);
    if (!v.ok) throw new BadRequestException({ statusCode: 400, motivo: 'responsaveis_invalidos', message: v.mensagem });
    const permitidos = new Set((await this.candidatos(idCondominio)).map((c) => c.id_user));
    const fora = v.itens.map((i) => i.id_user).filter((id) => !permitidos.has(id));
    if (fora.length) {
      // Revisão final F1: diz quem é, para o síndico achar a linha (ex.: o morador que se mudou).
      const users = await this.prisma.users.findMany({ where: { id: { in: fora } }, select: { id: true, name: true } });
      const nomes = new Map(users.map((u) => [u.id, u.name]));
      const quem = fora.map((id) => `${nomes.get(id)?.trim() || 'Pessoa'} (#${id})`).join(', ');
      throw new BadRequestException({
        statusCode: 400,
        motivo: 'responsavel_fora_do_condominio',
        message: `Só dá para escolher pessoas ligadas a este condomínio. Fora do condomínio: ${quem}.`,
        id_users: fora,
      });
    }
    const flag = (b: boolean) => (b ? 1 : 0);
    await this.prisma.$transaction([
      this.prisma.portaria_Responsaveis.deleteMany({ where: { id_condominio: idCondominio } }),
      ...v.itens.map((i) =>
        this.prisma.portaria_Responsaveis.create({
          data: {
            id_condominio: idCondominio,
            id_user: i.id_user,
            papel: i.papel,
            ordem: i.ordem,
            emergencia: flag(i.emergencia),
            condominio: flag(i.condominio),
            sem_resposta: flag(i.sem_resposta),
            alarmes: flag(i.alarmes),
            dias: i.dias,
            hora_inicio: i.hora_inicio,
            hora_fim: i.hora_fim,
            ativo: flag(i.ativo),
          },
        }),
      ),
    ]);
    await this.auditoria?.registrar({
      id_condominio: idCondominio,
      usuario_nome: ator.nome || 'Síndico',
      autor_id: ator.autor_id,
      autor_tipo: ator.autor_tipo as any,
      acao: 'INTERFONE_RESPONSAVEIS_ALTERADOS',
      modulo: 'interfone',
      descricao: `Responsáveis de plantão alterados (${v.itens.length})`,
      detalhes: { responsaveis: v.itens },
    });
    return this.listar(idCondominio);
  }

  /** Condomínio com ao menos uma linha configurada (mesmo inativa): o padrão dos síndicos não vale mais. */
  async configurado(idCondominio: number): Promise<boolean> {
    const n = await this.prisma.portaria_Responsaveis.count({ where: { id_condominio: idCondominio } });
    return n > 0;
  }

  /** Quem atende este motivo agora, na ordem em que deve ser chamado. */
  async daHora(idCondominio: number, motivo: MotivoResponsavel, agora: Date): Promise<ResponsavelDaHora[]> {
    const linhas = await this.prisma.portaria_Responsaveis.findMany({
      where: { id_condominio: idCondominio },
      orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    });
    if (linhas.length === 0) return this.sindicosPadrao(idCondominio, motivo);

    const naHora = linhas.filter((l) => l.ativo === 1 && l[motivo] === 1 && dentroDoPlantao(l, agora));
    if (naHora.length === 0) return [];
    // Revisão final F1/F11: o vínculo é conferido a cada uso, não só no salvar — o ex-morador ou o
    // ex-zelador que ficou na lista não toca, não atende e não abre o portão.
    const vinculados = await this.comVinculo(idCondominio, naHora.map((l) => l.id_user));
    const doMotivo = naHora.filter((l) => vinculados.has(l.id_user));
    if (doMotivo.length < naHora.length) {
      this.logger.warn(`plantão: ${naHora.length - doMotivo.length} responsável(is) sem vínculo ignorado(s) no condomínio ${idCondominio}`);
    }
    if (doMotivo.length === 0) return [];
    const users = await this.prisma.users.findMany({
      where: { id: { in: doMotivo.map((l) => l.id_user) } },
      select: { id: true, name: true },
    });
    const nomes = new Map(users.map((u) => [u.id, u.name]));
    return doMotivo.map((l) => ({ idUser: l.id_user, nome: nomes.get(l.id_user) || 'Responsável', papel: l.papel }));
  }

  /** Sem configuração, os síndicos atendem tudo menos "visitante sem resposta" (isso é do morador). */
  private async sindicosPadrao(idCondominio: number, motivo: MotivoResponsavel): Promise<ResponsavelDaHora[]> {
    if (motivo === 'sem_resposta') return [];
    const users = await this.sindicosAtuais(idCondominio);
    return users
      .sort((a, b) => a.id - b.id)
      .map((u) => ({ idUser: u.id, nome: u.name || 'Responsável', papel: 'sindico' }));
  }

  /** Síndicos atuais do condomínio (a regra de `sindicosAtuais`): avisos do suporte ao síndico. */
  async sindicosDoCondominio(idCondominio: number): Promise<Array<{ id: number; name: string | null }>> {
    if (!idCondominio) return [];
    return this.sindicosAtuais(idCondominio);
  }

  /**
   * Síndicos do condomínio hoje: vínculo em Sindicos_Condominios E `is_sindico = 1` (revisão final
   * F2/F10: o ex-síndico mantém o vínculo antigo; o mesmo filtro do alerta da IA).
   */
  private async sindicosAtuais(idCondominio: number, ids?: number[]): Promise<{ id: number; name: string | null }[]> {
    const vinculos = await this.prisma.sindicos_Condominios.findMany({
      where: { id_condominio: idCondominio, ...(ids ? { id_user: { in: ids } } : {}) },
    });
    if (vinculos.length === 0) return [];
    return this.prisma.users.findMany({
      where: { id: { in: vinculos.map((v) => v.id_user) }, is_sindico: 1 },
      select: { id: true, name: true },
    });
  }

  /**
   * Responsável vigente agora: síndico atual do condomínio, ou (com a lista configurada) linha ATIVA na
   * lista de plantão E vínculo atual (`comVinculo`). Sem lista, só os síndicos (o padrão). Seg-pessoas (11/12):
   * quem saiu da lista ou perdeu o vínculo durante a cascata não dá "ciente" nem abre alarme antigo.
   */
  async ehResponsavelVigente(idCondominio: number, idUser: number): Promise<boolean> {
    if (!idCondominio || !idUser) return false;
    if ((await this.sindicosAtuais(idCondominio, [idUser])).length > 0) return true;
    const linha = await this.prisma.portaria_Responsaveis.findFirst({
      where: { id_condominio: idCondominio, id_user: idUser, ativo: 1 },
      select: { id: true },
    });
    if (!linha) return false;
    return this.temVinculo(idCondominio, idUser);
  }

  /** A pessoa ainda é responsável possível no condomínio agora (mesma regra de `comVinculo`). */
  async temVinculo(idCondominio: number, idUser: number): Promise<boolean> {
    if (!idCondominio || !idUser) return false;
    return (await this.comVinculo(idCondominio, [idUser])).has(idUser);
  }

  /**
   * Dos `ids`, quem ainda é síndico, funcionário ou morador do condomínio (os mesmos vínculos de `candidatos`).
   * Seg-pessoas (11/12): o funcionário com o login de portaria desativado na aba "Equipe da portaria" não conta
   * (o resto do sistema já o cortava); síndico e morador não passam por esta regra.
   */
  private async comVinculo(idCondominio: number, ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const [sindicos, funcs, moradores] = await Promise.all([
      this.sindicosAtuais(idCondominio, ids),
      this.prisma.funcionarios.findMany({ where: { id_condominio: idCondominio, id_user: { in: ids } }, select: { id_user: true } }),
      this.prisma.apartamentos_Users.findMany({
        where: { id_user: { in: ids }, apartamento: { id_condominio: idCondominio } },
        select: { id_user: true },
      }),
    ]);
    const funcsAtivos: number[] = [];
    for (const idUser of new Set(funcs.map((f) => f.id_user))) {
      if (!(await loginPortariaDesativadoNoCondominio(this.prisma, idUser, idCondominio))) funcsAtivos.push(idUser);
    }
    return new Set([...sindicos.map((u) => u.id), ...funcsAtivos, ...moradores.map((m) => m.id_user)]);
  }
}
