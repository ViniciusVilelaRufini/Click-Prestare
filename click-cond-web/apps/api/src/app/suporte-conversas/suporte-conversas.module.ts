import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { SuporteConversasService } from './suporte-conversas.service';
import { SuporteConversasController } from './suporte-conversas.controller';

/** Chat "Pedir ajuda" (console ↔ Prestare). Depende do Prisma (e do RealtimeModule/AuditoriaModule globais). */
@Module({
  imports: [PrismaModule, DiagnosticoModule],
  controllers: [SuporteConversasController],
  providers: [SuporteConversasService],
  exports: [SuporteConversasService],
})
export class SuporteConversasModule {}
