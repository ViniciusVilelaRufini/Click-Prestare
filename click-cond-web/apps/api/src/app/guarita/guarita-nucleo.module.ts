import { Module } from '@nestjs/common';
import { GuaritaOperacoesService } from './guarita-operacoes.service';
import { PlantaoModule } from '../plantao/plantao.module';

/**
 * Núcleo do Módulo Guarita: a fila de gravação (GuaritaOperacoesService), que
 * só depende do Prisma (global). Veículos, Moradores e o app (AuthModule)
 * importam este módulo — sem puxar o FacialModule, e sem ciclo.
 *
 * PlantaoModule (sem imports próprios, não cria ciclo): a remoção de controle
 * que falha ou nem entra na fila avisa o plantão (A7).
 */
@Module({
  imports: [PlantaoModule],
  providers: [GuaritaOperacoesService],
  exports: [GuaritaOperacoesService],
})
export class GuaritaNucleoModule {}
