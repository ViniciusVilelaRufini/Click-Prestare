import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AgentBridgeService, AgentCommandType } from '../facial/agent-bridge.service';
import { compararVersoesAgente } from '../facial/agent-version.service';
import { familiaDoFabricante } from '../facial/fabricantes';
import { DescobertaService } from '../facial/descoberta.service';
import { FABRICANTES_COM_LISTAGEM, FacialService } from '../facial/facial.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SuportePedidosService, PedidoSuporte, ResultadoPedido } from './suporte-pedidos.service';
import { AcaoSuporte, CATALOGO_SUPORTE, acaoDoCatalogo, descricaoAuditoria, normalizarArgs } from './suporte-catalogo';

/** Conferência (Fase 3) só em facial de marca que sabe listar quem está gravado. */
function conferivel(d: { tipo?: string | null; fabricante?: string | null }): boolean {
  return d.tipo === 'facial' && FABRICANTES_COM_LISTAGEM.includes(String(d.fabricante ?? ''));
}

/** Sem telemetria nos últimos 3 min o agente conta como offline (mesma régua do portal). */
const TELEMETRIA_RECENTE_MS = 3 * 60_000;

export interface DisponibilidadeAcao {
  id: string;
  disponivel: boolean;
  motivo?: string;
}

export interface EstadoSuporte {
  condominioAtivo: boolean;
  agente: {
    online: boolean;
    ultimoPollEm: string | null;
    versao: string | null;
    so: string | null;
    iniciadoEm: string | null;
    eventosPendentes: number | null;
    atualizacao: unknown;
    falaSuporte: boolean | null;
  };
  aparelhos: Array<{
    id: number;
    nome: string;
    fabricante: string;
    modelo: string | null;
    ip: string;
    tipo: string;
    ativo: boolean;
    online: boolean | null;
    agenteConectado: boolean;
    ouvinteAtivo: boolean | null;
    ultimoErro: string | null;
    relogioDesvioS: number | null;
    acoes: DisponibilidadeAcao[];
  }>;
  acoesAgente: DisponibilidadeAcao[];
}

export interface OrigemPedidoSuporte {
  tipo: 'operadora' | 'ia' | 'porteiro' | 'sindico';
  canal: 'crm' | 'ia_console';
}

const AUTOR_TIPO_AUDITORIA = {
  operadora: 'crm_admin',
  ia: 'sistema',
  porteiro: 'funcionario_portaria',
  sindico: 'user',
} as const;

export interface EntradaPedidoSuporte {
  acao: string;
  idDevice?: number;
  args?: object;
  confirmado?: boolean;
}

@Injectable()
export class SuporteService {
  private readonly logger = new Logger(SuporteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pedidos: SuportePedidosService,
    private readonly bridge: AgentBridgeService,
    private readonly descoberta: DescobertaService,
    private readonly facial: FacialService,
    private readonly auditoria: AuditoriaService,
  ) {}

