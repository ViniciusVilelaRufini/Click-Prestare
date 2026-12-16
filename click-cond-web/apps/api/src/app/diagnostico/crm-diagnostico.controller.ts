import { BadRequestException, Controller, Get, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { CrmAdminGuard } from '../crm/crm-admin.guard';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { PlacarService, normalizarDias } from './placar.service';

/** Placar da IA de diagnóstico no CRM (Entrega 5): só leitura, só a Prestare (CrmAdminGuard). */
@UseGuards(CrmAdminGuard)
@Controller('crm/diagnostico')
export class CrmDiagnosticoController {
  constructor(private readonly placarService: PlacarService) {}

  /** ?dias=7|30|90 (o resto vira 30) e ?id_condominio= opcional (inteiro positivo; senão 400). */
  @Get('placar')
  @SkipAudit()
  async placar(@Query('dias') dias?: string, @Query('id_condominio') idCondominio?: string) {
    let id: number | undefined;
    if (idCondominio !== undefined && idCondominio !== '') {
      if (!/^\d+$/.test(idCondominio) || Number(idCondominio) <= 0) throw new BadRequestException('id_condominio inválido.');
      id = Number(idCondominio);
    }
    return this.placarService.calcular(normalizarDias(dias), id);
  }

  /** Execuções do diagnóstico ligadas ao chamado (modal do chamado no CRM). */
  @Get('ocorrencias/:id')
  @SkipAudit()
  async ocorrencia(@Param('id', ParseIntPipe) id: number) {
    return this.placarService.daOcorrencia(id);
  }
}
