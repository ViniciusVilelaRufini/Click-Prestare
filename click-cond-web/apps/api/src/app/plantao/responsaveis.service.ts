import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { dentroDoPlantao, MotivoResponsavel } from './horario-plantao';

export interface ResponsavelDaHora {
  idUser: number;
  nome: string;
  papel: string;
}

@Injectable()
export class ResponsaveisService {
  constructor(private readonly prisma: PrismaService) {}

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
