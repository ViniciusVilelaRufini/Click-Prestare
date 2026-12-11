import { Controller, ForbiddenException, Get, Optional, Param, ParseIntPipe } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertOperador, isSindicoEstrito } from '../auth/tenant.util';
import { TenantAccessService, ehFuncionarioDoApp } from '../auth/tenant-access.service';

/**
 * Painel da PORTARIA-WEB: visitantes recentes (nome, documento, fotos),
 * ocorrências, acessos do facial e log de auditoria. O TenantGuard só confere
 * o vínculo com o condomínio — morador tem vínculo —, por isso o papel é
 * conferido aqui. O app usa /dashboard/summary e /dashboard/meus-eventos.
 */
@Controller('condominios/:idCondominio/dashboard')
export class DashboardController {
  constructor(
    private readonly service: DashboardService,
    // Global (TenantAccessModule); opcional só pelos specs. Sem ele, funcionário do app é recusado.
    @Optional() private readonly tenant?: TenantAccessService,
  ) {}

  @Get()
  async get(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'abrir o painel da portaria');
    const recorte = await this.recorteOcorrencias(idCondominio, user);
    const resumo = await this.service.summary(idCondominio, {
      // A foto do documento (RG) dos visitantes só vai para o síndico.
      incluirFotoDocumento: isSindicoEstrito(user),
      ...(recorte != null ? { ocorrenciasSoPublicasOuDe: recorte } : {}),
    });
    return (await this.semDadosDeVisitante(idCondominio, user)) ? semFotoNemDocumento(resumo) : resumo;
  }

  /**
   * Painel expandido "Movimento de hoje": todas as entradas e saídas de hoje (linha do tempo, por hora,
   * tipo e método), ontem, média de 7 dias e as unidades que mais receberam gente. Mesmo papel do painel.
   */
  @Get('movimento-hoje')
  async movimentoHoje(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'abrir o painel da portaria');
    const mov = await this.service.movimentoHoje(idCondominio);
    // M4: sem a flag, o funcionário do app vê o movimento sem as fotos do rosto.
    return (await this.semDadosDeVisitante(idCondominio, user)) ? { ...mov, fotos: {} } : mov;
  }

  /**
   * Cartão e painel "Dispositivos" (01/12): faciais, antenas e interfone do condomínio, com o estado
   * online/offline que a tela de Terminais já usa. Mesmo papel do painel.
   */
  @Get('dispositivos')
  dispositivos(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'abrir o painel da portaria');
    return this.service.dispositivos(idCondominio);
  }

  /**
   * M4 (11/12): funcionário do app sem a flag `cadastrar_visitante` via no painel o rosto (e o documento) dos
   * visitantes — o chat-ia já negava o mesmo dado a esse perfil. Ele segue vendo o painel, sem esses campos.
   */
  private async semDadosDeVisitante(idCondominio: number, user: JwtPayload): Promise<boolean> {
    if (!ehFuncionarioDoApp(user)) return false;
    if (!this.tenant) return true;
    return !(await this.tenant.podeOperadorCom(idCondominio, 'cadastrar_visitante', user));
  }

  private async recorteOcorrencias(idCondominio: number, user: JwtPayload): Promise<number | null> {
    if (!ehFuncionarioDoApp(user)) return null;
    if (!this.tenant) throw new ForbiddenException('Acesso negado.');
    return this.tenant.recorteOcorrenciasPrivadas(idCondominio, user);
  }
}

/** M4: tira foto do rosto, foto do documento e documento dos eventos do painel. */
function semFotoNemDocumento<T>(resumo: T): T {
  const r: any = resumo;
  if (!r || !Array.isArray(r.ultimosEventos)) return resumo;
  return {
    ...r,
    ultimosEventos: r.ultimosEventos.map((e: any) => {
      if (!e?.detalhes) return e;
      const { fotoPessoa: _f, fotoDocumento: _d, documento: _doc, ...resto } = e.detalhes;
      return { ...e, detalhes: resto };
    }),
  };
}
