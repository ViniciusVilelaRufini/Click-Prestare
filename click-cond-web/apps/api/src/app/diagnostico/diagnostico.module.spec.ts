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
import { FichaPessoa } from './fichas/ficha-pessoa';
import { FichaAparelhos } from './fichas/ficha-aparelhos';
import { FichaConvite } from './fichas/ficha-convite';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { AgentVersionService } from '../facial/agent-version.service';

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: AuditoriaService, useValue: { registrar: async () => 1 } },
    { provide: ConsentimentosService, useValue: { autorizouBiometria: async () => true } },
    { provide: ConsentimentosTerceirosService, useValue: { autorizouBiometria: async () => true } },
  ],
  exports: [PrismaService, AuditoriaService, ConsentimentosService, ConsentimentosTerceirosService],
})
class G {}

// Os módulos de verdade trazem o facial inteiro: aqui só os serviços que a ficha usa.
@Module({
  providers: [
    { provide: FacialService, useValue: { syncMorador: jest.fn() } },
    { provide: AgentVersionService, useValue: { getLatest: jest.fn() } },
    { provide: AgentBridgeService, useValue: { agenteFalaCredencial: jest.fn() } },
  ],
  exports: [FacialService, AgentVersionService, AgentBridgeService],
})
class FakeFacial {}
@Module({ providers: [{ provide: SuporteService, useValue: { estado: jest.fn() } }], exports: [SuporteService] })
class FakeSuporte {}

it('o DiagnosticoModule resolve as dependências e registra a ficha pessoa', async () => {
  const m = await Test.createTestingModule({ imports: [G, DiagnosticoModule] })
    .overrideModule(FacialModule)
    .useModule(FakeFacial)
    .overrideModule(SuporteModule)
    .useModule(FakeSuporte)
    .compile();
  await m.init();
  const diag: any = m.get(DiagnosticoService);
  const ficha = m.get(FichaPessoa);
  expect(diag.fichas.get('pessoa')).toBe(ficha);
  expect(diag.fichas.get('aparelhos')).toBe(m.get(FichaAparelhos));
  expect(diag.fichas.get('convite')).toBe(m.get(FichaConvite));
  expect((m.get(FichaConvite) as any).agente).toBe(m.get(AgentBridgeService, { strict: false }));
  expect((ficha as any).suporte).toBe(m.get(SuporteService, { strict: false }));
  expect((ficha as any).terceiros).toBe(m.get(ConsentimentosTerceirosService, { strict: false }));
  await m.close();
});
