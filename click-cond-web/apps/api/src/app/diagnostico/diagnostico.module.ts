import { Module, OnModuleInit } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeService } from './foto-qualidade.service';
import { BuscaAlvoService } from './busca-alvo.service';
import { EnviosService } from './envios.service';
import { FichaPessoa } from './fichas/ficha-pessoa';
import { FichaAparelhos } from './fichas/ficha-aparelhos';
import { FichaConvite } from './fichas/ficha-convite';
import { FichaEntrega } from './fichas/ficha-entrega';
import { FichaLogin } from './fichas/ficha-login';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { AuthModule } from '../auth/auth.module';
import { FacialModule } from '../facial/facial.module';
import { SuporteModule } from '../suporte/suporte.module';

/**
 * Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule, StorageModule e ConsentimentosModule
 * são globais. FacialModule e SuporteModule não importam este: sem ciclo.
 */
@Module({
  imports: [FacialModule, SuporteModule, EncomendasModule, AuthModule],
  providers: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService, EnviosService, FichaPessoa, FichaAparelhos, FichaConvite, FichaEntrega, FichaLogin],
  exports: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService, EnviosService],
})
export class DiagnosticoModule implements OnModuleInit {
  constructor(
    private readonly diagnostico: DiagnosticoService,
    private readonly fichaPessoa: FichaPessoa,
    private readonly fichaAparelhos: FichaAparelhos,
    private readonly fichaConvite: FichaConvite,
    private readonly fichaEntrega: FichaEntrega,
    private readonly fichaLogin: FichaLogin,
  ) {}

  onModuleInit(): void {
    this.diagnostico.registrar(this.fichaPessoa);
    this.diagnostico.registrar(this.fichaAparelhos);
    this.diagnostico.registrar(this.fichaConvite);
    this.diagnostico.registrar(this.fichaEntrega);
    this.diagnostico.registrar(this.fichaLogin);
  }
}
