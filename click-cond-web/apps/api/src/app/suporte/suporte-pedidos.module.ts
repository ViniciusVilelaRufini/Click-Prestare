import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SuportePedidosService } from './suporte-pedidos.service';

/** Só depende do Prisma; importado pelo FacialModule e pelo SuporteModule sem ciclo. */
@Module({
  imports: [PrismaModule],
  providers: [SuportePedidosService],
  exports: [SuportePedidosService],
})
export class SuportePedidosModule {}
