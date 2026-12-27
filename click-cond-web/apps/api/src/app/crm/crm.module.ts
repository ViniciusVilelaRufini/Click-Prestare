import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { CrmCondominiosService } from './crm-condominios.service';
import { CrmFaturasService } from './crm-faturas.service';
import { CrmAuthController } from './crm-auth.controller';
import { CrmAuthService } from './crm-auth.service';
import { CrmAdminGuard } from './crm-admin.guard';
import { resolveJwtSecret } from '../auth/jwt-secret';
import { OcorrenciasModule } from '../ocorrencias/ocorrencias.module';
import { MoradoresModule } from '../moradores/moradores.module';
import { ApartamentosModule } from '../apartamentos/apartamentos.module';
import { FacialModule } from '../facial/facial.module';
import { SuperlogicaModule } from '../superlogica/superlogica.module';
import { CrmSuperlogicaController } from './crm-superlogica.controller';
import { CrmSuperlogicaService } from './crm-superlogica.service';
import { CrmInterfoneController } from './crm-interfone.controller';
import { CrmCentralController } from './crm-central.controller';
import { InterfoneModule } from '../interfone/interfone.module';
import { CrmSuporteController } from './crm-suporte.controller';
import { SuporteModule } from '../suporte/suporte.module';
import { SuportePedidosModule } from '../suporte/suporte-pedidos.module';
import { CrmAtendimentoController } from './crm-atendimento.controller';
import { SuporteConversasModule } from '../suporte-conversas/suporte-conversas.module';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { CrmSuporteTelaController } from './crm-suporte-tela.controller';
import { SuporteTelaModule } from '../suporte-tela/suporte-tela.module';
import { MonitoramentoModule } from '../monitoramento/monitoramento.module';
import { CrmMonitoramento3dController } from './crm-monitoramento-3d.controller';

@Module({
  imports: [
    // Mesmo segredo/expiração do AuthModule, para que os tokens emitidos aqui
    // sejam validados pela JwtStrategy global.
    JwtModule.register({
      secret: resolveJwtSecret(),
      signOptions: { expiresIn: '365d' },
    }),
    OcorrenciasModule,
    // O CRM lê moradores/apartamentos por conta própria (rotas sob CrmAdminGuard),
    // sem passar pelas rotas /condominios/:id/* que são exclusivas de cada tenant.
    MoradoresModule,
    ApartamentosModule,
    // Status ao vivo dos terminais (heartbeat do agente local), o mesmo sinal
    // que a portaria-web usa — ver AgentBridgeService.
    FacialModule,
    // Leitura do ERP Superlógica para a tela de ativação comercial.
    // (AuditoriaService vem do AuditoriaModule, que é @Global.)
    SuperlogicaModule,
    // Interfone pelo app: o CRM liga o módulo (contratado) por condomínio.
    InterfoneModule,
    // Aba Suporte (suporte remoto): regras/executores e histórico de pedidos.
    SuporteModule,
    SuportePedidosModule,
    // Aba Atendimento: chat de suporte (Pedir ajuda) visto pela operadora.
    SuporteConversasModule,
    // Confirmar correção do diagnóstico pelo CRM.
    DiagnosticoModule,
    // Sessões de tela (ver/controlar o console do porteiro).
    SuporteTelaModule,
    // Monitoramento 3D: o CRM liga o módulo e envia o molde de cada condomínio.
    MonitoramentoModule,
  ],
  controllers: [CrmController, CrmAuthController, CrmSuperlogicaController, CrmInterfoneController, CrmCentralController, CrmSuporteController, CrmAtendimentoController, CrmSuporteTelaController, CrmMonitoramento3dController],
  providers: [
    CrmService,
    CrmCondominiosService,
    CrmFaturasService,
    CrmAuthService,
    CrmAdminGuard,
    CrmSuperlogicaService,
  ],
  exports: [CrmService],
})
export class CrmModule {}

