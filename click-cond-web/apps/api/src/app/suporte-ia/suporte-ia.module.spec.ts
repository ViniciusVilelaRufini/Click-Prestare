import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { IaClient } from '../chat-ia/ia.client';
import { SuporteModule } from '../suporte/suporte.module';
import { SuporteService } from '../suporte/suporte.service';
import { SuporteConversasService } from '../suporte-conversas/suporte-conversas.service';
import { SuporteIaModule } from './suporte-ia.module';
import { SuporteIaRag } from './suporte-ia.rag';
import { SuporteIaService } from './suporte-ia.service';

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: AuditoriaService, useValue: { registrar: async () => 1 } },
    { provide: RealtimeGateway, useValue: { emitirPorteiro: () => undefined } },
  ],
  exports: [PrismaService, AuditoriaService, RealtimeGateway],
})
class G {}

// O SuporteModule de verdade traz o FacialModule inteiro: aqui só o serviço.
@Module({ providers: [{ provide: SuporteService, useValue: { estado: async () => ({}) } }], exports: [SuporteService] })
class FakeSuporte {}

it('o SuporteIaModule resolve as dependências e se registra como respondedor das conversas', async () => {
  const m = await Test.createTestingModule({ imports: [G, SuporteIaModule] })
    .overrideModule(SuporteModule)
    .useModule(FakeSuporte)
    .compile();
  const ia: any = m.get(SuporteIaService);
  expect(ia.ia).toBeInstanceOf(IaClient);
  expect(ia.rag).toBeInstanceOf(SuporteIaRag);
  expect(ia.suporte).toBe(m.get(SuporteService, { strict: false }));
  const conversas = m.get(SuporteConversasService, { strict: false });
  expect(ia.conversas).toBe(conversas);
  await m.init();
  expect((conversas as any).respondedor).toEqual(expect.any(Function));
  await m.close();
});
