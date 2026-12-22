import { Module } from '@nestjs/common';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { IdentificarController } from './identificar.controller';
import { IdentificarService } from './identificar.service';

/** Monitoramento do console: quem está em frente às câmeras. PrismaModule é global. */
@Module({ imports: [DiagnosticoModule], controllers: [IdentificarController], providers: [IdentificarService] })
export class MonitoramentoModule {}
