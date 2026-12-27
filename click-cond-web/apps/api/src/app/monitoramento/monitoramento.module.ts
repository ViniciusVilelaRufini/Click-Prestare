import { Module } from '@nestjs/common';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { AvisosController } from './avisos/avisos.controller';
import { AvisosNucleoModule } from './avisos/avisos-nucleo.module';
import { IdentificarController } from './identificar.controller';
import { IdentificarService } from './identificar.service';
import { Molde3dController } from './molde3d/molde3d.controller';
import { Molde3dService } from './molde3d/molde3d.service';

/** Monitoramento do console: quem está em frente às câmeras, as câmeras cadastradas, os avisos e o 3D. PrismaModule é global. */
@Module({
  imports: [DiagnosticoModule, AvisosNucleoModule],
  controllers: [IdentificarController, AvisosController, Molde3dController],
  providers: [IdentificarService, Molde3dService],
  exports: [Molde3dService],
})
export class MonitoramentoModule {}
