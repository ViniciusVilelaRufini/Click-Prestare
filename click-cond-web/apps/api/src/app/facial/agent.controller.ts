import { BadRequestException, Body, Controller, Get, HttpCode, Logger, NotFoundException, Optional, Param, ParseIntPipe, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ERRO_CONDOMINIO_INATIVO, separarComandosCondominioInativo } from './agente-condominio-inativo.util';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import {
  AgenteResolvido,
  FacialService,
  WebhookEventDto,
  normalizarFabricante,
} from './facial.service';
import { AgentBridgeService, AgentResult } from './agent-bridge.service';
import { AgentVersionService } from './agent-version.service';
import { DescobertaService } from './descoberta.service';
import { SuportePedidosService } from '../suporte/suporte-pedidos.service';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AvisosService } from '../monitoramento/avisos/avisos.service';
import type { Leitura } from '../monitoramento/avisos/avisos.service';
import { CameraDoAgente, CamerasService } from '../monitoramento/avisos/cameras.service';
import { jpegDaDataUrl } from '../monitoramento/avisos/jpeg';
import { TokenAgente } from '../common/token-agente.decorator';
import { SUPORTE_TELA } from '../suporte-tela/suporte-tela.token';
// Só tipos: o SuporteTelaModule importa (via conversas → diagnóstico) o FacialModule; importar o módulo
// daqui fecharia o ciclo. O serviço é achado pelo token SUPORTE_TELA (moduleRef, strict: false).
import type { SuporteTelaService } from '../suporte-tela/suporte-tela.service';
import type { InicioPc } from '../suporte-tela/tela-pc';

type TelaDoPoll = Pick<SuporteTelaService, 'pcLiberada' | 'pegarIniciosPc' | 'reenfileirarInicioPc'>;

/**
 * Endpoints consumidos pelo Agente Local (ver agent/ e AgentBridgeService).
 *
 * Autenticação: o agente usa o webhook_token do device (já é um segredo de 32
 * bytes). Mesmo limite de confiança do webhook — quem tem o token opera o
 * device. Todo o tráfego é HTTPS em produção.
 *
 * Fluxo do agente, por device que ele gerencia:
 *   - GET  /facial/agent/:token/poll    → heartbeat + comandos pendentes + config LAN
 *   - POST /facial/agent/:token/result  → devolve o resultado de um comando
 */
/** Teto da leitura dos pedidos de suporte no poll (ms). */
const PEDIDOS_SUPORTE_TETO_MS = 800;
/** Foto de câmera IP em resolução cheia. */
const FOTO_CAMERA_MAX = 7 * 1024 * 1024;

// Polling do agente é tráfego de máquina (a cada ~2s) e autenticado por token.
// Fica fora do rate-limit global para não consumir o orçamento por IP que o
// webhook de acesso e o app do porteiro compartilham (mesma IP do condomínio).
@SkipThrottle({ short: true, medium: true })
@Controller('facial/agent')
export class AgentController {
  private readonly logger = new Logger(AgentController.name);

  constructor(
    private readonly service: FacialService,
    private readonly bridge: AgentBridgeService,
    private readonly agentVersion: AgentVersionService,
    private readonly descoberta: DescobertaService,
    private readonly pedidos: SuportePedidosService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly cameras?: CamerasService,
    @Optional() private readonly avisos?: AvisosService,
  ) {}

  /** SuporteTelaService pelo token (sem importar o módulo: ciclo). Sem ele (testes antigos), null. */
  private telaServico(): TelaDoPoll | null {
    try {
      return (this.moduleRef?.get(SUPORTE_TELA as any, { strict: false }) as TelaDoPoll) ?? null;
    } catch {
      return null;
    }
  }

