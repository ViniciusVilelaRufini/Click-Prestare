import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../common/storage/storage.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FacialModule } from '../facial/facial.module';
import { FacialService } from '../facial/facial.service';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { InterfoneModule } from './interfone.module';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneService } from './interfone.service';
import { InterfoneFotoService } from './interfone-foto.service';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneIaService } from './interfone-ia.service';
import { VozControleClient } from './voz-controle.client';
import { InterfoneEscutaService } from './interfone-escuta.service';
import { VisitasModule } from '../visitas/visitas.module';
import { VisitasService } from '../visitas/visitas.service';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import { MailService } from '../common/mail/mail.service';
import { ChatIaModule } from '../chat-ia/chat-ia.module';
import { ChatIaService } from '../chat-ia/chat-ia.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { DeliveryModule } from '../delivery/delivery.module';
import { DeliveryService } from '../delivery/delivery.service';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { AlertaPlantaoService } from '../plantao/alerta-plantao.service';
import { AlarmePlantaoService } from '../plantao/alarme-plantao.service';
import { ALARMES_DO_PLANTAO } from '../plantao/alarme-plantao.tipos';
import { VigiaVozService } from '../plantao/vigia-voz.service';
import { EncomendasService } from '../encomendas/encomendas.service';
@Global()
@Module({ providers: [
  { provide: PrismaService, useValue: {} }, { provide: NotificationsService, useValue: {} }, { provide: AuditoriaService, useValue: { registrar: async () => 1 } },
  { provide: StorageService, useValue: {} }, { provide: RealtimeGateway, useValue: { porteirosOnline: async () => true, emitirPorteiro: () => undefined } },
  { provide: MailService, useValue: { z: 1 } },
  // ConsentimentosModule é global no AppModule (o cadastro pela portaria virtual registra o consentimento do visitante).
  { provide: ConsentimentosTerceirosService, useValue: { registrar: async () => ({ ok: true }) } }],
  exports: [PrismaService, NotificationsService, StorageService, RealtimeGateway, AuditoriaService, MailService, ConsentimentosTerceirosService] })
