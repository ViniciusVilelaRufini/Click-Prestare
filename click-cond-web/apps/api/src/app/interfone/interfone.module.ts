import { Module } from '@nestjs/common';
import { FacialModule } from '../facial/facial.module';
import { VisitantesModule } from '../visitantes/visitantes.module';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneAppController } from './interfone-app.controller';
import { InterfoneConfigService } from './interfone-config.service';
import { InterfoneSindicoController } from './interfone-sindico.controller';
import { InterfoneFotoService } from './interfone-foto.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneIaService } from './interfone-ia.service';
import { InterfoneIaInternoController } from './interfone-ia-interno.controller';
import { InterfoneInternoController } from './interfone-interno.controller';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfonePortariaController } from './interfone-portaria.controller';
import { InterfonePushService } from './interfone-push.service';
import { InterfoneService } from './interfone.service';
import { VozControleClient } from './voz-controle.client';

// Prisma, Notifications, Storage, Auditoria e Realtime são módulos globais.
// FacialModule: abrir o portão da chamada (FacialService.abrirDispositivoInterno) e a
// foto do visitante (AgentBridgeService, comando snapshot).
// VisitantesModule: a portaria virtual cadastra o visitante quando o morador autoriza
// (InterfoneCadastroService → VisitantesService.create, o mesmo do app: PIN, auditoria, rosto).
@Module({
  imports: [FacialModule, VisitantesModule],
  controllers: [
    InterfoneInternoController,
    InterfoneIaInternoController,
    InterfoneAppController,
    InterfonePortariaController,
    InterfoneSindicoController,
  ],
  providers: [
    InterfoneService,
    InterfoneAcoesService,
    InterfoneConfigService,
    InterfonePushService,
    InterfoneFotoService,
    InterfonePedidosService,
    InterfoneCadastroService,
    InterfoneIaService,
    VozControleClient,
  ],
  // InterfoneConfigService: o CRM liga o módulo (crm/crm-interfone.controller.ts).
  // InterfonePedidosService: a central pede a autorização ao morador (central/central.service.ts).
  exports: [InterfoneService, InterfoneAcoesService, InterfoneConfigService, InterfonePushService, InterfonePedidosService, VozControleClient],
})
export class InterfoneModule {}
