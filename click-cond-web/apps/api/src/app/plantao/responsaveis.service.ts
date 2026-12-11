import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrismaService } from '../prisma/prisma.service';
import { dentroDoPlantao, MotivoResponsavel, ResponsavelEntrada, validarResponsaveis } from './horario-plantao';

export interface ResponsavelDaHora {
  idUser: number;
  nome: string;
  papel: string;
}

export interface ResponsavelConfig extends ResponsavelEntrada {
  nome: string;
}

export interface ConfigResponsaveis {
  usando_padrao: boolean;
  itens: ResponsavelConfig[];
  /** Síndicos: quem atende enquanto não há configuração (a tela mostra isso). */
  padrao: ResponsavelDaHora[];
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
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  async listar(idCondominio: number): Promise<ConfigResponsaveis> {
    const linhas = await this.prisma.portaria_Responsaveis.findMany({
      where: { id_condominio: idCondominio },
      orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    });
    const padrao = await this.sindicosPadrao(idCondominio, 'emergencia');
    if (linhas.length === 0) return { usando_padrao: true, itens: [], padrao };
    const users = await this.prisma.users.findMany({
      where: { id: { in: linhas.map((l) => l.id_user) } },
      select: { id: true, name: true },
    });
    const nomes = new Map(users.map((u) => [u.id, u.name]));
    const itens: ResponsavelConfig[] = linhas.map((l) => ({
      id_user: l.id_user,
      nome: nomes.get(l.id_user) || 'Responsável',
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

  /** Quem o síndico pode escolher: só gente ligada ao condomínio (síndico > funcionário > morador, sem repetir). */
  async candidatos(idCondominio: number): Promise<CandidatoResponsavel[]> {
    const mapa = new Map<number, CandidatoResponsavel>();
    const incluir = (c: CandidatoResponsavel) => {
      if (!mapa.has(c.id_user)) mapa.set(c.id_user, c);
    };

    const vinculos = await this.prisma.sindicos_Condominios.findMany({ where: { id_condominio: idCondominio } });
    const idsSindicos = vinculos.map((v) => v.id_user);
    const usersSindicos = idsSindicos.length
      ? await this.prisma.users.findMany({ where: { id: { in: idsSindicos } }, select: { id: true, name: true } })
      : [];
    for (const u of usersSindicos) {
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
    if (v.itens.some((i) => !permitidos.has(i.id_user))) {
      throw new BadRequestException({
        statusCode: 400,
        motivo: 'responsavel_fora_do_condominio',
        message: 'Só dá para escolher pessoas ligadas a este condomínio.',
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

    const doMotivo = linhas.filter((l) => l.ativo === 1 && l[motivo] === 1 && dentroDoPlantao(l, agora));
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
    const vinculos = await this.prisma.sindicos_Condominios.findMany({ where: { id_condominio: idCondominio } });
    if (vinculos.length === 0) return [];
    const users = await this.prisma.users.findMany({
      where: { id: { in: vinculos.map((v) => v.id_user) } },
      select: { id: true, name: true },
    });
    return users
      .sort((a, b) => a.id - b.id)
      .map((u) => ({ idUser: u.id, nome: u.name || 'Responsável', papel: 'sindico' }));
  }
}
