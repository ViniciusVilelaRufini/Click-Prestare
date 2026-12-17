import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import {
  BUSCA_MAX, BUSCA_MIN, ConsultaSaude, LIMITE_MAX, LIMITE_PADRAO, MAPA_ITEM, PainelSaude, RespostaResolver, ResumoGrupoSaude, SaudeService,
  TIPOS_ITEM_SAUDE, TipoItemSaude,
} from './saude.service';
import { QuemAge, TipoAlvo } from './diagnostico.tipos';

/** Porteiro do console ou síndico deste condomínio (a regra do "Pedir ajuda"); morador, CRM e outro condomínio → 403. */
export function assertPortariaOuSindico(idCondominio: number, user: JwtPayload): void {
  assertTenantStrict(idCondominio, user, 'saude');
  if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
    throw new ForbiddenException('Acesso negado: a Saúde do condomínio é só para a portaria e o síndico.');
  }
}

/**
 * Quem clicou, com o mesmo id que o "Pedir ajuda" usa para o abridor (porteiro = id do funcionário da portaria;
 * síndico = id do usuário): a execução do Resolver só é anexada à conversa de quem a criou.
 */
export function quemDoPainel(idCondominio: number, user: JwtPayload): QuemAge {
  assertPortariaOuSindico(idCondominio, user);
  const u: any = user;
  const nome = (padrao: string) => String(u?.nome || u?.user?.nome || u?.user?.name || padrao).slice(0, 120);
  const idPorteiro = idFuncionarioPortariaDoToken(user);
  if (idPorteiro) return { tipo: 'porteiro', id: idPorteiro, nome: nome('Portaria') };
  const id = idUsuarioDoToken(user);
  if (!id) throw new ForbiddenException('Acesso negado: a Saúde do condomínio é só para a portaria e o síndico.');
  return { tipo: 'sindico', id, nome: nome('Síndico') };
}

/** Inteiro da query limitado à faixa; o que não é número vira o padrão. */
function inteiroNaFaixa(bruto: unknown, padrao: number, min: number, max: number): number {
  const n = typeof bruto === 'string' && bruto.trim() ? Number(bruto) : NaN;
  if (!Number.isFinite(n)) return padrao;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/**
 * Query opcional do GET do painel. `null` = sem `tipo` nem `busca` (de 2 letras ou mais): a resposta de sempre.
 * `tipo` desconhecido ou parâmetro repetido → 400; `limite` (1–100, padrão 50) e `desde` (≥ 0) são limitados à faixa.
 */
export function lerConsultaSaude(q: Record<string, unknown> | undefined): ConsultaSaude | null {
  const tipoBruto = q?.['tipo'];
  const buscaBruta = q?.['busca'];
  if (tipoBruto !== undefined && typeof tipoBruto !== 'string') throw new BadRequestException('tipo inválido.');
  if (buscaBruta !== undefined && typeof buscaBruta !== 'string') throw new BadRequestException('busca inválida.');
  const tipo = tipoBruto ? tipoBruto : undefined;
  if (tipo !== undefined && !TIPOS_ITEM_SAUDE.has(tipo)) throw new BadRequestException('tipo inválido.');
  const busca = (buscaBruta ?? '').trim().slice(0, BUSCA_MAX);
  const comBusca = busca.length >= BUSCA_MIN;
  if (!tipo && !comBusca) return null;
  return {
    tipo: tipo as TipoItemSaude | undefined,
    busca: comBusca ? busca : undefined,
    limite: inteiroNaFaixa(q?.['limite'], LIMITE_PADRAO, 1, LIMITE_MAX),
    desde: inteiroNaFaixa(q?.['desde'], 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

const TIPOS_ALVO: ReadonlySet<string> = new Set<TipoAlvo>([
  'morador', 'visitante', 'pessoa', 'prestador', 'aparelho', 'portaria', 'encomenda', 'delivery', 'porteiro', 'unidade', 'funcionario',
]);

/** Painel "Saúde do condomínio" (R4): leitura ao vivo, frequente (o console atualiza a cada 60 s). */
@Controller('condominios/:idCondominio/saude')
export class SaudeController {
  constructor(private readonly saude: SaudeService) {}

  @Get()
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async painel(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query() query?: Record<string, unknown>,
  ): Promise<PainelSaude> {
    assertPortariaOuSindico(idCondominio, user);
    // Sem query a resposta é a de sempre (há consoles abertos com a versão antiga).
    const consulta = lerConsultaSaude(query);
    return consulta ? this.saude.consultar(idCondominio, consulta) : this.saude.levantar(idCondominio);
  }

  @Get('resumo')
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async resumo(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload): Promise<ResumoGrupoSaude[]> {
    assertPortariaOuSindico(idCondominio, user);
    return this.saude.resumo(idCondominio);
  }

  @Get('varredura')
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async lerVarredura(
    @Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload,
  ): Promise<{ ligada: boolean; ultimaVarreduraEm: string | null }> {
    assertPortariaOuSindico(idCondominio, user);
    return this.saude.lerVarredura(idCondominio);
  }

  /** R16: só o síndico liga ou desliga (o porteiro leva 403). A auditoria CONFIG sai do serviço. */
  @Patch('varredura')
  @SkipAudit()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  async definirVarredura(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { ligada?: unknown },
    @ReqUser() user: JwtPayload,
  ): Promise<{ ligada: boolean }> {
    assertTenantStrict(idCondominio, user, 'saude');
    if (!isSindicoEstrito(user)) throw new ForbiddenException('Só o síndico liga ou desliga a conferência noturna das fotos.');
    if (typeof body?.ligada !== 'boolean') throw new BadRequestException('ligada deve ser verdadeiro ou falso.');
    const id = Number(user.user?.id ?? user.sub);
    const nome = String(user.nome ?? (user.user as any)?.name ?? 'Síndico');
    return this.saude.definirVarredura(idCondominio, body.ligada, { id, nome });
  }

  /**
   * Botão Resolver (R6). O corpo é só a chave do item; o serviço relê o item e decide (correção `sozinha` do mapa →
   * aplicada; o resto → chat). @SkipAudit: a correção aplicada já é auditada pelo motor (SUPORTE_IA) com quem clicou.
   */
  @Post('resolver')
  @HttpCode(200)
  @SkipAudit()
  @Throttle({ medium: { limit: 20, ttl: 60_000 } })
  async resolver(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { tipo?: unknown; alvo_tipo?: unknown; alvo_id?: unknown },
    @ReqUser() user: JwtPayload,
  ): Promise<RespostaResolver> {
    const quem = quemDoPainel(idCondominio, user);
    const tipo = body?.tipo;
    if (typeof tipo !== 'string' || !Object.prototype.hasOwnProperty.call(MAPA_ITEM, tipo)) throw new BadRequestException('tipo inválido.');
    const alvoTipo = body?.alvo_tipo;
    if (typeof alvoTipo !== 'string' || !TIPOS_ALVO.has(alvoTipo)) throw new BadRequestException('alvo_tipo inválido.');
    const bruto = body?.alvo_id;
    let alvoId: number | null;
    if (bruto === null || bruto === undefined) alvoId = null;
    else if (typeof bruto === 'number' && Number.isInteger(bruto) && bruto >= 0) alvoId = bruto;
    else throw new BadRequestException('alvo_id inválido.');
    return this.saude.resolver(idCondominio, { tipo: tipo as TipoItemSaude, alvo: { tipo: alvoTipo as TipoAlvo, id: alvoId } }, quem);
  }
}
