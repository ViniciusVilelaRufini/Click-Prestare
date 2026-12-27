import { Module } from '@nestjs/common';
import { PlacasController } from './placas.controller';
import { PlacasService } from './placas.service';

/** Painel de carros da câmera LPR. O FacialModule importa para avisar cada leitura. */
@Module({ controllers: [PlacasController], providers: [PlacasService], exports: [PlacasService] })
export class PlacasModule {}
