import { Module, OnModuleInit } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeService } from './foto-qualidade.service';
import { BuscaAlvoService } from './busca-alvo.service';
import { FichaPessoa } from './fichas/ficha-pessoa';
import { FichaAparelhos } from './fichas/ficha-aparelhos';
import { FacialModule } from '../facial/facial.module';
import { SuporteModule } from '../suporte/suporte.module';

/**
 * Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule, StorageModule e ConsentimentosModule
 * são globais. FacialModule e SuporteModule não importam este: sem ciclo.
 */
@Module({
  imports: [FacialModule, SuporteModule],
  providers: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService, FichaPessoa, FichaAparelhos],
  exports: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService],
})
export class DiagnosticoModule implements OnModuleInit {
  constructor(
    private readonly diagnostico: DiagnosticoService,
    private readonly fichaPessoa: FichaPessoa,
    private readonly fichaAparelhos: FichaAparelhos,
  ) {}

  onModuleInit(): void {
    this.diagnostico.registrar(this.fichaPessoa);
    this.diagnostico.registrar(this.fichaAparelhos);
  }
}
