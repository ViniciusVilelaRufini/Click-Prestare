import { Module } from '@nestjs/common';
import { FacialModule } from '../facial/facial.module';
import { ChatIaModule } from '../chat-ia/chat-ia.module';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneAppController } from './interfone-app.controller';
import { InterfoneConfigService } from './interfone-config.service';
import { InterfoneSindicoController } from './interfone-sindico.controller';
import { InterfoneFotoService } from './interfone-foto.service';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import { InterfoneInternoController } from './interfone-interno.controller';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfonePortariaController } from './interfone-portaria.controller';
import { InterfonePushService } from './interfone-push.service';
import { InterfoneService } from './interfone.service';
import { VozControleClient } from './voz-controle.client';

// Prisma, Notifications, Storage, Auditoria e Realtime são módulos globais.
// FacialModule: abrir o portão da chamada (FacialService.abrirDispositivoInterno) e a
// foto do visitante (AgentBridgeService, comando snapshot). ChatIaModule: a portaria virtual
// responde dúvidas pelos documentos (ChatIaService.responderPortaria). Mail é global.
@Module({
  imports: [FacialModule, ChatIaModule],
  controllers: [InterfoneInternoController, InterfoneAppController, InterfonePortariaController, InterfoneSindicoController],
  providers: [
    InterfoneService,
    InterfoneAcoesService,
    InterfoneConfigService,
    InterfonePushService,
    InterfoneFotoService,
    InterfonePedidosService,
    VozControleClient,
    InterfoneIaAlertaService,
  ],
  // InterfoneConfigService: o CRM liga o módulo (crm/crm-interfone.controller.ts).
  // InterfonePedidosService: a central pede a autorização ao morador (central/central.service.ts).
  exports: [InterfoneService, InterfoneAcoesService, InterfoneConfigService, InterfonePushService, InterfonePedidosService, VozControleClient],
})
export class InterfoneModule {}
