import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { validarIpDispositivo, validarPortaDispositivo } from '../../facial/device-endereco.util';
import { decryptSecret, encryptSecret } from '../../facial/device-secret.util';
import { PrismaService } from '../../prisma/prisma.service';

export type TipoCamera = 'ip' | 'facial' | 'webcam';
const TIPOS: TipoCamera[] = ['ip', 'facial', 'webcam'];
const MARCAS = ['dahua', 'hikvision'];
const MAX_CAMERAS = 64;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

const VISIVEL = {
  id: true, tipo: true, nome: true, fabricante: true, ip: true, porta: true, canal: true, api_user: true,
  id_area_social: true, avisar_parado: true, parado_seg: true, parado_de: true, parado_ate: true,
  avisar_sem_imagem: true, avisar_carona: true, id_device_passagem: true, sem_imagem_desde: true, visto_em: true,
} as const;

/** O que o agente precisa para ler uma câmera IP. */
export interface CameraDoAgente {
  id: number;
  nome: string;
  fabricante: string;
  ip: string;
  porta: number;
  canal: number;
  api_user: string | null;
  api_password: string | null;
}

/** Cadastro das câmeras do Monitoramento. A senha entra cifrada e só sai para o agente do condomínio. */
@Injectable()
export class CamerasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** `comEndereco` = síndico. O porteiro vê nome, regras e estado, sem o endereço nem o usuário da câmera. */
  async listar(idCondominio: number, comEndereco: boolean) {
    const cameras = await this.prisma.monitoramento_Cameras.findMany({
      where: { id_condominio: idCondominio },
      select: { ...VISIVEL, api_password: true, area: { select: { nome: true } } },
      orderBy: { id: 'asc' },
    });
    return cameras.map(({ api_password, area, ip, porta, api_user, ...c }) => ({
      ...c,
      area_nome: area?.nome ?? null,
      ...(comEndereco ? { ip, porta, api_user, tem_senha: !!api_password } : {}),
    }));
  }

  async criar(idCondominio: number, corpo: unknown, user: JwtPayload) {
    const c = objeto(corpo);
    const tipo = c['tipo'] as TipoCamera;
    if (!TIPOS.includes(tipo)) throw new BadRequestException('Tipo de câmera inválido.');
    const existentes = await this.prisma.monitoramento_Cameras.findMany({ where: { id_condominio: idCondominio }, select: { tipo: true } });
    if (tipo !== 'ip' && existentes.some((e) => e.tipo === tipo)) throw new BadRequestException('Esta câmera já está cadastrada.');
    if (existentes.length >= MAX_CAMERAS) throw new BadRequestException(`O limite é de ${MAX_CAMERAS} câmeras por condomínio.`);
    const dados = await this.validar(idCondominio, tipo, c, true);
    const criada = await this.prisma.monitoramento_Cameras.create({
      data: { avisar_sem_imagem: tipo === 'ip' ? 1 : 0, ...dados, nome: dados.nome as string, tipo, id_condominio: idCondominio },
      select: { id: true, nome: true },
    });
    await this.auditar(idCondominio, user, criada.id, `Cadastrou a câmera "${criada.nome}" no Monitoramento`);
    return { id: criada.id };
  }

  async editar(idCondominio: number, id: number, corpo: unknown, user: JwtPayload) {
    const atual = await this.achar(idCondominio, id);
    const dados = await this.validar(idCondominio, atual.tipo as TipoCamera, objeto(corpo), false);
    await this.prisma.monitoramento_Cameras.updateMany({ where: { id, id_condominio: idCondominio }, data: dados });
    await this.auditar(idCondominio, user, id, `Alterou a câmera "${dados.nome ?? atual.nome}" do Monitoramento`);
    return { id };
  }

  async remover(idCondominio: number, id: number, user: JwtPayload) {
    const atual = await this.achar(idCondominio, id);
    await this.prisma.$transaction([
      this.prisma.monitoramento_Avisos.updateMany({
        where: { id_camera: id, situacao: 'aberto' },
        data: { situacao: 'sem_resposta', chave_aberta: null, resolvido_em: new Date() },
      }),
      this.prisma.monitoramento_Cameras.deleteMany({ where: { id, id_condominio: idCondominio } }),
    ]);
    await this.auditar(idCondominio, user, id, `Removeu a câmera "${atual.nome}" do Monitoramento`);
    return { ok: true };
  }

  /** Câmeras IP com a senha aberta. Só para o poll do agente com o token do condomínio. */
  async paraAgente(idCondominio: number): Promise<CameraDoAgente[]> {
    const cameras = await this.prisma.monitoramento_Cameras.findMany({
      where: { id_condominio: idCondominio, tipo: 'ip' },
      select: { id: true, nome: true, fabricante: true, ip: true, porta: true, canal: true, api_user: true, api_password: true },
      orderBy: { id: 'asc' },
    });
    return cameras
      .filter((c) => c.ip && c.fabricante)
      .map((c) => ({ ...c, ip: c.ip as string, fabricante: c.fabricante as string, porta: c.porta ?? 80, api_password: decryptSecret(c.api_password) }));
  }

  private async achar(idCondominio: number, id: number) {
    const c = await this.prisma.monitoramento_Cameras.findFirst({ where: { id, id_condominio: idCondominio }, select: { id: true, nome: true, tipo: true } });
    if (!c) throw new NotFoundException('Câmera não encontrada.');
    return c;
  }

  /** Só as chaves conhecidas; na edição, só as que vieram. */
  private async validar(idCondominio: number, tipo: TipoCamera, c: Record<string, unknown>, criando: boolean) {
    const d: Record<string, any> = {};
    const veio = (k: string) => criando || c[k] !== undefined;

    if (veio('nome')) {
      const nome = typeof c['nome'] === 'string' ? c['nome'].trim() : '';
      if (!nome || nome.length > 100) throw new BadRequestException('Dê um nome de até 100 letras para a câmera.');
      d['nome'] = nome;
    }
    if (tipo === 'ip') {
      if (veio('fabricante')) {
        if (!MARCAS.includes(c['fabricante'] as string)) throw new BadRequestException('Escolha a marca: Intelbras/Dahua ou Hikvision.');
        d['fabricante'] = c['fabricante'];
      }
      if (veio('ip')) {
        d['ip'] = validarIpDispositivo(typeof c['ip'] === 'string' ? c['ip'].trim() : c['ip']);
        if (d['ip'] === 'sim' || d['ip'] === 'simulador') throw new BadRequestException('Informe o IP da câmera.');
      }
      if (veio('porta')) d['porta'] = validarPortaDispositivo(c['porta'] ?? 80);
      if (veio('canal')) d['canal'] = inteiro(c['canal'] ?? 1, 1, 256, 'O canal vai de 1 a 256.');
      if (veio('api_user')) d['api_user'] = texto(c['api_user'], 100, 'Usuário da câmera longo demais.');
      // Vazio na edição = manter a senha que já está gravada.
      if (typeof c['api_password'] === 'string' && c['api_password']) d['api_password'] = encryptSecret(texto(c['api_password'], 128, 'Senha da câmera longa demais.'));
      if (c['avisar_carona'] !== undefined) d['avisar_carona'] = c['avisar_carona'] ? 1 : 0;
      if (c['id_device_passagem'] !== undefined) d['id_device_passagem'] = await this.facialDoCondominio(idCondominio, c['id_device_passagem']);
    }
    if (c['id_area_social'] !== undefined) d['id_area_social'] = await this.areaDoCondominio(idCondominio, c['id_area_social']);
    if (c['avisar_parado'] !== undefined) d['avisar_parado'] = c['avisar_parado'] ? 1 : 0;
    if (c['avisar_sem_imagem'] !== undefined) d['avisar_sem_imagem'] = c['avisar_sem_imagem'] ? 1 : 0;
    if (c['parado_seg'] !== undefined) d['parado_seg'] = inteiro(c['parado_seg'], 30, 1800, 'O tempo parado vai de 30 segundos a 30 minutos.');
    for (const k of ['parado_de', 'parado_ate']) {
      if (c[k] === undefined) continue;
      if (typeof c[k] !== 'string' || !HORA.test(c[k] as string)) throw new BadRequestException('Horário inválido. Use HH:MM.');
      d[k] = c[k];
    }
    return d;
  }

  private async areaDoCondominio(idCondominio: number, id: unknown): Promise<number | null> {
    if (id === null || id === '') return null;
    const area = await this.prisma.areas_Sociais.findFirst({ where: { id: Number(id) || 0, id_condominio: idCondominio }, select: { id: true } });
    if (!area) throw new BadRequestException('Área não encontrada neste condomínio.');
    return area.id;
  }

  private async facialDoCondominio(idCondominio: number, id: unknown): Promise<number | null> {
    if (id === null || id === '') return null;
    const f = await this.prisma.facial_Devices.findFirst({ where: { id: Number(id) || 0, id_condominio: idCondominio }, select: { id: true } });
    if (!f) throw new BadRequestException('Facial não encontrado neste condomínio.');
    return f.id;
  }

  private auditar(idCondominio: number, user: JwtPayload, id: number, descricao: string) {
    return this.auditoria.registrar({ id_condominio: idCondominio, usuario_nome: user?.nome ?? 'sistema', acao: 'DEVICE_CHANGE', modulo: 'monitoramento', entidade_id: id, descricao });
  }
}

function objeto(corpo: unknown): Record<string, unknown> {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new BadRequestException('Dados da câmera inválidos.');
  return corpo as Record<string, unknown>;
}

function inteiro(v: unknown, min: number, max: number, erro: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(erro);
  return n;
}

function texto(v: unknown, max: number, erro: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || v.length > max) throw new BadRequestException(erro);
  return v;
}
