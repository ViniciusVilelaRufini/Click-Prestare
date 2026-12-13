import { Module } from '@nestjs/common';
import { FacialModule } from '../facial/facial.module';
import { VisitasModule } from '../visitas/visitas.module';
import { ChatIaModule } from '../chat-ia/chat-ia.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneAppController } from './interfone-app.controller';
import { InterfoneConfigService } from './interfone-config.service';
import { InterfoneSindicoController } from './interfone-sindico.controller';
import { InterfoneFotoService } from './interfone-foto.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneIaService } from './interfone-ia.service';
import { InterfoneIaInternoController } from './interfone-ia-interno.controller';
import { InterfoneEscutaInternoController } from './interfone-escuta-interno.controller';
import { InterfoneEscutaService } from './interfone-escuta.service';
import { InterfoneVersaoAtendeuService } from './interfone-versao-atendeu.service';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import { InterfoneInternoController } from './interfone-interno.controller';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfonePortariaController } from './interfone-portaria.controller';
import { InterfonePushService } from './interfone-push.service';
import { InterfoneService } from './interfone.service';
import { PlantaoModule } from '../plantao/plantao.module';
import { CardAoVivoModule } from '../card-ao-vivo/card-ao-vivo.module';
import { QualidadeIaService } from './qualidade-ia.service';
import { VozControleClient } from './voz-controle.client';

// Prisma, Notifications, Storage, Auditoria e Realtime são módulos globais.
// FacialModule: abrir o portão da chamada (FacialService.abrirDispositivoInterno) e a
// foto do visitante (AgentBridgeService, comando snapshot).
// VisitasModule: a portaria virtual cadastra o visitante quando o morador autoriza
// (InterfoneCadastroService → VisitasService.criarVisita; o rosto pelo FacialService.syncPessoa).
// ChatIaModule: a portaria virtual responde dúvidas pelos documentos (ChatIaService.responderPortaria).
// Mail é global (alerta ao síndico por e-mail, InterfoneIaAlertaService).
// DeliveryModule: a entrega liberada na chamada vai para a tela Delivery (DeliveryService,
// bancada 01/12). O DeliveryModule não importa este módulo: sem ciclo.
// EncomendasModule: o pacote liberado na chamada vai para Encomendas (dono, 01/12). Também sem ciclo.
@Module({
  imports: [FacialModule, VisitasModule, ChatIaModule, DeliveryModule, EncomendasModule, PlantaoModule, CardAoVivoModule],
  controllers: [
    InterfoneInternoController,
    InterfoneIaInternoController,
    InterfoneEscutaInternoController,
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
    InterfoneIaAlertaService,
    InterfoneEscutaService,
    InterfoneVersaoAtendeuService,
    QualidadeIaService,
  ],
  // InterfoneConfigService: o CRM liga o módulo (crm/crm-interfone.controller.ts).
  // InterfonePedidosService: a central pede a autorização ao morador (central/central.service.ts).
  // QualidadeIaService: painel de qualidade da IA no CRM (crm/crm-interfone.controller.ts).
  exports: [
    InterfoneService,
    InterfoneAcoesService,
    InterfoneConfigService,
    InterfonePushService,
    InterfonePedidosService,
    VozControleClient,
    QualidadeIaService,
  ],
})
export class InterfoneModule {}
