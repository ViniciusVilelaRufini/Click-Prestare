import { Module } from '@nestjs/common';
import { FacialModule } from '../facial/facial.module';
import { SuportePedidosModule } from './suporte-pedidos.module';
import { SuporteService } from './suporte.service';

/**
 * Regras e executores do suporte remoto. Não importa o CrmModule (a lista de aparelhos sai direto de
 * facial_Devices) e o FacialModule não importa este: sem ciclo. PrismaModule e AuditoriaModule são globais.
 */
@Module({
  imports: [FacialModule, SuportePedidosModule],
  providers: [SuporteService],
  exports: [SuporteService],
})
export class SuporteModule {}
