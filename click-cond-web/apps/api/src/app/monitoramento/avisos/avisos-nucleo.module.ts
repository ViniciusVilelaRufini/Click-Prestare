import { Module } from '@nestjs/common';
import { OcorrenciasModule } from '../../ocorrencias/ocorrencias.module';
import { AvisosService } from './avisos.service';
import { CamerasService } from './cameras.service';

/** Câmeras e avisos do Monitoramento, usados pelo console e pelas rotas do agente (FacialModule). */
@Module({ imports: [OcorrenciasModule], providers: [CamerasService, AvisosService], exports: [CamerasService, AvisosService] })
export class AvisosNucleoModule {}
