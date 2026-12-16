import { Module } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeService } from './foto-qualidade.service';
import { BuscaAlvoService } from './busca-alvo.service';

/** Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule e StorageModule são globais. */
@Module({
  providers: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService],
  exports: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService],
})
export class DiagnosticoModule {}
