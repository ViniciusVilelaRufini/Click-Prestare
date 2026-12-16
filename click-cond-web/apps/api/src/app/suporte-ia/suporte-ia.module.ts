import { Module } from '@nestjs/common';
import { BedrockClient } from '../chat-ia/bedrock.client';
import { GeminiClient } from '../chat-ia/gemini.client';
import { IaClient } from '../chat-ia/ia.client';
import { DiagnosticoModule } from '../diagnostico/diagnostico.module';
import { SuporteModule } from '../suporte/suporte.module';
import { SuporteConversasModule } from '../suporte-conversas/suporte-conversas.module';
import { SuporteIaRag } from './suporte-ia.rag';
import { SuporteIaService } from './suporte-ia.service';

/**
 * IA de suporte no chat "Pedir ajuda". Sem ciclo: este módulo importa SuporteConversasModule (só Prisma) e
 * SuporteModule (FacialModule) e DiagnosticoModule (fichas, busca e correções; importa FacialModule e SuporteModule);
 * nenhum deles importa este. O gatilho vai no sentido inverso por registro:
 * SuporteIaService.onModuleInit chama `SuporteConversasService.definirRespondedor`, e o service das conversas
 * dispara o respondedor solto depois de gravar a mensagem do console.
 * IaClient próprio (como no EncomendasModule): o ChatIaModule não o exporta, e importá-lo traria o chat
 * inteiro; o bulkhead da IA é por processo (limiteExterno), então o teto de chamadas continua único.
 */
@Module({
  imports: [SuporteConversasModule, SuporteModule, DiagnosticoModule],
  providers: [SuporteIaService, SuporteIaRag, IaClient, BedrockClient, GeminiClient],
})
export class SuporteIaModule {}
