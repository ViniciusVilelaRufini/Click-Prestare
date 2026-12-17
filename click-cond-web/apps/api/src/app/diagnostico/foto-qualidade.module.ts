import { Module } from '@nestjs/common';
import { FotoQualidadeService } from './foto-qualidade.service';

/**
 * Avaliação da foto do cadastro (Rekognition + cache `fotos_avaliacao`) num módulo próprio (Entrega A, 17/12):
 * o facial e os pontos que salvam foto usam o serviço sem importar o DiagnosticoModule inteiro (que importa o
 * FacialModule). PrismaModule e StorageModule são globais. O DiagnosticoModule importa e reexporta este.
 */
@Module({ providers: [FotoQualidadeService], exports: [FotoQualidadeService] })
export class FotoQualidadeModule {}
