import { Module } from '@nestjs/common';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { VigiaVozService } from './vigia-voz.service';

// PrismaService, Notifications e Mail vêm dos módulos globais.
@Module({
  providers: [ResponsaveisService, AlertaPlantaoService, VigiaVozService],
  exports: [ResponsaveisService, AlertaPlantaoService, VigiaVozService],
})
export class PlantaoModule {}
