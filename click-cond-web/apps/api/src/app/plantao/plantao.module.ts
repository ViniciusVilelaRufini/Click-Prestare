import { Module } from '@nestjs/common';
import { ResponsaveisService } from './responsaveis.service';

// PrismaService vem do módulo global.
@Module({
  providers: [ResponsaveisService],
  exports: [ResponsaveisService],
})
export class PlantaoModule {}
