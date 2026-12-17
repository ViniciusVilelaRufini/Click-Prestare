import { Module, OnModuleInit } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { FotoQualidadeModule } from './foto-qualidade.module';
import { FotoNaHoraController } from './foto-na-hora.controller';
import { SaudeService } from './saude.service';
import { SaudeController } from './saude.controller';
import { SaudeVarreduraService } from './saude-varredura.service';
import { ChamadosDiagnosticoService } from './chamados-diagnostico.service';
import { PlacarService } from './placar.service';
import { CrmDiagnosticoController } from './crm-diagnostico.controller';
import { BuscaAlvoService } from './busca-alvo.service';
import { EnviosService } from './envios.service';
import { FichaPessoa } from './fichas/ficha-pessoa';
import { FichaAparelhos } from './fichas/ficha-aparelhos';
import { FichaConvite } from './fichas/ficha-convite';
import { FichaEntrega } from './fichas/ficha-entrega';
import { FichaLogin } from './fichas/ficha-login';
import { FichaApp } from './fichas/ficha-app';
import { FichaInterfone } from './fichas/ficha-interfone';
import { RostosColecaoService } from './rostos/rostos-colecao.service';
import { EncomendasModule } from '../encomendas/encomendas.module';
import { AuthModule } from '../auth/auth.module';
import { FacialModule } from '../facial/facial.module';
import { SuporteModule } from '../suporte/suporte.module';
import { MoradoresModule } from '../moradores/moradores.module';
import { InterfoneModule } from '../interfone/interfone.module';
import { PlantaoModule } from '../plantao/plantao.module';
import { OcorrenciasModule } from '../ocorrencias/ocorrencias.module';

/**
 * Motor das fichas de diagnóstico. PrismaModule, AuditoriaModule, StorageModule, ConsentimentosModule,
 * NotificationsModule e MailModule são globais. FacialModule, SuporteModule, MoradoresModule, InterfoneModule e
 * PlantaoModule (R11) não importam este: sem ciclo. OcorrenciasModule (R15 da Entrega 4) não importa nada.
 * FotoQualidadeModule (Entrega A das fotos) é importado e reexportado: quem importava o FotoQualidadeService
 * daqui continua recebendo.
 */
@Module({
  imports: [FotoQualidadeModule, FacialModule, SuporteModule, EncomendasModule, AuthModule, MoradoresModule, InterfoneModule, PlantaoModule, OcorrenciasModule],
  controllers: [FotoNaHoraController, SaudeController, CrmDiagnosticoController],
  providers: [DiagnosticoService, SaudeService, SaudeVarreduraService, ChamadosDiagnosticoService, PlacarService, BuscaAlvoService, EnviosService, FichaPessoa, FichaAparelhos, FichaConvite, FichaEntrega, FichaLogin, FichaApp, FichaInterfone, RostosColecaoService],
  exports: [FotoQualidadeModule, DiagnosticoService, SaudeService, BuscaAlvoService, EnviosService, RostosColecaoService],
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
    private readonly fichaInterfone: FichaInterfone,
  ) {}

  onModuleInit(): void {
    this.diagnostico.registrar(this.fichaPessoa);
    this.diagnostico.registrar(this.fichaAparelhos);
    this.diagnostico.registrar(this.fichaConvite);
    this.diagnostico.registrar(this.fichaEntrega);
    this.diagnostico.registrar(this.fichaLogin);
    this.diagnostico.registrar(this.fichaApp);
    this.diagnostico.registrar(this.fichaInterfone);
  }
}