  @Public()
  @Get(':token/poll')
  async poll(@TokenAgente() token: string) {
    const device = await this.service.findDeviceByToken(token);
    // Módulo Guarita nunca vai pelo modo legado (sem declaração de capacidade):
    // um agente antigo falaria HTTP na porta única do Guarita.
    if (device.tipo === 'guarita') {
      throw new NotFoundException('O Módulo Guarita só é atendido pelo agente no modo condomínio.');
    }
    // Detecta a (re)conexão do agente: se estava offline e agora fez poll,
    // dispara o back-fill dos rostos pendentes desse condomínio em background.
    // É o que torna plug-and-play: ligou o agente → as fotos já cadastradas
    // sobem para o facial sozinhas.
    // `reconectando` lê o último poll gravado no banco antes de decidir: logo
    // após um deploy o cache em memória está vazio e todo aparelho pareceria
    // reconectado (J8).
    const reconectou = (await this.bridge.reconectando([device.id])).has(device.id);
    const commands = await this.bridge.poll(device.id);
    if (reconectou && device.tipo === 'facial') {
      // Terminal com CARGA PENDENTE (`ultima_sincr` nulo: novo, reativado ou
      // reendereçado que ainda não recebeu todo mundo): carga completa só dele.
      // "Pendente" do back-fill é por pessoa — quem já está 'synced' pelos
      // outros terminais nunca chegaria neste.
      void Promise.resolve(
        this.service.syncAllForCondominio(
          device.id_condominio,
          device.ultima_sincr === null ? { deviceIds: [device.id] } : { onlyPending: true },
        ),
      ).catch((e: any) => this.logger.warn(`Back-fill da reconexão do device ${device.id} falhou: ${e?.message ?? e}`));
    }
    return {
      device: {
        id: device.id,
        nome: device.nome,
        tipo: device.tipo,
        // O agente escolhe o protocolo por esta string; `dahua` e `intelbras`
        // são o mesmo firmware (ver normalizarFabricante).
        fabricante: normalizarFabricante(device.fabricante),
        ip: device.ip,
        porta: device.porta,
        api_user: device.api_user,
        api_password: device.api_password,
      },
      commands,
      poll_interval_ms: this.bridge.pollIntervalMs,
    };
  }

  @Public()
  @Post(':token/result')
  async result(
    @TokenAgente() token: string,
    @Body() body: { commandId: string } & AgentResult,
  ) {
    // Valida o token (lança se inválido) antes de aceitar o resultado.
    const device = await this.service.findDeviceByToken(token);
    const { commandId, ...result } = body ?? ({} as any);
    // O token é DESTE device: só resolve comando dele. Comando de outro device
    // é tratado como desconhecido (mesma resposta, sem efeito).
    if (commandId) await this.bridge.submitResult(commandId, result, [device.id]);
    return { ok: true };
  }

  // ----- Modo condomínio: UM token gerencia TODOS os dispositivos do condomínio -----
  // Mais simples de configurar (o agente precisa de 1 token só). O token é o
  // agent_token do condomínio. O webhook_token de um dispositivo ainda é
  // aceito (agente antigo), mas só enxerga e age sobre aquele dispositivo.
  // Continua isolado por condomínio (o token só enxerga o próprio tenant).

