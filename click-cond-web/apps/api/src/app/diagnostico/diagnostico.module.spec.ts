import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConsentimentosService } from '../consentimentos/consentimentos.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { FacialModule } from '../facial/facial.module';
import { FacialService } from '../facial/facial.service';
import { SuporteModule } from '../suporte/suporte.module';
import { SuporteService } from '../suporte/suporte.service';
import { DiagnosticoModule } from './diagnostico.module';
import { DiagnosticoService } from './diagnostico.service';
import { EnviosService } from './envios.service';
import { FichaPessoa } from './fichas/ficha-pessoa';
import { FichaAparelhos } from './fichas/ficha-aparelhos';
import { FichaConvite } from './fichas/ficha-convite';
import { FichaEntrega } from './fichas/ficha-entrega';
import { FichaLogin } from './fichas/ficha-login';
import { FichaApp } from './fichas/ficha-app';
import { MoradoresModule } from '../moradores/moradores.module';
import { MoradoresService } from '../moradores/moradores.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FichaInterfone } from './fichas/ficha-interfone';
import { InterfoneModule } from '../interfone/interfone.module';
import { InterfoneService } from '../interfone/interfone.service';
import { InterfonePushService } from '../interfone/interfone-push.service';
import { PlantaoModule } from '../plantao/plantao.module';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { MailService } from '../common/mail/mail.service';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { EncomendasService } from '../encomendas/encomendas.service';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { AgentVersionService } from '../facial/agent-version.service';
import { OcorrenciasModule } from '../ocorrencias/ocorrencias.module';
import { OcorrenciasService } from '../ocorrencias/ocorrencias.service';
import { ChamadosDiagnosticoService } from './chamados-diagnostico.service';
import { FotoQualidadeModule } from './foto-qualidade.module';
import { FotoQualidadeService } from './foto-qualidade.service';
import { RostosColecaoService } from './rostos/rostos-colecao.service';
import { SaudeService } from './saude.service';
import { SaudeVarreduraService } from './saude-varredura.service';

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: AuditoriaService, useValue: { registrar: async () => 1 } },
    { provide: ConsentimentosService, useValue: { autorizouBiometria: async () => true } },
    { provide: ConsentimentosTerceirosService, useValue: { autorizouBiometria: async () => true } },
    { provide: NotificationsService, useValue: { testarAparelhosDoUsuario: jest.fn(), enviarParaUsuario: jest.fn() } },
    { provide: MailService, useValue: { sendAvisoSuporte: jest.fn() } },
  ],
  exports: [PrismaService, AuditoriaService, ConsentimentosService, ConsentimentosTerceirosService, NotificationsService, MailService],
})
class G {}

// Os módulos de verdade trazem o facial inteiro: aqui só os serviços que a ficha usa.
@Module({
  providers: [
    { provide: FacialService, useValue: { syncMorador: jest.fn(), aoChamadoAutomatico: jest.fn(), aoMudarPessoa: jest.fn() } },
    { provide: AgentVersionService, useValue: { getLatest: jest.fn() } },
    { provide: AgentBridgeService, useValue: { agenteFalaCredencial: jest.fn() } },
  ],
  exports: [FacialService, AgentVersionService, AgentBridgeService],
})
class FakeFacial {}
@Module({ providers: [{ provide: SuporteService, useValue: { estado: jest.fn() } }], exports: [SuporteService] })
class FakeSuporte {}

@Module({ providers: [{ provide: EncomendasService, useValue: {} }], exports: [EncomendasService] })
class FakeEncomendas {}
@Module({ providers: [{ provide: AuthService, useValue: {} }], exports: [AuthService] })
class FakeAuth {}
@Module({ providers: [{ provide: MoradoresService, useValue: { enviarLinkAcesso: jest.fn() } }], exports: [MoradoresService] })
class FakeMoradores {}
@Module({
  providers: [
    { provide: InterfoneService, useValue: { moradoresDaUnidade: jest.fn(), porteirosOnline: jest.fn() } },
    { provide: InterfonePushService, useValue: { podemTocar: jest.fn(), podemReceberPedido: jest.fn() } },
  ],
  exports: [InterfoneService, InterfonePushService],
})
class FakeInterfone {}
@Module({ providers: [{ provide: OcorrenciasService, useValue: { createMessageDoSistema: jest.fn() } }], exports: [OcorrenciasService] })
class FakeOcorrencias {}
@Module({ providers: [{ provide: ResponsaveisService, useValue: { daHora: jest.fn(), sindicosDoCondominio: jest.fn() } }], exports: [ResponsaveisService] })
class FakePlantao {}

