import { Module } from '@nestjs/common';
import { LeituraDocumentoController } from './leitura-documento.controller';
import { LeituraDocumentoService } from './leitura-documento.service';
import { IaClient } from '../chat-ia/ia.client';
import { BedrockClient } from '../chat-ia/bedrock.client';
import { GeminiClient } from '../chat-ia/gemini.client';

@Module({
  controllers: [LeituraDocumentoController],
  providers: [LeituraDocumentoService, IaClient, BedrockClient, GeminiClient],
})
export class LeituraDocumentoModule {}
