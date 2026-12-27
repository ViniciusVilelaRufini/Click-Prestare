import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { type AuditoriaAcao, AuditoriaService } from '../auditoria/auditoria.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { autorDoToken } from '../auth/usuario-do-token.util';
import { executarComLock } from '../common/lock-distribuido';
import { validarPlaca } from '../common/placa.util';
import { variantesPlaca } from '../facial/placa.util';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { corDiverge, corEmPortugues, marcaLida, tipoEmPortugues } from './aparencia';

const MIN = 60_000;
const DIA_MS = 24 * 60 * MIN;
/** O carro parado no portão é relido sem parar: a mesma placa na mesma câmera neste tempo é a mesma chegada. */
export const MESMA_CHEGADA_MS = 2 * MIN;
/** Leituras mais velhas que isto não interessam ao painel. */
const RECENTES_MS = 12 * 60 * MIN;
export const RETENCAO_DIAS = 90;

export type SituacaoPlaca = 'morador' | 'visitante' | 'conhecido' | 'desconhecido';

export interface QuemDaPlaca {
  situacao: SituacaoPlaca;
  nome: string | null;
  bloco: string | null;
  apto: string | null;
  veiculo: string | null;
  cor_cadastrada: string | null;
  id_pessoa: number | null;
}

export interface LeituraDaCamera {
  /** Placa já corrigida e válida. */
  placa: string;
  /** Como a câmera leu, sem a correção. */
  lida: string;
  cor?: unknown;
  marca?: unknown;
  tipo?: unknown;
}

const DESCONHECIDO: QuemDaPlaca = { situacao: 'desconhecido', nome: null, bloco: null, apto: null, veiculo: null, cor_cadastrada: null, id_pessoa: null };
const PUBLICO = { id: true, id_device: true, camera: true, placa: true, placa_lida: true, cor: true, marca: true, tipo: true, criado_em: true, ultima_em: true } as const;

/**
 * Carros que a câmera LPR leu, para o porteiro ver quem chegou. SÓ INFORMA: quem decide se o portão abre continua
 * sendo o FacialService (veículo de morador e vaga liberada). Placa ligada aqui a um visitante nunca abre nada.
 */
