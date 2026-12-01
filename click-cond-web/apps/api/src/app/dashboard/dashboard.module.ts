import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { FacialModule } from '../facial/facial.module';

@Module({
  // AgentBridgeService: estado dos aparelhos do cartão "Dispositivos".
  imports: [FacialModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
