import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { VarreduraFotosOrfasService } from './fotos-sem-referencia';

@Global()
@Module({
  // C10 (12/12): a varredura diária apaga do bucket as fotos de pessoas que nenhuma linha referencia.
  providers: [StorageService, VarreduraFotosOrfasService],
  exports: [StorageService],
})
export class StorageModule {}
