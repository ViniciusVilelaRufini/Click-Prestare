import { Module } from '@nestjs/common';
import { BedrockClient } from '../chat-ia/bedrock.client';
import { GeminiClient } from '../chat-ia/gemini.client';
import { IaClient } from '../chat-ia/ia.client';
import { FacialModule } from '../facial/facial.module';
import { AjudaPorteiroController } from './ajuda-porteiro.controller';
import { AjudaPorteiroService } from './ajuda-porteiro.service';

@Module({
  // AgentBridgeService: quais aparelhos estão fora do ar, como no cartão "Dispositivos".
  imports: [FacialModule],
  controllers: [AjudaPorteiroController],
  providers: [AjudaPorteiroService, IaClient, BedrockClient, GeminiClient],
})
export class AjudaPorteiroModule {}
