import { Module } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeService } from './foto-qualidade.service';

/** Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule e StorageModule são globais. */
@Module({
  providers: [DiagnosticoService, FotoQualidadeService],
  exports: [DiagnosticoService, FotoQualidadeService],
})
export class DiagnosticoModule {}
