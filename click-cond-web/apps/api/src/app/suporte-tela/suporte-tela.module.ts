import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SuporteConversasModule } from '../suporte-conversas/suporte-conversas.module';
import { PRESENCA_CONSOLES, PRESENCA_VAZIA, SuporteTelaService } from './suporte-tela.service';
import { SuporteTelaController } from './suporte-tela.controller';

/**
 * Sessões de tela do suporte remoto (console web). Não importa o RealtimeModule: as transições saem por
 * `SuporteTelaService.transicoes$` e a presença dos consoles entra por `definirPresenca` (o gateway chama).
 * AuditoriaModule é @Global.
 */
@Module({
  imports: [PrismaModule, SuporteConversasModule],
  controllers: [SuporteTelaController],
  providers: [SuporteTelaService, { provide: PRESENCA_CONSOLES, useValue: PRESENCA_VAZIA }],
  exports: [SuporteTelaService],
})
export class SuporteTelaModule {}