@Injectable()
export class PlacasService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlacasService.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly auditoria: AuditoriaService,
  ) {}

  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'test') return;
    const tick = () => void executarComLock(this.prisma, 'placas:retencao', () => this.expurgar(), { intervaloMinimoMs: DIA_MS });
    this.timers = [setTimeout(tick, 9 * MIN), setInterval(tick, 60 * MIN)];
  }

  onModuleDestroy(): void {
    this.timers.forEach((t) => clearTimeout(t));
  }

  /** Chamado a cada leitura ao vivo. Nunca lança: o acesso não pode depender do painel. */
  async aoLer(device: { id: number; id_condominio: number; nome: string }, l: LeituraDaCamera, agora = new Date()): Promise<void> {
    try {
      const db = this.prisma as any;
      const aparencia = { cor: corEmPortugues(l.cor), marca: marcaLida(l.marca), tipo: tipoEmPortugues(l.tipo) };
      const anterior = await db.placas_Leituras.findFirst({
        where: { id_condominio: device.id_condominio, id_device: device.id, placa: l.placa, ultima_em: { gte: new Date(agora.getTime() - MESMA_CHEGADA_MS) } },
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      if (anterior) {
        await db.placas_Leituras.updateMany({ where: { id: anterior.id }, data: { ultima_em: agora } });
        return;
      }
      const linha = await db.placas_Leituras.create({
        data: { id_condominio: device.id_condominio, id_device: device.id, camera: device.nome.slice(0, 100), placa: l.placa, placa_lida: l.lida.slice(0, 20), ...aparencia, criado_em: agora, ultima_em: agora },
        select: PUBLICO,
      });
      const quem = await this.quem(device.id_condominio, l.placa, agora);
      if (quem.situacao === 'conhecido') {
        await db.placas_Visitantes.updateMany({ where: { id_condominio: device.id_condominio, placa: l.placa }, data: { visto_em: agora } });
      }
      this.realtime.emitirPortaria(device.id_condominio, 'placa:lida', montar(linha, quem));
    } catch (e: any) {
      this.logger.warn(`Leitura de placa fora do painel (device ${device.id}): ${e?.code ?? e?.name ?? 'erro'}`);
    }
  }

  /** De quem é a placa, só para mostrar. Ordem: veículo de morador, vaga liberada agora, visitante ligado pelo porteiro. */
  async quem(idCondominio: number, placa: string, agora = new Date()): Promise<QuemDaPlaca> {
    const db = this.prisma as any;
    const onde = { id_condominio: idCondominio, placa: { in: variantesPlaca(placa) } };
    const veiculos: any[] = await db.veiculos.findMany({
      where: { ...onde, ativo: 1 },
      select: { cor: true, marca_modelo: true, morador: { select: { id: true, nome: true, bloco: true, apartamento: true } } },
      take: 5,
    });
    const donos = veiculos.filter((v) => v.morador);
    if (donos.length) {
      const [v] = donos;
      // A mesma placa em dois moradores: diz que é de morador, sem escolher um nome.
      const unico = new Set(donos.map((d) => d.morador.id)).size === 1;
      return {
        situacao: 'morador', nome: unico ? v.morador.nome : null, bloco: unico ? v.morador.bloco : null, apto: unico ? v.morador.apartamento : null,
        veiculo: v.marca_modelo, cor_cadastrada: v.cor, id_pessoa: null,
      };
    }
    const vaga = await db.vagas.findFirst({
      where: { ...onde, ativo: 1, AND: [{ OR: [{ inicio: null }, { inicio: { lte: agora } }] }, { OR: [{ fim: null }, { fim: { gte: agora } }] }] },
      select: {
        visita: { select: { pessoa: { select: { id: true, nome: true } }, apartamento: { select: { bloco: true, apto: true } } } },
        visitante: { select: { nome: true, apartamento: { select: { bloco: true, apto: true } } } },
        beneficiario: { select: { nome: true, bloco: true, apartamento: true } },
        titular: { select: { nome: true, bloco: true, apartamento: true } },
      },
    });
    const daVaga = vaga?.visita?.pessoa ? { nome: vaga.visita.pessoa.nome, u: vaga.visita.apartamento, id: vaga.visita.pessoa.id } : vaga?.visitante ? { nome: vaga.visitante.nome, u: vaga.visitante.apartamento, id: null } : null;
    if (daVaga) return { ...DESCONHECIDO, situacao: 'visitante', nome: daVaga.nome, bloco: daVaga.u?.bloco ?? null, apto: daVaga.u?.apto ?? null, id_pessoa: daVaga.id };
    const morador = vaga?.beneficiario ?? vaga?.titular;
    if (morador) return { ...DESCONHECIDO, situacao: 'morador', nome: morador.nome, bloco: morador.bloco, apto: morador.apartamento };

    const ligada = await db.placas_Visitantes.findFirst({
      where: { id_condominio: idCondominio, placa },
      select: {
        pessoa: { select: { id: true, nome: true, visitas: { orderBy: { id: 'desc' }, take: 1, select: { apartamento: { select: { bloco: true, apto: true } } } } } },
      },
    });
    if (ligada?.pessoa) {
      const u = ligada.pessoa.visitas?.[0]?.apartamento;
      return { ...DESCONHECIDO, situacao: 'conhecido', nome: ligada.pessoa.nome, bloco: u?.bloco ?? null, apto: u?.apto ?? null, id_pessoa: ligada.pessoa.id };
    }
    return DESCONHECIDO;
  }

  async recentes(idCondominio: number, agora = new Date()) {
    const db = this.prisma as any;
    const [cameras, linhas] = await Promise.all([
      this.prisma.facial_Devices.count({ where: { id_condominio: idCondominio, tipo: 'lpr', ativo: 1 } }),
      db.placas_Leituras.findMany({
        where: { id_condominio: idCondominio, criado_em: { gte: new Date(agora.getTime() - RECENTES_MS) } },
        orderBy: { id: 'desc' },
        take: 12,
        select: PUBLICO,
      }),
    ]);
    // A situação é a de agora: ligar a placa ou cadastrar o veículo já corrige as linhas da tela.
    const placas = [...new Set<string>(linhas.map((l: any) => l.placa))];
    const quem = new Map(await Promise.all(placas.map(async (p) => [p, await this.quem(idCondominio, p, agora)] as const)));
    return { tem_camera: cameras > 0, leituras: linhas.map((l: any) => montar(l, quem.get(l.placa) ?? DESCONHECIDO)) };
  }

  /** Consulta digitada pelo porteiro (câmera parada, placa suja). */
  async consultar(idCondominio: number, placaDigitada: string, agora = new Date()) {
    const placa = validarPlaca(placaDigitada);
    const [quem, passagens, ultima] = await Promise.all([
      this.quem(idCondominio, placa, agora),
      (this.prisma as any).placas_Leituras.count({ where: { id_condominio: idCondominio, placa } }),
      (this.prisma as any).placas_Leituras.findFirst({ where: { id_condominio: idCondominio, placa }, orderBy: { id: 'desc' }, select: PUBLICO }),
    ]);
    return { placa, ...quem, passagens, ultima_em: ultima?.ultima_em ?? null };
  }

  async ligar(idCondominio: number, body: { placa?: unknown; id_pessoa?: unknown }, user: JwtPayload, agora = new Date()): Promise<QuemDaPlaca> {
    const placa = validarPlaca(typeof body?.placa === 'string' ? body.placa : '');
    const idPessoa = Number(body?.id_pessoa);
    if (!Number.isInteger(idPessoa) || idPessoa <= 0) throw new BadRequestException('Escolha a pessoa.');
    const pessoa = await this.prisma.pessoas.findFirst({ where: { id: idPessoa, id_condominio: idCondominio }, select: { id: true, nome: true } });
    if (!pessoa) throw new NotFoundException('Pessoa não encontrada neste condomínio.');
    const atual = await this.quem(idCondominio, placa, agora);
    if (atual.situacao === 'morador') throw new BadRequestException('Esta placa já é de um morador.');
    const dados = { id_pessoa: pessoa.id, visto_em: agora };
    await (this.prisma as any).placas_Visitantes.upsert({
      where: { un_placavis_cond_placa: { id_condominio: idCondominio, placa } },
      create: { id_condominio: idCondominio, placa, ...dados, criado_em: agora },
      update: dados,
    });
    await this.auditar(idCondominio, user, 'CREATE', `Ligou a placa ${placa} a ${pessoa.nome}`, pessoa.id);
    return this.quem(idCondominio, placa, agora);
  }

  async desligar(idCondominio: number, placaCrua: string, user: JwtPayload): Promise<{ ok: true }> {
    const placa = validarPlaca(placaCrua);
    const { count } = await (this.prisma as any).placas_Visitantes.deleteMany({ where: { id_condominio: idCondominio, placa } });
    if (count) await this.auditar(idCondominio, user, 'DELETE', `Desligou a placa ${placa} do visitante`, null);
    return { ok: true };
  }

  /** LGPD: leitura e ligação de placa somem 90 dias depois da última vez que o carro foi visto. */
  async expurgar(agora = new Date()): Promise<void> {
    const limite = new Date(agora.getTime() - RETENCAO_DIAS * DIA_MS);
    await (this.prisma as any).placas_Leituras.deleteMany({ where: { criado_em: { lt: limite } } });
    await (this.prisma as any).placas_Visitantes.deleteMany({ where: { visto_em: { lt: limite } } });
  }

  private async auditar(idCondominio: number, user: JwtPayload, acao: AuditoriaAcao, descricao: string, entidade: number | null): Promise<void> {
    await this.auditoria
      .registrar({ id_condominio: idCondominio, usuario_nome: (user as any)?.nome ?? 'Portaria', ...autorDoToken(user), acao, modulo: 'placas', ...(entidade ? { entidade_id: entidade } : {}), descricao })
      .catch(() => undefined);
  }
}

function montar(l: any, q: QuemDaPlaca) {
  return {
    ...l,
    // Só casou depois da correção de caractere parecido (0/O, 1/I): o porteiro confere antes de confiar.
    parecida: l.placa !== l.placa_lida,
    ...q,
    cor_diverge: corDiverge(l.cor, q.cor_cadastrada),
  };
}
