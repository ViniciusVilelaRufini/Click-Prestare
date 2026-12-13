import {
  ForbiddenException as ForbiddenExceptionF7,
  Optional as OptionalF7,
  Body,
  Controller,
  BadRequestException,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/public.decorator';
import { FacialService } from './facial.service';
import type {
  CreateDeviceDto,
  UpdateDeviceDto,
  WebhookEventDto,
} from './facial.service';
import { MockRelayService } from './mock-relay.service';
import { CategoriaPessoa } from './access-rules.util';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertOperador, assertSindicoEstrito, assertTenantStrict, isSindicoEstrito, requireTenant } from '../auth/tenant.util';
import { timingSafeEqual } from 'crypto';
import { AgentBridgeService, VERSAO_AGENTE_COM_ATUALIZAR_AGORA } from './agent-bridge.service';
import { AgentVersionService, compararVersoesAgente } from './agent-version.service';
import { DescobertaService } from './descoberta.service';
import { listarFabricantes } from './fabricantes';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { TokenAgente } from '../common/token-agente.decorator';
import { TenantAccessService, ehFuncionarioDoApp } from '../auth/tenant-access.service';

/**
 * Confere o token compartilhado das rotas server-to-server (`internal/*`).
 *
 * Estava copiado em quatro rotas, com `!==` — comparação que sai no primeiro
 * byte diferente e, em tese, vaza o segredo por tempo de resposta. Agora é uma
 * função só, com comparação de tempo constante.
 *
 * Continua falhando fechado quando a env não está definida: sem
 * INTERNAL_SYNC_TOKEN configurado, ninguém entra.
 */
function assertTokenInterno(token: string | undefined): void {
  const esperado = process.env['INTERNAL_SYNC_TOKEN'];
  if (!esperado || !token) {
    throw new UnauthorizedException('Token interno inválido.');
  }
  const a = Buffer.from(token);
  const b = Buffer.from(esperado);
  // timingSafeEqual exige mesmo tamanho; o length em si não é segredo.
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new UnauthorizedException('Token interno inválido.');
  }
}

/** Domínio HTTPS da API (CloudFront), o mesmo que o app usa. */
const API_URL_PUBLICA_PADRAO = 'https://api.prestarecondominios.com.br';

/**
 * Segredos do dispositivo que não saem na listagem do console.
 * - interfone_senha (senha SIP do terminal): para NENHUM papel, nem o síndico;
 *   a tela só precisa saber se há uma gravada (`tem_interfone_senha`).
 * - webhook_token vale como credencial do agente (resolveAgente, recortado ao
 *   próprio dispositivo nas rotas condo/*), api_user/api_password abrem o
 *   aparelho e token_entrega libera o QR de entregas: operador que não é
 *   síndico recebe o terminal sem esses campos. O síndico mantém token_entrega
 *   porque a tela de terminais usa o campo para o selo "Ligado" e para
 *   imprimir o QR.
 */
export function semSegredosDoDispositivo<T extends Record<string, any>>(d: T, user: JwtPayload): T {
  if (!d) return d;
  const { interfone_senha: senhaSip, ...base } = d;
  const comIndicador: Record<string, any> = { ...base, tem_interfone_senha: !!senhaSip };
  if (isSindicoEstrito(user)) return semPalavraDoGuarita(comIndicador as unknown as T);
  const { webhook_token: _t, api_password: _p, api_user: _u, token_entrega: _e, ...resto } = comIndicador;
  return semPalavraDoGuarita(resto as unknown as T);
}

/**
 * Módulo Guarita: a palavra de autorização (api_password) não sai em resposta
 * de rota do console NEM para o síndico — a tela só precisa saber se há uma
 * gravada (`tem_palavra`). Só o agente a recebe, decifrada, no poll.
 * Outros tipos de dispositivo: resposta inalterada.
 */
export function semPalavraDoGuarita<T extends Record<string, any>>(d: T): T {
  if (!d || d['tipo'] !== 'guarita') return d;
  const { api_password: palavra, ...resto } = d;
  return { ...resto, tem_palavra: !!palavra } as unknown as T;
}

@Controller('facial')
export class FacialController {
  constructor(
    private readonly service: FacialService,
    private readonly bridge: AgentBridgeService,
    private readonly agentVersion: AgentVersionService,
    private readonly descoberta: DescobertaService,
    @OptionalF7() private readonly tenant?: TenantAccessService,
  ) {}

