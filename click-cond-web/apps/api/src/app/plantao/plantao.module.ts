import { Module } from '@nestjs/common';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { VigiaVozService } from './vigia-voz.service';
import { PlantaoAppController } from './plantao-app.controller';
import { ALARMES_DO_PLANTAO } from './alarme-plantao.tipos';
import type { AlarmesDoPlantao } from './alarme-plantao.tipos';

// PROVISÓRIO (frente B): o núcleo (AlarmePlantaoService, frente A) ainda não está neste branch. Na junção,
// trocar por `{ provide: ALARMES_DO_PLANTAO, useExisting: AlarmePlantaoService }`.
const naoImplementado = async (): Promise<never> => {
  throw new Error('AlarmePlantaoService não implementado (provisório da frente B)');
};
const alarmesProvisorios: AlarmesDoPlantao = {
  detalhe: naoImplementado,
  ciente: naoImplementado,
  naoPosso: naoImplementado,
  abertosDoUsuario: naoImplementado,
  teste: naoImplementado,
  meuPlantao: naoImplementado,
  doDia: naoImplementado,
};

// PrismaService, Notifications e Mail vêm dos módulos globais.
@Module({
  controllers: [PlantaoAppController],
  providers: [
    ResponsaveisService,
    AlertaPlantaoService,
    VigiaVozService,
    { provide: ALARMES_DO_PLANTAO, useValue: alarmesProvisorios },
  ],
  exports: [ResponsaveisService, AlertaPlantaoService, VigiaVozService, ALARMES_DO_PLANTAO],
})
export class PlantaoModule {}
