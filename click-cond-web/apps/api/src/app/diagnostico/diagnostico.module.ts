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
import { FichaApp } from './fichas/ficha-app';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { AuthModule } from '../auth/auth.module';
import { FacialModule } from '../facial/facial.module';
import { SuporteModule } from '../suporte/suporte.module';
import { MoradoresModule } from '../moradores/moradores.module';

/**
 * Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule, StorageModule, ConsentimentosModule,
 * NotificationsModule e MailModule são globais. FacialModule, SuporteModule e MoradoresModule (R11) não
 * importam este: sem ciclo.
 */
@Module({
  imports: [FacialModule, SuporteModule, EncomendasModule, AuthModule, MoradoresModule],
  providers: [DiagnosticoService, FotoQualidadeService, BuscaAlvoService, EnviosService, FichaPessoa, FichaAparelhos, FichaConvite, FichaEntrega, FichaLogin, FichaApp],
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
    private readonly fichaApp: FichaApp,
  ) {}

  onModuleInit(): void {
    this.diagnostico.registrar(this.fichaPessoa);
    this.diagnostico.registrar(this.fichaAparelhos);
    this.diagnostico.registrar(this.fichaConvite);
    this.diagnostico.registrar(this.fichaEntrega);
    this.diagnostico.registrar(this.fichaLogin);
    this.diagnostico.registrar(this.fichaApp);
  }
}
