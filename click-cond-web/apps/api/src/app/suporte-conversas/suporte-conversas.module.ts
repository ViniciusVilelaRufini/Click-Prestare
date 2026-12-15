import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SuporteConversasService } from './suporte-conversas.service';

/** Chat "Pedir ajuda" (console ↔ Prestare). Só depende do Prisma. */
@Module({
  imports: [PrismaModule],
  providers: [SuporteConversasService],
  exports: [SuporteConversasService],
})
export class SuporteConversasModule {}