  @Get('devices')
  list(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `dispositivos do condomínio ${idCondominio}`,
    );
    return this.service
      .listDevices(idCondominio)
      .then((ds) => ds.map((d) => semSegredosDoDispositivo(d, user)));
  }

  /**
   * Marcas do registro único (fabricantes.ts) com rótulo, porta/usuário padrão
   * e capacidades — para a tela montar o seletor de fabricante. A lista é a
   * mesma para todo condomínio; o `id_condominio` segue o padrão das demais
   * leituras (sessão vinculada ao condomínio).
   */
  @Get('fabricantes')
  fabricantes(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(idCondominio, user, `fabricantes de terminal do condomínio ${idCondominio}`);
    return listarFabricantes();
  }

  @Get('health')
  health(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `saúde do facial do condomínio ${idCondominio}`,
    );
    return this.service.getHealthSummary(idCondominio);
  }

  @Get('devices/:id')
  async get(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    return semSegredosDoDispositivo(device, user);
  }

  @SkipAudit()
  @Post('devices')
  create(@Body() body: CreateDeviceDto, @ReqUser() user: JwtPayload) {
    assertTenantStrict(body.id_condominio, user, `criação de dispositivo`);
    assertSindicoEstrito(user, 'criar terminal');
    return this.service.createDevice(body, user).then((d) => semSegredosDoDispositivo(d, user));
  }

  @SkipAudit()
  @Put('devices/:id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateDeviceDto,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'editar terminal');
    return this.service.updateDevice(id, body, user).then((d) => semSegredosDoDispositivo(d, user));
  }

  @SkipAudit()
  @Delete('devices/:id')
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'remover terminal');
    return this.service.removeDevice(id, user);
  }

  /** QR no facial: 'le' | 'nao_le' sobrescreve o padrão da família; null volta ao padrão. */
  @SkipAudit()
  @Patch('devices/:id/qr-no-facial')
  async definirQrNoFacial(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { qr_no_facial: 'le' | 'nao_le' | null },
    @ReqUser() user: JwtPayload,
  ) {
    // M5: a chave tem de vir explícita (null = voltar ao padrão). Corpo vazio/errado não vira "padrão".
    if (!body || typeof body !== 'object' || !Object.prototype.hasOwnProperty.call(body, 'qr_no_facial')) {
      throw new BadRequestException("Informe qr_no_facial: 'le', 'nao_le' ou null.");
    }
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'configurar o QR no facial');
    return this.service.definirQrNoFacial(id, body.qr_no_facial, user);
  }

  /** PIN/QR no facial do terminal: capacidade + conflitos (IDs mascarados). */
  @Get('devices/:id/credencial')
  async credencialDoTerminal(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'ver a credencial do terminal');
    return this.service.credencialDoTerminal(id);
  }

  /** Lê ('ler') ou ajusta ('ajustar') o modo de verificação do terminal, pelo Agente Local. */
  @SkipAudit()
  @Post('devices/:id/modo-verificacao')
  async modoVerificacao(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { acao: 'ler' | 'ajustar' },
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'ler ou ajustar o modo do terminal');
    return this.service.modoVerificacaoDoTerminal(id, body?.acao, user);
  }

  /**
   * Gira o webhook_token do dispositivo (invalida o anterior na hora).
   * Usar quando o token vazou (screenshot, log, ex-funcionário). Atenção:
   * o Agente Local configurado com o token antigo para de autenticar —
   * atualize o token no agente após a rotação.
   */
  @SkipAudit()
  @Post('devices/:id/rotate-token')
  async rotateToken(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    assertSindicoEstrito(user, 'girar o token do terminal');
    return this.service.rotateWebhookToken(id, user);
  }

  @Post('devices/:id/test')
  async test(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    // varredura 30/11: testar conexão dispara chamadas ao terminal com as credenciais dele; é gestão, do síndico.
    assertSindicoEstrito(user, 'testar a conexão do terminal');
    return this.service.testDevice(id);
  }

  /** Captura uma foto da câmera do terminal facial (para o cadastro). */
  @Post('devices/:id/snapshot')
  async snapshot(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    return this.service.captureSnapshot(id);
  }

  /** Captura de um facial do condomínio (escolhe um online automaticamente). */
  @Post('snapshot')
  snapshotCondominio(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `captura facial do condomínio ${idCondominio}`,
    );
    return this.service.captureSnapshotForCondominio(idCondominio);
  }

  @SkipAudit()
  @Post('devices/:id/trigger')
  async trigger(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(id);
    assertTenantStrict(device.id_condominio, user, `dispositivo #${id}`);
    // F7/I1: funcionário do app (inclusive a sessão de console aberta pelo QR) só aciona o relé com a flag de
    // portaria (cadastrar_visitante). Síndico e porteiro com login de portaria passam como antes.
    if (ehFuncionarioDoApp(user)) {
      if (!this.tenant) throw new ForbiddenExceptionF7('Acesso negado: não foi possível conferir a permissão do seu perfil.');
      await this.tenant.assertOperadorCom(device.id_condominio, 'cadastrar_visitante', user, 'acionar o relé');
    }
    return this.service.triggerDevice(id, user);
  }

  @Post('sync/all')
  syncAll(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('categorias') categorias?: string,
    @Query('deviceIds') deviceIds?: string,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `sync facial do condomínio ${idCondominio}`,
    );
    // varredura 30/11: ressincronizar todos os terminais reenvia a base inteira de rostos; é do síndico.
    assertSindicoEstrito(user, 'sincronizar todos os terminais');
    // categorias=morador,visitante  |  deviceIds=5,7  (CSV; ausente = todos)
    const cats = (categorias ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter((c): c is CategoriaPessoa =>
        ['morador', 'visitante', 'prestador', 'funcionario'].includes(c),
      );
    const ids = (deviceIds ?? '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n));
    return this.service.syncAllForCondominio(idCondominio, {
      onlyPending: false,
      categorias: cats.length ? cats : undefined,
      deviceIds: ids.length ? ids : undefined,
    });
  }

  @Post('sync/clean')
  unsyncAll(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('categorias') categorias?: string,
    @Query('deviceIds') deviceIds?: string,
    @Query('keepFaceId') keepFaceId?: string,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `limpeza facial do condomínio ${idCondominio}`,
    );
    assertSindicoEstrito(user, 'limpar rostos dos terminais');
    const cats = (categorias ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter((c): c is CategoriaPessoa =>
        ['morador', 'visitante', 'prestador', 'funcionario'].includes(c),
      );
    const ids = (deviceIds ?? '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n));
    const keep = keepFaceId !== 'false';
    return this.service.unsyncAllForCondominio(idCondominio, {
      categorias: cats.length ? cats : undefined,
      deviceIds: ids.length ? ids : undefined,
      keepFaceId: keep,
    });
  }

  @Get('sync/status')
  syncStatus(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `status facial do condomínio ${idCondominio}`,
    );
    return this.service.getSyncStatus(idCondominio);
  }

  @Get('sync/pessoas')
  syncPessoas(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `pessoas facial do condomínio ${idCondominio}`,
    );
    return this.service.listSyncPessoas(idCondominio);
  }

  // ----- Agente: chave e download de configuração personalizada -----

  @Get('agent/info')
  agentInfo(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `agente do condomínio ${idCondominio}`,
    );
    assertSindicoEstrito(user, 'ver a chave do agente');
    return this.service.getAgentInfo(idCondominio);
  }

  /**
   * Telemetria do Agente Local (tarefa 7): versão, SO, saúde por device e
   * fila offline pendente — a última foto que o agente mandou (POST
   * condo/:token/telemetria, ver AgentController), guardada em memória no
   * AgentBridgeService. `versao_disponivel` (tarefa 8) vem preenchida com a
   * versão publicada quando ela é mais nova que a que o agente reportou —
   * null quando já está atualizado, quando o agente nunca reportou (sem
   * versão para comparar) ou quando a consulta ao GitHub falha
   * (AgentVersionService trata isso como "não sei", nunca lança).
   *
   * Mesmo tenant check de agent/info, mas só para OPERADOR (síndico/porteiro):
   * agent/info não tinha essa checagem porque só devolve a chave do agente,
   * que o próprio operador usa para instalar — aqui é saúde operacional do
   * condomínio inteiro, sem razão para um morador ver.
   */
  @Get('agent/saude')
  async agentSaude(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `saúde do agente do condomínio ${idCondominio}`,
    );
    assertOperador(user, 'ver a saúde do agente local');
    const telemetria = await this.bridge.getTelemetria(idCondominio);
    const versaoAtual = telemetria?.versao || null;
    const ultima = await this.agentVersion.getLatest();
    const versaoDisponivel =
      versaoAtual && ultima.versao && compararVersoesAgente(ultima.versao, versaoAtual) > 0
        ? ultima.versao
        : null;
    return {
      recebido_em: telemetria?.recebido_em ?? null,
      versao: versaoAtual,
      so: telemetria?.so ?? null,
      iniciado_em: telemetria?.iniciado_em ?? null,
      dispositivos: telemetria?.dispositivos ?? [],
      eventos_pendentes: telemetria?.eventos_pendentes ?? null,
      versao_disponivel: versaoDisponivel,
      // Em que pé está a auto-atualização; null quando o agente (antigo) não informa.
      atualizacao: telemetria?.atualizacao ?? null,
    };
  }

  /**
   * "Atualizar agora": pede ao agente que confira a versão no próximo poll, em
   * vez de esperar o ciclo de 6 h. `suportado` = a versão que o agente reportou
   * entende o pedido (as anteriores ignoram o campo do poll).
   */
  @Post('agent/atualizar-agora')
  async atualizarAgenteAgora(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(idCondominio, user, `atualizar o agente do condomínio ${idCondominio}`);
    assertOperador(user, 'atualizar o agente local');
    await this.bridge.pedirVerificacaoDeAtualizacao(idCondominio);
    const versao = (await this.bridge.getTelemetria(idCondominio))?.versao || null;
    const devices = await this.service.getActiveDevices(idCondominio);
    return {
      ok: true,
      agente_online: devices.some((d) => this.bridge.isOnline(d.id)),
      suportado: !!versao && compararVersoesAgente(versao, VERSAO_AGENTE_COM_ATUALIZAR_AGORA) >= 0,
    };
  }

  /** Aparelhos achados na LAN pelo agente (etapa 3) + avisos de IP corrigido. Só operador. */
  @Get('descobertos')
  async descobertos(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(idCondominio, user, `aparelhos encontrados na rede do condomínio ${idCondominio}`);
    assertOperador(user, 'ver os aparelhos encontrados na rede');
    return await this.descoberta.listar(idCondominio);
  }

  /** Pede ao agente uma descoberta completa (multicast + varredura) no próximo poll. */
  @Post('descobertos/procurar')
  async procurarDescobertos(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertTenantStrict(idCondominio, user, `procurar aparelhos na rede do condomínio ${idCondominio}`);
    assertOperador(user, 'procurar aparelhos na rede');
    await this.descoberta.pedirProcura(idCondominio);
    return { ok: true };
  }

  @Get('agent/config')
  async agentConfig(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Req() req: Request,
    @Res() res: Response,
    @Query('format') format?: string,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `config do agente do condomínio ${idCondominio}`,
    );
    assertSindicoEstrito(user, 'baixar a configuração do agente');
    // Endereço fixo, nunca derivado dos cabeçalhos: pela portaria-web
    // (Amplify) eles chegam como http + www, e o agente instalado com
    // http://www... recebe 301 e não fala com a nuvem.
    const apiUrl = process.env.PUBLIC_API_URL || API_URL_PUBLICA_PADRAO;
    const fmt = format === 'bat' ? 'bat' : 'env';
    const file = await this.service.getAgentConfigFile(
      idCondominio,
      apiUrl,
      fmt,
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.content);
  }

  @Post('sync/morador/:id')
  async syncMorador(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    requireTenant(user, 'sincronização de morador');
    await this.service.assertMoradorSameTenant(id, user);
    return this.service.syncMorador(id);
  }

  @Post('sync/visitante/:id')
  async syncVisitante(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    requireTenant(user, 'sincronização de visitante');
    await this.service.assertVisitanteSameTenant(id, user);
    return this.service.syncVisitante(id);
  }

  /**
   * Sync interno (server-to-server) — usado pelo Express (dev) para enrolar o
   * facial ao liberar/revogar vaga, já que ele não tem o motor do facial nem
   * um JWT que este backend aceite. Autenticado por token compartilhado
   * (INTERNAL_SYNC_TOKEN) em vez de JWT. Sem tenant: o token É a autorização.
   */
  @Public()
  @Post('internal/sync/visitante/:id')
  async internalSyncVisitante(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-internal-token') token: string | undefined,
  ) {
    assertTokenInterno(token);
    return this.service.syncVisitante(id);
  }

  /**
   * Sync interno de reserva de área social (server-to-server) — usado pelo
   * Express (dev) ao aprovar/recusar reserva. Autenticado por INTERNAL_SYNC_TOKEN.
   */
  @Public()
  @Post('internal/sync/reserva/:id')
  async internalSyncReserva(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-internal-token') token: string | undefined,
  ) {
    assertTokenInterno(token);
    return this.service.syncReservaArea(id);
  }

  /** Reconcilia o gating de uma área (remove não-reservados / re-enrola). Token interno. */
  @Public()
  @Post('internal/reconcile-area/:id')
  async internalReconcileArea(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-internal-token') token: string | undefined,
  ) {
    assertTokenInterno(token);
    await this.service.reconcileAreaGating(id);
    return { ok: true };
  }

  /** Re-sync em massa dos rostos do condomínio (ops/restauração). Token interno. */
  @Public()
  @Post('internal/resync-condominio/:id')
  async internalResyncCondominio(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-internal-token') token: string | undefined,
  ) {
    assertTokenInterno(token);
    return this.service.syncAllForCondominio(id);
  }

  @Get('acessos')
  acessos(
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @Query('limit') limitStr?: string,
    @ReqUser() user?: JwtPayload,
  ) {
    assertTenantStrict(
      idCondominio,
      user,
      `acessos do condomínio ${idCondominio}`,
    );
    const limit = limitStr ? Number(limitStr) : 50;
    return this.service.listAcessos(idCondominio, limit);
  }

  @Get('acessos/visitante/:id')
  async acessosVisitante(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
    @Query('limit') limitStr?: string,
  ) {
    await this.service.assertVisitanteSameTenant(id, user);
    const limit = limitStr ? Number(limitStr) : 30;
    return this.service.listAcessosPessoa('visitante', id, limit);
  }

  @Get('acessos/morador/:id')
  async acessosMorador(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
    @Query('limit') limitStr?: string,
  ) {
    await this.service.assertMoradorSameTenant(id, user);
    const limit = limitStr ? Number(limitStr) : 30;
    return this.service.listAcessosPessoa('morador', id, limit);
  }

  // ----- Enrollment guiado (captura de UID/QR via leitor) -----

  @Post('enroll/start')
  async startEnroll(
    @Body() body: { id_device: number },
    @ReqUser() user: JwtPayload,
  ) {
    const device = await this.service.getDevice(body.id_device);
    assertTenantStrict(
      device.id_condominio,
      user,
      `dispositivo #${body.id_device}`,
    );
    return this.service.startEnrollCapture(body.id_device);
  }

  @Get('enroll/:sessionId')
  pollEnroll(
    @Param('sessionId') sessionId: string,
    @ReqUser() user: JwtPayload,
  ) {
    requireTenant(user, 'captura de enrollment');
    return this.service.pollEnrollCapture(sessionId, user);
  }

  @Delete('enroll/:sessionId')
  cancelEnroll(
    @Param('sessionId') sessionId: string,
    @ReqUser() user: JwtPayload,
  ) {
    requireTenant(user, 'captura de enrollment');
    return this.service.cancelEnrollCapture(sessionId, user);
  }
}

