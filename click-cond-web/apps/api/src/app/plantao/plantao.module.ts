import { Module } from '@nestjs/common';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { VigiaVozService } from './vigia-voz.service';
import { AlarmePlantaoService } from './alarme-plantao.service';

// PrismaService, Notifications e Mail vêm dos módulos globais. AlarmePlantaoService: o laço da
// cascata (TICK_MS) começa no onModuleInit dele.
@Module({
  providers: [ResponsaveisService, AlarmePlantaoService, AlertaPlantaoService, VigiaVozService],
  exports: [ResponsaveisService, AlarmePlantaoService, AlertaPlantaoService, VigiaVozService],
})
export class PlantaoModule {}