class G {}
@Module({ providers: [{ provide: FacialService, useValue: { x: 1 } }, { provide: AgentBridgeService, useValue: { y: 1 } }], exports: [FacialService, AgentBridgeService] })
class FakeFacial {}
@Module({ providers: [{ provide: VisitasService, useValue: { criarVisita: 1 } }], exports: [VisitasService] })
class FakeVisitas {}
// O ChatIaModule de verdade traz áreas sociais, visitantes, financeiro...: aqui só o serviço.
@Module({ providers: [{ provide: ChatIaService, useValue: { responderPortaria: async () => 'ok' } }], exports: [ChatIaService] })
class FakeChatIa {}
// O DeliveryModule de verdade traz o card ao vivo, o tenant e o portão: aqui só o serviço.
@Module({ providers: [{ provide: DeliveryService, useValue: { registrarEntregaDoInterfone: async () => null } }], exports: [DeliveryService] })
class FakeDelivery {}
@Module({ providers: [{ provide: EncomendasService, useValue: { registrarEntregaDoInterfone: async () => null } }], exports: [EncomendasService] })
class FakeEncomendas {}
it('o InterfoneModule resolve as dependências (FacialModule trocado por falso)', async () => {
  const m = await Test.createTestingModule({ imports: [G, InterfoneModule] })
    .overrideModule(FacialModule)
    .useModule(FakeFacial)
    .overrideModule(VisitasModule)
    .useModule(FakeVisitas)
    .overrideModule(ChatIaModule)
    .useModule(FakeChatIa)
    .overrideModule(DeliveryModule)
    .useModule(FakeDelivery)
    .overrideModule(EncomendasModule)
    .useModule(FakeEncomendas)
    .compile();
  const s: any = m.get(InterfoneAcoesService);
  expect(s.facial).toEqual({ x: 1 });
  // Bancada 01/12: a entrega liberada vai para o Delivery.
  expect(s.delivery).toBe(m.get(DeliveryService));
  // Dono 01/12: o pacote vai para Encomendas.
  expect(s.encomendas).toBe(m.get(EncomendasService));
  expect(s.auditoria).toBeDefined();
  // A foto do visitante vem ligada no núcleo.
  expect(m.get(InterfoneService).foto).toBeInstanceOf(InterfoneFotoService);
  // Pedido do portão: resolvido com as ações (abrir) e o push.
  const pedidos: any = m.get(InterfonePedidosService);
  expect(pedidos.acoes).toBe(s);
  expect(pedidos.push).toBeDefined();
  // Teste real 14/12: o pedido da IA chegou como aviso comum; o card do portão depende destes dois.
  expect((pedidos.push as any).cardAoVivo).toBeDefined();
  expect(pedidos.cardAoVivo).toBeDefined();
  // Portaria virtual: o pedido avisa a IA (voz) e cadastra o visitante ao autorizar (VisitantesService).
  expect(pedidos.voz).toBeInstanceOf(VozControleClient);
  expect(pedidos.cadastro).toBeInstanceOf(InterfoneCadastroService);
  expect((pedidos.cadastro as any).visitas).toEqual({ criarVisita: 1 });
  expect((pedidos.cadastro as any).facial).toEqual({ x: 1 });
  expect((pedidos.cadastro as any).auditoria).toBeDefined();
  expect((pedidos.cadastro as any).consentimentos).toBe(m.get(ConsentimentosTerceirosService, { strict: false }));
  const ia: any = m.get(InterfoneIaService);
  expect(ia.pedidos).toBe(pedidos);
  expect(ia.nucleo).toBe(m.get(InterfoneService));
  // Fiação da Task 7: alertas ao síndico e dúvidas pelos documentos chegam às rotas ia/*.
  expect(ia.alertas).toBeInstanceOf(InterfoneIaAlertaService);
  expect(ia.perguntas).toBe(m.get(ChatIaService, { strict: false }));
  // Portaria virtual: alerta ao síndico (push + e-mail) e a dúvida pelos documentos (ChatIaModule).
  const alerta: any = m.get(InterfoneIaAlertaService);
  expect(alerta.mail).toEqual({ z: 1 });
  // Plantão: emergência toca os responsáveis; o vigia da voz e o aviso de alarmes saem do PlantaoModule.
  expect(alerta.responsaveis).toBeInstanceOf(ResponsaveisService);
  // Revisão final F20: o chamar_responsavel também (sem ele, tudo vira sem_responsavel em silêncio).
  expect(ia.responsaveis).toBeInstanceOf(ResponsaveisService);
  expect(m.get(VigiaVozService, { strict: false })).toBeDefined();
  expect(m.get(AlertaPlantaoService, { strict: false })).toBeDefined();
  // Alarme que acorda: a emergência da IA, o aviso do plantão e o vigia recebem a cascata (sem ela, só aviso comum).
  const cascata = m.get(AlarmePlantaoService, { strict: false });
  expect(cascata).toBeInstanceOf(AlarmePlantaoService);
  expect(alerta.alarmes).toBe(cascata);
  expect((m.get(AlertaPlantaoService, { strict: false }) as any).alarmes).toBe(cascata);
  expect((m.get(VigiaVozService, { strict: false }) as any).alarmes).toBe(cascata);
  // As rotas do app/console recebem o núcleo pelo token: tem de ser a mesma instância (não um provisório).
  expect(m.get(ALARMES_DO_PLANTAO, { strict: false })).toBe(cascata);
  expect(alerta.notifications).toBeDefined();
  expect(m.get(ChatIaService, { strict: false })).toBeDefined();
  // Escuta da IA: lê a chamada pelo núcleo e emite só para o porteiro (RealtimeGateway).
  const escuta: any = m.get(InterfoneEscutaService);
  expect(escuta.nucleo).toBe(m.get(InterfoneService));
  expect(typeof escuta.realtime.emitirPorteiro).toBe('function');
});