@Controller('facial/webhook')
export class FacialWebhookController {
  constructor(private readonly service: FacialService) {}

  @Public()
  @Post(':token')
  receive(@TokenAgente() token: string, @Body() payload: WebhookEventDto) {
    return this.service.processWebhook(token, payload);
  }
}

/**
 * Endpoints públicos para o simulador de terminal facial (browser).
 * Autenticação via webhook_token do device.
 */
@Controller('facial/simulator')
export class FacialSimulatorController {
  constructor(private readonly service: FacialService) {}

  @Public()
  @Get(':token/persons')
  async listPersons(@TokenAgente() token: string) {
    const device = await this.service.findDeviceByToken(token);
    return this.service.listPersonsForDevice(device.id);
  }
}

/**
 * Mock de "botoeira/catraca genérica" para testes sem hardware.
 *
 * Fluxo: quando um Facial_Device tem IP "sim" (ou "simulador"), o
 * triggerRelay redireciona internamente para POST /sim/relay/:deviceId/trigger
 * — esse controller recebe e armazena em memória.
 *
 * O HTML do simulador faz polling em GET /sim/relay/:deviceId/events e exibe
 * uma animação de "porta abrindo" cada vez que chega um novo evento.
 *
 * Permite testar a ponte RFID/QR → botoeira ponta-a-ponta sem hardware.
 */
@Controller('facial/sim/relay')
export class MockRelayController {
  constructor(private readonly mock: MockRelayService) {}

  @Public()
  @Post(':slug/trigger')
  triggerBySlug(@Param('slug') slug: string, @Body() body: any) {
    const ev = this.mock.record(slug, body ?? {});
    return { ok: true, eventId: ev.id, receivedAt: ev.receivedAt };
  }

  @Public()
  @Get(':slug/events')
  list(@Param('slug') slug: string, @Query('since') sinceStr?: string) {
    const since = sinceStr ? Number(sinceStr) : undefined;
    return { events: this.mock.list(slug, since) };
  }

  @Public()
  @Get(':slug/clear')
  clear(@Param('slug') slug: string) {
    this.mock.clear(slug);
    return { ok: true };
  }
}
