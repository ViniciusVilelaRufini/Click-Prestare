import { Module } from '@nestjs/common';
import { BedrockClient } from '../chat-ia/bedrock.client';
import { GeminiClient } from '../chat-ia/gemini.client';
import { IaClient } from '../chat-ia/ia.client';
import { AutorizacaoPorVozController } from './autorizacao-por-voz.controller';
import { AutorizacaoPorVozService } from './autorizacao-por-voz.service';

@Module({
  controllers: [AutorizacaoPorVozController],
  providers: [AutorizacaoPorVozService, IaClient, BedrockClient, GeminiClient],
})
export class AutorizacaoPorVozModule {}
