import { Module } from '@nestjs/common';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { VigiaVozService } from './vigia-voz.service';
import { PlantaoAppController } from './plantao-app.controller';
import { ALARMES_DO_PLANTAO } from './alarme-plantao.tipos';
import { AlarmePlantaoService } from './alarme-plantao.service';

// PrismaService, Notifications e Mail vêm dos módulos globais. AlarmePlantaoService: o laço da
// cascata (TICK_MS) começa no onModuleInit dele. As rotas do app e do console falam com ele pelo token
// ALARMES_DO_PLANTAO (mesma instância).
@Module({
  controllers: [PlantaoAppController],
  providers: [
    ResponsaveisService,
    AlarmePlantaoService,
    AlertaPlantaoService,
    VigiaVozService,
    { provide: ALARMES_DO_PLANTAO, useExisting: AlarmePlantaoService },
  ],
  exports: [ResponsaveisService, AlarmePlantaoService, AlertaPlantaoService, VigiaVozService, ALARMES_DO_PLANTAO],
})
export class PlantaoModule {}