  @Public()
  @Get('condo/:token/poll')
  async condoPoll(@TokenAgente() token: string, @Query('capacidades') capacidades?: string) {
    const { idCondominio, soDispositivo, semAgentToken, condominioInativo } = await this.escopo(token, true);
    if (condominioInativo) return this.pollCondominioInativo(idCondominio, soDispositivo);
    const todos = await this.service.getActiveDevices(idCondominio);
    // Módulo Guarita: só vai para o agente que declara falar com ele
    // (`?capacidades=guarita`). O agente antigo não tem o driver e trataria o
    // aparelho como REST genérico, abrindo conexão HTTP na porta única do
    // Guarita a cada heartbeat; para ele o Guarita é omitido e o console avisa.
    const listaCapacidades = String(capacidades ?? '')
      .split(',')
      .map((c) => c.trim().toLowerCase());
    const falaGuarita = listaCapacidades.includes('guarita');
    // Rotação do agent_token: só para quem declara `rotacao_token` e autenticou com o
    // token do condomínio (nunca token de dispositivo). Falha aqui não derruba o poll.
    const novoToken =
      soDispositivo == null && listaCapacidades.includes('rotacao_token')
        ? await Promise.resolve()
            .then(() => this.service.rotacaoDoToken(idCondominio, token))
            .catch((e: any) => {
              this.logger.warn(`Rotação do agent_token do condomínio ${idCondominio} falhou: ${e?.message ?? e}`);
              return null;
            })
        : null;
    // C1 (PIN/QR no facial): o agente que não declara `credencial_facial` é antigo — ignoraria a
    // credencial e gravaria o ID = PIN. Falha aqui não derruba o poll.
    await Promise.resolve()
      .then(() => this.bridge.marcarCapacidadeCredencial(idCondominio, listaCapacidades.includes('credencial_facial')))
      .catch(() => undefined);
    // Suporte remoto: o agente que declara `suporte` e usa o token do condomínio recebe os pedidos
    // pendentes (token de dispositivo nunca). Falha aqui não derruba o poll.
    const declaraSuporte = listaCapacidades.includes('suporte');
    // Fire-and-forget: nunca soma latência antes do pollVarios (comandos de porta).
    // Só o poll do token do condomínio grava: um poll de dispositivo não escreve nada, para a
    // capacidade não oscilar true/false em condomínios com agentes mistos.
    if (soDispositivo == null) {
      void Promise.resolve()
        .then(() => this.bridge.marcarCapacidadeSuporte(idCondominio, declaraSuporte))
        .catch(() => undefined);
    }
    // Tela inteira do computador (forma B): só quem declara `tela` com o token do condomínio.
    const declaraTela = listaCapacidades.includes('tela');
    if (soDispositivo == null) {
      void Promise.resolve()
        .then(() => this.bridge.marcarCapacidadeTela(idCondominio, declaraTela))
        .catch(() => undefined);
    }
    const temGuarita = todos.some((d) => d.tipo === 'guarita');
    if (temGuarita) await this.bridge.marcarAgenteSemGuarita(idCondominio, !falaGuarita).catch(() => undefined);
    const visiveis = falaGuarita ? todos : todos.filter((d) => d.tipo !== 'guarita');
    const devices = soDispositivo == null ? visiveis : visiveis.filter((d) => d.id === soDispositivo);
    // Antes do poll (que marca o heartbeat): quem estava offline até agora.
    // Considera o último poll gravado no banco (J8): logo após um deploy o
    // cache em memória está vazio e todos pareceriam reconectados.
    const reconectados = await this.bridge.reconectando(devices.map((d) => d.id));
    // Uma leitura da fila para o condomínio inteiro, em vez de uma por device.
    const comandos = await this.bridge.pollVarios(devices.map((d) => d.id));
    // Faciais reconectados com CARGA PENDENTE (`ultima_sincr` nulo — ver
    // FacialService.agendarCargaDoTerminal): carga completa restrita a eles.
    // Uma chamada só, porque cabe uma sincronização em massa por condomínio;
    // o back-fill dos demais reconectados vem em seguida.
    const faciaisReconectados = devices.filter((d) => reconectados.has(d.id) && d.tipo === 'facial');
    const cargaPendente = faciaisReconectados.filter((d) => d.ultima_sincr === null).map((d) => d.id);
    if (cargaPendente.length > 0) {
      const haOutros = faciaisReconectados.length > cargaPendente.length;
      void Promise.resolve(this.service.syncAllForCondominio(idCondominio, { deviceIds: cargaPendente }))
        .catch(() => undefined)
        .then(() =>
          haOutros ? this.service.syncAllForCondominio(idCondominio, { onlyPending: true }) : undefined,
        )
        .catch(() => undefined);
    }
    const out = devices.map((d) => {
      const commands = comandos.get(d.id) ?? [];
      if (cargaPendente.length === 0 && reconectados.has(d.id) && d.tipo === 'facial') {
        void Promise.resolve(this.service.syncAllForCondominio(idCondominio, { onlyPending: true })).catch((e: any) =>
          this.logger.warn(`Back-fill da reconexão do condomínio ${idCondominio} falhou: ${e?.message ?? e}`),
        );
      }
      return {
        device: {
          id: d.id,
          nome: d.nome,
          tipo: d.tipo,
          fabricante: normalizarFabricante(d.fabricante),
          ip: d.ip,
          porta: d.porta,
          api_user: d.api_user,
          api_password: d.api_password,
        },
        commands,
      };
    });
    // Depois dos comandos dos dispositivos e com teto de 800 ms cada: nada do canal de
    // suporte pode atrasar a abertura do portão na mesma resposta. Suporte e tela são
    // independentes e vão em paralelo (os tetos não se somam). Sem resposta a tempo, a chave não vai.
    const [pedidosSuporte, campoTela, cameras] = await Promise.all([
      declaraSuporte && soDispositivo == null ? this.pedidosDeSuporteComTeto(idCondominio) : null,
      declaraTela && soDispositivo == null ? this.telaComTeto(idCondominio) : null,
      listaCapacidades.includes('cameras') && soDispositivo == null ? this.camerasComTeto(idCondominio) : null,
    ]);
    return {
      devices: out,
      poll_interval_ms: this.bridge.pollIntervalMs,
      // Etapa 3: pedido de descoberta feito pelo portal (DescobertaService.pedirProcura).
      // Consumido aqui — true só uma vez por pedido — para o agente disparar a varredura da LAN.
      // A descoberta é do condomínio inteiro: só o agent_token consome o pedido.
      descobrir: soDispositivo == null ? await this.descoberta.consumirPedido(idCondominio) : false,
      // "Atualizar agora" do portal (AgentBridgeService.pedirVerificacaoDeAtualizacao):
      // true só uma vez por pedido, para o agente conferir a versão já. Agente antigo ignora.
      // Pedido do condomínio inteiro (como a descoberta): só o agent_token consome — ou o token de
      // dispositivo, quando o condomínio não tem agent_token (o agente foi configurado com a URL do webhook).
      verificar_atualizacao:
        soDispositivo == null || semAgentToken ? await this.bridge.consumirPedidoDeAtualizacao(idCondominio) : false,
      // Rotação do agent_token (só agente com `rotacao_token`): repetido a cada poll até o agente usar o novo.
      ...(novoToken ? { novo_token: novoToken } : {}),
      // Suporte remoto: pedidos para este agente executar (só quem declara `suporte`).
      ...(pedidosSuporte ? { suporte: pedidosSuporte } : {}),
      // Tela inteira: liberação do condomínio e inícios de sessão (token do ajudante, entregue uma vez).
      ...(campoTela ? { tela: campoTela } : {}),
      // Câmeras IP do Monitoramento. Sem a chave (erro ou demora) o agente mantém as que já tem.
      ...(cameras ? { cameras } : {}),
    };
  }