  private async condominioAtivo(idCondominio: number): Promise<boolean> {
    const c = await this.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { ativo: true } });
    return !!c && Number(c.ativo) === 1;
  }

  async estado(idCondominio: number): Promise<EstadoSuporte> {
    const [condominioAtivo, telemetria, falaSuporte, devices] = await Promise.all([
      this.condominioAtivo(idCondominio),
      this.bridge.getTelemetria(idCondominio),
      this.bridge.agenteFalaSuporte(idCondominio),
      this.prisma.facial_Devices.findMany({ where: { id_condominio: idCondominio }, orderBy: { nome: 'asc' } }),
    ]);
    const agenteOnline = this.agenteOnline(telemetria);

    const acoesAgente = CATALOGO_SUPORTE.filter(a => a.alvo !== 'aparelho').map(a =>
      this.disponibilidade(a, { condominioAtivo, agenteOnline, falaSuporte, aparelhoAtivo: true, versaoAgente: telemetria?.versao ?? null }),
    );
    const aparelhos = (devices as any[]).map(d => {
      const t = telemetria?.dispositivos?.find(x => x.id === d.id);
      return {
        id: d.id,
        nome: d.nome,
        fabricante: d.fabricante,
        modelo: d.modelo ?? null,
        ip: d.ip,
        tipo: d.tipo,
        ativo: d.ativo === 1,
        online: this.bridge.isDeviceOnline(d.id),
        agenteConectado: this.bridge.isOnline(d.id),
        ouvinteAtivo: t ? t.ouvinte_ativo : null,
        ultimoErro: t?.ultimo_erro ?? null,
        relogioDesvioS: t?.relogio_desvio_s ?? null,
        acoes: CATALOGO_SUPORTE.filter(a => a.alvo === 'aparelho').map(a =>
          this.disponibilidade(a, { condominioAtivo, agenteOnline, falaSuporte, aparelhoAtivo: d.ativo === 1, aparelhoTipo: d.tipo, aparelhoFabricante: d.fabricante, versaoAgente: telemetria?.versao ?? null }),
        ),
      };
    });
    return {
      condominioAtivo,
      agente: {
        online: agenteOnline,
        ultimoPollEm: telemetria?.recebido_em ?? null,
        versao: telemetria?.versao ?? null,
        so: telemetria?.so ?? null,
        iniciadoEm: telemetria?.iniciado_em ?? null,
        eventosPendentes: telemetria?.eventos_pendentes ?? null,
        atualizacao: telemetria?.atualizacao ?? null,
        falaSuporte,
      },
      aparelhos,
      acoesAgente,
    };
  }

  private agenteOnline(telemetria: { recebido_em: string } | null): boolean {
    if (!telemetria) return false;
    const t = Date.parse(telemetria.recebido_em);
    return Number.isFinite(t) && Date.now() - t < TELEMETRIA_RECENTE_MS;
  }

  private disponibilidade(
    a: AcaoSuporte,
    c: { condominioAtivo: boolean; agenteOnline: boolean; falaSuporte: boolean | null; aparelhoAtivo: boolean; aparelhoTipo?: string; aparelhoFabricante?: string; versaoAgente?: string | null },
  ): DisponibilidadeAcao {
    const nao = (motivo: string) => ({ id: a.id, disponivel: false, motivo });
    if (!c.condominioAtivo) return nao('condomínio desativado');
    if (a.alvo === 'aparelho' && !c.aparelhoAtivo) return nao('aparelho desativado');
    if (a.id === 'aparelho.foto' && c.aparelhoTipo !== 'facial') return nao('aparelho sem câmera');
    if (a.id.startsWith('conferencia.') && !conferivel({ tipo: c.aparelhoTipo, fabricante: c.aparelhoFabricante })) {
      return nao('aparelho sem listagem');
    }
    // agente.estado só lê o que a nuvem já sabe; as demais ações dependem do agente.
    if (a.id !== 'agente.estado' && !c.agenteOnline) return nao('agente offline');
    if (a.executor === 'agente' && c.falaSuporte !== true) return nao('atualize o agente');
    if (a.alvo === 'aparelho' && !this.marcaLiberada(a, c.aparelhoFabricante)) return nao('marca não validada');
    if (!this.versaoAtende(a, c.versaoAgente)) return nao('atualize o agente');
    return { id: a.id, disponivel: true };
  }

  /** Ação com `marcas` só vale para o aparelho cuja família de protocolo está na lista. */
  private marcaLiberada(a: AcaoSuporte, fabricante?: string | null): boolean {
    if (!a.marcas?.length) return true;
    const familia = familiaDoFabricante(fabricante);
    return !!familia && (a.marcas as string[]).includes(familia);
  }

  private versaoAtende(a: AcaoSuporte, versao?: string | null): boolean {
    return !a.versaoMinimaAgente || (!!versao && compararVersoesAgente(versao, a.versaoMinimaAgente) >= 0);
  }

  async pedir(
    idCondominio: number,
    entrada: EntradaPedidoSuporte,
    operador: { id: number; nome: string },
    origem: OrigemPedidoSuporte = { tipo: 'operadora', canal: 'crm' },
  ): Promise<PedidoSuporte> {
    const acao = acaoDoCatalogo(entrada?.acao);
    if (!acao) throw new BadRequestException('ação desconhecida');
    if (!(await this.condominioAtivo(idCondominio))) throw new ForbiddenException('condomínio desativado');

    let idDevice: number | undefined;
    let nomeAparelho: string | null = null;
    if (acao.alvo === 'aparelho') {
      if (typeof entrada.idDevice !== 'number') throw new BadRequestException('aparelho obrigatório');
      const d = await this.prisma.facial_Devices.findFirst({
        where: { id: entrada.idDevice, id_condominio: idCondominio },
        select: { id: true, ativo: true, nome: true, tipo: true, fabricante: true },
      });
      if (!d) throw new NotFoundException('aparelho não encontrado');
      if (d.ativo !== 1) throw new BadRequestException('aparelho desativado');
      if (acao.id === 'aparelho.foto' && (d as any).tipo !== 'facial') throw new BadRequestException('aparelho sem câmera');
      if (acao.id.startsWith('conferencia.') && !conferivel(d as any)) throw new BadRequestException('aparelho sem listagem');
      if (!this.marcaLiberada(acao, (d as any).fabricante)) throw new BadRequestException('marca não validada');
      idDevice = d.id;
      nomeAparelho = (d as any).nome ?? null;
    }
    if (acao.confirmacao !== 'nenhuma' && entrada.confirmado !== true) {
      throw new BadRequestException('confirmação obrigatória');
    }
    if (acao.id === 'aparelho.abrir_porta_teste' && idDevice !== undefined && (await this.pedidos.aberturaIncertaRecente(idCondominio, idDevice))) {
      throw new BadRequestException('a última abertura pode ter funcionado — confira com a portaria e tente de novo em 30 s');
    }
    const telemetria = await this.bridge.getTelemetria(idCondominio);
    if (acao.id !== 'agente.estado' && !this.agenteOnline(telemetria)) {
      throw new BadRequestException('agente offline');
    }
    if (acao.versaoMinimaAgente && !this.versaoAtende(acao, telemetria?.versao)) {
      throw new BadRequestException('atualize o agente');
    }
    if (acao.executor === 'agente' && (await this.bridge.agenteFalaSuporte(idCondominio)) !== true) {
      throw new BadRequestException('atualize o agente');
    }

    const { pedido, reaproveitado } = await this.pedidos.criar({
      idCondominio,
      acao: acao.id,
      idDevice,
      args: normalizarArgs(acao, entrada.args),
      solicitante: { tipo: origem.tipo, id: operador.id, nome: operador.nome },
      canal: origem.canal,
    });
    if (reaproveitado) return pedido;

    if (acao.natureza === 'age') {
      await this.auditoria.registrar({
        id_condominio: idCondominio,
        usuario_nome: operador.nome,
        autor_id: operador.id,
        autor_tipo: AUTOR_TIPO_AUDITORIA[origem.tipo],
        acao: 'SUPORTE_REMOTO',
        modulo: 'suporte-remoto',
        entidade_id: idDevice,
        descricao: descricaoAuditoria(acao.id, 'pedido', nomeAparelho),
        detalhes: { pedido: pedido.id, acao: acao.id, id_device: idDevice ?? null, origem: origem.tipo, canal: origem.canal },
      });
    }
    if (acao.executor !== 'agente') void this.executar(pedido, acao);
    return pedido;
  }

  /** `rede.procurar` conclui aqui quando a descoberta chegou depois do pedido. */
  async obterAtualizado(idCondominio: number, id: string): Promise<PedidoSuporte | null> {
    const pedido = await this.pedidos.obter(idCondominio, id);
    if (!pedido) return null;
    if (pedido.acao !== 'rede.procurar' || !['pendente', 'entregue'].includes(pedido.status)) return pedido;
    const d = await this.descoberta.listar(idCondominio);
    if (!d.recebido_em || Date.parse(d.recebido_em) <= new Date(pedido.criado_em).getTime()) return pedido;
    const r: ResultadoPedido = { ok: true, dados: { achados: d.achados, avisos: d.avisos } };
    await this.pedidos.concluir(id, r);
    return (await this.pedidos.obter(idCondominio, id)) ?? pedido;
  }

  private async executar(pedido: PedidoSuporte, acao: AcaoSuporte): Promise<void> {
    let r: ResultadoPedido;
    try {
      r = await this.rodar(pedido, acao);
    } catch (e: any) {
      r = { ok: false, erro: e?.message ?? 'falhou' };
    }
    // rede.procurar espera a descoberta: não conclui aqui.
    if (acao.id === 'rede.procurar' && r.ok) return;
    try {
      await this.pedidos.concluir(pedido.id, r);
    } catch (e: any) {
      this.logger.warn(`Pedido ${pedido.id} não concluiu: ${e?.message ?? e}`);
    }
  }

  private async rodar(pedido: PedidoSuporte, acao: AcaoSuporte): Promise<ResultadoPedido> {
    const idCond = pedido.id_condominio;
    switch (acao.id) {
      case 'agente.estado':
        return { ok: true, dados: await this.estado(idCond) };
      case 'agente.atualizar':
        await this.bridge.pedirVerificacaoDeAtualizacao(idCond);
        return { ok: true };
      case 'rede.procurar':
        await this.descoberta.pedirProcura(idCond);
        await this.pedidos.marcarEntregue(pedido.id);
        return { ok: true };
      case 'aparelho.ping': {
        const t = await this.facial.testDevice(pedido.id_device as number);
        return { ok: true, dados: { online: t.online === true, ...(t.motivo ? { motivo: t.motivo } : {}), ...(t.mensagem ? { mensagem: t.mensagem } : {}) } };
      }
      case 'aparelho.foto': {
        const f = await this.facial.captureSnapshot(pedido.id_device as number);
        return { ok: true, dados: { imagemBase64: String(f.foto).replace(/^data:[^,]*,/, '') } };
      }
      case 'aparelho.abrir_porta_teste': {
        const r = await this.facial.abrirDispositivoInterno(pedido.id_device as number, {
          origem: 'suporte_remoto',
          tipoPessoa: 'suporte',
          nomePessoa: `Suporte Prestare (${pedido.solicitante_nome})`,
        });
        return { ok: r.ok, erro: r.erro, dados: { incerto: r.incerto === true } };
      }
      case 'aparelho.info':
        return this.comandoAparelho(pedido.id_device as number, 'info');
      case 'aparelho.relogio_acertar':
        return this.comandoAparelho(pedido.id_device as number, 'relogio_acertar');
      case 'aparelho.reiniciar':
        return this.comandoAparelho(pedido.id_device as number, 'reiniciar');
      case 'aparelho.diagnostico_listagem':
        return this.comandoAparelho(pedido.id_device as number, 'diag_listagem');
      case 'conferencia.ver':
      case 'conferencia.corrigir': {
        // Lista e cruza pode levar minutos (milhares de pessoas): 'entregue' estende o prazo para 5 min.
        await this.pedidos.marcarEntregue(pedido.id);
        const r = await this.facial.conferirDispositivo(pedido.id_device as number, { corrigir: acao.id === 'conferencia.corrigir' });
        return r.erro ? { ok: false, erro: r.erro, dados: r } : { ok: true, dados: r };
      }
      default:
        return { ok: false, erro: 'ação sem executor' };
    }
  }

  /** Comando de suporte na fila do aparelho: devolve os `dados` do agente ou o motivo da falha. */
  private async comandoAparelho(idDevice: number, type: AgentCommandType): Promise<ResultadoPedido> {
    const estavaOnline = this.bridge.isDeviceOnline(idDevice) !== false;
    const r = await this.bridge.enqueue(idDevice, { type });
    // Reiniciar: prazo vencido DEPOIS de entregue (o bridge só marca naoEntregue quando tem certeza) — o aparelho provavelmente está reiniciando.
    if (!r.ok && type === 'reiniciar' && estavaOnline && r.naoEntregue !== true && /^Tempo esgotado/.test(r.error ?? '')) {
      return { ok: false, erro: 'sem resposta — o aparelho pode estar reiniciando; confira em 1 minuto' };
    }
    if (!r.ok) return { ok: false, erro: r.error ?? r.motivo ?? 'o aparelho não respondeu' };
    return { ok: true, dados: r.dados ?? {} };
  }
}
