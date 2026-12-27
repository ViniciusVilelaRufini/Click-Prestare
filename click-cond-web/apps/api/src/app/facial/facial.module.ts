import { Module } from '@nestjs/common';
import {
  FacialController,
  FacialSimulatorController,
  FacialWebhookController,
  MockRelayController,
} from './facial.controller';
import { AgentController } from './agent.controller';
import { FacialService } from './facial.service';
import { FacialDeviceClientService } from './facial-device-client.service';
import { MockRelayService } from './mock-relay.service';
import { EnrollSessionService } from './enroll-session.service';
import { AccessStateService } from './access-state.service';
import { AgentBridgeService } from './agent-bridge.service';
import { AgentVersionService } from './agent-version.service';
import { DescobertaService } from './descoberta.service';
import { CardAoVivoModule } from '../card-ao-vivo/card-ao-vivo.module';
import { CredenciaisNucleoModule } from '../credenciais/credenciais-nucleo.module';
import { PlantaoModule } from '../plantao/plantao.module';
import { SuportePedidosModule } from '../suporte/suporte-pedidos.module';
import { AvisosNucleoModule } from '../monitoramento/avisos/avisos-nucleo.module';
import { PlacasModule } from '../placas/placas.module';
import { FotoQualidadeModule } from '../diagnostico/foto-qualidade.module';

/**
 * O simulador de terminal e a botoeira mock são andaimes de teste — existem
 * para exercitar o fluxo sem hardware. Estavam montados em produção:
 *
 *  - `GET /facial/simulator/:token/persons` devolve NOME e FOTO de todos os
 *    moradores e visitantes ativos do condomínio. É `@Public()`, autenticada
 *    só pelo webhook_token do device — token que viaja em URL no webhook e
 *    portanto acaba em log de acesso e de proxy.
 *  - `/facial/sim/relay/:slug/*` não tem autenticação nenhuma.
 *
 * Passam a ser montados apenas quando `FACIAL_SIMULATOR_ENABLED=true`. Sem a
 * env (o caso do Railway), as rotas simplesmente não existem — 404, que é a
 * resposta certa para andaime que não deveria estar lá.
 */
const simuladorHabilitado =
  String(process.env['FACIAL_SIMULATOR_ENABLED'] ?? '').toLowerCase() === 'true';

@Module({
  // Card ao vivo: a entrada pelo terminal leva o card da portaria remota a ENTROU.
  // Núcleo das credenciais: valida o QR dinâmico no webhook (sem ciclo com
  // VisitantesModule, que importa este módulo).
  // PlantaoModule (sem imports próprios, sem ciclo): aviso de leitor travado por força bruta de PIN e do
  // "leitor sem configuração".
  // FotoQualidadeModule (Entrega A, sem ciclo): caixa do rosto do cache na cópia ao terminal e avaliação da foto
  // nova ao salvar.
  imports: [CardAoVivoModule, CredenciaisNucleoModule, PlantaoModule, SuportePedidosModule, FotoQualidadeModule, AvisosNucleoModule, PlacasModule],
  controllers: [
    FacialController,
    FacialWebhookController,
    AgentController,
    ...(simuladorHabilitado ? [FacialSimulatorController, MockRelayController] : []),
  ],
  providers: [
    FacialService,
    FacialDeviceClientService,
    MockRelayService,
    EnrollSessionService,
    AccessStateService,
    AgentBridgeService,
    AgentVersionService,
    DescobertaService,
  ],
  // FacialDeviceClientService é exportado porque o CRM precisa dele para
  // desprovisionar a biometria dos terminais antes de excluir um condomínio
  // (CrmCondominiosService). Sem o export, o Nest não resolve a injeção e
  // derruba a aplicação inteira no bootstrap, não só o módulo do CRM.
  exports: [FacialService, AgentBridgeService, FacialDeviceClientService, DescobertaService, AgentVersionService],
})
export class FacialModule {}
