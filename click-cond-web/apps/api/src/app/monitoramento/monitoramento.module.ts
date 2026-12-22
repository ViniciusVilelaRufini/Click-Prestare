import { Module } from '@nestjs/common';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { AvisosController } from './avisos/avisos.controller';
import { AvisosNucleoModule } from './avisos/avisos-nucleo.module';
import { IdentificarController } from './identificar.controller';
import { IdentificarService } from './identificar.service';

/** Monitoramento do console: quem está em frente às câmeras, as câmeras cadastradas e os avisos. PrismaModule é global. */
@Module({ imports: [DiagnosticoModule, AvisosNucleoModule], controllers: [IdentificarController, AvisosController], providers: [IdentificarService] })
export class MonitoramentoModule {}