  /**
   * Campo `tela` do poll, com teto de 800 ms. A liberação não lida a tempo (ou com erro) → null, e a chave não
   * vai na resposta: o agente não pode tomar a falta por "desligado" (ele remove o ajudante depois de 3 polls
   * com `habilitada === false`). Inícios que chegarem depois do teto voltam para a fila do próximo poll.
   */
  private async telaComTeto(idCondominio: number): Promise<{ habilitada: boolean; iniciar: InicioPc[] } | null> {
    const servico = this.telaServico();
    if (!servico) return null;
    let timer: NodeJS.Timeout | undefined;
    let estourou = false;
    let habilitada: boolean | null = null;
    const teto = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        estourou = true;
        resolve(null);
      }, PEDIDOS_SUPORTE_TETO_MS);
    });
    const trabalho = (async () => {
      const liberada = (await servico.pcLiberada(idCondominio)) === true;
      habilitada = liberada;
      if (!liberada) return { habilitada: false, iniciar: [] as InicioPc[] };
      const iniciar = (await servico.pegarIniciosPc(idCondominio)) ?? [];
      if (estourou) {
        for (const i of iniciar) void Promise.resolve(servico.reenfileirarInicioPc(idCondominio, i.sid)).catch(() => undefined);
        return null;
      }
      return { habilitada: true, iniciar };
    })().catch((e: any) => {
      this.logger.warn(`Campo tela do poll (condomínio ${idCondominio}): ${e?.message ?? e}`);
      return null;
    });
    try {
      const r = await Promise.race([trabalho, teto]);
      if (r) return r;
      // Estourou com a liberação já lida: vai a liberação, sem inícios (os atrasados voltam à fila).
      return habilitada === null ? null : { habilitada, iniciar: [] };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Câmeras IP do condomínio; null se falhar ou passar do teto. */
  private async camerasComTeto(idCondominio: number): Promise<CameraDoAgente[] | null> {
    if (!this.cameras) return null;
    let timer: NodeJS.Timeout | undefined;
    const teto = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), PEDIDOS_SUPORTE_TETO_MS);
    });
    const leitura = this.cameras.paraAgente(idCondominio).catch((e: any) => {
      this.logger.warn(`Câmeras do poll (condomínio ${idCondominio}): ${e?.message ?? e}`);
      return null;
    });
    try {
      return await Promise.race([leitura, teto]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** O que uma câmera IP viu. O condomínio vem do token, e só o do condomínio inteiro vale. */
  @Public()
  @SkipAudit()
  @Post('condo/:token/cameras/:id/leitura')
  @HttpCode(200)
  async condoCameraLeitura(@TokenAgente() token: string, @Param('id', ParseIntPipe) id: number, @Body() body: Leitura) {
    const { idCondominio, avisos } = await this.escopoDosAvisos(token);
    return avisos.leitura(idCondominio, id, {
      pessoa: body?.pessoa === true,
      ha_ms: body?.ha_ms,
      cruzou: Number(body?.cruzou) || 0,
      sem_imagem_ms: body?.sem_imagem_ms,
    });
  }

  @Public()
  @SkipAudit()
  @Post('condo/:token/avisos/:id/foto')
  @HttpCode(200)
  async condoAvisoFoto(@TokenAgente() token: string, @Param('id', ParseIntPipe) id: number, @Body() body: { foto?: unknown }) {
    const { idCondominio, avisos } = await this.escopoDosAvisos(token);
    const jpeg = jpegDaDataUrl(body?.foto, FOTO_CAMERA_MAX);
    if (!jpeg) throw new BadRequestException('Foto inválida.');
    return avisos.foto(idCondominio, id, jpeg);
  }

  private async escopoDosAvisos(token: string): Promise<{ idCondominio: number; avisos: AvisosService }> {
    const { idCondominio, soDispositivo } = await this.escopo(token);
    if (soDispositivo != null || !this.avisos) throw new NotFoundException('Não encontrado.');
    return { idCondominio, avisos: this.avisos };
  }

  /** Pedidos de suporte do condomínio; vazio se falhar ou passar do teto. */
  private async pedidosDeSuporteComTeto(idCondominio: number) {
    let timer: NodeJS.Timeout | undefined;
    const teto = new Promise<[]>((resolve) => {
      timer = setTimeout(() => resolve([]), PEDIDOS_SUPORTE_TETO_MS);
    });
    try {
      return await Promise.race([
        Promise.resolve()
          .then(() => this.pedidos.pegarParaAgente(idCondominio))
          .catch(() => []),
        teto,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Suporte remoto: o agente devolve o resultado de um pedido. O condomínio vem SEMPRE do token
   * (nunca do corpo); só o token do condomínio inteiro vale. Pedido desconhecido, de outro
   * condomínio, expirado ou já resolvido: 404.
   */
  @Public()
  @Post('condo/:token/suporte/:id/resultado')
  async condoSuporteResultado(
    @TokenAgente() token: string,
    @Param('id') id: string,
    @Body() body: { ok: boolean; erro?: string; dados?: unknown },
  ) {
    const { idCondominio, soDispositivo, condominioInativo } = await this.escopo(token);
    if (soDispositivo != null || condominioInativo) throw new NotFoundException('Pedido não encontrado.');
    const gravou = await this.pedidos.registrarResultado(idCondominio, id, {
      ok: body?.ok === true,
      erro: typeof body?.erro === 'string' ? body.erro : undefined,
      dados: body?.dados,
    });
    if (!gravou) throw new NotFoundException('Pedido não encontrado.');
    return { ok: true };
  }

  @Public()
  @Post('condo/:token/result')
  async condoResult(
    @TokenAgente() token: string,
    @Body() body: { commandId: string } & AgentResult,
  ) {
    // A4: o resultado de uma remoção de condomínio desativado é aceito (só remoções foram entregues).
    const { idCondominio, soDispositivo } = await this.escopo(token, true);
    const { commandId, ...result } = body ?? ({} as any);
    if (commandId) {
      // Só resolve comando de device DESTE condomínio (ou só do dispositivo do token); de outro é
      // tratado como comando desconhecido (mesma resposta, sem efeito).
      const ids =
        soDispositivo != null ? [soDispositivo] : (await this.service.getActiveDevices(idCondominio)).map((d) => d.id);
      await this.bridge.submitResult(commandId, result, ids);
    }
    return { ok: true };
  }

  /**
   * Evento de acesso repassado pelo Agente Local. Aparelhos Dahua/Intelbras não
   * fazem push HTTP para uma URL: o agente assina o stream do aparelho e manda
   * cada acesso aqui (deviceId + external_id do rosto reconhecido).
   */
  @Public()
  @Post('condo/:token/event')
  async condoEvent(
    @TokenAgente() token: string,
    @Body() body: { deviceId: number } & WebhookEventDto,
  ) {
    const { deviceId, ...payload } = body ?? ({} as any);
    return this.service.processAgentEvent(token, Number(deviceId), payload);
  }

  /**
   * Heartbeat de status dos aparelhos: o agente pinga cada device na LAN a cada
   * ~20s e reporta aqui, para o portal mostrar online/offline automaticamente
   * (sem o operador clicar "Testar Conexão").
   */
  @Public()
  @Post('condo/:token/device-status')
  async condoDeviceStatus(
    @TokenAgente() token: string,
    @Body() body: { statuses?: { deviceId: number; online: boolean }[] },
  ) {
    const { idCondominio, soDispositivo } = await this.escopo(token);
    const statuses = body?.statuses ?? [];
    return this.service.reportDeviceStatuses(
      idCondominio,
      soDispositivo == null ? statuses : statuses.filter((s) => Number(s?.deviceId) === soDispositivo),
    );
  }

  /**
   * Telemetria do agente (tarefa 7): versão, SO, saúde por device e fila
   * offline pendente — enviada a cada ~60s (ver agent/src/core/telemetria.js).
   * Guarda a última foto no AgentBridgeService; o portal lê pelo
   * GET facial/agent/saude (FacialController, só para operador).
   *
   * `body` é `unknown` de propósito: rota `@Public()` (token do device, sem
   * JWT) e `@SkipThrottle()`, sob o limite padrão de body (2 MB, common/limite-corpo.ts) — não dá
   * pra confiar no formato. `setTelemetria()` sanitiza antes de guardar (ver
   * `sanitizarTelemetria()` em agent-bridge.service.ts).
   */
  @Public()
  @Post('condo/:token/telemetria')
  async condoTelemetria(@TokenAgente() token: string, @Body() body: unknown) {
    const { idCondominio, soDispositivo } = await this.escopo(token);
    // Telemetria é do agente do condomínio: token de um dispositivo não sobrescreve.
    if (soDispositivo == null) await this.bridge.setTelemetria(idCondominio, body);
    return { ok: true };
  }

  /**
   * Descoberta na rede (etapa 3): aparelhos achados na LAN pelo agente + MAC
   * dos cadastrados que estão online. `body` é `unknown` de propósito (rota
   * pública por token) — `DescobertaService.receber` sanitiza.
   */
  @Public()
  @Post('condo/:token/descobertos')
  async condoDescobertos(@TokenAgente() token: string, @Body() body: unknown) {
    const { idCondominio, soDispositivo } = await this.escopo(token);
    // Reescreve MAC/IP de qualquer aparelho do condomínio: só com o agent_token.
    if (soDispositivo != null) return { ok: true as const, ips_corrigidos: 0, macs_aprendidos: 0 };
    return this.descoberta.receber(idCondominio, body);
  }

  /**
   * Auto-atualização (tarefa 8): o agente consulta isto na partida e a cada
   * 6h (ver agent/src/core/atualizador.js) para saber se há uma versão mais
   * nova publicada. Token validado como as outras rotas condo/* (mesmo 401
   * de token inválido) — não expõe nada sensível, mas mantém o mesmo padrão
   * de autenticação de todo o resto deste controller.
   */
  @Public()
  @Get('condo/:token/versao')
  async condoVersao(@TokenAgente() token: string) {
    // Aceita os dois tokens: mantém a auto-atualização do agente antigo.
    await this.service.resolveAgente(token);
    return this.agentVersion.getLatest();
  }

  /**
   * agent_token → condomínio inteiro. webhook_token de um dispositivo (agente antigo) → só ele
   * (`soDispositivo`). Ver FacialService.resolveAgente.
   */
  private async escopo(
    token: string,
    aceitarInativoSoParaRemocoes = false,
  ): Promise<{ idCondominio: number; soDispositivo: number | null; semAgentToken: boolean; condominioInativo: boolean }> {
    let a: AgenteResolvido;
    try {
      a = await this.service.resolveAgente(token);
    } catch (e) {
      if (!aceitarInativoSoParaRemocoes || !(e instanceof UnauthorizedException)) throw e;
      a = await this.service.resolveAgenteInativo(token);
    }
    return {
      idCondominio: a.idCondominio,
      soDispositivo: a.viaTokenDispositivo ? Number(a.idDispositivo) : null,
      semAgentToken: !!a.viaTokenDispositivo && a.condominioSemAgentToken === true,
      condominioInativo: a.condominioInativo === true,
    };
  }

  /**
   * A4 — poll do agente de condomínio desativado: entrega só remoção/listagem/ping;
   * o resto (inclusão, abertura, foto) é recusado na hora, sem esperar o prazo.
   * Sem Guarita, descoberta, atualização nem back-fill de inclusões.
   */
  private async pollCondominioInativo(idCondominio: number, soDispositivo: number | null) {
    // F1: o CRM grava ativo = 0 nos dispositivos do condomínio desativado; o poll de remoção precisa deles.
    const todos = (await this.service.getDevicesCondominioInativo(idCondominio)).filter((d) => d.tipo !== 'guarita');
    const devices = soDispositivo == null ? todos : todos.filter((d) => d.id === soDispositivo);
    const comandos = await this.bridge.pollVarios(devices.map((d) => d.id));
    const ids = devices.map((d) => d.id);
    const out = [];
    for (const d of devices) {
      const { permitidos, recusados } = separarComandosCondominioInativo(comandos.get(d.id) ?? []);
      for (const c of recusados) {
        await this.bridge.submitResult(c.id, { ok: false, error: ERRO_CONDOMINIO_INATIVO } as AgentResult, ids).catch(() => undefined);
      }
      out.push({
        device: {
          id: d.id,
          nome: d.nome,
          tipo: d.tipo,
          fabricante: normalizarFabricante(d.fabricante),
          ip: d.ip,
          porta: d.porta,
          api_user: d.api_user,
          api_password: d.api_password,
        },
        commands: permitidos,
      });
    }
    return { devices: out, poll_interval_ms: this.bridge.pollIntervalMs, descobrir: false, verificar_atualizacao: false };
  }
}