it('o DiagnosticoModule resolve as dependências e registra as fichas', async () => {
  const m = await Test.createTestingModule({ imports: [G, DiagnosticoModule] })
    .overrideModule(FacialModule)
    .useModule(FakeFacial)
    .overrideModule(SuporteModule)
    .useModule(FakeSuporte)
    .overrideModule(EncomendasModule)
    .useModule(FakeEncomendas)
    .overrideModule(AuthModule)
    .useModule(FakeAuth)
    .overrideModule(MoradoresModule)
    .useModule(FakeMoradores)
    .overrideModule(InterfoneModule)
    .useModule(FakeInterfone)
    .overrideModule(PlantaoModule)
    .useModule(FakePlantao)
    .overrideModule(OcorrenciasModule)
    .useModule(FakeOcorrencias)
    .compile();
  await m.init();
  const diag: any = m.get(DiagnosticoService);
  const ficha = m.get(FichaPessoa);
  expect(diag.fichas.get('pessoa')).toBe(ficha);
  expect(diag.fichas.get('aparelhos')).toBe(m.get(FichaAparelhos));
  expect(diag.fichas.get('convite')).toBe(m.get(FichaConvite));
  expect(diag.fichas.get('entrega')).toBe(m.get(FichaEntrega));
  expect(diag.fichas.get('login')).toBe(m.get(FichaLogin));
  expect(diag.fichas.get('app')).toBe(m.get(FichaApp));
  expect((m.get(FichaApp) as any).moradores).toBe(m.get(MoradoresService, { strict: false }));
  expect(diag.fichas.get('interfone')).toBe(m.get(FichaInterfone));
  expect((m.get(FichaInterfone) as any).push).toBe(m.get(InterfonePushService, { strict: false }));
  expect((m.get(FichaInterfone) as any).responsaveis).toBe(m.get(ResponsaveisService, { strict: false }));
  expect((m.get(FichaConvite) as any).agente).toBe(m.get(AgentBridgeService, { strict: false }));
  expect((ficha as any).suporte).toBe(m.get(SuporteService, { strict: false }));
  expect((ficha as any).terceiros).toBe(m.get(ConsentimentosTerceirosService, { strict: false }));
  // Entrega 3: o serviço de envios a pessoas sai exportado para as fichas e a IA.
  expect(m.get(EnviosService)).toBeInstanceOf(EnviosService);
  // Entrega 4 (R7/R15): o chamado automático chega ao diagnóstico pelo ouvinte do facial, registrado no init.
  const chamados: any = m.get(ChamadosDiagnosticoService);
  expect(chamados.ocorrencias).toBe(m.get(OcorrenciasService, { strict: false }));
  expect((m.get(FacialService, { strict: false }) as any).aoChamadoAutomatico).toHaveBeenCalledTimes(1);
  await m.close();
});

it('FotoQualidadeService vem do FotoQualidadeModule e continua exportado pelo DiagnosticoModule', async () => {
  const imports = Reflect.getMetadata('imports', DiagnosticoModule) as unknown[];
  const providers = Reflect.getMetadata('providers', DiagnosticoModule) as unknown[];
  const exports = Reflect.getMetadata('exports', DiagnosticoModule) as unknown[];
  expect(imports).toContain(FotoQualidadeModule);
  expect(exports).toContain(FotoQualidadeModule);
  expect(providers).not.toContain(FotoQualidadeService);
  expect(exports).not.toContain(FotoQualidadeService);
  expect(Reflect.getMetadata('providers', FotoQualidadeModule)).toEqual([FotoQualidadeService]);
  expect(Reflect.getMetadata('exports', FotoQualidadeModule)).toEqual([FotoQualidadeService]);

  // Quem importa o DiagnosticoModule continua recebendo o serviço (a mesma instância do módulo novo).
  const m = await Test.createTestingModule({ imports: [G, DiagnosticoModule] })
    .overrideModule(FacialModule)
    .useModule(FakeFacial)
    .overrideModule(SuporteModule)
    .useModule(FakeSuporte)
    .overrideModule(EncomendasModule)
    .useModule(FakeEncomendas)
    .overrideModule(AuthModule)
    .useModule(FakeAuth)
    .overrideModule(MoradoresModule)
    .useModule(FakeMoradores)
    .overrideModule(InterfoneModule)
    .useModule(FakeInterfone)
    .overrideModule(PlantaoModule)
    .useModule(FakePlantao)
    .overrideModule(OcorrenciasModule)
    .useModule(FakeOcorrencias)
    .compile();
  const svc = m.get(FotoQualidadeService, { strict: false });
  expect(svc).toBeInstanceOf(FotoQualidadeService);
  expect(m.select(FotoQualidadeModule).get(FotoQualidadeService)).toBe(svc);
  await m.close();
});

it('RostosColecaoService resolve e se inscreve em FacialService.aoMudarPessoa', async () => {
  const m = await Test.createTestingModule({ imports: [G, DiagnosticoModule] })
    .overrideModule(FacialModule)
    .useModule(FakeFacial)
    .overrideModule(SuporteModule)
    .useModule(FakeSuporte)
    .overrideModule(EncomendasModule)
    .useModule(FakeEncomendas)
    .overrideModule(AuthModule)
    .useModule(FakeAuth)
    .overrideModule(MoradoresModule)
    .useModule(FakeMoradores)
    .overrideModule(InterfoneModule)
    .useModule(FakeInterfone)
    .overrideModule(PlantaoModule)
    .useModule(FakePlantao)
    .overrideModule(OcorrenciasModule)
    .useModule(FakeOcorrencias)
    .compile();
  // O FakeFacial é o mesmo objeto nos testes deste arquivo: conta só o que o init deste módulo registra.
  const facial: any = m.get(FacialService, { strict: false });
  facial.aoMudarPessoa.mockClear();
  await m.init();
  const colecao = m.get(RostosColecaoService);
  expect(colecao).toBeInstanceOf(RostosColecaoService);
  expect(facial.aoMudarPessoa).toHaveBeenCalledTimes(1);
  // O ouvinte registrado leva o evento ao aoMudar da coleção.
  const aoMudar = jest.spyOn(colecao, 'aoMudar').mockImplementation(() => undefined);
  facial.aoMudarPessoa.mock.calls[0][0]({ tipo: 'pessoa', id: 3 });
  expect(aoMudar).toHaveBeenCalledWith({ tipo: 'pessoa', id: 3 });
  // A varredura e a Saúde recebem a mesma instância.
  expect((m.get(SaudeVarreduraService) as any).colecao).toBe(colecao);
  expect((m.get(SaudeService) as any).colecao).toBe(colecao);
  await m.close();
});
