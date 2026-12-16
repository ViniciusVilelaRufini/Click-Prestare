import { Module } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';

/** Motor das fichas de diagnóstico. PrismaModule e AuditoriaModule são globais. */
@Module({
  providers: [DiagnosticoService],
  exports: [DiagnosticoService],
})
export class DiagnosticoModule {}
