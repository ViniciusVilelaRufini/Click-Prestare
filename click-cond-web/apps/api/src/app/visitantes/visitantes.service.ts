import { diaSemanaBrasilia, formatarDataHoraBrasilia } from '../common/hora-brasilia.util';
import { DeviceInstrucao, devicesParaInstrucao, estadoCredencialDasVisitas, instrucaoPin } from '../facial/instrucao-pin.util';
import { rotuloAptoBloco } from './rotulo-apto-bloco.util';
import { wherePessoaDoEvento } from '../common/evento-acesso.util';
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import { ehDocumentoMascarado, erroDocumento, erroVisita, termosBuscaDocumento } from '../common/documento.util';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { validarCodigoTag } from '../common/tag-codigo.util';
import { assertTagNaoEmUso } from '../common/tag-em-uso.util';
import { diasDaVisitaDeHoje, diasHerdaveis, origemDiasSemana } from './dias-semana-origem';
import { PrismaService } from '../prisma/prisma.service';
import { executarComLock } from '../common/lock-distribuido';
import { NotificationsService } from '../notifications/notifications.service';
import { type Gravados, PREFIXOS_FOTO_VISITANTE, StorageService, umaVez } from '../common/storage/storage.service';
import { apagarFotosSemReferencia, fotosSubstituidas } from '../common/storage/fotos-sem-referencia';
import { FacialService } from '../facial/facial.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { isOperador } from '../auth/tenant.util';
import { descricaoCriacaoVisita, tipoAvisoCriacaoVisita } from './aviso-criacao-visita.util';
import { saudacao } from '../common/saudacao.util';
import { gerarPinUnicoVisita, novaVisitaEmOutraUnidade, pinSobreviveASaida, recorrenteValendo, terminoPadraoVisita, visitaParaNovaPassagem } from '../common/visita-passagem.util';
// Vaga de visitante com `fim` no passado não vale: sem isso a lista mostrava "Liberado" + selo de vaga
// para quem o terminal já tinha deixado de liberar.
import { whereVagaVigente } from '../vagas/vaga-vigente.util';
import { TenantAccessService } from '../auth/tenant-access.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { PessoasService, pessoaTemVisitaForaDosAptos } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { CardAoVivoService, type QuemRespondeu } from '../card-ao-vivo/card-ao-vivo.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { PASTA_FOTO_REGISTRO, ehFotoSoDeRegistro } from '../common/foto-registro.util';
import {
  AVISO_BLOQUEIO_PARECIDO,
  BLOQUEADOS_COMPARADOS_MAX,
  MSG_BLOQUEIO_MORADOR,
  MSG_BLOQUEIO_OPERADOR,
  compararComBloqueados,
  type SemelhancaBloqueio,
} from '../pessoas/bloqueio-tolerante.util';
import {
  FOLGA_ENTRADA_INTERFONE_MS,
  eventoDaLinhaDoTempo,
  metodoDaCategoriaInterfone,
  rotuloMetodoInterfone,
} from '../common/entrada-interfone.util';
import { AUTORIZACAO_EXPIRACAO_MS } from '../common/autorizacao-expiracao';
import { TOLERANCIA_JANELA_MS, ehAutorizacaoRemota, prazoAutorizacaoRemotaMs } from '../common/janela-visita';
import {
  ehAberturaPeloInterfone,
  eventoEhDaPessoa,
  idDoEventoEhDaVisita,
  whereEventosDaPessoa,
} from '../common/acesso-facial-espaco-id.util';
import { labelMetodoDispositivo } from '../dashboard/evento-facial.util';
import { chamadaDoAlertaIa, prefixoDadosAlertaIa } from '../interfone/alerta-ia-padrao';

/**
 * Migração Visitantes → Pessoas/Visitas: as tabelas `pessoas`/`visitas` estão
 * no schema do Prisma (então `this.prisma.pessoas` SEMPRE existe depois de
 * `prisma generate`, seja qual for o ambiente), mas elas ainda NÃO existem no
 * banco de produção — só a escrita foi migrada aqui, a leitura não. Checar
 * `this.prisma.pessoas` como "feature flag" testava a coisa errada: o delegate
 * existe sempre, então o branch novo era sempre tomado e `listarPessoas`
 * quebrava com 500 (tabela inexistente) toda vez que rodava contra o banco
 * real.
 *
 * A flag decide a fonte sozinha — nunca a presença de dados. Default OFF.
 *
 * Lida em cada chamada (não numa const de módulo) de propósito: testes viram
 * a flag em runtime sem precisar recarregar o módulo, e em produção o valor
 * de `process.env` não muda depois do boot mesmo assim.
 */
function pessoasMigrationEnabled(prisma?: any): boolean {
  if (process.env['PESSOAS_MIGRATION_ENABLED'] !== 'true') return false;
  if (prisma && prisma.visitas === undefined && prisma.pessoas === undefined) return false;
  return true;
}

// Prazo único do pedido/autorização — o card ao vivo usa o mesmo.
export { AUTORIZACAO_EXPIRACAO_MS };
// Tolerância depois do fim da janela (15 min): constante única em common/,
// a mesma do terminal facial; reexportada para os imports existentes.
export { TOLERANCIA_JANELA_MS };
/** Pasta das fotos do interfone (a mesma de PREFIXOS_FOTO_INTERFONE; sem importar o serviço do interfone aqui). */
const PREFIXOS_FOTO_DO_INTERFONE: readonly string[] = ['interfone/'];
/**
 * Alerta da portaria virtual que segura o pedido como evidência na remoção da Pessoa (12/12): aberto
 * (sem visto_em) ou criado dentro deste prazo — o mesmo da retenção do resumo e da descrição do alerta
 * (IA_INTERFONE_RETENCAO_DIAS, interfone-foto.service).
 */
const PRAZO_EVIDENCIA_ALERTA_IA_MS = 90 * 24 * 3_600_000;
/** Visitas mais recentes de cada pessoa na lista da portaria (as em aberto entram sempre). */
const VISITAS_POR_PESSOA_NA_LISTA = 20;
/** Janela da visita aberta por um pedido de autorização: agora → +4 h. */
const JANELA_PEDIDO_MS = 4 * 60 * 60 * 1000;
/**
 * Histórico do visitante: o facial descarta o reconhecimento até 2 min depois da entrada pelo
 * interfone (a mesma passagem, Task 8); a data_entrada marcada pela abertura cai nessa janela.
 */
const JANELA_MESMA_PASSAGEM_MS = 120 * 1000;
/** DATETIME(0) trunca o segundo: o evento do leitor e a data_entrada que ele marcou. */
const MESMO_SEGUNDO_MS = 2000;

// Movido para auth/ (financeiro também precisa); reexportado para os imports existentes.
export { idUsuarioDoToken };

export function isAutorizacaoAtual(registro: any, agora = Date.now()): boolean {
  if (registro?.auth_status !== 'autorizado') return false;
  if (registro.data_entrada && !registro.data_saida) return true;
  if (registro.data_saida) {
    const saida = new Date(registro.data_saida).getTime();
    const respondida = registro.auth_respondido_em ? new Date(registro.auth_respondido_em).getTime() : 0;
    const solicitada = registro.auth_solicitado_em ? new Date(registro.auth_solicitado_em).getTime() : 0;
    if (saida >= Math.max(respondida, solicitada)) return false;
  }
  const respondida = registro.auth_respondido_em
    ? new Date(registro.auth_respondido_em).getTime()
    : (registro.auth_solicitado_em ? new Date(registro.auth_solicitado_em).getTime() : 0);
  return (agora - respondida) <= AUTORIZACAO_EXPIRACAO_MS;
}

/**
 * A saída mantém `liberado`? Só a visita RECORRENTE ainda valendo — janela (término − início) maior
 * que 24 h (`ehJanelaRecorrente`, decisão do dono 11/12/2026) e término no futuro — ou com vaga
 * vigente (o morador cedeu a vaga por dias). Janela de até 24 h é de um dia, mesmo atravessando a
 * meia-noite (produção 11/12: prestador liberado 22:01 → 02:01 seguia liberado depois de sair):
 * perde a liberação e o PIN. Visitante ainda exige `dias_semana`. Mesma regra da saída pelo
 * terminal (facial.service).
 *
 * Autorização REMOTA (o morador respondeu ao pedido da portaria) vale para uma
 * entrada: na saída não sobra liberação, nem para prestador/recorrente — nova
 * entrada é novo pedido ou a portaria liberar. A vaga é janela própria.
 */
export function mantemLiberadoNaSaida(
  v: {
    is_prestador?: number | null;
    dias_semana?: string | null;
    data_hora_inicio?: Date | string | null;
    data_hora_termino?: Date | string | null;
    created_at?: Date | string | null;
    auth_status?: string | null;
    auth_respondido_em?: Date | string | null;
    auth_respondido_por?: number | null;
  },
  agora = Date.now(),
  temVagaVigente = false,
): boolean {
  if (temVagaVigente) return true;
  if (ehAutorizacaoRemota(v)) return false;
  // Prestador: só a janela recorrente (> 24 h) ainda valendo.
  if (v.is_prestador === 1) return recorrenteValendo(v, agora);
  if (!String(v.dias_semana ?? '').trim() || !v.data_hora_termino) return false;
  // Visitante com dias da semana: idem — a janela de um dia perde a liberação na saída.
  return recorrenteValendo(v, agora);
}

/** Ordem da semana usada em `dias_semana` (mesmas chaves do facial: `diaPermitido`). */
const DIAS_SEMANA_ORDEM = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] as const;

/**
 * Dias escolhidos na "Nova visita": `undefined` = o cliente não mandou (herda
 * os da última visita, comportamento antigo); vazio = todos os dias (`null`);
 * senão as chaves sem repetição, na ordem da semana. Dia desconhecido é 400.
 */
export function normalizarDiasSemana(valor: string | null | undefined): string | null | undefined {
  if (valor === undefined) return undefined;
  const dias = String(valor ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const invalido = dias.find((d) => !(DIAS_SEMANA_ORDEM as readonly string[]).includes(d));
  if (invalido) throw new BadRequestException(`Dia da semana inválido: "${invalido}".`);
  const marcados = DIAS_SEMANA_ORDEM.filter((d) => dias.includes(d));
  return marcados.length ? marcados.join(',') : null;
}

export interface CreateVisitanteDto {
  nome: string;
  doc_identificacao?: string;
  data_hora_inicio?: string;
  data_hora_termino?: string;
  is_visitante?: number;
  is_prestador?: number;
  id_apartamento: number;
  id_condominio: number;
  foto_documento?: string;
  foto_pessoa?: string;
  dias_semana?: string;
  categorias?: string;
  id_anterior?: number;
  nome_anterior?: string;
  /**
   * Suprime o enrolamento no terminal facial mesmo havendo foto.
   *
   * Existe para o convite de visita por link: a foto que o visitante envia
   * pela página pública serve ao porteiro conferir na chegada, e o texto de
   * aceite que ele marca fala em "autorizar minha entrada" — não menciona
   * reconhecimento facial. Enrolar biometria de terceiro com base naquele
   * aceite trataria dado sensível sem o consentimento específico que o
   * Art. 11 da LGPD exige.
   *
   * Default (undefined) mantém o comportamento de sempre: quem tem foto,
   * sincroniza.
   */
  sem_facial?: boolean;
  /**
   * "Cadastrar e pedir autorização" (portaria): a visita nasce SEM liberação,
   * sem PIN, sem enrolar o rosto e sem o push de "chegou"; em seguida o pedido
   * vai ao morador da unidade. Só vale para operador (morador ignora).
   */
  pedir_autorizacao?: boolean;
  /**
   * Declaração de biometria do titular (caixa do console). Gravada no próprio
   * cadastro, com o id da Pessoa, antes do sync. Só operador; ausente = não
   * mexe na declaração existente. `consentimento_maior_idade` ausente segue
   * `consentimento_biometria` (a tela usa uma caixa só para as duas).
   */
  consentimento_biometria?: boolean;
  consentimento_maior_idade?: boolean;
}

export interface UpdateVisitanteDto extends Partial<CreateVisitanteDto> {
  id: number;
}

export function parseLocalTimeToUTC(dateValue: string | Date | undefined | null): Date {
  if (!dateValue) return new Date();
  if (dateValue instanceof Date) {
    return isNaN(dateValue.getTime()) ? new Date() : dateValue;
  }
  
  if (typeof dateValue === 'string') {
    if (dateValue.includes('Z') || /[+-]\d{2}:?\d{2}$/.test(dateValue)) {
      const d = new Date(dateValue);
      if (!isNaN(d.getTime())) return d;
    }
    const normalized = dateValue.replace('T', ' ').trim();
    // Formato ISO: YYYY-MM-DD HH:mm(:ss)
    let parts = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (parts) {
      const year = parseInt(parts[1], 10);
      const month = parseInt(parts[2], 10) - 1;
      const day = parseInt(parts[3], 10);
      const hour = parts[4] ? parseInt(parts[4], 10) : 0;
      const minute = parts[5] ? parseInt(parts[5], 10) : 0;
      const second = parts[6] ? parseInt(parts[6], 10) : 0;
      
      const localAsUtcMs = Date.UTC(year, month, day, hour, minute, second);
      return new Date(localAsUtcMs + 3 * 3600 * 1000); // UTC = Brasília + 3 horas
    }
    // Formato brasileiro: DD/MM/YYYY HH:mm(:ss)
    parts = normalized.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (parts) {
      const day = parseInt(parts[1], 10);
      const month = parseInt(parts[2], 10) - 1;
      const year = parseInt(parts[3], 10);
      const hour = parts[4] ? parseInt(parts[4], 10) : 0;
      const minute = parts[5] ? parseInt(parts[5], 10) : 0;
      const second = parts[6] ? parseInt(parts[6], 10) : 0;

      const localAsUtcMs = Date.UTC(year, month, day, hour, minute, second);
      return new Date(localAsUtcMs + 3 * 3600 * 1000); // UTC = Brasília + 3 horas
    }
  }
  const fallback = new Date(dateValue);
  return isNaN(fallback.getTime()) ? new Date() : fallback;
}

/**
 * Segurança 11/12 (E5): janela da edição com o lado não enviado vindo do registro gravado. Término
 * antes (ou igual) ao início → 400. Nada mudou → não confere.
 */
export function assertJanelaEditada(
  inicioNovo: Date | null | undefined,
  terminoNovo: Date | null | undefined,
  gravado: { data_hora_inicio?: Date | string | null; data_hora_termino?: Date | string | null },
): void {
  if (inicioNovo === undefined && terminoNovo === undefined) return;
  const ini = inicioNovo !== undefined ? inicioNovo : gravado.data_hora_inicio;
  const fim = terminoNovo !== undefined ? terminoNovo : gravado.data_hora_termino;
  if (!ini || !fim) return;
  if (new Date(fim).getTime() <= new Date(ini).getTime()) {
    throw new BadRequestException('"Liberado até" precisa ser depois de "Liberado a partir de".');
  }
}

export function parseLocalTimeToUTCNullable(dateValue: string | Date | undefined | null): Date | null {
  if (!dateValue) return null;
  return parseLocalTimeToUTC(dateValue);
}

/** Tamanho do lote da retenção LGPD (cada ramo: Visitantes e Pessoas). */
const LOTE_RETENCAO = 200;
/** Foto só de registro (visitantes/registro/) sem visita há este prazo: expurgada mesmo com liberação longa. */
const RETENCAO_FOTO_REGISTRO_DIAS = 180;
/** Teto de tempo de uma passada da retenção; o que sobrar fica para o próximo tick. */
const RETENCAO_TETO_MS = 5 * 60 * 1000;

const MSG_DOCUMENTO_DUPLICADO = 'Já existe outra pessoa com este documento neste condomínio.';

@Injectable()
export class VisitantesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VisitantesService.name);
  private retencaoTimer?: NodeJS.Timeout;
  private retencaoInterval?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly facial: FacialService,
    private readonly auditoria: AuditoriaService,
    private readonly tenant: TenantAccessService,
    private readonly realtime: RealtimeGateway,
    // Task 3 (migração Pessoas/Visitas): só usado quando
    // PESSOAS_MIGRATION_ENABLED='true'. Fica por último de propósito — vários
    // specs existentes instanciam VisitantesService com a lista antiga de
    // argumentos (a flag está OFF neles, então chega `undefined` e nunca é
    // desreferenciado). A identidade (PessoasService.obterOuCriar) é
    // resolvida DENTRO de VisitasService.criarVisita — não precisa de uma
    // segunda injeção aqui; só o normalizador estático é usado diretamente
    // (`PessoasService.normalizarDoc`).
    private readonly visitasService: VisitasService,
    // Card ao vivo da portaria remota. Por último e opcional pelo mesmo motivo
    // do visitasService: specs antigos instanciam com a lista curta.
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
    // Declaração de biometria que vem no próprio cadastro (console). Opcional
    // e por último pelo mesmo motivo dos dois acima.
    @Optional() private readonly consentimentosTerceiros?: ConsentimentosTerceirosService,
  ) {}

  /**
   * Grava a declaração de biometria que o operador marcou no próprio
   * cadastro/edição, com o id da PESSOA (o da Visita não casa com nada no
   * sync). Chamado ANTES do sync facial: sem isso o enrolamento corria sem a
   * declaração e o rosto só ia ao terminal na próxima edição.
   *
   * Só operador declara por terceiro (morador não tem a caixa). Campo ausente
   * = nada a gravar (a declaração anterior continua valendo).
   */
  private async registrarConsentimentoDoCadastro(
    dto: { consentimento_biometria?: boolean; consentimento_maior_idade?: boolean },
    alvo: { idCondominio: number; idPessoa: number; tipoPessoa: 'visitante' | 'prestador'; doc?: string | null },
    operador?: JwtPayload,
  ): Promise<boolean> {
    if (dto?.consentimento_biometria === undefined || dto?.consentimento_biometria === null) return false;
    if (!this.consentimentosTerceiros || !operador || !isOperador(operador)) return false;
    const biometria = dto.consentimento_biometria === true;
    const maiorIdade = dto.consentimento_maior_idade === undefined ? biometria : dto.consentimento_maior_idade === true;
    await this.consentimentosTerceiros.registrar({
      idCondominio: Number(alvo.idCondominio),
      tipoPessoa: alvo.tipoPessoa,
      idPessoa: Number(alvo.idPessoa),
      doc: alvo.doc ?? null,
      biometria,
      maiorIdade,
      declaradoPorId: idUsuarioDoToken(operador),
      declaradoPorNome: operador?.user?.name ?? (operador as any)?.nome ?? 'Operador Portaria',
    });
    return true;
  }

  /**
   * Atualiza o card ao vivo sem esperar nem propagar erro: o card é acessório,
   * a resposta ao porteiro/morador nunca depende dele.
   */
  private card(acao: (c: CardAoVivoService) => Promise<unknown>) {
    if (!this.cardAoVivo) return;
    try {
      void acao(this.cardAoVivo).catch((e) =>
        this.logger.warn(`Card ao vivo: ${(e as any)?.message ?? e}`),
      );
    } catch (e) {
      this.logger.warn(`Card ao vivo: ${(e as any)?.message ?? e}`);
    }
  }

  /** Quem respondeu, para o card: porteiro do console não tem Users.id. */
  private quemDoToken(payload?: JwtPayload): QuemRespondeu {
    const idUser = idUsuarioDoToken(payload);
    return { idUser, pelaPortaria: idUser == null };
  }

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    // Rotina diária de retenção/expurgo LGPD (Art. 15 e 16). O tick é
    // horário e o período mínimo é 24 h: a passada que falhou ou parou no teto
    // de tempo com trabalho pendente não marca o período, e a próxima hora
    // continua de onde parou.
    const tick = () =>
      void executarComLock(this.prisma, 'visitantes:retencao', () => this.rodarRetencaoAgendada(), {
        intervaloMinimoMs: 24 * 60 * 60 * 1000,
      });
    this.retencaoTimer = setTimeout(tick, 5 * 60 * 1000);
    this.retencaoInterval = setInterval(tick, 60 * 60 * 1000);
  }

  /**
   * Passada agendada da retenção: true = esvaziou (marca o período de 24 h);
   * false = falhou ou parou no teto de tempo com trabalho pendente (não
   * marca, e o tick da próxima hora tenta de novo).
   */
  async rodarRetencaoAgendada(): Promise<boolean> {
    if (!this.prisma.isConnected) return false;
    try {
      return (await this.expurgarRetencaoVisitantes()).completo;
    } catch (e: any) {
      this.logger.warn(`[LGPD Retenção] Erro na rotina de expurgo: ${e?.message ?? e}`);
      return false;
    }
  }

  onModuleDestroy() {
    if (this.retencaoTimer) clearTimeout(this.retencaoTimer);
    if (this.retencaoInterval) clearInterval(this.retencaoInterval);
  }

  /**
   * Ciclo de vida de retenção de dados pessoais (Art. 15 e 16 da LGPD):
   * Visitas cujo fim (saída; sem ela, fim da autorização; sem os dois, última atividade) é
   * anterior ao prazo de retenção (padrão: 90 dias) têm suas fotos
   * de rosto e documentos removidas fisicamente do Storage e expurgadas do banco (null),
   * preservando o registro histórico auditável da passagem.
   */
  async tickRetencaoDadosVisitantes(diasRetencao = 90): Promise<number> {
    if (!this.prisma.isConnected) return 0;
    try {
      return (await this.expurgarRetencaoVisitantes(diasRetencao)).total;
    } catch (e: any) {
      this.logger.warn(`[LGPD Retenção] Erro na rotina de expurgo: ${e?.message ?? e}`);
      return 0;
    }
  }

  /**
   * Corpo da retenção, em lotes de LOTE_RETENCAO até esvaziar ou até o teto de
   * tempo (`tetoMs`). Antes era um lote de 200 por dia em cada ramo: acima
   * disso o atraso do prazo de 90 dias só crescia. Cada ramo roda pelo menos
   * um lote. Lança em erro (quem chama decide se engole).
   */
  async expurgarRetencaoVisitantes(
    diasRetencao = 90,
    tetoMs = RETENCAO_TETO_MS,
  ): Promise<{ total: number; completo: boolean }> {
    if (!this.prisma.isConnected) return { total: 0, completo: true };
    const limiteRetencao = new Date(Date.now() - diasRetencao * 24 * 60 * 60 * 1000);
    const prazo = Date.now() + tetoMs;

    // Sem `return` antecipado aqui de propósito: um condomínio sem NENHUM
    // Visitantes legado a expurgar (esperado, com a migração avançando)
    // não pode pular o expurgo de Pessoas logo abaixo — foi exatamente
    // esse early-return que, aplicado ingenuamente ao ramo novo, teria
    // recriado o no-op que este fix existe pra eliminar.
    let totalVisitantes = 0;
    let completoVisitantes = false;
    do {
      const r = await this.expurgarLoteVisitantes(limiteRetencao);
      totalVisitantes += r.expurgados;
      if (r.lidos < LOTE_RETENCAO) {
        completoVisitantes = true;
        break;
      }
      // Lote cheio sem nada expurgado: não gira em falso até o teto.
      if (r.expurgados === 0) break;
    } while (Date.now() < prazo);

    if (totalVisitantes > 0) {
      this.logger.log(`[LGPD Retenção] Expurgadas fotos e arquivos de ${totalVisitantes} visitas encerradas há mais de ${diasRetencao} dias.`);
      await this.auditoria.registrar({
        id_condominio: 0,
        usuario_nome: 'Sistema (Rotina LGPD)',
        acao: 'DELETE',
        modulo: 'visitantes',
        descricao: `Expurgo automático de fotografias e biometria de ${totalVisitantes} visitas encerradas há mais de ${diasRetencao} dias.`,
        detalhes: { totalExpurgados: totalVisitantes, prazoDias: diasRetencao },
      });
    }

    // Mesma rotina, agora para Pessoas/Visitas (migração): a foto é da
    // PESSOA (uma identidade, N visitas), não da visita — então o critério
    // não é "esta visita encerrou há mais de 90 dias", é "TODAS as visitas
    // desta pessoa encerraram há mais de 90 dias" (ou ela nunca teve
    // nenhuma visita aberta/agendada). Sem isto, com a flag ligada, toda
    // foto de rosto/documento nasce em Pessoas e o expurgo LGPD vira no-op
    // permanente — o log acima segue dizendo "0 expurgados" para sempre.
    let totalPessoas = 0;
    let completoPessoas = false;
    do {
      const r = await this.expurgarLotePessoas(limiteRetencao);
      totalPessoas += r.expurgados;
      if (r.lidos < LOTE_RETENCAO) {
        completoPessoas = true;
        break;
      }
      if (r.expurgados === 0) break;
    } while (Date.now() < prazo);

    // Fotos só de registro (180 dias sem visita, mesmo com liberação longa).
    let completoRegistro = false;
    do {
      const r = await this.expurgarLoteFotosRegistro();
      totalPessoas += r.expurgados;
      if (r.lidos < LOTE_RETENCAO) {
        completoRegistro = true;
        break;
      }
      if (r.expurgados === 0) break;
    } while (Date.now() < prazo);

    if (totalPessoas > 0) {
      this.logger.log(`[LGPD Retenção] Expurgadas fotos e arquivos de ${totalPessoas} pessoas sem visita aberta há mais de ${diasRetencao} dias.`);
      await this.auditoria.registrar({
        id_condominio: 0,
        usuario_nome: 'Sistema (Rotina LGPD)',
        acao: 'DELETE',
        modulo: 'pessoas',
        descricao: `Expurgo automático de fotografias e biometria de ${totalPessoas} pessoas sem visita aberta há mais de ${diasRetencao} dias.`,
        detalhes: { totalExpurgados: totalPessoas, prazoDias: diasRetencao },
      });
    }

    return { total: totalVisitantes + totalPessoas, completo: completoVisitantes && completoPessoas && completoRegistro };
  }

  /** Um lote do ramo legado (Visitantes). */
  private async expurgarLoteVisitantes(limiteRetencao: Date): Promise<{ lidos: number; expurgados: number }> {
    const paraExpurgo = await this.prisma.visitantes.findMany({
      where: {
        // Liberada com término no futuro (o "Sempre que vier" que não vem há 90 dias): o rosto ainda
        // abre o portão — a foto fica (onda DADOS, item 7).
        NOT: { liberado: 1, data_hora_termino: { gt: new Date() } },
        AND: [
          { OR: [{ foto_pessoa: { not: null } }, { foto_documento: { not: null } }] },
          // Fim da visita: a saída registrada; sem ela, o fim da autorização; sem os dois, a última
          // atividade. Só a saída contava — visita nunca encerrada guardava as fotos para sempre.
          {
            OR: [
              { data_saida: { lte: limiteRetencao } },
              {
                data_saida: null,
                data_hora_termino: { lte: limiteRetencao },
                // checkIn/liberarAcesso reabrem esta mesma linha sem mexer no término: quem está
                // dentro ou acabou de ser liberado não pode perder a foto pelo término antigo.
                updated_at: { lte: limiteRetencao },
                OR: [{ data_entrada: null }, { data_entrada: { lte: limiteRetencao } }],
              },
              {
                data_saida: null,
                data_hora_termino: null,
                created_at: { lte: limiteRetencao },
                // Re-liberar a visita ou salvar foto nova só mexe em updated_at.
                updated_at: { lte: limiteRetencao },
                AND: [
                  { OR: [{ data_entrada: null }, { data_entrada: { lte: limiteRetencao } }] },
                  { OR: [{ data_hora_inicio: null }, { data_hora_inicio: { lte: limiteRetencao } }] },
                ],
              },
            ],
          },
        ],
      },
      select: {
        id: true,
        foto_pessoa: true,
        foto_documento: true,
      },
      take: LOTE_RETENCAO,
    });
    if (paraExpurgo.length === 0) return { lidos: 0, expurgados: 0 };

    const ids = paraExpurgo.map((v) => v.id);
    // `novaVisitaParaPessoa` copia as fotos para a linha nova: arquivo ainda apontado por
    // outra linha Visitantes fora deste lote não é apagado (a linha expurgada é anulada igual).
    const urls = [...new Set(paraExpurgo.flatMap((v) => [v.foto_pessoa, v.foto_documento]).filter((u): u is string => !!u))];
    const emUso = new Set<string>();
    if (urls.length > 0) {
      const outras = await this.prisma.visitantes.findMany({
        where: {
          id: { notIn: ids },
          OR: [{ foto_pessoa: { in: urls } }, { foto_documento: { in: urls } }],
        },
        select: { foto_pessoa: true, foto_documento: true },
      });
      for (const o of outras) {
        if (o.foto_pessoa) emUso.add(o.foto_pessoa);
        if (o.foto_documento) emUso.add(o.foto_documento);
      }
    }

    // Expurga arquivos físicos no Cloudflare R2 / S3
    await Promise.all(
      paraExpurgo.flatMap((v) => [v.foto_pessoa, v.foto_documento])
        .filter((u) => !(u && emUso.has(u)))
        .map((u) => this.storage.deleteUrl(u, PREFIXOS_FOTO_VISITANTE)),
    );

    const resultado = await this.prisma.visitantes.updateMany({
      where: { id: { in: ids } },
      data: {
        foto_pessoa: null,
        foto_documento: null,
      },
    });
    // Sem foto, o sync tira o rosto do terminal (ele ficava lá sem cadastro nenhum).
    for (const id of ids) this.syncDepoisDoExpurgo(() => this.facial.syncVisitante(id), `visitante ${id}`);
    return { lidos: paraExpurgo.length, expurgados: resultado.count };
  }

  /** Um lote do ramo Pessoas/Visitas (migração). */
  private async expurgarLotePessoas(limiteRetencao: Date): Promise<{ lidos: number; expurgados: number }> {
    const paraExpurgo = await this.prisma.pessoas.findMany({
      where: {
        AND: [
          { OR: [{ foto_pessoa: { not: null } }, { foto_documento: { not: null } }] },
          // Última alteração da própria Pessoa (foto nova, edição) fora do prazo — vale também
          // para Pessoa sem nenhuma visita (cancelada/apagada, ou criada sem visita).
          { updated_at: { lte: limiteRetencao } },
        ],
        // Nenhuma visita ainda dentro do prazo — mesmo "fim da visita" do ramo legado.
        NOT: {
          visitas: {
            some: {
              OR: [
                // Liberada com término no futuro (mesmo saída antiga): o rosto ainda abre o portão.
                { liberado: 1, data_hora_termino: { gt: new Date() } },
                { data_saida: { gt: limiteRetencao } },
                { data_saida: null, data_hora_termino: { gt: limiteRetencao } },
                // Sem saída e com atividade recente, qualquer que seja o término: a passagem nova
                // (liberar/check-in) copia o término antigo da visita de origem.
                {
                  data_saida: null,
                  OR: [
                    { created_at: { gt: limiteRetencao } },
                    { data_entrada: { gt: limiteRetencao } },
                    { data_hora_inicio: { gt: limiteRetencao } },
                    { updated_at: { gt: limiteRetencao } },
                  ],
                },
              ],
            },
          },
        },
      },
      select: { id: true, foto_pessoa: true, foto_documento: true },
      take: LOTE_RETENCAO,
    });

    if (paraExpurgo.length === 0) return { lidos: 0, expurgados: 0 };

    let totalExpurgado = 0;
    for (const pessoa of paraExpurgo) {
      const resultado = await this.prisma.pessoas.updateMany({
        where: {
          id: pessoa.id,
          foto_pessoa: pessoa.foto_pessoa,
          foto_documento: pessoa.foto_documento,
        },
        data: { foto_pessoa: null, foto_documento: null },
      });
      if (resultado.count > 0) {
        totalExpurgado += resultado.count;
        await Promise.all([
          this.storage.deleteUrl(pessoa.foto_pessoa, PREFIXOS_FOTO_VISITANTE),
          this.storage.deleteUrl(pessoa.foto_documento, PREFIXOS_FOTO_VISITANTE),
        ]);
        // Sem foto, o sync tira o rosto do terminal.
        this.syncDepoisDoExpurgo(() => this.facial.syncPessoa(pessoa.id), `pessoa ${pessoa.id}`);
      }
    }

    return { lidos: paraExpurgo.length, expurgados: totalExpurgado };
  }

  /**
   * Foto só de REGISTRO (o snapshot da chamada em visitantes/registro/, que não é rosto) de quem
   * não tem visita há RETENCAO_FOTO_REGISTRO_DIAS: sai mesmo com uma liberação longa ainda valendo
   * (R-lgpd). Só `foto_pessoa`; o documento segue a regra dos 90 dias.
   */
  private async expurgarLoteFotosRegistro(): Promise<{ lidos: number; expurgados: number }> {
    const limite = new Date(Date.now() - RETENCAO_FOTO_REGISTRO_DIAS * 24 * 60 * 60 * 1000);
    const paraExpurgo = await this.prisma.pessoas.findMany({
      where: {
        foto_pessoa: { contains: `${PASTA_FOTO_REGISTRO}/` },
        updated_at: { lte: limite },
        NOT: {
          visitas: {
            some: {
              OR: [
                { created_at: { gt: limite } },
                { data_entrada: { gt: limite } },
                { data_saida: { gt: limite } },
                { data_hora_inicio: { gt: limite } },
                // Dentro agora (entrou e não saiu): fica.
                { data_entrada: { not: null }, data_saida: null },
              ],
            },
          },
        },
      },
      select: { id: true, foto_pessoa: true },
      take: LOTE_RETENCAO,
    });
    let expurgados = 0;
    for (const p of paraExpurgo) {
      if (!ehFotoSoDeRegistro(p.foto_pessoa)) continue;
      const r = await this.prisma.pessoas.updateMany({
        where: { id: p.id, foto_pessoa: p.foto_pessoa },
        data: { foto_pessoa: null },
      });
      if (r.count > 0) {
        expurgados += r.count;
        await this.storage.deleteUrl(p.foto_pessoa, PREFIXOS_FOTO_VISITANTE);
      }
    }
    return { lidos: paraExpurgo.length, expurgados };
  }

  /** Sync facial depois do expurgo: nunca lança nem segura a rotina. */
  private syncDepoisDoExpurgo(sync: () => Promise<unknown> | undefined, quem: string) {
    try {
      void Promise.resolve(sync()).catch((err) => this.logger.warn(`[LGPD Retenção] Sync facial ${quem} falhou: ${err?.message ?? err}`));
    } catch (err: any) {
      this.logger.warn(`[LGPD Retenção] Sync facial ${quem} falhou: ${err?.message ?? err}`);
    }
  }

  /**
   * `fotoNova` (Entrega A): este pedido gravou uma foto_pessoa não vazia e diferente da anterior — a foto é
   * avaliada (caixa do rosto no cache, para o recorte do terminal) antes do sync, com teto de espera.
   */
  private fireFacialSync(idVisitante: number, fotoNova = false) {
    (fotoNova ? this.facial.syncDepoisDeFotoNova('visitante', idVisitante) : this.facial.syncVisitante(idVisitante))
      .catch((err) => this.logger.warn(`Sync facial visitante ${idVisitante} falhou: ${err?.message ?? err}`));
  }

  /**
   * Verifica se o usuário autenticado pode operar sobre um visitante.
   *
   * Os endpoints "globais" de visitantes (check-in, liberar, check-out, get,
   * detalhes, update) recebem o id do visitante por body/query e NÃO passam
   * pela URL /condominios/:idCondominio — então o TenantGuard se autodesliga.
   * Sem esta checagem, um porteiro/síndico de um condomínio pode ler ou
   * manipular (incluindo LIBERAR acesso físico) visitante de outro condomínio
   * só chutando o id (IDOR cross-tenant).
   *
   * Resolve o vínculo conforme o tipo de token:
   * - Porteiro/portaria-web: id_condominio fixo no JWT → compara direto.
   * - Síndico mobile (JWT sem id_condominio): valida via Sindicos_Condominios.
   * - Morador mobile: valida que o apartamento do visitante está em
   *   Apartamentos_Users do usuário.
   *
   * @returns o visitante carregado (evita refazer o findUnique no caller).
   */
  private async verificarSeBloqueado(idCondominio: number, nome: string, doc?: string | null): Promise<boolean> {
    const docRef = doc?.trim();
    const whereBlock: any = {
      id_condominio: Number(idCondominio),
      bloqueado: 1,
    };
    if (docRef) {
      whereBlock.OR = [
        { doc_identificacao: docRef },
        { nome: { equals: nome?.trim() } },
      ];
    } else {
      whereBlock.nome = { equals: nome?.trim() };
    }
    const check = await this.prisma.visitantes.findFirst({ where: whereBlock });
    return !!check;
  }

  /**
   * Flag `cadastrar_visitante` do funcionário do app nas ESCRITAS sobre uma
   * visita que já existe (editar, excluir) — mesmo critério do create() e dos
   * prestadores (update/remove). Só funcionário é afetado (o helper central
   * retorna cedo para os demais). Sem payload é chamada interna: não cobra.
   */
  private async assertFlagCadastrarVisitante(idCondominio: number, payload?: JwtPayload): Promise<void> {
    if (!payload) return;
    await this.tenant.assertPermissaoFuncionario(idCondominio, 'cadastrar_visitante', payload);
  }

  private async assertPodeAcessarVisitante(idVisitante: number, payload?: JwtPayload) {
    const v = await this.prisma.visitantes.findUnique({ where: { id: Number(idVisitante) } });
    if (!v) throw new NotFoundException('Visitante não encontrado.');

    // Sem payload (chamada interna/sistema): não bloqueia. Endpoints HTTP
    // sempre passam o payload, então isso só vale para uso programático.
    if (!payload) return v;

    // Para morador mobile, "pertencer ao condomínio" não basta: o visitante
    // tem que ser de um APTO vinculado a ele. Porteiro/portaria-web e síndico
    // são cobertos pelo helper central (id_condominio do JWT / vínculo de
    // síndico).
    //
    // Funcionário NÃO entra aqui: ele é equipe do condomínio, não morador — a
    // maioria sequer tem apartamento, então esta regra os bloqueava em tudo.
    // O que limita funcionário é o flag `cadastrar_visitante` da ficha dele,
    // conferido nas ações de escrita (mesmo critério dos prestadores).
    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';

    if (ehMoradorMobile) {
      const userId = idUsuarioDoToken(payload);
      if (!userId) throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');
      const vinculoApto = await this.prisma.apartamentos_Users.findFirst({
        where: { id_user: userId, id_apto: v.id_apartamento },
        select: { id_apto: true },
      });
      if (!vinculoApto) {
        throw new ForbiddenException('Acesso negado: este visitante não pertence a você.');
      }
      return v;
    }

    // Porteiro/portaria-web e síndico: vínculo a nível de condomínio.
    await this.tenant.assertCondominio(v.id_condominio, payload);
    return v;
  }

  /**
   * Dados da visita para a credencial dinâmica (link do passe do visitante).
   *
   * Quem pode é decidido pelas mesmas travas das outras ações sobre a visita:
   * `assertPodeAcessarVisita` com a migração ligada (`id` de `Visitas`) e
   * `assertPodeAcessarVisitante` desligada (`id` de `Visitantes`) — o mesmo
   * `id` que a lista do app já usa. Sem payload é chamada interna: não cobra.
   */
  async referenciaParaCredencial(
    id: number,
    payload?: JwtPayload,
  ): Promise<{
    espaco: 'visita' | 'visitante';
    id: number;
    id_condominio: number;
    nome: string;
    codigo_acesso: string | null;
    id_apartamento: number | null;
    data_hora_inicio: Date | null;
    data_hora_termino: Date | null;
    bloco: string | null;
    apto: string | null;
    /** Visita (ou, com a migração, a pessoa) bloqueada. */
    bloqueado: boolean;
    liberado: number | null;
    auth_status: string | null;
  }> {
    const migrado = pessoasMigrationEnabled(this.prisma);
    const v: any = migrado
      ? await this.assertPodeAcessarVisita(id, payload)
      : await this.assertPodeAcessarVisitante(id, payload);
    const apartamento = v.id_apartamento
      ? await this.prisma.apartamentos.findUnique({
          where: { id: Number(v.id_apartamento) },
          select: { bloco: true, apto: true },
        })
      : null;
    // Com a migração o bloqueio também mora na pessoa (o leitor confere os dois).
    const pessoaBloqueada =
      migrado && v.id_pessoa != null
        ? (await this.prisma.pessoas.findUnique({ where: { id: Number(v.id_pessoa) }, select: { bloqueado: true } }))
            ?.bloqueado === 1
        : false;
    return {
      espaco: migrado ? 'visita' : 'visitante',
      id: v.id,
      id_condominio: v.id_condominio,
      nome: (migrado ? v.pessoa?.nome : v.nome) ?? '',
      codigo_acesso: v.codigo_acesso ?? null,
      id_apartamento: v.id_apartamento != null ? Number(v.id_apartamento) : null,
      data_hora_inicio: v.data_hora_inicio ?? null,
      data_hora_termino: v.data_hora_termino ?? null,
      bloco: apartamento?.bloco ?? null,
      apto: apartamento?.apto ?? null,
      bloqueado: v.bloqueado === 1 || pessoaBloqueada,
      liberado: v.liberado ?? null,
      auth_status: v.auth_status ?? null,
    };
  }

  /**
   * Valida que o usuário pode cadastrar/mover uma visita PARA este apartamento.
   *
   * O apto vem do corpo da requisição. Sem esta checagem, o morador cadastrava
   * visitante no apartamento do vizinho: a visita gera PIN de acesso e enrola
   * no terminal facial, então a autorização ficava registrada na unidade errada
   * — acesso concedido em nome de quem não pediu.
   *
   * Staff/síndico segue podendo lançar para qualquer apto do condomínio deles;
   * o que se exige é que o apartamento pertença a esse condomínio.
   */
  private async assertPodeUsarApartamento(
    idApartamento: number | undefined,
    payload?: JwtPayload,
  ): Promise<void> {
    if (!payload || !idApartamento) return;

    const apto = await this.prisma.apartamentos.findUnique({
      where: { id: Number(idApartamento) },
      select: { id: true, id_condominio: true },
    });
    if (!apto) throw new BadRequestException('Apartamento não encontrado.');

    // Cobre porteiro/portaria-web (id_condominio no JWT) e síndico (vínculo).
    await this.tenant.assertCondominio(apto.id_condominio, payload);

    // Mesma definição do assertPodeAcessarVisitante: funcionário é equipe, não
    // morador. Sem isso as duas regras divergiam e um funcionário podia agir
    // sobre a visita mas não escolher o apartamento dela.
    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';
    if (!ehMoradorMobile) return;

    const userId = idUsuarioDoToken(payload);
    if (!userId) throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');

    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: userId, id_apto: apto.id },
      select: { id_apto: true },
    });
    if (!vinculo) {
      throw new ForbiddenException('Acesso negado: este apartamento não pertence a você.');
    }
  }

  /**
   * Valida que o usuário autenticado pode CRIAR registros num condomínio.
   * Usado no `insert`/`validarCodigo`, que recebem id_condominio direto do
   * body/query — sem esta checagem, daria para operar em condomínio alheio.
   */
  async assertUsuarioNoCondominio(idCondominio: number, payload?: JwtPayload): Promise<void> {
    if (!payload) return;
    if (!Number(idCondominio)) throw new BadRequestException('Condomínio inválido.');
    await this.tenant.assertCondominio(Number(idCondominio), payload);
  }

  /**
   * Entrega A: a foto do pedido é nova (avaliar antes do sync)? Upload agora (data URL) é; URL que já é foto de um
   * cadastro (reaproveitada) não é. Erro ao consultar conta como nova (no pior caso, uma avaliação a mais).
   */
  private async fotoDoPedidoEhNova(enviada: unknown, gravada: string | null, reaproveitaveis: Gravados): Promise<boolean> {
    if (!gravada) return false;
    if (typeof enviada === 'string' && this.storage.isDataUrl(enviada)) return true;
    try {
      const lista = typeof reaproveitaveis === 'function' ? await reaproveitaveis() : reaproveitaveis;
      const semQuery = (v: unknown) => (typeof v === 'string' ? v.split(/[?#]/)[0] : v);
      return !(lista ?? []).some((g) => !!g && semQuery(g) === semQuery(gravada));
    } catch {
      return true;
    }
  }

  /**
   * `gravados`: fotos que a pessoa já tem (ou o que o servidor deixaria
   * herdar). URL do bucket fora disso é recusada — a API assina toda URL do
   * bucket que devolve (StorageService.exigirArquivoDoRegistro).
   */
  private async resolveFoto(value: string | undefined | null, gravados: Gravados): Promise<string | null> {
    // Vazio (null/undefined/"") vira null — "" contaria como "tem foto".
    if (!value) return null;
    if (this.storage.isDataUrl(value)) {
      return (await this.storage.uploadDataUrl(value, 'visitantes')) ?? null;
    }
    await this.storage.exigirArquivoDoRegistro(value, gravados);
    return value;
  }

  /**
   * Fotos que o cliente pode reenviar ao CRIAR uma visita (caminho legado): as
   * da visita anterior que ele reaproveita (`id_anterior`, o "liberar de novo"
   * do app) e as da pessoa achada pelo documento (o "reutilizar" da portaria
   * e a herança que o próprio `create()` faz). Morador só alcança registros
   * dos apartamentos dele — o mesmo recorte das buscas do `create()`.
   */
  private fotosReaproveitaveisLegado(dto: CreateVisitanteDto, aptos: number[] | undefined): Gravados {
    return umaVez(async () => {
      const fotos: unknown[] = [];
      const recorte = aptos ? { id_apartamento: { in: aptos } } : {};
      if (dto.id_anterior) {
        const anterior = await this.prisma.visitantes.findFirst({
          where: { id: Number(dto.id_anterior), id_condominio: Number(dto.id_condominio), ...recorte },
          select: { foto_pessoa: true, foto_documento: true },
        });
        if (anterior) fotos.push(anterior.foto_pessoa, anterior.foto_documento);
      }
      // Mesmos candidatos de `buscarPessoa` (documento; sem documento, o nome).
      const docNorm = dto.doc_identificacao?.trim();
      const nomeNorm = (dto.nome_anterior || dto.nome)?.trim();
      if (docNorm || nomeNorm) {
        const mesmaPessoa = await this.prisma.visitantes.findMany({
          where: {
            id_condominio: Number(dto.id_condominio),
            ...recorte,
            ...(docNorm ? { doc_identificacao: docNorm } : { nome: nomeNorm }),
          },
          select: { foto_pessoa: true, foto_documento: true },
          orderBy: { created_at: 'desc' },
          take: 20,
        });
        for (const r of mesmaPessoa) fotos.push(r.foto_pessoa, r.foto_documento);
      }
      // "Liberar novamente" do app reenvia a foto de um registro "irmão" (CPF
      // com/sem máscara, nome sem caixa, mesma foto): vale a chave que já é
      // foto de algum registro do condomínio — do morador, nos aptos dele.
      for (const url of this.urlsDoBucketEnviadas(dto)) {
        const dono = await this.prisma.visitantes.findFirst({
          where: {
            id_condominio: Number(dto.id_condominio),
            ...recorte,
            OR: [{ foto_pessoa: url }, { foto_documento: url }],
          },
          select: { foto_pessoa: true, foto_documento: true },
        });
        if (dono) fotos.push(dono.foto_pessoa, dono.foto_documento);
      }
      return fotos;
    });
  }

  /** Fotos do corpo que são URL do nosso bucket, na forma canônica gravada no banco. */
  private urlsDoBucketEnviadas(dto: CreateVisitanteDto): string[] {
    return [dto.foto_pessoa, dto.foto_documento]
      .filter((v) => this.storage.ehArquivoDoBucket(v))
      .map((v) => this.storage.normalizarUrl(v) as string);
  }

  /** Mesmo que `fotosReaproveitaveisLegado`, no caminho Pessoas/Visitas. */
  private fotosReaproveitaveisPessoas(dto: CreateVisitanteDto, aptos: number[] | undefined): Gravados {
    return umaVez(async () => {
      const fotos: unknown[] = [];
      if (dto.id_anterior) {
        const anterior = await this.prisma.visitas.findFirst({
          where: {
            id: Number(dto.id_anterior),
            id_condominio: Number(dto.id_condominio),
            ...(aptos ? { id_apartamento: { in: aptos } } : {}),
          },
          select: { pessoa: { select: { foto_pessoa: true, foto_documento: true } } },
        });
        if (anterior?.pessoa) fotos.push(anterior.pessoa.foto_pessoa, anterior.pessoa.foto_documento);
      }
      const doc = PessoasService.normalizarDoc(dto.doc_identificacao);
      if (doc) {
        const mesma = await this.prisma.pessoas.findFirst({
          where: {
            id_condominio: Number(dto.id_condominio),
            doc_identificacao: doc,
            ...(aptos ? { visitas: { some: { id_apartamento: { in: aptos } } } } : {}),
          },
          select: { foto_pessoa: true, foto_documento: true },
        });
        if (mesma) fotos.push(mesma.foto_pessoa, mesma.foto_documento);
      }
      for (const url of this.urlsDoBucketEnviadas(dto)) {
        const dona = await this.prisma.pessoas.findFirst({
          where: {
            id_condominio: Number(dto.id_condominio),
            OR: [{ foto_pessoa: url }, { foto_documento: url }],
            ...(aptos ? { visitas: { some: { id_apartamento: { in: aptos } } } } : {}),
          },
          select: { foto_pessoa: true, foto_documento: true },
        });
        if (dona) fotos.push(dona.foto_pessoa, dona.foto_documento);
      }
      return fotos;
    });
  }

  /**
   * Carrega contexto rico de um visitante para a auditoria: apto, bloco,
   * tipo (visitante/prestador), morador que convidou, janela de visita.
   *
   * O `detalhes` do auditLog mostra isso pro operador entender de relance:
   * "quem foi liberado, em qual apto, por quem, em que data".
   */
  private async carregarContextoVisitante(idVisitante: number) {
    const v = await this.prisma.visitantes.findUnique({
      where: { id: idVisitante },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
      },
    });
    if (!v) return null;

    // Morador que convidou (campo `user` em Visitantes = id_user do morador)
    let convidadoPor: { id: number; nome: string | null } | null = null;
    if (v.user) {
      const u = await this.prisma.users.findUnique({
        where: { id: v.user },
        select: { id: true, name: true },
      });
      if (u) convidadoPor = { id: u.id, nome: u.name };
    }

    const tipoLabel = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const fmtDate = (d: Date | null) =>
      d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : null;

    return {
      visitante: {
        id: v.id,
        nome: v.nome,
        documento: v.doc_identificacao,
        tipo: tipoLabel,
      },
      apartamento: v.apartamento
        ? {
            id: v.id_apartamento,
            bloco: v.apartamento.bloco,
            numero: v.apartamento.apto,
            label: rotuloAptoBloco(v.apartamento.apto, v.apartamento.bloco),
          }
        : null,
      convidadoPor,
      janela: {
        inicio: fmtDate(v.data_hora_inicio as any),
        termino: fmtDate(v.data_hora_termino as any),
      },
      status: {
        liberado: v.liberado === 1,
        dataEntrada: fmtDate(v.data_entrada as any),
        dataSaida: fmtDate(v.data_saida as any),
        // PIN/QR é credencial de acesso físico: o log só diz se existe.
        temCodigoAcesso: !!v.codigo_acesso,
      },
    };
  }

  async findAll(idCondominio: number, search?: string) {
    if (!this.prisma.isConnected) {
      const mocks = [
        {
          id: 101,
          nome: 'Carlos Eduardo Pereira',
          doc_identificacao: 'RG 45.123.890-X',
          data_hora_inicio: new Date(),
          data_hora_termino: null,
          is_visitante: 1,
          is_prestador: 0,
          id_apartamento: 1,
          id_condominio: Number(idCondominio),
          created_at: new Date(),
          apartamento: { bloco: 'A', apto: '101' },
        },
        {
          id: 102,
          nome: 'Instalação Vivo Fibra (Técnico Marcos)',
          doc_identificacao: 'CPF 234.567.890-12',
          data_hora_inicio: new Date(Date.now() - 3600000),
          data_hora_termino: null,
          is_visitante: 0,
          is_prestador: 1,
          id_apartamento: 4,
          id_condominio: Number(idCondominio),
          created_at: new Date(Date.now() - 3600000),
          apartamento: { bloco: 'B', apto: '202' },
        },
        {
          id: 103,
          nome: 'Ana Julia Souza',
          doc_identificacao: 'RG 12.345.678-9',
          data_hora_inicio: new Date(Date.now() - 86400000),
          data_hora_termino: new Date(Date.now() - 72000000),
          is_visitante: 1,
          is_prestador: 0,
          id_apartamento: 15,
          id_condominio: Number(idCondominio),
          created_at: new Date(Date.now() - 86400000),
          apartamento: { bloco: 'A', apto: '504' },
        },
      ];

      if (search) {
        const s = search.toLowerCase();
        return mocks.filter(
          (m) =>
            m.nome.toLowerCase().includes(s) ||
            (m.doc_identificacao && m.doc_identificacao.toLowerCase().includes(s)),
        );
      }
      return mocks;
    }

    if (pessoasMigrationEnabled(this.prisma)) {
      return this.findAllViaPessoasVisitas(idCondominio, search);
    }

    return this.prisma.visitantes.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(search
          ? {
              OR: [
                { nome: { contains: search } },
                { doc_identificacao: { contains: search } },
              ],
            }
          : {}),
      },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
    });
  }

  async findOne(id: number, payload?: JwtPayload) {
    if (!this.prisma.isConnected) {
      return {
        id,
        nome: 'Carlos Eduardo Pereira',
        doc_identificacao: 'RG 45.123.890-X',
        data_hora_inicio: new Date(),
        data_hora_termino: null,
        is_visitante: 1,
        is_prestador: 0,
        id_apartamento: 1,
        id_condominio: 1,
        created_at: new Date(),
        apartamento: { bloco: 'A', apto: '101' },
      };
    }

    if (pessoasMigrationEnabled(this.prisma)) {
      return this.findOneViaPessoasVisitas(id, payload);
    }

    // Autorização de tenant (vaza doc/RG/CPF e fotos se não checar).
    await this.assertPodeAcessarVisitante(id, payload);

    const v = await this.prisma.visitantes.findUnique({
      where: { id: Number(id) },
      include: { apartamento: { select: { bloco: true, apto: true } } },
    });
    if (!v) throw new NotFoundException('Visitante não encontrado.');
    return this.semCamposSensiveis(v, this.respostaParaMorador(payload));
  }

  /**
   * Busca um cadastro anterior da mesma pessoa no condomínio.
   * Critério: mesmo documento (normalizado) OU mesmo nome (case insensitive)
   * quando documento não é informado.
   * Retorna o registro mais informativo (com foto e face_id sincronizado de
   * preferência) para que possa ser reutilizado.
   */
  async buscarPessoa(idCondominio: number, doc?: string, nome?: string, aptos?: number[]) {
    if (!this.prisma.isConnected) return null;

    const docNorm = doc?.trim();
    const nomeNorm = nome?.trim();
    if (!docNorm && !nomeNorm) return null;

    const candidatos = await this.prisma.visitantes.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(aptos ? { id_apartamento: { in: aptos } } : {}),
        OR: [
          ...(docNorm ? [{ doc_identificacao: docNorm }] : []),
          ...(nomeNorm && !docNorm ? [{ nome: nomeNorm }] : []),
        ],
      },
      orderBy: { created_at: 'desc' },
      take: 20,
    });

    if (candidatos.length === 0) return null;

    // Prioriza candidato com foto_pessoa + face_sync_status='synced'
    const score = (v: typeof candidatos[number]) => {
      let s = 0;
      if (v.face_sync_status === 'synced') s += 100;
      if (v.face_id) s += 50;
      if (v.foto_pessoa) s += 30;
      if (v.foto_documento) s += 10;
      return s;
    };
    candidatos.sort((a, b) => score(b) - score(a));
    const melhor = candidatos[0];

    return {
      id: melhor.id,
      nome: melhor.nome,
      doc_identificacao: melhor.doc_identificacao,
      foto_pessoa: melhor.foto_pessoa,
      foto_documento: melhor.foto_documento,
      face_id: melhor.face_id,
      face_sync_status: melhor.face_sync_status,
      face_enrolled_at: melhor.face_enrolled_at?.toISOString() ?? null,
      totalVisitasAnteriores: candidatos.length,
      dias_semana: melhor.dias_semana ?? null,
      categorias: melhor.categorias ?? null,
      bloqueado: candidatos.some((v) => v.bloqueado === 1) ? 1 : 0,
    };
  }

  /**
   * Lista pessoas únicas no condomínio (agrupadas por documento, ou pelo
   * nome quando documento não existe). Cada pessoa é "1 linha", com o
   * registro principal escolhido por relevância e contadores agregados.
   *
   * Substitui o conceito anterior de "1 visita = 1 linha" — agora a lista
   * mostra pessoas e o card de detalhes (modal) mostra todas as visitas.
   */
  async listarPessoas(idCondominio: number, search?: string) {
    // O documento sai mascarado (`***.***.*88-52`) para qualquer papel: a tela só o escondia
    // com CSS e o GET entregava o de todos os visitantes. Busca e agrupamento rodam sobre o
    // valor cheio (abaixo); o valor inteiro vem por `revelarDocumentoPessoa`, auditado.
    const lista: any[] = await this.listarPessoasSemMascara(idCondominio, search);
    return lista.map((p) => ({
      ...p,
      doc_identificacao: p.doc_identificacao ? mascararDocumento(String(p.doc_identificacao)) : p.doc_identificacao,
    }));
  }

  /**
   * Documento cheio de uma pessoa (o olho da lista). `idPessoaRef` é o mesmo de
   * editar/remover: `Pessoas.id` com a migração ligada, `Visitantes.id` no legado.
   * Pessoa de outro condomínio é 404; o acesso registra DOCUMENTO_REVELADO sem o valor.
   */
  async revelarDocumentoPessoa(
    idCondominio: number,
    idPessoaRef: number,
    payload?: JwtPayload,
  ): Promise<{ documento: string | null }> {
    const ref: any = pessoasMigrationEnabled(this.prisma)
      ? await this.prisma.pessoas.findUnique({ where: { id: Number(idPessoaRef) } })
      : await this.prisma.visitantes.findUnique({ where: { id: Number(idPessoaRef) } });
    if (!ref || Number(ref.id_condominio) !== Number(idCondominio)) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }
    await this.auditoria.registrar({
      id_condominio: Number(idCondominio),
      usuario_nome: payload?.nome ?? 'Portaria',
      acao: 'DOCUMENTO_REVELADO',
      modulo: 'visitantes',
      entidade_id: Number(idPessoaRef),
      descricao: `Viu o documento completo de "${ref.nome}"`,
    });
    return { documento: ref.doc_identificacao ?? null };
  }

  private async listarPessoasSemMascara(idCondominio: number, search?: string) {
    if (!this.prisma.isConnected) {
      return [];
    }

    // Autorização/pedido/PIN só dão prioridade enquanto VALEM. Uma autorização
    // do morador vencida sem uso (ou um pedido sem resposta, ou um PIN com a
    // janela encerrada) ficava para sempre como a visita "principal" e passava
    // na frente das visitas de hoje: a linha voltava a "Autorização expirada"
    // depois de cada baixa e a portaria não tinha como pedir de novo.
    const agoraScore = Date.now();
    const pedidoPendenteAtual = (v: any) => {
      if (v?.auth_status !== 'pendente') return false;
      const ref = v.auth_solicitado_em ?? v.created_at;
      return agoraScore - (ref ? new Date(ref).getTime() : 0) <= AUTORIZACAO_EXPIRACAO_MS;
    };
    // Sem término = vencida (segurança 11/12, A1), salvo para a saída de quem está dentro.
    const pinVigente = (v: any) =>
      Boolean(v?.codigo_acesso) &&
      !v.data_saida &&
      (v.data_hora_termino
        ? new Date(v.data_hora_termino).getTime() + TOLERANCIA_JANELA_MS >= agoraScore
        : !!v.data_entrada);
    // Vigência da janela da visita (mesma leitura da tela: janelaEncerrada/agendado).
    const janelaEncerrada = (v: any) =>
      !!v?.data_hora_termino && new Date(v.data_hora_termino).getTime() + TOLERANCIA_JANELA_MS < agoraScore;
    // Mantém a liberação na saída (mesma regra de mantemLiberadoNaSaida, com a vaga).
    // Segurança 11/12 (A9): a mesma regra da saída (vale além de hoje), não "tem dias marcados".
    const acessoContinuo = (v: any, temVaga: boolean) => mantemLiberadoNaSaida(v, agoraScore, temVaga);
    const janelaFutura = (v: any) =>
      !!v?.data_hora_inicio && new Date(v.data_hora_inicio).getTime() > agoraScore;
    const dentro = (v: any) => !!v?.data_entrada && !v.data_saida;
    // Selo "PIN": só o PIN que o terminal/Validar PIN aceitaria (janela não
    // encerrada e visita liberada) ou que serve para a saída de quem está dentro.
    const pinAtivo = (v: any) => pinVigente(v) && (v.liberado === 1 || dentro(v));
    const score = (v: any) => {
      if (v.data_entrada && !v.data_saida) return 1000; // No condomínio agora
      if (isAutorizacaoAtual(v, agoraScore)) return 900; // Autorizado pelo morador (ainda válido)
      if (pedidoPendenteAtual(v)) return 850;            // Aguardando morador (pedido recente)
      if (pinVigente(v) && v.liberado === 1) return 800; // PIN ativo e liberado!
      if (pinVigente(v)) return 500;                     // PIN ativo / agendado
      const created = v.created_at ? new Date(v.created_at).getTime() : 0;
      return created / 1e10;
    };

    if (pessoasMigrationEnabled(this.prisma)) {
      const pessoasCadastradas = await this.prisma.pessoas.findMany({
        where: {
          id_condominio: Number(idCondominio),
          ...(search
            ? {
                OR: [
                  { nome: { contains: search } },
                  // 3+ dígitos: a lista sai mascarada, então o CPF só se acha aqui.
                  ...termosBuscaDocumento(search).map((t) => ({ doc_identificacao: { contains: t } })),
                ],
              }
            : {}),
        },
        include: {
          // Só as visitas mais recentes de cada pessoa: a recarga da portaria
          // (20 s, e 4 s com pedido aberto) baixava o histórico inteiro. As
          // ainda em aberto vêm logo abaixo, mesmo antigas; o total, da contagem.
          visitas: {
            include: {
              apartamento: { select: { id: true, bloco: true, apto: true } },
            },
            orderBy: [{ created_at: 'desc' }],
            take: VISITAS_POR_PESSOA_NA_LISTA,
          },
          _count: { select: { visitas: true } },
        },
        orderBy: [{ created_at: 'desc' }],
      });

      // Visitas em aberto (dentro, liberada, pedido pendente ou PIN) que
      // ficaram fora do recorte acima: decidem o estado da linha.
      if (pessoasCadastradas.length) {
        const abertas: any[] =
          (await this.prisma.visitas.findMany({
            where: {
              id_condominio: Number(idCondominio),
              id_pessoa: { in: pessoasCadastradas.map((p) => p.id) },
              OR: [
                {
                  data_saida: null,
                  OR: [
                    { data_entrada: { not: null } },
                    { liberado: 1 },
                    { auth_status: 'pendente' },
                    { codigo_acesso: { not: null } },
                  ],
                },
                // Já usada, mas a saída manteve a liberação (prestador,
                // recorrente, vaga vigente) e a janela não terminou.
                {
                  data_saida: { not: null },
                  liberado: 1,
                  OR: [
                    { data_hora_termino: null },
                    { data_hora_termino: { gte: new Date(agoraScore - TOLERANCIA_JANELA_MS) } },
                    { vagas: { some: { ativo: 1, ...whereVagaVigente() } } },
                  ],
                },
              ],
            },
            include: { apartamento: { select: { id: true, bloco: true, apto: true } } },
          })) ?? [];
        const porPessoa = new Map(pessoasCadastradas.map((p) => [p.id, p]));
        for (const v of abertas) {
          const p: any = porPessoa.get(v.id_pessoa);
          if (p && !(p.visitas ?? []).some((x: any) => x.id === v.id)) (p.visitas ??= []).push(v);
        }
      }
      // Visitas por pessoa e unidade (o recorte acima não serve para contar).
      const contagemUnidade = new Map<string, number>();
      if (pessoasCadastradas.length) {
        const grupos = await this.prisma.visitas.groupBy({
          by: ['id_pessoa', 'id_apartamento'],
          where: { id_condominio: Number(idCondominio), id_pessoa: { in: pessoasCadastradas.map((p) => p.id) } },
          _count: { _all: true },
        });
        for (const g of (grupos ?? []) as any[]) {
          contagemUnidade.set(`${g.id_pessoa}:${g.id_apartamento}`, g._count?._all ?? 0);
        }
      }

      // A flag sozinha decide a fonte: mesmo que a busca acima volte vazia
      // (condomínio recém-migrado, ou filtro de busca sem resultado), o
      // retorno é o resultado do caminho novo — nunca cai para Visitantes
      // "porque não achou nada". Misturar fonte pela presença de dados é
      // exatamente o que fazia a lista sumir silenciosamente.
      {
        const idsVisitas = pessoasCadastradas.flatMap((p) => p.visitas?.map((v) => v.id) ?? []);
        const vagasAtivas = idsVisitas.length && this.prisma.vagas
          ? await this.prisma.vagas.findMany({
              where: { id_visita: { in: idsVisitas }, ativo: 1, ...whereVagaVigente() },
              include: { titular: { select: { nome: true } } },
            })
          : [];
        const vagaPorVisita = new Map<number, string | null>();
        for (const vg of vagasAtivas) {
          if (vg.id_visita != null) {
            vagaPorVisita.set(vg.id_visita, vg.titular?.nome ?? null);
          }
        }

        const now = Date.now();

        return pessoasCadastradas.map((p) => {
          const arr = p.visitas ?? [];
          arr.sort((a, b) => score(b) - score(a));
          const principal = arr[0] as any;

          const noLocal = arr.some((r) => r.data_entrada && !r.data_saida);
          // Segurança 11/12 (E4): o bloqueio não zera mais `liberado` nem o PIN — a lista trata bloqueado
          // como sem acesso (o portão barra), o mesmo rótulo de antes.
          const bloqueadoAgora = p.bloqueado === 1 || arr.some((r: any) => r.bloqueado === 1);
          const temPinAtivo = !bloqueadoAgora && arr.some(pinAtivo);
          const totalVisitas = (p as any)._count?.visitas ?? arr.length;

          const ultEntrada = arr
            .map((r) => r.data_entrada)
            .filter((d): d is Date => !!d)
            .sort((a, b) => b.getTime() - a.getTime())[0];

          const ultSaida = arr
            .map((r) => r.data_saida)
            .filter((d): d is Date => !!d)
            .sort((a, b) => b.getTime() - a.getTime())[0];

          const apto = principal?.apartamento;
          const aptoStr = apto ? rotuloAptoBloco(apto.apto, apto.bloco) || null : null;

          const origemDias = origemDiasSemana(arr);
          const diasSemanaPessoa = origemDias.dias_semana;
          const categoriasPessoa =
            arr.map((r) => r.categorias).find((c) => c && String(c).trim()) ?? null;

          const aptosMap = new Map<number, typeof arr>();
          for (const r of arr) {
            if (r.apartamento) {
              const lista = aptosMap.get(r.apartamento.id) ?? [];
              lista.push(r);
              aptosMap.set(r.apartamento.id, lista);
            }
          }

          // Mesmo contrato do caminho legado (Visitantes, ~linha 1047-1059):
          // o portaria-web resolve o alvo das ações de check-in/liberação por
          // `visitanteId`/`liberado`/`auth_status` (não pelos nomes que este
          // bloco emitia antes — `status`/`visitaMaisRecente`). Sem os campos
          // certos, o front caía em `aptos[0]` e `apto?.visitanteId ?? p.id`
          // — e `p.id` aqui pode ser um id de `Pessoas`, que os endpoints de
          // ação resolvem contra `Visitas`: dois autoincrement independentes,
          // então a ação podia acertar a visita de OUTRA pessoa.
          const apartamentosVisitados = Array.from(aptosMap.entries()).map(([aptoId, regs]) => {
            regs.sort((a, b) => score(b) - score(a));
            const best = regs[0];
            const a = best.apartamento!;
            const label = rotuloAptoBloco(a.apto, a.bloco);

            const isPendente = regs.some((r) => {
              if ((r as any).auth_status !== 'pendente') return false;
              const solEm = (r as any).auth_solicitado_em
                ? new Date((r as any).auth_solicitado_em).getTime()
                : (r.created_at ? new Date(r.created_at).getTime() : 0);
              return (now - solEm) <= AUTORIZACAO_EXPIRACAO_MS;
            });

            const isAutorizado = regs.some((r) => isAutorizacaoAtual(r, now));

            const isLiberado = regs.some((r) => {
              if (vagaPorVisita.has(r.id)) return true;
              // Prestador e recorrente mantêm a liberação na saída (como a tela).
              if (acessoContinuo(r, false)) return r.liberado === 1 && !janelaEncerrada(r);
              if (r.data_saida) {
                const saida = new Date(r.data_saida).getTime();
                const resp = (r as any).auth_respondido_em ? new Date((r as any).auth_respondido_em).getTime() : 0;
                const sol = (r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0;
                if (saida >= Math.max(resp, sol)) return false;
              }
              if (r.liberado === 1 && r.data_entrada && !r.data_saida) return true;
              if (r.liberado === 1) {
                // Autorização do morador: os 10 min do pedido (mesma regra do
                // check-in). Liberação da portaria/app: vale enquanto a janela
                // não termina — antes também expirava 10 min após o cadastro.
                if ((r as any).auth_status === 'autorizado') return isAutorizacaoAtual(r, now);
                return !janelaEncerrada(r);
              }
              return false;
            });

            const noLocalApto = regs.some((r) => r.data_entrada && !r.data_saida);
            // Mesma condição que faz o check-in recusar ("autorização expirada"):
            // autorização do morador vencida numa visita ainda não usada, sem
            // outra válida e sem a pessoa dentro. A portaria precisa saber disso
            // ANTES de clicar — a tela mostrava "Liberado" e o botão só falhava.
            // Só vale para a visita MAIS RECENTE da unidade: uma autorização
            // vencida de semanas atrás não diz nada sobre quem já entrou e
            // saiu (ou foi liberado de novo) por visitas posteriores.
            const criadaEm = (r: (typeof regs)[number]) => (r.created_at ? new Date(r.created_at).getTime() : 0);
            const maisRecenteApto = regs.reduce((m, r) => (criadaEm(r) > criadaEm(m) ? r : m), regs[0]);
            // A resposta mais recente do morador foi NEGAR (e ninguém liberou
            // depois: negar grava liberado=0; a portaria liberando grava 1).
            // Sem isto a linha caía na janela da visita e mostrava "Autorizado".
            const semEstadoAtivo = !isAutorizado && !isPendente && !noLocalApto;
            const negadoApto =
              semEstadoAtivo &&
              (maisRecenteApto as any).auth_status === 'negado' &&
              maisRecenteApto.liberado !== 1 &&
              !maisRecenteApto.data_entrada;
            // Pedido ao morador sem resposta além do prazo (o morador não pode
            // mais responder: `autorizar` recusa depois de 10 min).
            const pedidoExpiradoApto =
              semEstadoAtivo &&
              (maisRecenteApto as any).auth_status === 'pendente' &&
              !pedidoPendenteAtual(maisRecenteApto);
            const authStatus = isAutorizado
              ? 'autorizado'
              : isPendente
                ? 'pendente'
                : negadoApto
                  ? 'negado'
                  : null;
            const autorizacaoExpirada =
              !isAutorizado &&
              !noLocalApto &&
              (maisRecenteApto as any).auth_status === 'autorizado' &&
              !maisRecenteApto.data_entrada &&
              !maisRecenteApto.data_saida &&
              !isAutorizacaoAtual(maisRecenteApto, now);
            const regAtivoApto =
              regs.find((r) => isAutorizacaoAtual(r, now)) ||
              regs.find((r) => pedidoPendenteAtual(r)) ||
              best;

            return {
              id: aptoId,
              label,
              // Sempre o id da VISITA (nunca de Pessoas) — é o que os
              // endpoints de check-in/liberação resolvem.
              visitanteId: regAtivoApto.id,
              liberado: isLiberado,
              auth_status: authStatus,
              auth_solicitado_em: (regAtivoApto as any).auth_solicitado_em
                ? new Date((regAtivoApto as any).auth_solicitado_em).toISOString()
                : null,
              auth_respondido_em: (regAtivoApto as any).auth_respondido_em
                ? new Date((regAtivoApto as any).auth_respondido_em).toISOString()
                : null,
              temPinAtivo: regs.some(pinAtivo),
              autorizacao_expirada: autorizacaoExpirada,
              pedido_expirado: pedidoExpiradoApto,
              noLocal: noLocalApto,
              data_entrada: best.data_entrada?.toISOString() ?? null,
              data_saida: best.data_saida?.toISOString() ?? null,
              // Extras do caminho migrado (não fazem parte do contrato legado,
              // mas não atrapalham quem só lê os campos acima).
              bloco: a.bloco,
              apto: a.apto,
              totalVisitasApto: contagemUnidade.get(`${p.id}:${aptoId}`) ?? regs.length,
              // Liberado com a janela ainda por começar: o modal diz "Agendado",
              // como a linha (getStatusVisitante).
              agendado: regs.some(
                (r) => r.liberado === 1 && !(r.data_entrada && !r.data_saida) && janelaFutura(r),
              ),
            };
          });

          return {
            // Significado deste campo (Task 4, Critical da revisão, 1ª
            // rodada): id da VISITA principal quando a pessoa tem alguma —
            // mantido assim de propósito porque é o que `create()` já
            // devolve nesse modo (`mapVisitaParaRespostaLegada`) e o que o
            // app v75 guarda como "o id do visitante". Sem nenhuma visita é
            // `null`: o fallback para `Pessoas.id` fazia as ações de visita
            // (detalhes, entrada, solicitar) acertarem a visita de OUTRA pessoa.
            //
            // `id_pessoa` (abaixo) é o id da Pessoa, sempre — SEM fallback
            // para `Visitas.id`. `removerPessoa`/`atualizarPessoa` usam
            // SÓ este campo (2ª rodada da revisão: a 1ª tentava resolver o
            // `id` acima contra `Visitas` e caía para `Pessoas` se não
            // achasse — o mesmo padrão "tenta uma tabela, cai pra outra"
            // que o Critical original proibiu, só movido de `Visitantes`
            // para o par `Visitas`/`Pessoas`. Dois autoincrement
            // independentes colidem: uma pessoa sem visita — estado normal
            // depois de `remove()` apagar a última Visita dela — tem `id`
            // igual ao `Visitas.id` de alguém completamente diferente).
            id: principal ? principal.id : null,
            id_pessoa: p.id,
            nome: p.nome,
            doc_identificacao: p.doc_identificacao,
            // 'ia' = CPF dito à portaria virtual, não conferido (selo "informado à IA" no console).
            doc_origem: p.doc_origem ?? null,
            telefone: p.telefone,
            foto_pessoa: p.foto_pessoa,
            foto_documento: p.foto_documento,
            face_id: p.face_id,
            face_sync_status: p.face_sync_status,
            face_enrolled_at: p.face_enrolled_at ? new Date(p.face_enrolled_at).toISOString() : null,
            codigo_acesso: null, // Sanitizado conforme LGPD (Art. 46): credencial física nunca deve ser exposta na listagem
            // Sem visita não há liberação nenhuma (o default 1 mostrava
            // "Liberado" e oferecia ações que miravam o id da Pessoa).
            liberado: principal ? principal.liberado : 0,
            bloqueado: p.bloqueado === 1 || principal?.bloqueado === 1 ? 1 : 0,
            // Mesmo contrato do caminho legado: tipo, unidade e tag da visita
            // principal. Sem eles /prestadores ficava vazia e editar só o nome
            // virava o prestador em visitante e apagava a tag.
            is_prestador: principal
              ? principal.is_prestador === 1 ? 1 : 0
              : (p as any).tipo_pessoa === 'prestador' ? 1 : 0,
            is_visitante: principal
              ? principal.is_visitante
              : (p as any).tipo_pessoa === 'prestador' ? 0 : 1,
            id_apartamento: principal?.id_apartamento ?? principal?.apartamento?.id ?? null,
            // A tag migra para a visita ativa (visitaParaNovaPassagem): fica
            // numa visita só, que nem sempre é a principal.
            tag_rfid:
              principal?.tag_rfid ??
              arr.map((r) => (r as any).tag_rfid).find((t) => t && String(t).trim()) ??
              null,
            // "Liberado" só para o que o terminal aceita agora: janela não
            // encerrada, autorização do morador ainda valendo numa visita não
            // usada; janela futura é "Agendado". O painel "Na portaria agora"
            // lê este rótulo.
            statusLabel: (() => {
              if (noLocal) return 'No condomínio';
              if (bloqueadoAgora) return 'Histórico';
              const liberadaAgora = (r: any) =>
                r.liberado === 1 &&
                !janelaEncerrada(r) &&
                !(r.auth_status === 'autorizado' && !r.data_entrada && !r.data_saida && !isAutorizacaoAtual(r, agoraScore)) &&
                (acessoContinuo(r, vagaPorVisita.has(r.id)) || (!r.data_entrada && !r.data_saida));
              if (arr.some((r) => liberadaAgora(r) && !janelaFutura(r))) return 'Liberado';
              if (arr.some(liberadaAgora) || temPinAtivo) return 'Agendado';
              return 'Histórico';
            })(),
            data_hora_inicio: principal?.data_hora_inicio ? new Date(principal.data_hora_inicio).toISOString() : null,
            data_hora_termino: principal?.data_hora_termino ? new Date(principal.data_hora_termino).toISOString() : null,
            // Mesmo contrato do legado: entrada/saída da visita ATUAL
            // (principal). Antes eram a última entrada e a última saída de
            // QUALQUER visita — a saída de uma visita antiga somada à entrada
            // da nova virava "Saiu" e sumia o "Dar baixa"/"Liberar entrada".
            data_entrada: principal?.data_entrada ? new Date(principal.data_entrada).toISOString() : null,
            data_saida: principal?.data_saida ? new Date(principal.data_saida).toISOString() : null,
            ultEntrada: ultEntrada ? new Date(ultEntrada).toISOString() : null,
            ultSaida: ultSaida ? new Date(ultSaida).toISOString() : null,
            noLocal,
            temPinAtivo,
            totalVisitas,
            apartamento: principal?.apartamento ?? null,
            apto: aptoStr,
            apartamentosVisitados,
            // Portaria remota: mesmo contrato do caminho legado — o modal
            // "Autorização de Acesso" lê o estado no nível da PESSOA. Sem estes
            // campos ele mostrava "Sem autorização ativa" com pedido pendente
            // ou já autorizado pelo morador.
            ...(() => {
              const ativo =
                apartamentosVisitados.find((a) => a.auth_status === 'autorizado') ||
                apartamentosVisitados.find((a) => a.auth_status === 'pendente');
              // Negativa / pedido vencido só sobem para a pessoa quando nenhuma
              // unidade tem algo valendo (liberação, pedido, alguém dentro).
              const nadaValendo = !ativo && !apartamentosVisitados.some((a) => a.liberado || a.noLocal);
              const negado = nadaValendo ? apartamentosVisitados.find((a) => a.auth_status === 'negado') : undefined;
              const ref = ativo ?? negado;
              return {
                auth_status: ref?.auth_status ?? null,
                auth_solicitado_em: ref?.auth_solicitado_em ?? null,
                auth_respondido_em: ref?.auth_respondido_em ?? null,
                pedido_expirado: nadaValendo && !negado && apartamentosVisitados.some((a) => a.pedido_expirado),
              };
            })(),
            autorizacao_expirada: apartamentosVisitados.some((a) => a.autorizacao_expirada),
            dias_semana: diasSemanaPessoa,
            // Janela da visita que deu os dias: o console só chama de "recorrente" a que passa do dia.
            dias_semana_inicio: origemDias.dias_semana_inicio,
            dias_semana_termino: origemDias.dias_semana_termino,
            categorias: categoriasPessoa,
            vagaMorador: principal ? (vagaPorVisita.get(principal.id) ?? null) : null,
            // Alguma visita da pessoa com vaga vigente (mesmo campo do legado):
            // a saída mantém a liberação, e a linha não vira "Saiu | Solicitar".
            temVaga: arr.some((r) => vagaPorVisita.has(r.id)),
          };
        });
      }
    }

    const todas = await this.prisma.visitantes.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(search
          ? {
              OR: [
                { nome: { contains: search } },
                { doc_identificacao: { contains: search } },
                ...termosBuscaDocumento(search).map((t) => ({ doc_identificacao: { contains: t } })),
              ],
            }
          : {}),
      },
      include: {
        apartamento: { select: { id: true, bloco: true, apto: true } },
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
    });

    type Reg = typeof todas[number];
    const gruposList: Reg[][] = [];

    for (const v of todas) {
      const docClean = (v.doc_identificacao ?? '').replace(/\D/g, '').trim();
      const nomeClean = (v.nome ?? '').trim().toLowerCase();
      const photo = (v.foto_pessoa ?? '').trim();
      const hasPhoto = photo.startsWith('http');
      const face = (v.face_id ?? '').trim();

      const matchedGruposIndices: number[] = [];
      for (let i = 0; i < gruposList.length; i++) {
        const arr = gruposList[i];
        const match = arr.some((item) => {
          const itemDoc = (item.doc_identificacao ?? '').replace(/\D/g, '').trim();
          const itemNome = (item.nome ?? '').trim().toLowerCase();
          const itemPhoto = (item.foto_pessoa ?? '').trim();
          const itemFace = (item.face_id ?? '').trim();

          const matchDoc = docClean.length >= 4 && itemDoc === docClean;
          const matchFace = face.length > 0 && itemFace === face;
          const matchPhoto = hasPhoto && itemPhoto.startsWith('http') && itemPhoto === photo;
          const matchNome = nomeClean.length > 0 && itemNome === nomeClean;

          return matchDoc || matchFace || matchPhoto || matchNome;
        });

        if (match) {
          matchedGruposIndices.push(i);
        }
      }

      if (matchedGruposIndices.length === 0) {
        gruposList.push([v]);
      } else if (matchedGruposIndices.length === 1) {
        gruposList[matchedGruposIndices[0]].push(v);
      } else {
        const firstIdx = matchedGruposIndices[0];
        gruposList[firstIdx].push(v);
        for (let j = matchedGruposIndices.length - 1; j >= 1; j--) {
          const removeIdx = matchedGruposIndices[j];
          gruposList[firstIdx].push(...gruposList[removeIdx]);
          gruposList.splice(removeIdx, 1);
        }
      }
    }

    // Vagas ativas (uma consulta) → mapa id_visitante → nome do morador que
    // vinculou, p/ mostrar o selo "Vaga" e quem reservou na lista.
    const idsTodos = todas.map((v) => v.id);
    const vagasAtivas = idsTodos.length
      ? await this.prisma.vagas.findMany({
          where: { id_visitante: { in: idsTodos }, ativo: 1, ...whereVagaVigente() },
          include: { titular: { select: { nome: true } } },
        })
      : [];
    const vagaPorVisitante = new Map<number, string | null>();
    for (const vg of vagasAtivas) {
      if (vg.id_visitante != null) {
        vagaPorVisitante.set(vg.id_visitante, vg.titular?.nome ?? null);
      }
    }

    // Ordena registros pelo score
    const pessoas = [];
    for (const arr of gruposList) {
      arr.sort((a, b) => score(b) - score(a));
      const principal = arr[0];

      const noLocal = arr.some((r) => r.data_entrada && !r.data_saida);
      // E9/E4: bloqueado não zera mais `liberado` nem o PIN — sem acesso na lista, como antes.
      const bloqueadoLegado = arr.some((r) => r.bloqueado === 1);
      const temPinAtivo = !bloqueadoLegado && arr.some(
        (r) => r.codigo_acesso && !r.data_saida,
      );
      const totalVisitas = arr.length;

      // Última entrada conhecida (qualquer registro)
      const ultEntrada = arr
        .map((r) => r.data_entrada)
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0];

      // Última saída conhecida
      const ultSaida = arr
        .map((r) => r.data_saida)
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0];

      // Apartamento atual (do registro principal — ainda usado pelo backend
      // pra registrar entrada/saída; a UI esconde isso)
      const apto = principal.apartamento;
      const aptoStr = apto ? rotuloAptoBloco(apto.apto, apto.bloco) || null : null;

      // dias_semana/categorias: valor do registro mais recente que tiver
      // (cada visita é uma linha; o cadastro mais novo é o que vale).
      const porRecencia = [...arr].sort(
        (a, b) => (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0),
      );
      const origemDias = origemDiasSemana(porRecencia);
      const diasSemanaPessoa = origemDias.dias_semana;
      const categoriasPessoa =
        porRecencia.map((r) => r.categorias).find((c) => c && String(c).trim()) ?? null;

      // Apartamentos únicos visitados com detalhes da visita mais relevante de cada apto
      const aptosMap = new Map<number, typeof arr>();
      for (const r of arr) {
        if (r.apartamento) {
          const lista = aptosMap.get(r.apartamento.id) ?? [];
          lista.push(r);
          aptosMap.set(r.apartamento.id, lista);
        }
      }

      const now = Date.now();

      const apartamentosVisitados = Array.from(aptosMap.entries()).map(([aptoId, regs]) => {
        regs.sort((a, b) => score(b) - score(a));
        const best = regs[0];
        const apto = best.apartamento!;
        const label = rotuloAptoBloco(apto.apto, apto.bloco);

        const isPendente = regs.some((r) => {
          if ((r as any).auth_status !== 'pendente') return false;
          const solEm = (r as any).auth_solicitado_em
            ? new Date((r as any).auth_solicitado_em).getTime()
            : (r.created_at ? new Date(r.created_at).getTime() : 0);
          return (now - solEm) <= AUTORIZACAO_EXPIRACAO_MS;
        });

        const isAutorizado = regs.some((r) => {
          if ((r as any).auth_status !== 'autorizado') return false;
          if (r.data_entrada && !r.data_saida) return true;
          if (r.data_saida) {
            const saida = new Date(r.data_saida).getTime();
            const resp = (r as any).auth_respondido_em ? new Date((r as any).auth_respondido_em).getTime() : 0;
            const sol = (r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0;
            if (saida >= Math.max(resp, sol)) return false;
          }
          const respEm = (r as any).auth_respondido_em
            ? new Date((r as any).auth_respondido_em).getTime()
            : ((r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0);
          return (now - respEm) <= AUTORIZACAO_EXPIRACAO_MS;
        });

        const isLiberado = regs.some((r) => {
          if (vagaPorVisitante.has(r.id)) return true;
          if (r.is_prestador === 1) return r.liberado === 1;
          if (r.data_saida) {
            const saida = new Date(r.data_saida).getTime();
            const resp = (r as any).auth_respondido_em ? new Date((r as any).auth_respondido_em).getTime() : 0;
            const sol = (r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0;
            if (saida >= Math.max(resp, sol)) return false;
          }
          if (r.liberado === 1 && r.data_entrada && !r.data_saida) return true;
          if (r.liberado === 1) {
            const respEm = (r as any).auth_respondido_em
              ? new Date((r as any).auth_respondido_em).getTime()
              : ((r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0);
            const refTime = respEm || (r.created_at ? new Date(r.created_at).getTime() : 0);
            return (now - refTime) <= AUTORIZACAO_EXPIRACAO_MS;
          }
          return false;
        });

        const noLocalApto = regs.some((r) => r.data_entrada && !r.data_saida);
        // Mesmo critério do caminho Pessoas/Visitas: a resposta mais recente
        // do morador foi NEGAR e ninguém liberou depois. Sem isto o legado
        // não mostrava a negativa e o porteiro só via o 409 da trava.
        const criadaEm = (r: (typeof regs)[number]) => (r.created_at ? new Date(r.created_at).getTime() : 0);
        const maisRecenteApto = regs.reduce((m, r) => (criadaEm(r) > criadaEm(m) ? r : m), regs[0]);
        const negadoApto =
          !isAutorizado && !isPendente && !noLocalApto &&
          (maisRecenteApto as any).auth_status === 'negado' &&
          maisRecenteApto.liberado !== 1 &&
          !maisRecenteApto.data_entrada;
        const authStatus = isAutorizado ? 'autorizado' : isPendente ? 'pendente' : negadoApto ? 'negado' : null;

        const regAtivoApto = regs.find((r) => (r as any).auth_status === 'autorizado')
          || regs.find((r) => (r as any).auth_status === 'pendente')
          || (negadoApto ? maisRecenteApto : best);

        return {
          id: aptoId,
          label,
          visitanteId: regAtivoApto.id,
          liberado: isLiberado,
          auth_status: authStatus,
          auth_solicitado_em: (regAtivoApto as any).auth_solicitado_em ? new Date((regAtivoApto as any).auth_solicitado_em).toISOString() : null,
          auth_respondido_em: (regAtivoApto as any).auth_respondido_em ? new Date((regAtivoApto as any).auth_respondido_em).toISOString() : null,
          temPinAtivo: regs.some((r) => Boolean(r.codigo_acesso && !r.data_saida)),
          noLocal: noLocalApto,
          data_entrada: best.data_entrada?.toISOString() ?? null,
          data_saida: best.data_saida?.toISOString() ?? null,
        };
      });

      apartamentosVisitados.sort((a, b) => {
        const scoreApto = (x: typeof a) => {
          if (x.liberado || x.auth_status === 'autorizado') return 100;
          if (x.noLocal) return 80;
          if (x.auth_status === 'pendente') return 60;
          return 0;
        };
        return scoreApto(b) - scoreApto(a);
      });

      // Vaga vinculada ativa (qualquer registro dessa pessoa) + quem vinculou.
      const idVisComVaga = arr.map((r) => r.id).find((id) => vagaPorVisitante.has(id));
      const temVaga = idVisComVaga != null;
      const vagaMorador = temVaga ? vagaPorVisitante.get(idVisComVaga) ?? null : null;

      // Negativa só sobe para a pessoa quando nenhuma unidade tem algo valendo
      // (liberação, pedido, alguém dentro) — como no caminho Pessoas/Visitas.
      const aptoNegadoPessoa = !apartamentosVisitados.some((a) => a.liberado || a.noLocal)
        ? apartamentosVisitados.find((a) => a.auth_status === 'negado')
        : undefined;
      const aptoAtivoPessoa = apartamentosVisitados.find((a) => a.auth_status === 'autorizado')
        || apartamentosVisitados.find((a) => a.auth_status === 'pendente')
        || aptoNegadoPessoa;
      const regAtivoPessoa = aptoAtivoPessoa
        ? (aptoAtivoPessoa === aptoNegadoPessoa ? arr.find((r) => r.id === aptoAtivoPessoa.visitanteId) : undefined)
          ?? arr.find((r) => r.apartamento?.id === aptoAtivoPessoa.id)
        : null;
      const authStatusFinalPessoa = aptoAtivoPessoa ? aptoAtivoPessoa.auth_status : null;

      pessoas.push({
        // Identidade da pessoa
        id: principal.id, // id do registro principal (compatível com ações antigas)
        nome: principal.nome,
        doc_identificacao: principal.doc_identificacao,
        foto_pessoa: principal.foto_pessoa,
        foto_documento: principal.foto_documento,
        is_visitante: principal.is_visitante,
        is_prestador: principal.is_prestador,
        liberado: arr.some((r) => {
          if (vagaPorVisitante.has(r.id)) return true;
          if (r.is_prestador === 1) {
            return r.liberado === 1;
          }
          if (r.data_saida) {
            const saida = new Date(r.data_saida).getTime();
            const resp = (r as any).auth_respondido_em ? new Date((r as any).auth_respondido_em).getTime() : 0;
            const sol = (r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0;
            if (saida >= Math.max(resp, sol)) return false;
          }
          if (r.liberado === 1 && r.data_entrada && !r.data_saida) return true;
          if (r.liberado === 1) {
            const respEm = (r as any).auth_respondido_em
              ? new Date((r as any).auth_respondido_em).getTime()
              : ((r as any).auth_solicitado_em ? new Date((r as any).auth_solicitado_em).getTime() : 0);
            const refTime = respEm || (r.created_at ? new Date(r.created_at).getTime() : 0);
            return (now - refTime) <= AUTORIZACAO_EXPIRACAO_MS;
          }
          return false;
        }) ? 1 : 0,

        // Facial
        face_id: principal.face_id,
        face_sync_status: principal.face_sync_status,

        // Tag RFID (credencial) — dado da pessoa, usado na edição e no badge
        tag_rfid: principal.tag_rfid ?? null,
        bloqueado: arr.some((r) => r.bloqueado === 1) ? 1 : 0,

        // Vaga vinculada (o morador reservou vaga p/ o carro do visitante).
        temVaga,
        vagaMorador,

        // Status atual (agregado de TODAS as visitas)
        noLocal,
        temPinAtivo,
        statusLabel: noLocal
          ? 'No condomínio'
          : !bloqueadoLegado && arr.some((r) => {
              if (r.is_prestador === 1) {
                return r.liberado === 1;
              }
              return r.liberado === 1 && !r.data_entrada && !r.data_saida;
            })
          ? 'Liberado'
          : temPinAtivo
          ? 'Agendado'
          : 'Histórico',

        // Resumo
        totalVisitas,
        visitasAnteriores: Math.max(0, totalVisitas - 1),
        apartamentosVisitados,

        // Visita atual (registro principal)
        id_apartamento: principal.id_apartamento,
        apartamentoAtual: aptoStr,

        // Datas
        ultEntrada: ultEntrada?.toISOString() ?? null,
        ultSaida: ultSaida?.toISOString() ?? null,
        data_entrada: principal.data_entrada?.toISOString() ?? null,
        data_saida: principal.data_saida?.toISOString() ?? null,
        data_hora_inicio: principal.data_hora_inicio?.toISOString() ?? null,
        data_hora_termino: principal.data_hora_termino?.toISOString() ?? null,
        codigo_acesso: null, // Sanitizado conforme LGPD (Art. 46): credencial física nunca deve ser exposta na listagem

        created_at: principal.created_at.toISOString(),
        // Portaria remota: estado da autorização ativo com expiração de 10 min
        auth_status: authStatusFinalPessoa,
        auth_solicitado_em: (regAtivoPessoa as any)?.auth_solicitado_em
          ? new Date((regAtivoPessoa as any).auth_solicitado_em).toISOString()
          : (authStatusFinalPessoa && (principal as any).auth_solicitado_em
          ? new Date((principal as any).auth_solicitado_em).toISOString()
          : null),
        auth_respondido_em: (regAtivoPessoa as any)?.auth_respondido_em
          ? new Date((regAtivoPessoa as any).auth_respondido_em).toISOString()
          : (authStatusFinalPessoa && (principal as any).auth_respondido_em
          ? new Date((principal as any).auth_respondido_em).toISOString()
          : null),
        // dias_semana/categorias são atributos da PESSOA, mas ficam por registro
        // (cada visita é uma linha). O `principal` pode ser um registro antigo
        // sem esses campos — então pegamos o valor do registro mais recente que
        // tenha, para o modal/lista mostrar os dias configurados no último cadastro.
        dias_semana: diasSemanaPessoa,
        dias_semana_inicio: origemDias.dias_semana_inicio,
        dias_semana_termino: origemDias.dias_semana_termino,
        categorias: categoriasPessoa,
      });
    }

    // Ordena: quem está no local primeiro, depois quem tem PIN ativo, depois
    // pela visita mais recente
    pessoas.sort((a, b) => {
      if (a.noLocal !== b.noLocal) return a.noLocal ? -1 : 1;
      if (a.temPinAtivo !== b.temPinAtivo) return a.temPinAtivo ? -1 : 1;
      const ta = a.ultEntrada ? new Date(a.ultEntrada).getTime() : 0;
      const tb = b.ultEntrada ? new Date(b.ultEntrada).getTime() : 0;
      return tb - ta;
    });

    return pessoas;
  }

  /**
   * Cria uma "nova visita" para uma pessoa que já é cadastrada
   * (identificada pelo registro principal). Reutiliza foto, documento e
   * face_id automaticamente — só pede apartamento + validade.
   */
  async novaVisitaParaPessoa(
    idPessoaRef: number,
    dto: {
      id_apartamento: number;
      data_hora_inicio?: string;
      data_hora_termino?: string;
      /** Dias marcados na gaveta; ausente = herda os da última visita; vazio = todos os dias. */
      dias_semana?: string | null;
    },
    payload?: JwtPayload,
  ) {
    const erroDados = erroVisita(dto);
    // Só apto, janela e dias vêm do cliente: identidade (nome, documento, fotos) é a do
    // cadastro no servidor — um documento mascarado/parcial no corpo nunca é gravado.
    const diasEscolhidos = normalizarDiasSemana(dto.dias_semana);
    if (erroDados) throw new BadRequestException(erroDados);
    if (!dto.id_apartamento) {
      throw new BadRequestException('Informe o apartamento da nova visita');
    }

    // Critical 2 (Lote B): com a flag ligada, `idPessoaRef` é um id de
    // `Pessoas` (é o que `listarPessoas` expõe em `id_pessoa` — ver
    // `resolverPessoaPorId`), NUNCA resolvido contra `Visitantes`. Resolver
    // ali colidiria com um id de `Visitas`/`Visitantes` que por acaso é o
    // mesmo número e copiaria identidade (nome, documento, foto, face_id) de
    // uma pessoa completamente diferente para a visita nova — autorizando a
    // porta para o rosto errado.
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.novaVisitaParaPessoaViaPessoasVisitas(idPessoaRef, dto, payload, diasEscolhidos);
    }

    // Valida tenant da pessoa de referência: sem isso, dá pra criar visita
    // copiando o id_condominio de um registro de outro condomínio.
    const ref = await this.assertPodeAcessarVisitante(idPessoaRef, payload);
    // Mesma regra do caminho Pessoas/Visitas: herda só dias de visita recorrente, e a visita de um
    // dia que começa hoje não nasce fora do dia de hoje (produção 17/12/2026).
    const dias = this.diasDaNovaVisita(
      idPessoaRef,
      diasEscolhidos !== undefined ? diasEscolhidos : diasHerdaveis(ref),
      parseLocalTimeToUTC(dto.data_hora_inicio),
      parseLocalTimeToUTCNullable(dto.data_hora_termino),
    );
    return this.create({
      nome: ref.nome,
      doc_identificacao: ref.doc_identificacao ?? undefined,
      foto_pessoa: ref.foto_pessoa ?? undefined,
      foto_documento: ref.foto_documento ?? undefined,
      is_visitante: ref.is_visitante ?? 1,
      is_prestador: ref.is_prestador ?? 0,
      id_apartamento: Number(dto.id_apartamento),
      id_condominio: ref.id_condominio,
      data_hora_inicio: dto.data_hora_inicio,
      data_hora_termino: dto.data_hora_termino,
      dias_semana: dias ?? undefined,
      categorias: ref.categorias ?? undefined,
      // Fotos copiadas aqui, pelo servidor, do registro já autorizado acima —
      // não vêm do cliente (a busca de reaproveitáveis pararia em 20 registros).
    }, payload, { arquivosDoServidor: true });
  }

  /**
   * `dias_semana` final da "Nova visita". Defesa (produção 17/12/2026, Pessoa 2000043): visita de
   * um dia só que começa hoje (Brasília) com dias que não incluem hoje nasceria fora do dia — o
   * facial não envia o rosto e a pessoa fica 'revoked' sem log. Grava null (todos os dias) e avisa.
   */
  private diasDaNovaVisita(idPessoa: number, dias: string | null, inicio: Date, termino: Date | null): string | null {
    const r = diasDaVisitaDeHoje(dias, inicio, termino);
    if (r.descartados) {
      this.logger.warn(
        `Nova visita da pessoa ${idPessoa}: dias_semana "${r.descartados}" não incluem hoje (${diaSemanaBrasilia()}) ` +
          `numa visita de um dia que começa hoje — gravada sem restrição de dia (null).`,
      );
    }
    return r.dias;
  }

  /**
   * Caminho novo de `novaVisitaParaPessoa` (flag ligada): resolve
   * `idPessoaRef` SÓ contra `Pessoas` (`resolverPessoaPorId` — mesmo helper
   * de `removerPessoa`/`atualizarPessoa`) e cria a visita via
   * `VisitasService.criarVisita`, nunca tocando `Visitantes`.
   *
   * `pessoa.id_pessoa` no DTO de `criarVisita` reaproveita a Pessoa existente
   * (`PessoasService.obterOuCriar` casa por esse id primeiro) — não cria uma
   * Pessoa nova nem duplica identidade/face_id.
   */
  private async novaVisitaParaPessoaViaPessoasVisitas(
    idPessoaRef: number,
    dto: {
      id_apartamento: number;
      data_hora_inicio?: string;
      data_hora_termino?: string;
    },
    payload?: JwtPayload,
    diasEscolhidos?: string | null,
  ) {
    const pessoa = await this.assertPodeAcessarPessoa(idPessoaRef, payload);

    // Important 3 (Lote B): `create()` só faz esta checagem no seu próprio
    // corpo, ANTES de rotear para `createViaPessoasVisitas` — como este
    // caminho não passa por `create()`, um funcionário sem a permissão
    // 'cadastrar_visitante' conseguia criar uma visita nova (e um PIN novo)
    // por aqui, sem checagem nenhuma no servidor.
    await this.tenant.assertPermissaoFuncionario(
      pessoa.id_condominio,
      'cadastrar_visitante',
      payload,
    );

    // Important 3 (Lote B): mesma checagem de `createViaPessoasVisitas` —
    // sem ela, uma pessoa bloqueada ganhava uma Visita nova com
    // `liberado: 1` e um PIN novo por este caminho. O webhook facial só
    // confere `liberado`, nunca `bloqueado` (ver Important 4 do mesmo
    // review), então isso entregava uma credencial funcional pra alguém
    // bloqueado no condomínio.
    //
    // Onda DADOS item 9: a mesma comparação tolerante do cadastro (exato recusa; parecido avisa).
    const bloqueio = await this.bloqueioTolerante(pessoa.id_condominio, pessoa.nome, pessoa.doc_identificacao, payload);

    // dias_semana/categorias não existem em `Pessoas` (são atributo de cada
    // `Visita`) — herda do registro mais recente que tiver, mesma regra de
    // `listarPessoas`. A janela vem junto: só herda dias de visita recorrente.
    const ultimaVisita = await this.prisma.visitas.findFirst({
      where: { id_pessoa: pessoa.id },
      orderBy: { created_at: 'desc' },
      select: { dias_semana: true, categorias: true, data_hora_inicio: true, data_hora_termino: true, created_at: true },
    });
    const inicio = parseLocalTimeToUTC(dto.data_hora_inicio);
    const termino = parseLocalTimeToUTCNullable(dto.data_hora_termino);
    const dias = this.diasDaNovaVisita(
      pessoa.id,
      // Dias marcados na gaveta valem; sem o campo (painel Liberar, cliente antigo), herda os da
      // última visita só se ela era recorrente.
      diasEscolhidos !== undefined ? diasEscolhidos : diasHerdaveis(ultimaVisita),
      inicio,
      termino,
    );

    const pin = await this.gerarPinUnicoVisita(pessoa.id_condominio);

    const visita = await this.visitasService.criarVisita({
      id_condominio: pessoa.id_condominio,
      id_apartamento: Number(dto.id_apartamento),
      user: idUsuarioDoToken(payload),
      pessoa: {
        id_pessoa: pessoa.id,
        nome: pessoa.nome,
        doc_identificacao: pessoa.doc_identificacao ?? null,
        foto_pessoa: pessoa.foto_pessoa ?? null,
        foto_documento: pessoa.foto_documento ?? null,
        tipo_pessoa: pessoa.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
      },
      is_visitante: pessoa.tipo_pessoa === 'prestador' ? 0 : 1,
      is_prestador: pessoa.tipo_pessoa === 'prestador' ? 1 : 0,
      data_hora_inicio: inicio,
      data_hora_termino: termino,
      codigo_acesso: pin,
      liberado: 1,
      dias_semana: dias,
      categorias: ultimaVisita?.categorias ?? null,
    } as any);

    await this.desativarOutrosCodigosVisita(
      visita.id_condominio, visita.id_pessoa, visita.id, await this.aptosDoMoradorMobile(payload), visita.id_apartamento,
    );

    const tipoLabel = visita.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = this.construirContextoAuditoria(visita);
    await this.auditoria.registrar({
      id_condominio: visita.id_condominio,
      usuario_nome: payload?.nome ?? 'Sistema / Portaria',
      acao: 'CREATE',
      modulo: 'visitantes',
      entidade_id: visita.id,
      descricao: descricaoCriacaoVisita(tipoLabel, visita.pessoa.nome, ctx.apartamento?.label ?? '—', payload, visita.data_hora_inicio),
      detalhes: ctx,
    });

    // Important 3 (Lote B): `createViaPessoasVisitas` notifica os moradores
    // do apartamento na criação; este caminho não notificava ninguém.
    await this.avisarMoradoresDaCriacao({
      idApartamento: Number(dto.id_apartamento),
      idCondominio: pessoa.id_condominio,
      nome: pessoa.nome,
      prestador: visita.is_prestador === 1,
      idVisita: visita.id,
      inicio: visita.data_hora_inicio,
      operador: payload,
    });

    // Com ou sem foto: o PIN novo vira credencial no facial (PIN e QR no terminal, 13/12) — o
    // syncPessoa decide rosto x só credencial pelo consentimento.
    if (pessoa.foto_pessoa || pin) {
      this.fireFacialSyncPessoa(visita.id_pessoa);
    }

    const resposta = this.mapVisitaParaRespostaLegada(visita, { recortar: this.respostaParaMorador(payload) });
    return bloqueio && isOperador(payload) ? { ...resposta, aviso_bloqueio: AVISO_BLOQUEIO_PARECIDO } : resposta;
  }

  /**
   * Mesma checagem de `assertPodeAcessarVisitante`/`assertPodeAcessarVisita`,
   * mas contra `Pessoas` — usada por `novaVisitaParaPessoa` quando a flag
   * está ligada. `idPessoa` nesse modo é SEMPRE um id de `Pessoas` (o que
   * `listarPessoas` expõe em `id_pessoa`).
   */
  private async assertPodeAcessarPessoa(idPessoa: number, payload?: JwtPayload) {
    const p = await this.prisma.pessoas.findUnique({ where: { id: Number(idPessoa) } });
    if (!p) throw new NotFoundException('Cadastro do visitante não encontrado.');

    if (!payload) return p;

    await this.tenant.assertCondominio(p.id_condominio, payload);
    return p;
  }

  /**
   * Identidade de uma pessoa na lista: o documento quando existe, senão o
   * nome. É o que decide o que é "a mesma pessoa" em TODA a tela de
   * visitantes — a lista agrupa por ela, e editar/remover têm que operar
   * exatamente sobre o mesmo conjunto.
   *
   * Antes cada lugar montava a sua própria regra e elas divergiam: a lista
   * separava "Lucas Silva" (sem documento) de "lucas silva" (com CPF) em duas
   * linhas, mas remover/editar casavam por `nome` direto no banco — e o MySQL
   * compara texto sem diferenciar maiúsculas, então a ação disparada numa
   * linha atingia a outra. Duas visitantes homônimas, uma identificada por
   * documento e outra não, eram tratadas como a mesma pessoa.
   */
  // @ts-expect-error helper interno
  private static chavePessoa(v: { doc_identificacao?: string | null; nome?: string | null }): string {
    const doc = (v.doc_identificacao ?? '').trim().toLowerCase();
    return doc || `nome:${(v.nome ?? '').trim().toLowerCase()}`;
  }

  /**
   * Todos os registros que pertencem à MESMA pessoa que `ref`.
   *
   * Consulta ampla no banco e peneira em memória pela chave — a peneira é o
   * que garante que o resultado bate, registro a registro, com o agrupamento
   * da lista. Sem ela, o ramo "sem documento" varria quem tem documento.
   */
  private async registrosDaPessoa(ref: {
    id?: number;
    id_condominio: number | null;
    doc_identificacao?: string | null;
    nome?: string | null;
    foto_pessoa?: string | null;
    face_id?: string | null;
  }) {
    if (ref.id_condominio == null) {
      throw new BadRequestException('Registro sem condomínio definido.');
    }
    const idCondominio = Number(ref.id_condominio);

    const docClean = (ref.doc_identificacao ?? '').replace(/\D/g, '').trim();
    const photo = (ref.foto_pessoa ?? '').trim();
    const hasPhoto = photo.startsWith('http');
    const face = (ref.face_id ?? '').trim();
    const nomeClean = (ref.nome ?? '').trim().toLowerCase();

    const orConditions: any[] = [];
    if (docClean.length >= 4) {
      orConditions.push({ doc_identificacao: ref.doc_identificacao?.trim() });
    } else if (ref.nome) {
      orConditions.push({ nome: ref.nome.trim() });
    }
    if (hasPhoto) orConditions.push({ foto_pessoa: photo });
    if (face) orConditions.push({ face_id: face });
    if (ref.id) orConditions.push({ id: Number(ref.id) });

    const candidatos = await this.prisma.visitantes.findMany({
      where: {
        id_condominio: idCondominio,
        OR: orConditions.length > 0 ? orConditions : undefined,
      },
      select: {
        id: true,
        face_id: true,
        id_condominio: true,
        doc_identificacao: true,
        nome: true,
        foto_pessoa: true,
        // C10 (12/12): a exclusão da pessoa apaga também o arquivo do documento.
        foto_documento: true,
      },
    });

    return candidatos.filter((c) => {
      if (ref.id && c.id === Number(ref.id)) return true;
      const cDoc = (c.doc_identificacao ?? '').replace(/\D/g, '').trim();
      const cPhoto = (c.foto_pessoa ?? '').trim();
      const cFace = (c.face_id ?? '').trim();
      const cNome = (c.nome ?? '').trim().toLowerCase();

      if (docClean.length >= 4 && cDoc.length >= 4 && docClean === cDoc) return true;
      if (hasPhoto && cPhoto.startsWith('http') && photo === cPhoto) return true;
      if (face.length > 0 && cFace.length > 0 && face === cFace) return true;
      if (docClean.length === 0 && cDoc.length === 0 && nomeClean.length > 0 && nomeClean === cNome) return true;
      return false;
    });
  }

  /**
   * Remove TODAS as visitas de uma pessoa (mesmo documento ou mesmo nome
   * quando não há documento), e também desinscreve do terminal facial.
   * Usado pelo botão "Remover" da lista de pessoas.
   *
   * `Vagas.id_visitante` aponta para `Visitantes` SEM regra de exclusão, então
   * o MySQL assume RESTRICT: apagar quem já ocupou uma vaga falhava com
   * "Foreign key constraint violated on the fields: (id_visitante)" e o
   * cadastro duplicado não saía de jeito nenhum. A vaga é solta junto (a
   * convenção do módulo é `ativo: 0`, preservando o histórico) e o ponteiro
   * para o visitante é limpo, já que o referente deixa de existir.
   */
  async removerPessoa(idCondominio: number, idPessoaRef: number, payload?: JwtPayload) {
    // Mesma flag das escritas por visita: apagar a pessoa apaga TODAS as visitas dela.
    await this.assertFlagCadastrarVisitante(idCondominio, payload);
    // Task 4 (migração Pessoas/Visitas): com a flag ligada, `idPessoaRef`
    // NUNCA é resolvido contra `Visitantes` — resolver ali colidiria com um
    // id de `Visitas`/`Pessoas` que por acaso é o mesmo número (as duas
    // tabelas nascem do 1 e crescem em paralelo) e apagaria a pessoa errada,
    // soltando a vaga e desinscrevendo o rosto de quem nunca pediu remoção.
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.removerPessoaViaPessoasVisitas(idCondominio, idPessoaRef);
    }

    const ref = await this.prisma.visitantes.findUnique({
      where: { id: Number(idPessoaRef) },
    });
    if (!ref || ref.id_condominio !== Number(idCondominio)) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }

    const registros = await this.registrosDaPessoa(ref);
    const ids = registros.map((r) => r.id);

    // Coleta face_ids únicos pra desinscrever do terminal
    const faceIds = new Set(
      registros.map((r) => r.face_id).filter((f): f is string => !!f),
    );

    // Apaga pelos ids já peneirados, não pelo `where` amplo: é o que impede a
    // exclusão de alcançar um homônimo que a lista mostra como outra pessoa.
    // Solta as vagas na mesma transação — se a exclusão falhar por outro
    // motivo, a vaga não fica liberada à toa.
    const [, result] = await this.prisma.$transaction([
      this.prisma.vagas.updateMany({
        where: { id_visitante: { in: ids } },
        data: { id_visitante: null, ativo: 0 },
      }),
      this.prisma.visitantes.deleteMany({ where: { id: { in: ids } } }),
    ]);

    await this.auditoria.registrar({
      id_condominio: ref.id_condominio,
      usuario_nome: 'Sistema / Portaria',
      acao: 'DELETE',
      modulo: 'visitantes',
      entidade_id: ref.id,
      descricao: `Cadastro da pessoa "${ref.nome}" e todas as suas visitas associadas foram excluídos.`,
    });

    // Best-effort: desinscreve do terminal
    for (const faceId of faceIds) {
      this.facial
        .unsyncVisitante(0, faceId, ref.id_condominio)
        .catch((err) =>
          this.logger.warn(`Unsync facial pessoa removida (${faceId}): ${err?.message ?? err}`),
        );
    }
    // m4 (revisão final da Entrega C): o unsync acima vai com id 0 (a coleção ignora); avisa por visitante apagado.
    for (const id of ids) {
      try {
        if (typeof this.facial?.avisarPessoaMudou === 'function') {
          this.facial.avisarPessoaMudou('visitante', Number(id), { excluido: true });
        }
      } catch (err: any) {
        this.logger.warn(`Coleção de rostos não avisada da exclusão do visitante ${id}: ${err?.name ?? 'Error'}`);
      }
    }

    // C10 (12/12): os arquivos saíam do alcance junto com as linhas. Só o que nada mais referencia.
    await apagarFotosSemReferencia(
      this.prisma,
      this.storage,
      registros.flatMap((r: any) => [r.foto_pessoa, r.foto_documento]),
      PREFIXOS_FOTO_VISITANTE,
      this.logger,
    );

    return { ok: true, removidos: result.count };
  }

  /**
   * A tag digitada é exatamente a que já está gravada para esta pessoa? Com a
   * migração ligada a tag mora em `Visitas` (por `id_pessoa`); no legado, no
   * próprio registro de `Visitantes`.
   */
  private async tagIgualAGravada(
    idCondominio: number,
    idPessoaRef: number,
    digitada: string,
  ): Promise<boolean> {
    const achada = pessoasMigrationEnabled(this.prisma)
      ? await this.prisma.visitas.findFirst({
          where: {
            id_pessoa: Number(idPessoaRef),
            id_condominio: Number(idCondominio),
            tag_rfid: digitada,
          },
          select: { id: true },
        })
      : await this.prisma.visitantes.findFirst({
          where: {
            id: Number(idPessoaRef),
            id_condominio: Number(idCondominio),
            tag_rfid: digitada,
          },
          select: { id: true },
        });
    return !!achada;
  }

  /**
   * Atualiza dados de IDENTIDADE de uma pessoa em TODOS os seus registros
   * (mesmo doc/nome no condomínio). Usado pelo "Editar" da lista. Não mexe
   * em apartamento, datas de visita ou PIN — esses pertencem a cada visita.
   */
  async atualizarPessoa(
    idCondominio: number,
    idPessoaRef: number,
    dto: {
      nome?: string;
      doc_identificacao?: string;
      foto_pessoa?: string;
      foto_documento?: string;
      is_visitante?: number;
      is_prestador?: number;
      tag_rfid?: string | null;
      consentimento_biometria?: boolean;
      consentimento_maior_idade?: boolean;
    },
    payload?: JwtPayload,
  ) {
    // Mesma flag das escritas por visita; cobre também o `bloqueado` (desbloqueio) que o corpo pode trazer.
    await this.assertFlagCadastrarVisitante(idCondominio, payload);
    // A lista devolve o documento mascarado e a tela reenvia o que recebeu: com `*` é "não mudou".
    // Sem isto a máscara virava o documento gravado ("8852" depois da normalização).
    if (ehDocumentoMascarado(dto.doc_identificacao)) {
      const { doc_identificacao: _mascarado, ...semDocumento } = dto;
      dto = semDocumento;
    }
    const erroDoc = erroDocumento(dto.doc_identificacao);
    if (erroDoc) throw new BadRequestException(erroDoc);

    // Tag RFID gravada NORMALIZADA (ver tag-codigo.util) — é a forma comparada
    // com a leitura do leitor. Vazio/null continua limpando a credencial;
    // código inválido é recusado antes de qualquer gravação. 50 = tamanho da
    // coluna tag_rfid.
    //
    // A tela reenvia a tag a cada edição: se veio IGUAL à já gravada (cadastro
    // antigo, fora do padrão), fica como está, sem revalidar — mesma isenção
    // do morador. Tag nova/alterada é validada e conferida por variantes
    // contra as outras pessoas e veículos (`tagNovaParaConferir`).
    let tagNovaParaConferir: string | null = null;
    if (dto.tag_rfid !== undefined) {
      const digitada = (dto.tag_rfid ?? '').toString().trim();
      let tagRfid: string | null = null;
      if (digitada) {
        if (await this.tagIgualAGravada(idCondominio, idPessoaRef, digitada)) {
          tagRfid = digitada;
        } else {
          const validado = validarCodigoTag(digitada, 50);
          if (validado.erro !== undefined) throw new BadRequestException(validado.erro);
          tagRfid = validado.codigo;
          tagNovaParaConferir = validado.codigo;
        }
      }
      dto = { ...dto, tag_rfid: tagRfid };
    }

    // Mesmo motivo do `removerPessoa`: com a flag ligada, nunca resolve
    // `idPessoaRef` contra `Visitantes`.
    if (pessoasMigrationEnabled(this.prisma)) {
      if (tagNovaParaConferir) {
        await assertTagNaoEmUso(this.prisma, Number(idCondominio), tagNovaParaConferir, {
          ignorar: { idPessoa: Number(idPessoaRef) },
          tabelaVisitas: 'visitas',
        });
      }
      return this.atualizarPessoaViaPessoasVisitas(idCondominio, idPessoaRef, dto, payload);
    }

    const ref = await this.prisma.visitantes.findUnique({
      where: { id: Number(idPessoaRef) },
    });
    if (!ref || ref.id_condominio !== Number(idCondominio)) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }

    // Mesma regra da lista e da exclusão: sem a peneira por chave, editar a
    // pessoa sem documento reescrevia o nome/foto de um homônimo que tem
    // documento — e sem nenhum aviso, porque a edição não falha.
    const records = await this.registrosDaPessoa(ref);

    // Os registros da própria pessoa não contam como conflito de tag.
    if (tagNovaParaConferir) {
      await assertTagNaoEmUso(this.prisma, Number(idCondominio), tagNovaParaConferir, {
        ignorar: { idsVisitantes: records.map((r) => r.id) },
        tabelaVisitas: 'visitantes',
      });
    }

    const fotosDaPessoa = [ref.foto_pessoa, ref.foto_documento, ...records.map((r) => r.foto_pessoa)];
    const fotoPes = dto.foto_pessoa !== undefined ? await this.resolveFoto(dto.foto_pessoa, fotosDaPessoa) : undefined;
    const fotoDoc = dto.foto_documento !== undefined ? await this.resolveFoto(dto.foto_documento, fotosDaPessoa) : undefined;

    const data: any = {};
    if (dto.nome !== undefined) data.nome = dto.nome;
    if (dto.doc_identificacao !== undefined) data.doc_identificacao = dto.doc_identificacao;
    if (fotoPes !== undefined) data.foto_pessoa = fotoPes;
    if (fotoDoc !== undefined) data.foto_documento = fotoDoc;
    if (dto.is_visitante !== undefined) data.is_visitante = dto.is_visitante;
    if (dto.is_prestador !== undefined) data.is_prestador = dto.is_prestador;
    if ((dto as any).dias_semana !== undefined) data.dias_semana = (dto as any).dias_semana;
    if ((dto as any).categorias !== undefined) data.categorias = (dto as any).categorias;
    if ((dto as any).bloqueado !== undefined) {
      data.bloqueado = Number((dto as any).bloqueado);
      // Segurança 11/12 (E9, mesma regra do E4): bloquear só marca e desbloquear só tira — sem mexer em
      // `liberado` nem no PIN. Antes o desbloqueio religava TODAS as linhas de prestador, vencidas e
      // revogadas inclusive. O portão barra pelo `bloqueado` (A3).
      // N1: rosto a reconciliar; `pending` na mesma escrita.
      if (Number(ref.bloqueado ?? 0) !== data.bloqueado) data.face_sync_status = 'pending';
    }
    // Tag RFID (credencial): string vazia limpa a tag (null). É dado da pessoa,
    // então propaga para todas as visitas dela.
    if (dto.tag_rfid !== undefined) {
      const t = (dto.tag_rfid ?? '').toString().trim();
      data.tag_rfid = t.length > 0 ? t : null;
    }

    const result = await this.prisma.visitantes.updateMany({
      where: { id: { in: records.map((r) => r.id) } },
      data,
    });

    await this.auditoria.registrar({
      id_condominio: ref.id_condominio,
      usuario_nome: 'Sistema / Portaria',
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: ref.id,
      descricao: `Cadastro da pessoa "${dto.nome || ref.nome}" atualizado com sucesso.`,
    });

    // Re-sincroniza quando: foto tocada (nova OU removida), OU quando qualquer
    // campo que afeta autorização mudou (is_prestador, dias_semana, categorias,
    // tag_rfid, bloqueado) e a pessoa já está cadastrada no aparelho.
    const declarou = await this.registrarConsentimentoDoCadastro(dto, {
      idCondominio: ref.id_condominio,
      idPessoa: ref.id,
      tipoPessoa: (dto.is_prestador ?? ref.is_prestador) === 1 ? 'prestador' : 'visitante',
      doc: dto.doc_identificacao !== undefined ? dto.doc_identificacao : ref.doc_identificacao,
    }, payload);

    const campoFacialMudou =
      declarou ||
      fotoPes !== undefined ||
      (dto.doc_identificacao !== undefined && (dto.doc_identificacao || null) !== (ref.doc_identificacao || null)) ||
      dto.is_prestador !== undefined ||
      (dto as any).dias_semana !== undefined ||
      (dto as any).categorias !== undefined ||
      (dto as any).bloqueado !== undefined;

    if (campoFacialMudou) {
      // Entrega A: a foto é a mesma em todos os registros — avalia uma vez só (no primeiro que a recebeu nova) e
      // os outros desses sincronizam depois da avaliação, já com o recorte no cache.
      const comFotoNova = records.filter((r) => !!fotoPes && fotoPes !== (r.foto_pessoa ?? null));
      const [primeiro, ...demais] = comFotoNova;
      for (const r of records) {
        if (!comFotoNova.includes(r)) this.fireFacialSync(r.id);
      }
      if (primeiro) {
        const avaliacao = this.facial.syncDepoisDeFotoNova('visitante', primeiro.id).catch((err) => {
          this.logger.warn(`Sync facial visitante ${primeiro.id} falhou: ${err?.message ?? err}`);
        });
        if (demais.length) void avaliacao.then(() => demais.forEach((r) => this.fireFacialSync(r.id)));
      }
    }

    return { ok: true, atualizados: result.count };
  }

  /**
   * `opcoes.arquivosDoServidor`: as fotos do dto vêm do próprio servidor (a do
   * convite, que só aceita data URL e foi gravada por `ConvitesService`), não
   * do cliente — não passam pela regra de arquivo do cliente.
   */
  async create(dto: CreateVisitanteDto, operador?: JwtPayload, opcoes: { arquivosDoServidor?: boolean } = {}) {
    const erroDados = erroVisita(dto);
    if (erroDados) throw new BadRequestException(erroDados);
    if (!this.prisma.isConnected) {
      return {
        id: Date.now(),
        nome: dto.nome,
        doc_identificacao: dto.doc_identificacao ?? null,
        data_hora_inicio: parseLocalTimeToUTC(dto.data_hora_inicio),
        data_hora_termino: parseLocalTimeToUTCNullable(dto.data_hora_termino),
        is_visitante: dto.is_visitante ?? 1,
        is_prestador: dto.is_prestador ?? 0,
        id_apartamento: dto.id_apartamento,
        id_condominio: dto.id_condominio,
        foto_documento: dto.foto_documento ?? null,
        foto_pessoa: dto.foto_pessoa ?? null,
        created_at: new Date(),
        updated_at: new Date(),
      };
    }

    // O apto vem do corpo: confirma que o solicitante pode lançar visita nele.
    await this.assertPodeUsarApartamento(dto.id_apartamento, operador);
    // E, para funcionário, o flag `cadastrar_visitante` da ficha dele. O app
    // já escondia o botão de quem não tem; o servidor agora recusa a chamada.
    await this.tenant.assertPermissaoFuncionario(
      dto.id_condominio,
      'cadastrar_visitante',
      operador,
    );

    // A flag decide LEITURA e ESCRITA juntas (Ruling 9/10 do progress.md): com
    // ela ligada, create() para de escrever em Visitantes e passa a rotear a
    // identidade por PessoasService.obterOuCriar / a autorização por
    // VisitasService.criarVisita — nunca as duas fontes ao mesmo tempo.
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.createViaPessoasVisitas(dto, operador, opcoes);
    }

    // "Cadastrar e pedir autorização" só existe no caminho Pessoas/Visitas.
    // Aqui o create liberaria tudo (PIN, facial, "chegou") — recusa antes.
    if (dto.pedir_autorizacao === true && isOperador(operador)) {
      throw new BadRequestException('Cadastrar e pedir autorização não está disponível neste condomínio.');
    }

    const blocked = await this.verificarSeBloqueado(dto.id_condominio, dto.nome, dto.doc_identificacao);
    if (blocked) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }

    // Morador só enxerga, herda e reescreve cadastros dos apartamentos DELE:
    // as buscas abaixo são do condomínio inteiro e, sem este recorte, traziam
    // foto, documento e face_id do visitante do vizinho para a linha nova.
    const recortar = this.respostaParaMorador(operador);
    const aptosDoChamador: number[] | undefined = recortar
      ? ((await this.aptosDoMoradorMobile(operador)) ?? [])
      : undefined;
    const reaproveitaveis: Gravados = opcoes.arquivosDoServidor
      ? [dto.foto_pessoa, dto.foto_documento]
      : this.fotosReaproveitaveisLegado(dto, aptosDoChamador);
    let fotoDoc = await this.resolveFoto(dto.foto_documento, reaproveitaveis);
    let fotoPes = await this.resolveFoto(dto.foto_pessoa, reaproveitaveis);
    // Entrega A: só a foto que ESTE pedido trouxe e que não é reaproveitada de um cadastro anterior é nova (a
    // herdada, abaixo, também não é). No convite (arquivo do servidor) a lista de autorização é o próprio corpo:
    // a conferência usa os cadastros anteriores da pessoa.
    const fotoDoPedido = fotoPes;
    const fotoDoPedidoNova = await this.fotoDoPedidoEhNova(
      dto.foto_pessoa,
      fotoDoPedido,
      opcoes.arquivosDoServidor ? this.fotosReaproveitaveisLegado(dto, aptosDoChamador) : reaproveitaveis,
    );

    // Se o usuário está liberando nova visita para um visitante existente e corrigiu o nome/dados,
    // atualiza o histórico anterior desse visitante para evitar duplicidade de "Vinicius dd" e "Vinicius Vilela".
    if (dto.nome_anterior && dto.nome && dto.nome_anterior.trim().toLowerCase() !== dto.nome.trim().toLowerCase()) {
      await this.prisma.visitantes.updateMany({
        where: {
          id_condominio: Number(dto.id_condominio),
          ...(aptosDoChamador ? { id_apartamento: { in: aptosDoChamador } } : {}),
          OR: [
            { nome: dto.nome_anterior.trim() },
            ...(dto.id_anterior ? [{ id: Number(dto.id_anterior) }] : []),
          ],
        },
        data: {
          nome: dto.nome.trim(),
          ...(fotoPes ? { foto_pessoa: fotoPes } : {}),
          ...(fotoDoc ? { foto_documento: fotoDoc } : {}),
          ...(dto.doc_identificacao ? { doc_identificacao: dto.doc_identificacao } : {}),
        },
      }).catch(() => {});
    }

    // Reutilização: se o operador NÃO enviou foto, tenta puxar de um
    // cadastro anterior da mesma pessoa no condomínio (mesmo documento ou mesmo nome/id anterior).
    // Também herda face_id pra evitar duplicar no terminal facial.
    let faceIdHerdado: string | null = null;
    let faceSyncHerdado: string | null = null;
    let faceEnrolledHerdado: Date | null = null;
    if (!fotoPes) {
      const anterior = await this.buscarPessoa(
        dto.id_condominio,
        dto.doc_identificacao,
        dto.nome_anterior || dto.nome,
        aptosDoChamador,
      );
      if (anterior) {
        if (!fotoPes && anterior.foto_pessoa) fotoPes = anterior.foto_pessoa;
        if (!fotoDoc && anterior.foto_documento) fotoDoc = anterior.foto_documento;
        if (anterior.face_id) {
          faceIdHerdado = anterior.face_id;
          faceSyncHerdado = anterior.face_sync_status;
          faceEnrolledHerdado = anterior.face_enrolled_at ? new Date(anterior.face_enrolled_at) : null;
        }
      }
    }

    // Reutilizar registro ativo existente (mesmo doc, ou mesmo nome se sem doc)
    let existingActive: any = null;
    const docNorm = dto.doc_identificacao?.trim();
    if (docNorm) {
      existingActive = await this.prisma.visitantes.findFirst({
        where: {
          id_condominio: Number(dto.id_condominio),
          doc_identificacao: docNorm,
          ...(aptosDoChamador ? { id_apartamento: { in: aptosDoChamador } } : {}),
          data_entrada: null,
          data_saida: null,
        },
        orderBy: { id: 'desc' },
      });
    } else if (dto.nome?.trim()) {
      existingActive = await this.prisma.visitantes.findFirst({
        where: {
          id_condominio: Number(dto.id_condominio),
          nome: dto.nome.trim(),
          doc_identificacao: null,
          ...(aptosDoChamador ? { id_apartamento: { in: aptosDoChamador } } : {}),
          data_entrada: null,
          data_saida: null,
        },
        orderBy: { id: 'desc' },
      });
    }

    if (existingActive) {
      this.logger.log(`Reutilizando agendamento ativo (id=${existingActive.id}) para "${dto.nome}".`);
      const updated = await this.prisma.visitantes.update({
        where: { id: existingActive.id },
        data: {
          nome: dto.nome,
          doc_identificacao: dto.doc_identificacao ?? existingActive.doc_identificacao,
          data_hora_inicio: dto.data_hora_inicio ? parseLocalTimeToUTC(dto.data_hora_inicio) : existingActive.data_hora_inicio,
          data_hora_termino: dto.data_hora_termino ? parseLocalTimeToUTCNullable(dto.data_hora_termino) : existingActive.data_hora_termino,
          is_visitante: dto.is_visitante ?? existingActive.is_visitante,
          is_prestador: dto.is_prestador ?? existingActive.is_prestador,
          id_apartamento: dto.id_apartamento,
          foto_documento: fotoDoc ?? existingActive.foto_documento,
          foto_pessoa: fotoPes ?? existingActive.foto_pessoa,
          face_id: faceIdHerdado ?? existingActive.face_id,
          face_sync_status: faceSyncHerdado ?? existingActive.face_sync_status,
          face_enrolled_at: faceEnrolledHerdado ?? existingActive.face_enrolled_at,
          liberado: 1,
          dias_semana: dto.dias_semana !== undefined ? dto.dias_semana : existingActive.dias_semana,
          categorias: dto.categorias !== undefined ? dto.categorias : existingActive.categorias,
          ...(idUsuarioDoToken(operador) != null && { user: idUsuarioDoToken(operador) }),
        },
      });

      const tipoLabel = updated.is_prestador === 1 ? 'Prestador' : 'Visitante';
      await this.auditoria.registrar({
        id_condominio: updated.id_condominio,
        usuario_nome: operador?.nome ?? 'Sistema / Portaria',
        acao: 'UPDATE',
        modulo: 'visitantes',
        entidade_id: updated.id,
        descricao: `Agendamento existente atualizado para ${tipoLabel} "${updated.nome}".`,
      });

      // Desativar qualquer outra visita ativa/duplicada — do morador, só nas unidades dele.
      await this.desativarOutrosCodigos(
        updated.id_condominio, updated.id, updated.nome, updated.doc_identificacao,
        await this.aptosDoMoradorMobile(operador),
      );

      // Notificar moradores (F5): quem criou não recebe; agendamento não é chegada.
      await this.avisarMoradoresDaCriacao({
        idApartamento: Number(dto.id_apartamento),
        idCondominio: Number(dto.id_condominio),
        nome: dto.nome,
        prestador: !!dto.is_prestador,
        idVisita: updated.id,
        inicio: updated.data_hora_inicio,
        operador,
      });

      await this.registrarConsentimentoDoCadastro(dto, {
        idCondominio: updated.id_condominio,
        idPessoa: updated.id,
        tipoPessoa: updated.is_prestador === 1 ? 'prestador' : 'visitante',
        doc: updated.doc_identificacao,
      }, operador);

      // Sync sempre que há foto — mesmo herdada. A nova visita pode ter
      // ValidFrom/ValidTo diferentes; sem re-sync o aparelho usa datas antigas.
      if (fotoPes) {
        this.fireFacialSync(updated.id, fotoDoPedidoNova && fotoDoPedido !== (existingActive.foto_pessoa ?? null));
      }

      // `reaproveitado`: a tela avisa que NAO foi criado um cadastro novo (o agendamento anterior foi religado).
      return { ...this.semCamposSensiveis(updated, recortar), reaproveitado: true };
    }

    // Mesma rotina do gerarPinUnico — antes era um laço duplicado aqui, e foi
    // por isso que a troca do gerador precisou ser feita em dois lugares.
    const pin = await this.gerarPinUnico();

    const visitante = await this.prisma.visitantes.create({
      data: {
        nome: dto.nome,
        doc_identificacao: dto.doc_identificacao ?? null,
        data_hora_inicio: parseLocalTimeToUTC(dto.data_hora_inicio),
        // Segurança 11/12 (A1): sem término, o padrão (visitante: fim do dia; prestador/recorrente: 365 dias).
        data_hora_termino: terminoPadraoVisita(
          parseLocalTimeToUTCNullable(dto.data_hora_termino),
          dto.is_prestador,
          Date.now(),
          parseLocalTimeToUTC(dto.data_hora_inicio),
          dto.dias_semana,
        ),
        is_visitante: dto.is_visitante ?? 1,
        is_prestador: dto.is_prestador ?? 0,
        id_apartamento: dto.id_apartamento,
        id_condominio: dto.id_condominio,
        foto_documento: fotoDoc,
        foto_pessoa: fotoPes,
        codigo_acesso: pin,
        face_id: faceIdHerdado,
        face_sync_status: faceSyncHerdado,
        face_enrolled_at: faceEnrolledHerdado,
        liberado: 1,
        dias_semana: dto.dias_semana ?? null,
        categorias: dto.categorias ?? null,
        user: idUsuarioDoToken(operador),
      },
    });

    const tipoLabel = visitante.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctxCreate = await this.carregarContextoVisitante(visitante.id);
    const aptoLabelCreate = ctxCreate?.apartamento?.label ?? '—';
    await this.auditoria.registrar({
      id_condominio: visitante.id_condominio,
      usuario_nome: operador?.nome ?? 'Sistema / Portaria',
      acao: 'CREATE',
      modulo: 'visitantes',
      entidade_id: visitante.id,
      descricao: descricaoCriacaoVisita(tipoLabel, visitante.nome, aptoLabelCreate, operador, visitante.data_hora_inicio),
      detalhes: ctxCreate ?? undefined,
    });

    // Notificar moradores (F5): quem criou não recebe; agendamento não é chegada.
    await this.avisarMoradoresDaCriacao({
      idApartamento: Number(dto.id_apartamento),
      idCondominio: Number(dto.id_condominio),
      nome: dto.nome,
      prestador: !!dto.is_prestador,
      idVisita: visitante.id,
      inicio: visitante.data_hora_inicio,
      operador,
    });

    await this.registrarConsentimentoDoCadastro(dto, {
      idCondominio: visitante.id_condominio,
      idPessoa: visitante.id,
      tipoPessoa: visitante.is_prestador === 1 ? 'prestador' : 'visitante',
      doc: visitante.doc_identificacao,
    }, operador);

    // Sync sempre que há foto — mesmo herdada. A nova visita pode ter
    // ValidFrom/ValidTo diferentes; sem re-sync o aparelho usa datas antigas.
    //
    // `sem_facial` corta isso para a foto vinda do convite por link, cujo
    // consentimento não cobre biometria. Ver o DTO.
    if (fotoPes && dto.sem_facial !== true) {
      this.fireFacialSync(visitante.id, fotoDoPedidoNova);
    }

    return this.semCamposSensiveis(visitante, recortar);
  }

  /**
   * Aviso à unidade quando uma visita nasce liberada (os quatro caminhos de
   * criação usam este). F5: antes todos mandavam "acabou de chegar" (push e
   * WhatsApp) para a unidade inteira, inclusive para quem agendou e para
   * visita de amanhã.
   *
   * - Quem criou não recebe.
   * - Chegada (portaria cadastrando quem está no portão agora): o texto de
   *   sempre, por push e WhatsApp.
   * - Agendamento (morador/síndico pelo app, ou janela no futuro): "X foi
   *   agendado para <data>", só por push. Não há preferência de WhatsApp por
   *   tipo em Users (só `notif_visitantes`), e aviso não urgente não gasta
   *   mensagem. A chegada de fato vem do facial ("acabou de entrar").
   *
   * Falha de envio não derruba o cadastro.
   */
  private async avisarMoradoresDaCriacao(a: {
    idApartamento: number;
    /** Vai no `data` do push: o app abre os visitantes no condomínio certo. */
    idCondominio?: number | null;
    nome: string;
    prestador: boolean;
    idVisita: number;
    inicio: Date | string | null | undefined;
    operador?: JwtPayload;
  }): Promise<void> {
    try {
      const tipoAviso = tipoAvisoCriacaoVisita(a.operador, a.inicio);
      const idCriador = idUsuarioDoToken(a.operador);
      const moradores = await this.prisma.users.findMany({
        where: {
          apartamentosUsers: { some: { id_apto: a.idApartamento } },
          notif_visitantes: 1,
        },
        select: { id: true, fcm_token: true, name: true, phone: true },
      });
      const tipo = a.prestador ? 'Prestador de Serviço' : 'Visitante';
      const dados = {
        id: a.idVisita.toString(),
        type: 'visitante',
        ...(a.idCondominio ? { id_condominio: String(a.idCondominio) } : {}),
      };
      const quando = formatarDataHoraBrasilia(a.inicio ? new Date(a.inicio) : null);

      for (const m of moradores) {
        if (idCriador != null && m.id === idCriador) continue;
        if (tipoAviso === 'chegada') {
          // Cadastrar no console não é chegar: o porteiro pode liberar quem
          // ainda vem. O aviso diz o que aconteceu (liberado pela portaria);
          // a chegada de fato é avisada pela entrada (facial, PIN, check-in).
          if (m.fcm_token) {
            await this.notifications.sendPushNotification(
              m.fcm_token,
              a.prestador ? 'Prestador liberado' : 'Visitante liberado',
              `${a.nome} foi liberado pela portaria para o seu apartamento.`,
              dados,
            );
          }
          if (m.phone) {
            const waMessage = `${saudacao(m.name)} O ${tipo} "${a.nome}" foi liberado pela portaria para o seu apartamento.`;
            await this.notifications.sendWhatsApp(m.phone, waMessage);
          }
        } else if (m.fcm_token) {
          await this.notifications.sendPushNotification(
            m.fcm_token,
            a.prestador ? 'Prestador agendado' : 'Visitante agendado',
            quando
              ? `${a.nome} foi agendado para ${quando}.`
              : `${a.nome} foi agendado para o seu apartamento.`,
            dados,
          );
        }
      }
    } catch (error) {
      console.error('Erro ao notificar moradores sobre visitante:', error);
    }
  }

  /** Linha legada de Visitantes para morador: sem foto do documento nem face_*. */
  private semCamposSensiveis<T extends Record<string, any>>(row: T, recortar: boolean): T {
    if (!recortar) return row;
    const {
      foto_documento: _fd,
      face_id: _fi,
      face_enrolled_at: _fe,
      face_sync_status: _fs,
      face_sync_error: _fx,
      ...resto
    } = row;
    return resto as T;
  }

  /**
   * Caminho novo de `create` (PESSOAS_MIGRATION_ENABLED='true'):
   * identidade em `Pessoas` (via `VisitasService.criarVisita` →
   * `PessoasService.obterOuCriar`), autorização em `Visitas`.
   *
   * NÃO reaproveita "agendamento ativo" (o bloco `existingActive` do caminho
   * legado, linhas ~1448-1551): reaproveitar authorization é exatamente o
   * comportamento antigo que a migração elimina. "Rodrigo em 101" e depois
   * "Rodrigo em 202" agora é uma Pessoa com duas Visitas — nunca uma Visita
   * reescrita. Pelo mesmo motivo não replico o `nome_anterior` (corrige nome
   * de registros antigos por correspondência textual): a fusão de identidade
   * de `obterOuCriar` (documento, depois face_id) já resolve estruturalmente
   * o problema que aquele remendo cobria por heurística de string.
   */
  private async createViaPessoasVisitas(
    dto: CreateVisitanteDto,
    operador?: JwtPayload,
    opcoes: { arquivosDoServidor?: boolean } = {},
  ) {
    // Bloqueio tolerante (a mesma comparação do interfone): exato recusa, parecido avisa o operador.
    const bloqueio = await this.bloqueioTolerante(dto.id_condominio, dto.nome, dto.doc_identificacao, operador);

    // Morador: a Pessoa (e o PIN) de outro apartamento não são dele — ver
    // OpcoesObterOuCriar e desativarOutrosCodigosVisita.
    const aptosDoChamador = await this.aptosDoMoradorMobile(operador);
    const reaproveitaveis: Gravados = opcoes.arquivosDoServidor
      ? [dto.foto_pessoa, dto.foto_documento]
      : this.fotosReaproveitaveisPessoas(dto, aptosDoChamador);
    const fotoDoc = await this.resolveFoto(dto.foto_documento, reaproveitaveis);
    const fotoPes = await this.resolveFoto(dto.foto_pessoa, reaproveitaveis);
    // Entrega A: URL reaproveitada (a foto que a Pessoa já tem) não é foto nova; ver o create legado.
    const fotoNova = await this.fotoDoPedidoEhNova(
      dto.foto_pessoa,
      fotoPes,
      opcoes.arquivosDoServidor ? this.fotosReaproveitaveisPessoas(dto, aptosDoChamador) : reaproveitaveis,
    );

    // "Cadastrar e pedir autorização": nada de liberação/PIN/facial/"chegou"
    // até o morador responder — o aviso dele é o próprio pedido.
    const pedirAutorizacao = dto.pedir_autorizacao === true && isOperador(operador);

    // Mesma rotina do gerarPinUnico, mas escopada a `visitas` — gerarPinUnico
    // olha só `Visitantes`, que este caminho para de escrever.
    const pin = pedirAutorizacao ? null : await this.gerarPinUnicoVisita(Number(dto.id_condominio));

    const visita = await this.visitasService.criarVisita({
      id_condominio: Number(dto.id_condominio),
      id_apartamento: Number(dto.id_apartamento),
      user: idUsuarioDoToken(operador),
      pessoa: {
        nome: dto.nome,
        doc_identificacao: dto.doc_identificacao ?? null,
        foto_pessoa: fotoPes,
        foto_documento: fotoDoc,
        tipo_pessoa: dto.is_prestador === 1 ? 'prestador' : 'visitante',
      },
      is_visitante: dto.is_visitante ?? 1,
      is_prestador: dto.is_prestador ?? 0,
      data_hora_inicio: parseLocalTimeToUTC(dto.data_hora_inicio),
      data_hora_termino: parseLocalTimeToUTCNullable(dto.data_hora_termino),
      codigo_acesso: pin,
      liberado: pedirAutorizacao ? 0 : 1,
      dias_semana: dto.dias_semana ?? null,
      categorias: dto.categorias ?? null,
    } as any, aptosDoChamador ? { aptosDoChamador } : undefined);

    // Porta o `desativarOutrosCodigos` do caminho legado: sem isto, registrar
    // a mesma pessoa de novo deixava o PIN anterior (de uma Visita aberta
    // mais velha) continuar válido — `buscarPorPin` aceitaria qualquer um dos
    // dois. Aqui a "mesma pessoa" é `id_pessoa`, direto — não a heurística de
    // doc/nome que o caminho legado precisa porque Visitantes não tem esse
    // vínculo estrutural.
    if (!pedirAutorizacao) {
      await this.desativarOutrosCodigosVisita(
        visita.id_condominio, visita.id_pessoa, visita.id, aptosDoChamador, visita.id_apartamento,
      );
    }

    const tipoLabel = visita.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctxCreate = this.construirContextoAuditoria(visita);
    await this.auditoria.registrar({
      id_condominio: visita.id_condominio,
      usuario_nome: operador?.nome ?? 'Sistema / Portaria',
      acao: 'CREATE',
      modulo: 'visitantes',
      entidade_id: visita.id,
      descricao: descricaoCriacaoVisita(tipoLabel, visita.pessoa.nome, ctxCreate.apartamento?.label ?? '—', operador, visita.data_hora_inicio, pedirAutorizacao),
      detalhes: ctxCreate,
    });

    if (!pedirAutorizacao) {
      // Notificar moradores (F5): quem criou não recebe; agendamento não é chegada.
      await this.avisarMoradoresDaCriacao({
        idApartamento: Number(dto.id_apartamento),
        idCondominio: Number(dto.id_condominio),
        nome: dto.nome,
        prestador: !!dto.is_prestador,
        idVisita: visita.id,
        inicio: visita.data_hora_inicio,
        operador,
      });
    }

    // Declaração de biometria marcada no cadastro: com o id da PESSOA e antes
    // do sync, senão o enrolamento corre sem ela.
    await this.registrarConsentimentoDoCadastro(dto, {
      idCondominio: visita.id_condominio,
      idPessoa: visita.id_pessoa,
      tipoPessoa: visita.pessoa?.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
      doc: visita.pessoa?.doc_identificacao ?? null,
    }, operador);

    // Sync facial por PESSOA (não mais por visita avulsa) — mesma condição de
    // `sem_facial` do caminho legado. Sem foto, o PIN sozinho também vai: vira credencial no facial
    // (PIN e QR no terminal, 13/12). Com foto e `sem_facial`, segue de fora como antes.
    if (!pedirAutorizacao && (fotoPes ? dto.sem_facial !== true : !!pin)) {
      this.fireFacialSyncPessoa(visita.id_pessoa, fotoNova);
    }

    let avisados: number | undefined;
    if (pedirAutorizacao) {
      const pedido = await this.solicitarAutorizacaoViaPessoasVisitas(visita.id, operador);
      avisados = pedido?.avisados;
    }

    // Morador: a Pessoa achada pelo documento pode ser de outro apartamento.
    // A resposta ecoa o que ELE digitou, não a identidade (nome, rostos,
    // documento) de quem o vizinho cadastrou. O vínculo interno segue igual.
    const recortar = this.respostaParaMorador(operador);
    const alheia =
      recortar &&
      !!aptosDoChamador &&
      (await pessoaTemVisitaForaDosAptos(this.prisma, visita.id_pessoa, aptosDoChamador));
    const resposta = this.mapVisitaParaRespostaLegada(visita, {
      recortar,
      digitado: alheia
        ? { nome: dto.nome, doc_identificacao: dto.doc_identificacao ?? null, foto_pessoa: fotoPes ?? null }
        : undefined,
    });
    // Nome/documento parecido com o de um bloqueado: o operador vê o aviso (o morador, nunca).
    const comAviso = bloqueio && isOperador(operador) ? { ...resposta, aviso_bloqueio: AVISO_BLOQUEIO_PARECIDO } : resposta;
    // "Cadastrar e pedir": quantos moradores receberam o pedido (campo novo).
    return avisados === undefined ? comAviso : { ...comAviso, avisados };
  }

  /**
   * Bloqueio tolerante do console e do app (onda DADOS, item 9) — a mesma comparação do interfone
   * (compararComBloqueados), em `Pessoas` (o caminho novo nunca lê `Visitantes`). `exato` recusa:
   * o operador com o texto de sempre, o morador com o motivo genérico (R-cpf3: o app não revela o
   * bloqueio). `parecido` devolve a semelhança para o chamador avisar o operador; o morador segue
   * sem aviso (fica no log).
   */
  private async bloqueioTolerante(
    idCondominio: number,
    nome: string,
    doc: string | null | undefined,
    operador?: JwtPayload,
  ): Promise<SemelhancaBloqueio | null> {
    const bloqueados = await this.prisma.pessoas.findMany({
      where: { id_condominio: Number(idCondominio), bloqueado: 1 },
      select: { id: true, nome: true, doc_identificacao: true },
      take: BLOQUEADOS_COMPARADOS_MAX,
    });
    const b = compararComBloqueados(bloqueados ?? [], nome, doc);
    if (!b) return null;
    if (b.semelhanca === 'exato') {
      throw new BadRequestException(operador && !isOperador(operador) ? MSG_BLOQUEIO_MORADOR : MSG_BLOQUEIO_OPERADOR);
    }
    this.logger.warn(`Cadastro com ${b.por} parecido com o de uma pessoa bloqueada (Pessoa ${b.idPessoa}, condomínio ${idCondominio}).`);
    return b;
  }

  /**
   * Mesma rotina/mesmo motivo de segurança de `gerarPinUnico` (randomInt
   * CSPRNG). Difere dele em checar as DUAS tabelas: enquanto `Visitantes`
   * ainda guarda PINs ativos (a migração de escrita não apagou o histórico
   * antigo), gerar olhando só `visitas` podia sortear um PIN que já está
   * válido lá — `validarCodigo` (que lê `Visitantes`) resolveria para a
   * pessoa errada.
   */
  private async gerarPinUnicoVisita(idCondominio?: number | null): Promise<string> {
    return gerarPinUnicoVisita(this.prisma, { idCondominio });
  }

  /**
   * Apartamentos do morador do app; `undefined` para operador (portaria-web,
   * síndico, funcionário) ou chamada interna. Mesma definição de "morador
   * mobile" de assertPodeAcessarVisita/assertPodeUsarApartamento.
   */
  private async aptosDoMoradorMobile(payload?: JwtPayload): Promise<number[] | undefined> {
    if (!payload) return undefined;
    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';
    if (!ehMoradorMobile) return undefined;
    const userId = idUsuarioDoToken(payload);
    if (!userId) return [];
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: userId },
      select: { id_apto: true },
    });
    return vinculos.map((v) => Number(v.id_apto));
  }

  /**
   * Porta o `desativarOutrosCodigos` do caminho legado para `Visitas`: zera
   * `liberado`/`codigo_acesso` das OUTRAS visitas em aberto da mesma pessoa.
   * Sem isso, reregistrar alguém 3x deixava 3 PINs simultaneamente válidos
   * (autorização é ciclo de vida da Visita, não da identidade — o merge de
   * `obterOuCriar` não cobre isto).
   *
   * Diferente do legado (que casa por doc/nome porque `Visitantes` não tem
   * vínculo estrutural com a pessoa), aqui a "mesma pessoa" é `id_pessoa`
   * direto — sem heurística de string.
   */
  private async desativarOutrosCodigosVisita(
    idCondominio: number,
    idPessoa: number,
    idVisitaAtual: number,
    // Morador: só revoga códigos das visitas dos apartamentos DELE. A visita
    // em aberto do vizinho para a mesma Pessoa não é dele para derrubar.
    aptosDoChamador?: number[],
    // Operador (portaria/síndico): só a unidade da visita atual. Revogar no
    // condomínio inteiro derrubava a pré-autorização que o morador de OUTRA
    // unidade deu para a mesma pessoa — o PIN dele era recusado, sem aviso.
    idApartamentoAtual?: number | null,
  ): Promise<void> {
    if (!this.prisma.isConnected) return;
    const escopo = aptosDoChamador ?? (idApartamentoAtual != null ? [Number(idApartamentoAtual)] : undefined);
    await this.prisma.visitas.updateMany({
      where: {
        id_condominio: Number(idCondominio),
        id_pessoa: Number(idPessoa),
        id: { not: Number(idVisitaAtual) },
        // Em aberto (não usada) OU a visita longa que já saiu e segue liberada
        // com término no futuro (mesmo PIN): sem a segunda, a mesma Pessoa
        // ficava com duas visitas liberadas na unidade. A que tem vaga vigente
        // fica (a vaga é dela).
        OR: [
          { data_entrada: null, data_saida: null },
          {
            liberado: 1,
            data_saida: { not: null },
            data_hora_termino: { gt: new Date() },
            vagas: { none: { ativo: 1, ...whereVagaVigente() } },
          },
        ],
        ...(escopo ? { id_apartamento: { in: escopo } } : {}),
      },
      data: {
        liberado: 0,
        codigo_acesso: null,
      },
    });
  }

  /** `fotoNova`: como no fireFacialSync (Entrega A). */
  private fireFacialSyncPessoa(idPessoa: number, fotoNova = false) {
    (fotoNova ? this.facial.syncDepoisDeFotoNova('pessoa', idPessoa) : this.facial.syncPessoa(idPessoa))
      .catch((err) => this.logger.warn(`Sync facial pessoa ${idPessoa} falhou: ${err?.message ?? err}`));
  }

  /**
   * Mesmo formato de `carregarContextoVisitante` (usado no `detalhes` da
   * auditoria), mas construído a partir do objeto `Visita` já carregado com
   * `include: { pessoa, apartamento }` — sem precisar de uma segunda query
   * como o caminho legado faz.
   */
  private construirContextoAuditoria(visita: any) {
    const tipoLabel = visita.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const fmtDate = (d: Date | null) =>
      d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : null;

    return {
      visitante: {
        id: visita.pessoa.id,
        nome: visita.pessoa.nome,
        documento: visita.pessoa.doc_identificacao,
        tipo: tipoLabel,
      },
      apartamento: visita.apartamento
        ? {
            id: visita.id_apartamento,
            bloco: visita.apartamento.bloco,
            numero: visita.apartamento.apto,
            label: rotuloAptoBloco(visita.apartamento.apto, visita.apartamento.bloco),
          }
        : null,
      // Morador que convidou (campo `user` em Visitas = id_user do morador).
      // `criarVisita` inclui `criadoPor` (visitas.service.ts) exatamente para
      // isto — antes vinha hardcoded null, diferente do caminho legado.
      convidadoPor: visita.criadoPor
        ? { id: visita.criadoPor.id, nome: visita.criadoPor.name }
        : null,
      janela: {
        inicio: fmtDate(visita.data_hora_inicio),
        termino: fmtDate(visita.data_hora_termino),
      },
      status: {
        liberado: visita.liberado === 1,
        dataEntrada: fmtDate(visita.data_entrada),
        dataSaida: fmtDate(visita.data_saida),
        // PIN/QR é credencial de acesso físico: o log só diz se existe.
        temCodigoAcesso: !!visita.codigo_acesso,
      },
    };
  }

  /**
   * Traduz `Visita` (+ `pessoa`/`apartamento` incluídos) para o mesmo formato
   * achatado que `prisma.visitantes.create()` sempre devolveu — mesmos nomes
   * de campo, mesmos tipos. É o contrato que o app v75 publicado consome.
   *
   * Única diferença consciente: `id` passa a ser o id da Visita, não de um
   * Visitantes que deixou de ser escrito. O campo e o tipo são idênticos; só
   * o espaço de ids referenciado muda. `update`/`remove` já foram migrados
   * (Task 4) e resolvem esse id contra `Visitas`. `liberarAcesso`/`checkIn`/
   * `checkOut`/`solicitarAutorizacao`/`autorizar`/`negar` ainda resolvem
   * contra `Visitantes` — ficam para a próxima task, e são o motivo de a
   * flag ainda não poder ser ligada em produção.
   */
  /**
   * Resposta destinada a quem NÃO é operador (morador no app): sem foto do
   * documento nem dados de biometria. Sem payload (chamada interna) não recorta.
   */
  private respostaParaMorador(payload?: JwtPayload): boolean {
    return !!payload && !isOperador(payload);
  }

  private mapVisitaParaRespostaLegada(
    visita: any,
    opts?: {
      /** Morador: tira foto_documento e todo face_*. */
      recortar?: boolean;
      /** Pessoa de outro apartamento: devolve o que o chamador digitou. */
      digitado?: { nome: string; doc_identificacao: string | null; foto_pessoa: string | null };
      /** Leitura de morador sobre Pessoa de outro apartamento: omite a foto. */
      semFotoDaPessoa?: boolean;
    },
  ) {
    const p = opts?.digitado
      ? { ...visita.pessoa, ...opts.digitado }
      : opts?.semFotoDaPessoa
        ? { ...visita.pessoa, foto_pessoa: null }
        : visita.pessoa;
    const resposta = this.montarRespostaLegada(visita, p);
    if (opts?.recortar) {
      delete (resposta as any).foto_documento;
      delete (resposta as any).face_id;
      delete (resposta as any).face_enrolled_at;
      delete (resposta as any).face_sync_status;
      delete (resposta as any).face_sync_error;
    }
    return resposta;
  }

  private montarRespostaLegada(visita: any, p: any) {
    return {
      id: visita.id,
      // Id da PESSOA (o `id` acima é da Visita). A tela usa este para tudo que
      // é da identidade (consentimento, edição, remoção).
      id_pessoa: visita.id_pessoa ?? p?.id ?? null,
      nome: p.nome,
      doc_identificacao: p.doc_identificacao,
      data_hora_inicio: visita.data_hora_inicio,
      data_hora_termino: visita.data_hora_termino,
      // Em Pessoas/Visitas, a classificação vigente vive em Pessoa. A Visita
      // mantém o valor histórico do momento do acesso e não deve fazer um
      // cadastro convertido reaparecer como prestador no app.
      is_visitante: p?.tipo_pessoa === 'prestador' ? 0 : 1,
      is_prestador: p?.tipo_pessoa === 'prestador' ? 1 : 0,
      user: visita.user,
      id_apartamento: visita.id_apartamento,
      id_condominio: visita.id_condominio,
      avisar: visita.avisar,
      created_at: visita.created_at,
      updated_at: visita.updated_at,
      foto_documento: p.foto_documento,
      foto_pessoa: p.foto_pessoa,
      data_entrada: visita.data_entrada,
      data_saida: visita.data_saida,
      liberado: visita.liberado,
      bloqueado: visita.bloqueado,
      codigo_acesso: visita.codigo_acesso,
      face_id: p.face_id,
      face_enrolled_at: p.face_enrolled_at,
      face_sync_status: p.face_sync_status,
      face_sync_error: p.face_sync_error,
      tag_rfid: visita.tag_rfid,
      dias_semana: visita.dias_semana,
      categorias: visita.categorias,
      auth_status: visita.auth_status,
      auth_solicitado_em: visita.auth_solicitado_em,
      auth_respondido_em: visita.auth_respondido_em,
      auth_respondido_por: visita.auth_respondido_por,
    };
  }

  /**
   * Mesma checagem de `assertPodeAcessarVisitante`, mas contra `Visitas` —
   * usada por `update`/`remove` quando a flag está ligada. `id` nesse modo é
   * SEMPRE um id de `Visitas` (é o que `create()`/`mapVisitaParaRespostaLegada`
   * devolvem), então resolver aqui — nunca em `Visitantes` — é o que evita a
   * colisão de espaço de id descrita no Critical da revisão.
   */
  private async assertPodeAcessarVisita(idVisita: number, payload?: JwtPayload) {
    const v = await this.prisma.visitas.findUnique({
      where: { id: Number(idVisita) },
      include: {
        pessoa: { select: { id: true, nome: true, doc_identificacao: true, face_id: true } },
      },
    });
    if (!v) throw new NotFoundException('Visita não encontrada.');

    if (!payload) return v;

    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';

    if (ehMoradorMobile) {
      const userId = idUsuarioDoToken(payload);
      if (!userId) throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');
      const vinculoApto = await this.prisma.apartamentos_Users.findFirst({
        where: { id_user: userId, id_apto: v.id_apartamento },
        select: { id_apto: true },
      });
      if (!vinculoApto) {
        throw new ForbiddenException('Acesso negado: este visitante não pertence a você.');
      }
      return v;
    }

    await this.tenant.assertCondominio(v.id_condominio, payload);
    return v;
  }

  /**
   * Resolve a `Pessoa` a partir de `Pessoas.id` — usado por `removerPessoa` /
   * `atualizarPessoa`.
   *
   * Segunda rodada da revisão: a versão anterior tentava `Visitas` primeiro e
   * caía para `Pessoas` se não achasse ("tenta uma tabela, cai pra outra" —
   * exatamente o padrão que o Critical original proibiu, só que movido de
   * `Visitantes` para o par `Visitas`/`Pessoas`). `Pessoas.id` e `Visitas.id`
   * são dois autoincrement independentes que nascem do 1 — para uma pessoa
   * sem nenhuma visita (estado alcançável pela UI normal: `remove()` apaga a
   * Visita e deixa a Pessoa viva, que é o comportamento certo), o número
   * quase certamente também existe como `Visitas.id` de OUTRA pessoa, e o
   * fallback apagava/editava essa outra pessoa — cascata de visitas, vaga
   * solta e `unsyncPessoa` chamado com o face_id de quem não pediu nada.
   *
   * Fix: um espaço de id só. `listarPessoas` já expõe `id_pessoa` (id da
   * Pessoa) ao lado de `id` (id da Visita principal) — os dois chamadores
   * deste método usam `id_pessoa`, sem ambiguidade nenhuma.
   */
  private async resolverPessoaPorId(idCondominio: number, idPessoa: number): Promise<any | null> {
    const pessoa = await this.prisma.pessoas.findUnique({ where: { id: Number(idPessoa) } });
    if (!pessoa || pessoa.id_condominio !== Number(idCondominio)) return null;
    return pessoa;
  }

  /**
   * Caminho novo de `remove()` (flag ligada): apaga UMA `Visita`. Mesma
   * trava de vaga do legado (`Vagas.id_visita` sem `onDelete`, RESTRICT no
   * MySQL) — solta a vaga na mesma transação.
   *
   * Não desinscreve o rosto direto: `face_id` é da Pessoa, compartilhado por
   * todas as visitas dela. Desinscrever incondicionalmente aqui quebraria o
   * acesso de uma OUTRA visita ainda aberta da mesma pessoa. `syncPessoa`
   * reavalia as visitas restantes da pessoa e decide manter ou revogar —
   * exatamente o que é preciso depois de remover uma delas.
   */
  private async removeViaPessoasVisitas(id: number, payload?: JwtPayload) {
    const v = await this.assertPodeAcessarVisita(id, payload);
    await this.assertFlagCadastrarVisitante(v.id_condominio, payload);

    // A visita que já passou pela portaria é o registro de entrada/saída do
    // condomínio. O morador só cancela o que ainda não aconteceu — apagar pelo
    // app sumia com a passagem do histórico e tirava do "no local" quem ainda
    // está dentro. Portaria/síndico continuam podendo remover.
    const tipo = (payload?.typeAccess ?? payload?.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !!payload && !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';
    if (ehMoradorMobile && v.data_entrada) {
      throw new BadRequestException(
        'Esta visita já foi registrada pela portaria e não pode ser excluída pelo app.',
      );
    }

    try {
      await this.prisma.$transaction([
        this.prisma.vagas.updateMany({
          where: { id_visita: Number(id) },
          data: { id_visita: null, ativo: 0 },
        }),
        this.prisma.visitas.delete({ where: { id: Number(id) } }),
      ]);

      const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
      await this.auditoria.registrar({
        id_condominio: v.id_condominio,
        usuario_nome: 'Sistema / Portaria',
        acao: 'DELETE',
        modulo: 'visitantes',
        entidade_id: Number(id),
        descricao: `Visita agendada de ${label} "${v.pessoa?.nome ?? ''}" removida com sucesso.`,
      });
    } catch (err: any) {
      this.logger.error(
        `[visitantes.remove] Falha ao excluir ${id}: ${err?.message ?? err}`,
        err?.stack,
      );
      throw new BadRequestException(
        `Não foi possível remover a visita. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }

    this.fireFacialSyncPessoa(v.id_pessoa);
    return { success: true };
  }

  /**
   * Caminho novo de `update()` (flag ligada): campos de IDENTIDADE (nome,
   * documento, fotos) vão para a `Pessoa`; campos da VISITA (janela,
   * apartamento, tipo, dias/categorias) vão para a `Visita` apontada por
   * `dto.id`. Diferente do legado, não precisa da heurística de
   * doc/nome/foto para achar "outros registros da mesma pessoa" — a Visita
   * já aponta pra Pessoa certa via `id_pessoa`.
   */
  private async updateViaPessoasVisitas(dto: UpdateVisitanteDto, payload?: JwtPayload) {
    const ref = await this.assertPodeAcessarVisita(dto.id, payload);
    await this.assertFlagCadastrarVisitante(ref.id_condominio, payload);
    await this.assertPodeUsarApartamento(dto.id_apartamento, payload);

    const fotosDaPessoa = umaVez(async () => {
      const p = await this.prisma.pessoas.findUnique({
        where: { id: ref.id_pessoa },
        select: { foto_pessoa: true, foto_documento: true },
      });
      return [p?.foto_pessoa, p?.foto_documento];
    });
    const fotoDoc = dto.foto_documento !== undefined ? await this.resolveFoto(dto.foto_documento, fotosDaPessoa) : undefined;
    const fotoPes = dto.foto_pessoa !== undefined ? await this.resolveFoto(dto.foto_pessoa, fotosDaPessoa) : undefined;

    const visitaData: any = {};
    if (dto.data_hora_inicio !== undefined) visitaData.data_hora_inicio = parseLocalTimeToUTC(dto.data_hora_inicio);
    // Segurança 11/12 (A1): término apagado na edição vira o padrão (nunca "para sempre").
    if (dto.data_hora_termino !== undefined) {
      visitaData.data_hora_termino = terminoPadraoVisita(
        parseLocalTimeToUTCNullable(dto.data_hora_termino),
        dto.is_prestador ?? ref.is_prestador,
        Date.now(),
        visitaData.data_hora_inicio ?? ref.data_hora_inicio,
        dto.dias_semana !== undefined ? dto.dias_semana : ref.dias_semana,
      );
    }
    // E5: só um lado mudou — confere contra o lado gravado.
    assertJanelaEditada(visitaData.data_hora_inicio, visitaData.data_hora_termino, ref);
    if (dto.is_visitante !== undefined) visitaData.is_visitante = dto.is_visitante;
    if (dto.is_prestador !== undefined) visitaData.is_prestador = dto.is_prestador;
    if (dto.id_apartamento !== undefined) visitaData.id_apartamento = dto.id_apartamento;
    if (dto.dias_semana !== undefined) visitaData.dias_semana = dto.dias_semana;
    if (dto.categorias !== undefined) visitaData.categorias = dto.categorias;
    // O morador muda a janela de uma visita que ele autorizou remotamente e
    // que ainda não foi usada: é uma liberação nova DELE, com janela própria —
    // deixa de ser a autorização de 10 min/uma entrada do pedido. O app manda o
    // formulário inteiro em toda edição, e com a hora em MINUTOS (a API devolve
    // "dd/MM/yyyy HH:mm"; o pedido gravou segundos): a comparação é por minuto,
    // e só conta se o início ou o término mudou de fato. A conversão é auditada
    // em nome do morador.
    let conversaoRemotaPeloMorador = false;
    if (ehAutorizacaoRemota(ref) && !ref.data_entrada && (await this.aptosDoMoradorMobile(payload)) !== undefined) {
      const minuto = (d: any) => (d ? Math.floor(new Date(d).getTime() / 60_000) : null);
      const mudouJanela =
        ('data_hora_inicio' in visitaData && minuto(visitaData.data_hora_inicio) !== minuto(ref.data_hora_inicio)) ||
        ('data_hora_termino' in visitaData && minuto(visitaData.data_hora_termino) !== minuto(ref.data_hora_termino));
      if (mudouJanela) {
        visitaData.auth_status = null;
        conversaoRemotaPeloMorador = true;
      }
    }

    const pessoaData: any = {};
    if (dto.nome !== undefined) pessoaData.nome = dto.nome;
    if (dto.doc_identificacao !== undefined) {
      pessoaData.doc_identificacao = PessoasService.normalizarDoc(dto.doc_identificacao);
    }
    if (fotoPes !== undefined) pessoaData.foto_pessoa = fotoPes;
    if (fotoDoc !== undefined) pessoaData.foto_documento = fotoDoc;

    // Pessoa compartilhada com outro apartamento: o morador edita a visita
    // dele (janela, dias), não nome/documento/fotos de quem o vizinho
    // autorizou. Ignora em vez de recusar — o app manda o formulário inteiro
    // em toda edição, e recusar travaria até a troca de horário.
    if (Object.keys(pessoaData).length > 0) {
      const aptosDoChamador = await this.aptosDoMoradorMobile(payload);
      if (
        aptosDoChamador &&
        (await pessoaTemVisitaForaDosAptos(this.prisma, ref.id_pessoa, aptosDoChamador))
      ) {
        this.logger.warn(
          `[visitantes.update] Pessoa ${ref.id_pessoa} tem visita em outro apartamento; dados pessoais ignorados para morador.`,
        );
        for (const k of Object.keys(pessoaData)) delete pessoaData[k];
      }
    }

    let updatedVisita: any;
    try {
      updatedVisita = await this.prisma.visitas.update({
        where: { id: Number(dto.id) },
        data: visitaData,
        include: { pessoa: true, apartamento: true },
      });
    } catch {
      throw new NotFoundException('Visitante não encontrado.');
    }

    // Entrega A: foto nova só se ESTE pedido gravou (o morador de pessoa compartilhada tem os dados ignorados).
    const fotoNovaDaPessoa =
      !!pessoaData.foto_pessoa && pessoaData.foto_pessoa !== (updatedVisita.pessoa?.foto_pessoa ?? null);
    if (Object.keys(pessoaData).length > 0) {
      try {
        const pessoaAtualizada = await this.prisma.pessoas.update({
          where: { id: updatedVisita.id_pessoa },
          data: pessoaData,
        });
        updatedVisita.pessoa = { ...updatedVisita.pessoa, ...pessoaAtualizada };
      } catch (err: any) {
        // `@@unique([id_condominio, doc_identificacao])` (Task 1) não existia
        // no caminho legado — editar o documento para um já usado por outra
        // Pessoa do condomínio agora colide nesse índice e o Prisma devolve
        // P2002. Sem este catch, isso escapava cru pro controller e virava
        // 500 sem explicação nenhuma; o operador via só "Internal Server
        // Error" onde devia ver "documento já cadastrado".
        if (err?.code === 'P2002') {
          throw new ConflictException(MSG_DOCUMENTO_DUPLICADO);
        }
        throw err;
      }
    }

    const precisaSyncFacial =
      fotoPes !== undefined ||
      dto.data_hora_termino !== undefined ||
      dto.data_hora_inicio !== undefined ||
      dto.dias_semana !== undefined;
    if (precisaSyncFacial) {
      this.fireFacialSyncPessoa(updatedVisita.id_pessoa, fotoNovaDaPessoa);
    }

    const label = updatedVisita.is_prestador === 1 ? 'Prestador' : 'Visitante';
    if (conversaoRemotaPeloMorador) {
      const fmt = (d: any, comDia: boolean) =>
        d
          ? new Date(d).toLocaleString('pt-BR', {
              timeZone: 'America/Sao_Paulo',
              ...(comDia ? { day: '2-digit', month: '2-digit' } : {}),
              hour: '2-digit',
              minute: '2-digit',
            }).replace(',', '')
          : '—';
      await this.auditoria.registrar({
        id_condominio: updatedVisita.id_condominio,
        usuario_nome: payload?.nome ?? (payload as any)?.user?.nome ?? (payload as any)?.user?.name ?? 'Morador',
        acao: 'UPDATE',
        modulo: 'visitas',
        entidade_id: updatedVisita.id,
        descricao:
          `${label} "${updatedVisita.pessoa?.nome ?? ref.pessoa?.nome ?? ''}": o morador converteu a autorização remota em liberação própria, ` +
          `janela ${fmt(updatedVisita.data_hora_inicio, true)}–${fmt(
            updatedVisita.data_hora_termino,
            // Término em outro dia: mostra o dia também.
            fmt(updatedVisita.data_hora_inicio, true).slice(0, 5) !== fmt(updatedVisita.data_hora_termino, true).slice(0, 5),
          )}`,
      });
    }
    await this.auditoria.registrar({
      id_condominio: updatedVisita.id_condominio,
      usuario_nome: 'Sistema / Portaria',
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: updatedVisita.id,
      descricao: `Dados da visita de ${label} "${updatedVisita.pessoa?.nome ?? ref.pessoa?.nome ?? ''}" atualizados com sucesso.`,
    });

    return this.mapVisitaParaRespostaLegada(updatedVisita, { recortar: this.respostaParaMorador(payload) });
  }

  /**
   * C12 (12/12): pedidos do interfone ligados às visitas (por `id_visita`, sem FK) que a exclusão da
   * Pessoa anonimiza na hora.
   *
   * Revisão da integração (12/12): a chamada NÃO é mais tocada aqui — a conversa, o resumo e a foto
   * dela seguem a retenção normal (transcrição 30 dias, resumo e foto até 90). Zerar na hora deixava o
   * porteiro (a rota é de qualquer operador) apagar a evidência de uma chamada suspeita, tirava a foto
   * de uma chamada em andamento e levava junto o histórico das outras pessoas da mesma chamada. E o
   * pedido só é anonimizado quando a chamada já acabou e não tem alerta ia_suspeita/ia_urgente aberto
   * ou no prazo; os outros ficam para a anonimização dos 90 dias (C07). Falha ao conferir: preserva.
   */
  private async rastroNoInterfone(idsVisitas: number[]): Promise<{ pedidos: number[]; fotos: string[] }> {
    const vazio = { pedidos: [], fotos: [] };
    if (!idsVisitas.length) return vazio;
    const pedidos = await this.prisma.interfone_Pedidos.findMany({
      where: { id_visita: { in: idsVisitas } },
      select: { id: true, id_chamada: true, foto: true },
    });
    if (!pedidos.length) return vazio;
    const idsChamadas = [...new Set(pedidos.map((p) => p.id_chamada))];
    let preservadas: Set<number>;
    try {
      preservadas = await this.chamadasQueGuardamOPedido(idsChamadas);
    } catch (e: any) {
      this.logger.warn(`Remoção da pessoa: pedidos do interfone preservados (alertas não conferidos): ${e?.message ?? e}`);
      return vazio;
    }
    const anonimizar = pedidos.filter((p) => !preservadas.has(p.id_chamada));
    const fotos = anonimizar.map((p) => p.foto).filter((u): u is string => typeof u === 'string' && !!u);
    return { pedidos: anonimizar.map((p) => p.id), fotos };
  }

  /** Chamadas em andamento ou com alerta da IA aberto ou no prazo (ver rastroNoInterfone). Lança se o banco falhar. */
  private async chamadasQueGuardamOPedido(idsChamadas: number[]): Promise<Set<number>> {
    const chamadas = await this.prisma.interfone_Chamadas.findMany({
      where: { id: { in: idsChamadas } },
      select: { id: true, estado: true },
    });
    const preservadas = new Set(chamadas.filter((c) => c.estado !== 'encerrada').map((c) => c.id));
    const encerradas = chamadas.filter((c) => c.estado === 'encerrada').map((c) => c.id);
    if (!encerradas.length) return preservadas;
    const alertas = await this.prisma.guarita_Alertas.findMany({
      where: {
        tipo: { in: ['ia_suspeita', 'ia_urgente'] },
        OR: encerradas.map((id) => ({ dados: { startsWith: prefixoDadosAlertaIa(id) } })),
        AND: [{ OR: [{ visto_em: null }, { created_at: { gte: new Date(Date.now() - PRAZO_EVIDENCIA_ALERTA_IA_MS) } }] }],
      },
      select: { dados: true },
    });
    for (const a of alertas) {
      const id = chamadaDoAlertaIa(a.dados);
      if (id !== null && encerradas.includes(id)) preservadas.add(id);
    }
    return preservadas;
  }

  /**
   * Caminho novo de `removerPessoa()` (flag ligada): apaga a `Pessoa`
   * inteira. `Visitas.pessoa` tem `onDelete: Cascade`, então apagar a
   * `Pessoa` já apaga todas as visitas dela — sem a heurística de
   * doc/nome/foto/face_id que `registrosDaPessoa` precisa no legado (aqui o
   * vínculo é estrutural: `id_pessoa`). As vagas ainda travam a exclusão
   * (RESTRICT), então soltam primeiro, na mesma transação.
   */
  private async removerPessoaViaPessoasVisitas(idCondominio: number, idPessoa: number) {
    const pessoa = await this.resolverPessoaPorId(idCondominio, idPessoa);
    if (!pessoa) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }

    const visitas = await this.prisma.visitas.findMany({
      where: { id_pessoa: pessoa.id },
      select: { id: true },
    });
    const ids = visitas.map((v) => v.id);
    const rastro = await this.rastroNoInterfone(ids);

    await this.prisma.$transaction([
      this.prisma.vagas.updateMany({
        where: { id_visita: { in: ids } },
        data: { id_visita: null, ativo: 0 },
      }),
      // C12 (12/12): Interfone_Pedidos.id_visita não tem FK — o pedido seguia com o nome, o motivo e a foto
      // de quem foi removido, sem caminho para achá-lo depois. Fica o registro (horário, unidade,
      // resultado, quem respondeu) sem identificar a pessoa. A chamada fica para a retenção normal.
      ...(rastro.pedidos.length
        ? [
            this.prisma.interfone_Pedidos.updateMany({
              where: { id: { in: rastro.pedidos } },
              data: {
                nome_falado: 'Visitante',
                nome_ouvido: null,
                motivo: null,
                mensagem: null,
                documento: null,
                empresa: null,
                foto: null,
                consentimento_prova: null,
                id_visita: null,
                anonimizado_em: new Date(),
              },
            }),
          ]
        : []),
      this.prisma.pessoas.delete({ where: { id: pessoa.id } }),
    ]);

    await this.auditoria.registrar({
      id_condominio: pessoa.id_condominio,
      usuario_nome: 'Sistema / Portaria',
      acao: 'DELETE',
      modulo: 'visitantes',
      entidade_id: pessoa.id,
      descricao: `Cadastro da pessoa "${pessoa.nome}" e todas as suas visitas associadas foram excluídos.`,
    });

    // Best-effort: desinscreve do terminal. A Pessoa já foi apagada, então
    // `syncPessoa` (que reavaliaria as visitas restantes) não serve mais
    // aqui — não há mais visitas para reavaliar. Sem face_id também: o visitante
    // só com PIN está no aparelho como usuário de credencial (ID = PIN), que o
    // unsyncPessoa remove pela Facial_Credenciais.
    this.facial
      .unsyncPessoa(pessoa.id, pessoa.face_id ?? null, pessoa.id_condominio, { aposExclusao: true })
      .catch((err: any) =>
        this.logger.warn(`Unsync facial pessoa removida (${pessoa.id}): ${err?.message ?? err}`),
      );

    // C10 (12/12): rosto e documento da Pessoa ficavam no bucket sem nenhuma linha apontando para
    // eles. Saem depois do commit, só se nada mais os referencia (a mesma URL é copiada para
    // Visitantes, convite e pedido do interfone); o que falhar a varredura diária de órfãos apaga.
    await apagarFotosSemReferencia(
      this.prisma,
      this.storage,
      [pessoa.foto_pessoa, pessoa.foto_documento],
      PREFIXOS_FOTO_VISITANTE,
      this.logger,
    );
    if (rastro.fotos.length) {
      await apagarFotosSemReferencia(this.prisma, this.storage, rastro.fotos, PREFIXOS_FOTO_DO_INTERFONE, this.logger);
    }

    return { ok: true, removidos: ids.length };
  }

  /**
   * Caminho novo de `atualizarPessoa()` (flag ligada): campos de identidade
   * vão para a `Pessoa` (um único `update`, não mais um `updateMany` sobre
   * registros achados por heurística); campos por-visita (tipo, dias,
   * categorias, tag RFID, bloqueio) vão para TODAS as `Visitas` da pessoa
   * via `updateMany` em `id_pessoa` — mesma abrangência do legado, sem a
   * heurística de doc/nome/foto.
   */
  private async atualizarPessoaViaPessoasVisitas(
    idCondominio: number,
    idPessoa: number,
    dto: {
      nome?: string;
      doc_identificacao?: string;
      foto_pessoa?: string;
      foto_documento?: string;
      is_visitante?: number;
      is_prestador?: number;
      tag_rfid?: string | null;
      dias_semana?: string;
      categorias?: string;
      bloqueado?: number;
      consentimento_biometria?: boolean;
      consentimento_maior_idade?: boolean;
    },
    payload?: JwtPayload,
  ) {
    const pessoa = await this.resolverPessoaPorId(idCondominio, idPessoa);
    if (!pessoa) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }

    const fotosDaPessoa = [pessoa.foto_pessoa, pessoa.foto_documento];
    const fotoPes = dto.foto_pessoa !== undefined ? await this.resolveFoto(dto.foto_pessoa, fotosDaPessoa) : undefined;
    const fotoDoc = dto.foto_documento !== undefined ? await this.resolveFoto(dto.foto_documento, fotosDaPessoa) : undefined;

    const pessoaData: any = {};
    if (dto.nome !== undefined) pessoaData.nome = dto.nome;
    if (dto.doc_identificacao !== undefined) {
      pessoaData.doc_identificacao = PessoasService.normalizarDoc(dto.doc_identificacao);
    }
    if (fotoPes !== undefined) pessoaData.foto_pessoa = fotoPes;
    if (fotoDoc !== undefined) pessoaData.foto_documento = fotoDoc;
    if (dto.bloqueado !== undefined) pessoaData.bloqueado = Number(dto.bloqueado);
    if (dto.is_prestador !== undefined) {
      pessoaData.tipo_pessoa = dto.is_prestador === 1 ? 'prestador' : 'visitante';
    }

    const visitaData: any = {};
    if (dto.is_visitante !== undefined) visitaData.is_visitante = dto.is_visitante;
    if (dto.is_prestador !== undefined) visitaData.is_prestador = dto.is_prestador;
    if (dto.dias_semana !== undefined) visitaData.dias_semana = dto.dias_semana;
    if (dto.categorias !== undefined) visitaData.categorias = dto.categorias;
    if (dto.tag_rfid !== undefined) {
      const t = (dto.tag_rfid ?? '').toString().trim();
      visitaData.tag_rfid = t.length > 0 ? t : null;
    }
    // `bloqueado: 0` numa pessoa que já não estava bloqueada não é
    // desbloqueio: a tela reenvia o campo a cada edição, e repor `liberado`
    // aqui revogava a liberação de quem só teve o nome corrigido.
    const mudouBloqueio = dto.bloqueado !== undefined && Number(dto.bloqueado) !== Number(pessoa.bloqueado ?? 0);
    if (dto.bloqueado !== undefined) {
      // Segurança 11/12 (E4): bloquear só marca `bloqueado` e desbloquear só tira — nenhum dos dois mexe em
      // `liberado` nem no PIN. O portão, o Validar PIN, o check-in e o sync já barram pelo bloqueio (A3).
      // Antes o bloqueio zerava `liberado` e o desbloqueio "adivinhava" o que religar: religava revogações
      // deliberadas (pedido negado, vaga revogada, código desativado) por até 365 dias.
      visitaData.bloqueado = Number(dto.bloqueado);
      // N1: o rosto tem de sair/voltar; `pending` na mesma escrita — se o processo cair antes do sync, o
      // retry de pendentes refaz.
      if (mudouBloqueio) pessoaData.face_sync_status = 'pending';
    }
    // Prestador → visitante: o acesso contínuo do prestador acaba — visitante
    // só entra com uma nova liberação/pedido (e o facial sincroniza abaixo).
    if (
      Number(dto.is_prestador) === 0 &&
      dto.is_prestador !== undefined &&
      pessoa.tipo_pessoa === 'prestador' &&
      visitaData.liberado === undefined
    ) {
      visitaData.liberado = 0;
    }

    if (Object.keys(pessoaData).length > 0) {
      // Documento já usado por OUTRA pessoa do condomínio (`uq_pes_cond_doc`):
      // confere antes e recusa com 409; o P2002 abaixo cobre a corrida.
      if (pessoaData.doc_identificacao) {
        const outra = await this.prisma.pessoas.findFirst({
          where: {
            id_condominio: Number(pessoa.id_condominio),
            doc_identificacao: pessoaData.doc_identificacao,
            id: { not: pessoa.id },
          },
          select: { id: true },
        });
        if (outra) throw new ConflictException(MSG_DOCUMENTO_DUPLICADO);
      }
      try {
        await this.prisma.pessoas.update({ where: { id: pessoa.id }, data: pessoaData });
      } catch (err: any) {
        if (err?.code === 'P2002') throw new ConflictException(MSG_DOCUMENTO_DUPLICADO);
        throw err;
      }
    }

    let atualizados = 0;
    if (Object.keys(visitaData).length > 0) {
      const result = await this.prisma.visitas.updateMany({
        where: { id_pessoa: pessoa.id },
        data: visitaData,
      });
      atualizados = result.count;
    }

    await this.auditoria.registrar({
      id_condominio: pessoa.id_condominio,
      usuario_nome: 'Sistema / Portaria',
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: pessoa.id,
      descricao: `Cadastro da pessoa "${dto.nome || pessoa.nome}" atualizado com sucesso.`,
    });

    // Declaração de biometria (caixa do console): gravada antes do re-sync,
    // com o documento que vale DEPOIS desta edição.
    const declarou = await this.registrarConsentimentoDoCadastro(dto, {
      idCondominio: pessoa.id_condominio,
      idPessoa: pessoa.id,
      tipoPessoa: (pessoaData.tipo_pessoa ?? pessoa.tipo_pessoa) === 'prestador' ? 'prestador' : 'visitante',
      doc: pessoaData.doc_identificacao !== undefined ? pessoaData.doc_identificacao : pessoa.doc_identificacao,
    }, payload);

    // Documento mudou: a declaração é procurada pelo documento, então o
    // terminal precisa ser reavaliado (pode ganhar ou perder o rosto).
    const docMudou =
      pessoaData.doc_identificacao !== undefined &&
      (pessoaData.doc_identificacao ?? null) !== (pessoa.doc_identificacao ?? null);
    const campoFacialMudou =
      declarou ||
      docMudou ||
      fotoPes !== undefined ||
      dto.is_prestador !== undefined ||
      dto.dias_semana !== undefined ||
      dto.categorias !== undefined ||
      dto.bloqueado !== undefined;
    if (campoFacialMudou) {
      this.fireFacialSyncPessoa(pessoa.id, !!pessoaData.foto_pessoa && pessoaData.foto_pessoa !== (pessoa.foto_pessoa ?? null));
    }

    // C10 (12/12): a foto trocada ficava no bucket para sempre. Depois da gravação, a antiga sai se nada
    // mais a referencia (nunca lança; o que falhar a varredura diária de órfãos apaga).
    if (fotoPes !== undefined || fotoDoc !== undefined) {
      await apagarFotosSemReferencia(
        this.prisma,
        this.storage,
        fotosSubstituidas(fotosDaPessoa, [
          fotoPes !== undefined ? fotoPes : pessoa.foto_pessoa,
          fotoDoc !== undefined ? fotoDoc : pessoa.foto_documento,
        ]),
        PREFIXOS_FOTO_VISITANTE,
        this.logger,
      );
    }

    return { ok: true, atualizados };
  }

  private async checkInViaPessoasVisitas(
    id: number,
    payload?: JwtPayload,
    idApartamento?: number,
    esperado?: string | null,
  ) {
    const ref = await this.assertPodeAcessarVisita(id, payload);
    if (ref.bloqueado === 1 || (ref.pessoa as any)?.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    this.assertNegativaConhecida(ref, esperado, payload);
    // Só numa visita ainda NÃO encerrada: a saída pelo facial não limpa
    // auth_status, e o check-in numa visita usada abre uma passagem nova, que
    // não depende daquela autorização.
    if (ref.auth_status === 'autorizado' && !ref.data_saida && !isAutorizacaoAtual(ref)) {
      throw new BadRequestException('A autorização desta visita está expirada.');
    }
    const targetAptoId = idApartamento ? Number(idApartamento) : ref.id_apartamento;
    if (idApartamento && targetAptoId !== ref.id_apartamento) {
      await this.assertPodeUsarApartamento(targetAptoId, payload);
    }
    // Pessoa dentro: recusa (duplo clique não reescreve a entrada). Visita
    // encerrada: nova visita, preservando a passagem anterior no histórico.
    // A que saiu com o PIN mantido (liberada, término futuro: "Esta semana"/
    // "Sempre que vier") volta na MESMA visita, como no leitor do portão: a
    // entrada limpa a saída e o PIN continua o mesmo.
    const mesmaVisita =
      !!ref.data_entrada && !!ref.data_saida && pinSobreviveASaida(ref) && targetAptoId === ref.id_apartamento;
    const idVisita = mesmaVisita ? Number(ref.id) : await this.visitaParaNovaPassagem(ref, targetAptoId);
    // Segurança 11/12 (E4b): o check-in manual não religa uma revogação deliberada de acesso longo
    // (prestador/recorrente com término além de hoje e `liberado=0`: pedido negado, vaga revogada,
    // código desativado) — senão a saída manteria `liberado` por até 365 dias. A entrada é registrada;
    // o acesso de hoje é da portaria. Pedido pendente que a portaria autoriza aqui libera, como sempre.
    // Acesso longo = janela recorrente (> 24 h, `ehJanelaRecorrente`) ainda valendo (dono 11/12).
    const religaria = ref.liberado !== 1 && recorrenteValendo(ref) && ref.auth_status !== 'pendente';
    const v = await this.gravarSemNegativaNova('visitas', idVisita, ref, esperado, payload, {
      data_entrada: new Date(),
      data_saida: null,
      liberado: religaria ? 0 : 1,
      ...(idApartamento ? { id_apartamento: targetAptoId } : {}),
      ...(idUsuarioDoToken(payload) != null && { user: idUsuarioDoToken(payload) }),
      ...(ref.auth_status === 'pendente' && {
        auth_status: 'autorizado',
        auth_respondido_em: new Date(),
        auth_respondido_por: idUsuarioDoToken(payload),
      }),
      // A portaria decidiu por cima de uma negativa que ela viu: a negativa
      // deixa de valer (fica na auditoria), senão travaria as próximas ações.
      ...(ref.auth_status === 'negado' && { auth_status: null }),
    });

    this.fireFacialSyncPessoa(v.id_pessoa);
    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'CHECK_IN',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: `Check-in de ${label} "${v.pessoa?.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.checkin', { id: v.id });
    // O card é do pedido (ref.id); a passagem nova (v.id) só existe se a visita já tinha sido usada.
    this.card(async (c) => {
      if (ref.auth_status === 'pendente') await c.respondido('visita', ref.id, 'liberado', this.quemDoToken(payload));
      await c.entrou('visita', ref.id);
    });
    return { ok: true };
  }

  /**
   * A tela manda o `auth_status` que viu ao abrir o modal (`esperado`). Se o
   * morador negou depois disso, a entrada/liberação não passa por cima da
   * negativa sem o porteiro saber. No console (token com id_condominio) a falta
   * de `esperado` conta como "não viu a negativa". O app manda só `{ id }`
   * (apiCheckInVisitante) e o token dele não tem id_condominio: segue como antes.
   *
   * A negativa só trava com a visita NÃO liberada — o mesmo critério da
   * unidade para exibir "negado" (listarPessoas). Visita negada que voltou a
   * liberado=1 (vaga cedida pelo morador) aparece sem a negativa, e a trava
   * dava 409 eterno. No caso de o morador negar com o modal aberto, liberado
   * ainda é 0 no clique, então ele continua travado.
   */
  /**
   * Liberar por cima de uma autorização remota do morador a converte em
   * liberação de quem liberou (vale pela janela): a auditoria diz isso.
   */
  private notaConversaoRemota(ref: any): string {
    if (!ehAutorizacaoRemota(ref)) return '';
    const prazo = prazoAutorizacaoRemotaMs(ref);
    const estado = prazo === null ? 'já usada' : prazo >= Date.now() ? 'ainda ativa' : 'expirada';
    return ` (converteu a autorização remota do morador, ${estado}, em liberação direta, pela janela da visita)`;
  }

  private assertNegativaConhecida(
    ref: { auth_status?: string | null; liberado?: number | null },
    esperado: string | null | undefined,
    payload?: JwtPayload,
  ) {
    if (esperado === undefined && !payload?.id_condominio) return;
    if (ref.auth_status === 'negado' && ref.liberado !== 1 && esperado !== 'negado') {
      throw new ConflictException('O morador acabou de negar esta entrada. Confira antes de registrar.');
    }
  }

  /**
   * Grava a entrada/liberação do console só se o morador não negou entre a
   * leitura (`assertNegativaConhecida`) e a gravação: a leitura passava, o
   * negar gravava, e o update do porteiro vinha por cima com `liberado=1`.
   * Com a trava ativa (console) e a negativa ainda não vista, o `where` exige
   * `auth_status` ≠ 'negado' (NULL conta como "sem negativa": no SQL,
   * `<> 'negado'` sozinho deixaria o NULL de fora). Nada gravado → 409.
   * Fora da trava (app sem `esperado`) segue como antes.
   */
  private async gravarSemNegativaNova(
    tabela: 'visitas' | 'visitantes',
    idAlvo: number,
    ref: { auth_status?: string | null },
    esperado: string | null | undefined,
    payload: JwtPayload | undefined,
    data: Record<string, unknown>,
  ): Promise<any> {
    const include =
      tabela === 'visitas' ? { pessoa: true, apartamento: { select: { bloco: true, apto: true } } } : undefined;
    const travaAtiva = !(esperado === undefined && !payload?.id_condominio);
    if (!travaAtiva || ref.auth_status === 'negado') {
      return (this.prisma[tabela] as any).update({ where: { id: Number(idAlvo) }, data, ...(include && { include }) });
    }
    const r = await (this.prisma[tabela] as any).updateMany({
      where: { id: Number(idAlvo), OR: [{ auth_status: null }, { auth_status: { not: 'negado' } }] },
      data,
    });
    if (r.count === 0) {
      throw new ConflictException('O morador acabou de negar esta entrada. Confira antes de registrar.');
    }
    return (this.prisma[tabela] as any).findUnique({ where: { id: Number(idAlvo) }, ...(include && { include }) });
  }

  /**
   * Visita sobre a qual Solicitar/Liberar vão agir, sem apagar histórico.
   *
   * As duas ações zeram data_entrada/data_saida. Numa visita já USADA (entrou
   * e saiu) isso sumia com a passagem real do registro; numa visita EM CURSO
   * (pessoa dentro) apagava a entrada de quem ainda está no prédio.
   *  - pessoa dentro → recusa (dar baixa antes);
   *  - visita encerrada → cria uma visita nova, igual à antiga, sem entrada,
   *    saída nem PIN (o mesmo estado que a antiga teria após a baixa); a tag
   *    RFID migra para a nova, para a credencial resolver a visita ativa;
   *  - visita ainda não usada → a própria.
   */
  private async visitaParaNovaPassagem(ref: any, idApartamento?: number | null): Promise<number> {
    return visitaParaNovaPassagem(this.prisma, ref, { idApartamento, auditoria: this.auditoria });
  }

  /**
   * Legado (Visitantes): uma linha só por visitante, sem visita nova a criar.
   * Liberar/Solicitar zeram data_entrada; em quem está dentro isso apagava a
   * entrada de quem ainda está no prédio. Mesma recusa de visitaParaNovaPassagem.
   */
  private assertNaoEstaDentro(ref: { data_entrada?: Date | null; data_saida?: Date | null }) {
    if (ref.data_entrada && !ref.data_saida) {
      throw new BadRequestException(
        'Este visitante já está no condomínio. Dê baixa antes de registrar uma nova passagem.',
      );
    }
  }

  private async liberarAcessoViaPessoasVisitas(
    id: number,
    payload?: JwtPayload,
    idApartamento?: number,
    esperado?: string | null,
  ) {
    const ref = await this.assertPodeAcessarVisita(id, payload);
    if (ref.bloqueado === 1 || (ref.pessoa as any)?.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    // Mesmo cuidado do check-in: o morador pode ter negado depois que a tela carregou.
    this.assertNegativaConhecida(ref, esperado, payload);
    const targetAptoId = idApartamento ? Number(idApartamento) : ref.id_apartamento;
    if (idApartamento && targetAptoId !== ref.id_apartamento) {
      await this.assertPodeUsarApartamento(targetAptoId, payload);
    }
    const idVisita = await this.visitaParaNovaPassagem(ref, targetAptoId);
    // Visita longa reaproveitada (saiu, liberada, término futuro): a passagem
    // registrada fica; nas demais entrada/saída já são nulas.
    const reaproveitouLonga = idVisita === Number(ref.id) && !!ref.data_saida;
    const v = await this.gravarSemNegativaNova('visitas', idVisita, ref, esperado, payload, {
      liberado: 1,
      ...(!reaproveitouLonga && { data_entrada: null, data_saida: null }),
      ...(idApartamento ? { id_apartamento: targetAptoId } : {}),
      ...(idUsuarioDoToken(payload) != null && { user: idUsuarioDoToken(payload) }),
      ...(ref.auth_status === 'pendente' && {
        auth_status: 'autorizado',
        auth_respondido_em: new Date(),
        auth_respondido_por: idUsuarioDoToken(payload),
      }),
      ...(ref.auth_status === 'negado' && { auth_status: null }),
      // Autorização remota do morador (10 min no portão): liberar por cima
      // é decisão de quem liberou e vale pela janela, como toda liberação.
      ...(ehAutorizacaoRemota(ref) && { auth_status: null }),
    });

    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'UPDATE',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: `Acesso liberado: ${label} "${v.pessoa?.nome}" no ${aptoLabel}${this.notaConversaoRemota(ref)}`,
      detalhes: ctx ?? undefined,
    });
    await this.desativarOutrosCodigosVisita(
      v.id_condominio, v.id_pessoa, v.id, await this.aptosDoMoradorMobile(payload), v.id_apartamento,
    );

    this.fireFacialSyncPessoa(v.id_pessoa);
    if (ref.auth_status === 'pendente') {
      this.card((c) => c.respondido('visita', ref.id, 'liberado', this.quemDoToken(payload)));
    }
    return { ok: true };
  }

  private async checkOutViaPessoasVisitas(id: number, payload?: JwtPayload) {
    const ref = await this.assertPodeAcessarVisita(id, payload);
    // Só dá baixa em quem está dentro: sem entrada, ou com saída já
    // registrada, a baixa fechava a visita errada ou reescrevia a saída.
    if (!ref.data_entrada || ref.data_saida) {
      throw new BadRequestException('Este visitante não está no condomínio.');
    }
    // Vaga cedida pelo morador ainda valendo: a baixa é só a saída de hoje (como
    // a saída pelo terminal). Desativá-la sumia com a vaga do painel e do app.
    const vagaVigente = await this.prisma.vagas.findFirst({
      where: { id_visita: Number(id), ativo: 1, ...whereVagaVigente() },
      select: { id: true },
    });
    // Prestador, visitante com vaga vigente e recorrente (com término
    // futuro) voltam outro dia: a saída não revoga a liberação. Avulso perde.
    const manterLiberado = mantemLiberadoNaSaida(ref, Date.now(), !!vagaVigente);
    const v = await this.prisma.visitas.update({
      where: { id: Number(id) },
      data: {
        data_saida: new Date(),
        // Rodada de correções 30/11 (I2): liberada com término futuro ("Esta semana"/"Sempre que
        // vier" do interfone, recorrente) volta com o MESMO PIN; o resto perde o PIN na saída.
        ...(manterLiberado && pinSobreviveASaida({ liberado: 1, data_hora_termino: ref.data_hora_termino }) ? {} : { codigo_acesso: null }),
        liberado: manterLiberado ? 1 : 0,
        auth_status: null,
        auth_solicitado_em: null,
        auth_respondido_em: null,
        auth_respondido_por: null,
        // N1 (11/12): a saída que revoga marca o rosto pending na mesma escrita (o retry refaz se o
        // processo cair antes do sync).
        ...(!manterLiberado && { pessoa: { update: { face_sync_status: 'pending' } } }),
      },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
      },
    });

    await this.prisma.vagas.updateMany({
      where: { id_visita: Number(id), ...(vagaVigente ? { id: { not: vagaVigente.id } } : {}) },
      data: {
        ativo: 0,
        id_visita: null,
        placa: null,
      },
    });

    this.fireFacialSyncPessoa(v.id_pessoa);
    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'CHECK_OUT',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: `Check-out de ${label} "${v.pessoa?.nome}" do ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.card((c) => c.encerrar('visita', v.id));
    return { ok: true };
  }

  private async solicitarAutorizacaoViaPessoasVisitas(id: number, payload?: JwtPayload, idApartamento?: number) {
    const principal = await this.assertPodeAcessarVisita(id, payload);
    if (principal.bloqueado === 1 || (principal.pessoa as any)?.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    // Outra unidade escolhida: o pedido vai para a visita da pessoa NAQUELA
    // unidade (ou uma nova lá). Mover a visita recebida de apartamento levava
    // junto a liberação/PIN da unidade original.
    let ref: any = principal;
    let idVisita: number;
    if (idApartamento && Number(idApartamento) !== principal.id_apartamento) {
      await this.assertPodeUsarApartamento(Number(idApartamento), payload);
      const apto = await this.prisma.apartamentos.findUnique({ where: { id: Number(idApartamento) } });
      if (!apto || apto.id_condominio !== principal.id_condominio) {
        throw new BadRequestException('Apartamento de destino inválido.');
      }
      const daUnidade = await this.prisma.visitas.findFirst({
        where: { id_pessoa: principal.id_pessoa, id_apartamento: Number(idApartamento) },
        orderBy: { created_at: 'desc' },
      });
      if (daUnidade) {
        if (daUnidade.bloqueado === 1) {
          throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
        }
        ref = daUnidade;
        await this.assertSemLiberacaoValendo(daUnidade);
        idVisita = await this.visitaParaNovaPassagem(daUnidade);
      } else {
        idVisita = await novaVisitaEmOutraUnidade(this.prisma, principal, Number(idApartamento));
      }
    } else {
      await this.assertSemLiberacaoValendo(principal);
      idVisita = await this.visitaParaNovaPassagem(principal);
    }
    // Visita copiada (herda a janela da antiga) ou janela já vencida: o
    // morador autorizava e o facial recusava fora da janela. O pedido é para
    // agora — janela agora → +4 h, o mesmo padrão do cadastro.
    const agora = new Date();
    const copia = idVisita !== Number(ref.id);
    const janelaVencida = !!ref.data_hora_termino && new Date(ref.data_hora_termino).getTime() < agora.getTime();
    const v = await this.prisma.visitas.update({
      where: { id: idVisita },
      data: {
        ...(copia || janelaVencida
          ? { data_hora_inicio: agora, data_hora_termino: new Date(agora.getTime() + JANELA_PEDIDO_MS) }
          : {}),
        auth_status: 'pendente',
        auth_solicitado_em: new Date(),
        auth_respondido_em: null,
        auth_respondido_por: null,
        liberado: 0,
        data_entrada: null,
        data_saida: null,
      },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
      },
    });

    // O pedido zera `liberado`: o terminal precisa saber (antes seguia abrindo
    // para quem estava liberado até aqui).
    this.fireFacialSyncPessoa(v.id_pessoa);

    // Pedido redirecionado para outra unidade: o pedido pendente da unidade
    // original deixava de ser o pedido, mas seguia respondível — o morador de
    // lá ainda tocava AUTORIZAR no card e liberava o rosto pela unidade
    // errada, mesmo com a nova negando. Não há estado "cancelado": o pedido
    // volta a "sem pedido" (auth_status/auth_solicitado_em nulos), que
    // autorizar/negar recusam, e o card dele é encerrado. Condicional ao
    // `pendente`, para não desfazer uma resposta que chegou antes.
    if (idApartamento && Number(idApartamento) !== principal.id_apartamento) {
      const cancelado = await this.prisma.visitas.updateMany({
        where: { id: Number(principal.id), auth_status: 'pendente' },
        data: { auth_status: null, auth_solicitado_em: null },
      });
      if (cancelado.count > 0) {
        this.card((c) => c.encerrar('visita', Number(principal.id)));
      }
    }

    const avisados = await this.notificarMoradoresAutorizacao({
      id: v.id,
      nome: v.pessoa.nome,
      id_apartamento: v.id_apartamento,
      id_condominio: v.id_condominio,
      is_prestador: v.is_prestador,
      foto_pessoa: v.pessoa.foto_pessoa,
      auth_solicitado_em: v.auth_solicitado_em,
    }, 'visita');
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? 'Portaria / Sistema',
      acao: 'UPDATE',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: `Autorização solicitada ao morador: "${v.pessoa.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.autorizacao_solicitada', { id: v.id });
    // `avisados` = moradores que receberam o card, o push ou o WhatsApp. Com 0
    // a tela não diz "o morador foi notificado": manda interfonar.
    return { ok: true, avisados };
  }

  /**
   * Solicitar a partir de uma lista velha (outro porteiro já pediu e o morador
   * autorizou) voltava a visita para `pendente`/`liberado 0` e mandava um
   * segundo pedido. Autorização que ainda vale não é pedida de novo.
   */
  private async assertSemLiberacaoValendo(ref: any) {
    const dentro = !!ref.data_entrada && !ref.data_saida;
    if (dentro) return; // visitaParaNovaPassagem recusa com a mensagem própria
    if (isAutorizacaoAtual(ref)) {
      throw new ConflictException('O morador já autorizou esta visita. Atualize a lista.');
    }
    // Visita longa que já saiu e segue liberada com término no futuro (mesmo
    // PIN): o pedido a derrubaria ou criaria uma segunda visita liberada.
    if (ref.data_saida && pinSobreviveASaida(ref)) {
      throw new ConflictException('Este visitante continua liberado nesta unidade (mesmo PIN). Registre a entrada.');
    }
    // Vaga cedida pelo morador ainda valendo: a saída manteve a liberação e a
    // tela mostra "Liberado" (acesso contínuo). O pedido a derrubaria.
    if (ref.liberado === 1) {
      const vaga = await this.prisma.vagas.findFirst({
        where: { id_visita: Number(ref.id), ativo: 1, ...whereVagaVigente() },
        select: { id: true },
      });
      if (vaga) {
        throw new ConflictException('Este visitante tem vaga vigente cedida pelo morador e continua liberado. Registre a entrada.');
      }
    }
  }

  /**
   * A resposta do morador só vale para um pedido ainda pendente. O push fica
   * no celular: responder depois de outro morador do apto, ou depois que a
   * portaria já resolveu, virava a decisão — negar tirava o acesso de quem
   * já estava dentro, autorizar com entrada reescrevia a entrada.
   */
  private assertPedidoPendente(ref: { auth_status?: string | null; auth_solicitado_em?: Date | null }) {
    if (ref.auth_status !== 'pendente') {
      throw new BadRequestException('Esta solicitação já foi respondida ou resolvida pela portaria.');
    }
  }

  /**
   * Grava a resposta do morador só se o pedido AINDA está pendente. A leitura
   * de `assertPedidoPendente` não basta: autorizar e negar ao mesmo tempo
   * passavam os dois pela leitura e a última gravação vencia (um "negar"
   * atrasado derrubava a autorização, ou um "autorizar" liberava o negado).
   * Nada gravado → a mesma recusa de `assertPedidoPendente`, sem efeitos.
   */
  private async responderPedidoPendente(
    tabela: 'visitas' | 'visitantes',
    id: number,
    data: Record<string, unknown>,
  ): Promise<any> {
    const r = await (this.prisma[tabela] as any).updateMany({
      where: { id: Number(id), auth_status: 'pendente' },
      data,
    });
    if (r.count === 0) {
      throw new BadRequestException('Esta solicitação já foi respondida ou resolvida pela portaria.');
    }
    const include =
      tabela === 'visitas' ? { pessoa: true, apartamento: { select: { bloco: true, apto: true } } } : undefined;
    return (this.prisma[tabela] as any).findUnique({ where: { id: Number(id) }, ...(include && { include }) });
  }

  /**
   * Quem respondeu ao pedido é equipe (portaria, funcionário ou síndico sem vínculo com a
   * unidade) e não o morador? Decide o texto da auditoria e o "pela portaria" do card.
   * Token com id_condominio (portaria e síndico no console) é equipe mesmo que o síndico more na
   * unidade: quem responde pelo app (sem id_condominio) é conferido pelo vínculo abaixo.
   */
  private async respondeuComoEquipe(payload: JwtPayload | undefined, idApartamento: number | null | undefined): Promise<boolean> {
    if (!payload) return false;
    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    if (payload.id_condominio || tipo === 'funcionario') return true;
    if (tipo !== 'sindico') return false;
    // Síndico que também mora na unidade responde como morador.
    const userId = idUsuarioDoToken(payload);
    if (!userId || !idApartamento) return true;
    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: userId, id_apto: idApartamento },
      select: { id_apto: true },
    });
    return !vinculo;
  }

  private async autorizarViaPessoasVisitas(id: number, payload?: JwtPayload, darEntrada?: boolean) {
    const ref = await this.assertPodeAcessarVisita(id, payload);
    if (ref.bloqueado === 1 || (ref.pessoa as any)?.bloqueado === 1) {
      throw new BadRequestException('Este visitante está bloqueado no condomínio.');
    }
    this.assertPedidoPendente(ref);
    // Mesmo prazo que a portaria usa para mostrar o pedido como expirado.
    if (ref.auth_solicitado_em) {
      const ms = Date.now() - new Date(ref.auth_solicitado_em).getTime();
      if (ms > AUTORIZACAO_EXPIRACAO_MS) {
        throw new BadRequestException('Esta solicitação de autorização expirou (limite de 10 minutos).');
      }
    }
    const respondidoPor = idUsuarioDoToken(payload);
    const v = await this.responderPedidoPendente('visitas', Number(id), {
      auth_status: 'autorizado',
      liberado: 1,
      ...(darEntrada ? { data_entrada: new Date(), data_saida: null } : { data_saida: null }),
      auth_respondido_em: new Date(),
      auth_respondido_por: respondidoPor,
    });

    this.fireFacialSyncPessoa(v.id_pessoa);
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const equipe = await this.respondeuComoEquipe(payload, v.id_apartamento);
    const quem = equipe ? 'pela equipe do condomínio' : 'pelo morador';
    const acaoDesc = darEntrada
      ? `Visitante autorizado com entrada registrada ${quem}: "${v.pessoa.nome}" no ${aptoLabel}`
      : `Visitante autorizado ${quem}: "${v.pessoa.nome}" no ${aptoLabel}`;
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? (equipe ? 'Equipe' : 'Morador'),
      acao: darEntrada ? 'CHECK_IN' : 'UPDATE',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: acaoDesc,
      detalhes: ctx ?? undefined,
    });
    this.card(async (c) => {
      await c.respondido('visita', v.id, 'liberado', { idUser: respondidoPor, pelaPortaria: equipe });
      if (darEntrada) await c.entrou('visita', v.id);
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.autorizado', {
      id: v.id,
      darEntrada: !!darEntrada,
    });
    if (darEntrada) {
      this.realtime.emitToCondominio(v.id_condominio, 'visitante.checkin', { id: v.id });
    }
    return { ok: true };
  }

  private async negarViaPessoasVisitas(id: number, payload?: JwtPayload) {
    const ref = await this.assertPodeAcessarVisita(id, payload);
    this.assertPedidoPendente(ref);
    const respondidoPor = idUsuarioDoToken(payload);
    const v = await this.responderPedidoPendente('visitas', Number(id), {
      auth_status: 'negado',
      liberado: 0,
      auth_respondido_em: new Date(),
      auth_respondido_por: respondidoPor,
    });

    this.fireFacialSyncPessoa(v.id_pessoa);
    const ctx = this.construirContextoAuditoria(v);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const equipe = await this.respondeuComoEquipe(payload, v.id_apartamento);
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? (equipe ? 'Equipe' : 'Morador'),
      acao: 'UPDATE',
      modulo: 'visitas',
      entidade_id: v.id,
      descricao: `Visitante negado ${equipe ? 'pela equipe do condomínio' : 'pelo morador'}: "${v.pessoa.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.card((c) => c.respondido('visita', v.id, 'negado', { idUser: respondidoPor, pelaPortaria: equipe }));
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.negado', { id: v.id });
    return { ok: true };
  }

  private async validarCodigoViaPessoasVisitas(idCondominio: number, codigo: string) {
    const v = await this.prisma.visitas.findFirst({
      where: {
        id_condominio: Number(idCondominio),
        codigo_acesso: codigo,
        // Em aberto, ou a que já saiu mas guardou o PIN (liberada com término
        // futuro: "Esta semana"/"Sempre que vier") — como o leitor do portão.
        OR: [{ data_saida: null }, { liberado: 1, data_hora_termino: { gt: new Date() } }],
      },
      orderBy: { id: 'desc' },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
        criadoPor: { select: { name: true } },
      },
    });

    if (!v) {
      throw new NotFoundException('Código inválido ou visita não agendada/já encerrada.');
    }

    if (v.bloqueado === 1 || (v.pessoa as any)?.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }

    // Quem está DENTRO usa o PIN para a SAÍDA: janela, dia e liberação são
    // regras de entrada — cobrá-las prendia a saída de quem passou do horário.
    const dentro = !!v.data_entrada && !v.data_saida;
    const now = new Date();
    const inicio = v.data_hora_inicio ? new Date(v.data_hora_inicio) : now;
    // Sem término = vencida (segurança 11/12, A1): antes `now` deixava o PIN "ATIVO" para sempre.
    const termino = v.data_hora_termino ? new Date(v.data_hora_termino) : new Date(0);

    const inicioComTolerancia = inicio;
    const terminoComTolerancia = new Date(termino.getTime() + TOLERANCIA_JANELA_MS);

    let status = 'ATIVO';
    if (now < inicioComTolerancia) {
      status = 'FUTURO';
    } else if (now > terminoComTolerancia) {
      status = 'EXPIRADO';
    }

    if (!dentro && status === 'EXPIRADO') {
      throw new BadRequestException('Acesso negado: O período de validade deste código já expirou.');
    }
    if (!dentro && status === 'FUTURO') {
      throw new BadRequestException('Acesso negado: O período de validade deste código ainda não iniciou.');
    }

    if (v.dias_semana && !dentro) {
      const diasPermitidos = v.dias_semana.split(',').map((d: string) => d.trim().toLowerCase()).filter(Boolean);
      if (diasPermitidos.length > 0) {
        const diaSemanaAtual = diaSemanaBrasilia(now);
        if (!diasPermitidos.includes(diaSemanaAtual)) {
          throw new BadRequestException('Acesso negado: Entrada não permitida no dia de hoje.');
        }
      }
    }

    if (!dentro && v.liberado !== 1) {
      throw new BadRequestException('Acesso negado: A entrada deste visitante/prestador não foi autorizada pelo morador ou portaria.');
    }
    // Mesma regra do check-in: a autorização do morador vale 10 min numa
    // visita não usada. Sem isto o PIN dizia ATIVO e "Confirmar Entrada" falhava.
    if (!dentro && !v.data_saida && v.auth_status === 'autorizado' && !isAutorizacaoAtual(v)) {
      throw new BadRequestException('A autorização desta visita está expirada.');
    }

    const formatarData = (d: Date | null) => formatarDataHoraBrasilia(d);

    return {
      id: v.id,
      nome: v.pessoa.nome,
      doc_identificacao: v.pessoa.doc_identificacao,
      data_inicio: formatarData(v.data_hora_inicio),
      data_termino: formatarData(v.data_hora_termino),
      is_visitante: v.is_visitante,
      is_prestador: v.is_prestador,
      foto_documento: v.pessoa.foto_documento,
      foto_pessoa: v.pessoa.foto_pessoa,
      apto: v.apartamento?.apto ?? null,
      apto_bloco: v.apartamento?.bloco ?? null,
      morador_nome: v.criadoPor?.name ?? 'Não informado',
      // Dentro: o PIN serve para a SAÍDA (a janela não importa mais).
      status_vigencia: dentro ? 'SAIDA' : status,
      acao: dentro ? 'saida' : 'entrada',
      codigo_acesso: null,
      temPinAtivo: !!v.codigo_acesso,
      data_entrada: v.data_entrada,
    };
  }

  private async findOneViaPessoasVisitas(id: number, payload?: JwtPayload) {
    await this.assertPodeAcessarVisita(id, payload);
    const v = await this.prisma.visitas.findUnique({
      where: { id: Number(id) },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
      },
    });
    if (!v) throw new NotFoundException('Visitante não encontrado.');
    const recortar = this.respostaParaMorador(payload);
    const aptos = recortar ? await this.aptosDoMoradorMobile(payload) : undefined;
    const alheia = !!aptos && (await pessoaTemVisitaForaDosAptos(this.prisma, v.id_pessoa, aptos));
    return {
      ...this.mapVisitaParaRespostaLegada(v, { recortar, semFotoDaPessoa: alheia }),
      apartamento: v.apartamento,
    };
  }

  private async detalhesViaPessoasVisitas(id: number, payload?: JwtPayload) {
    await this.assertPodeAcessarVisita(id, payload);
    const v = await this.prisma.visitas.findUnique({
      where: { id: Number(id) },
      include: {
        pessoa: true,
        apartamento: {
          select: {
            id: true,
            bloco: true,
            apto: true,
            users: {
              select: { user: { select: { name: true } } },
              take: 1,
            },
          },
        },
        criadoPor: { select: { name: true } },
        condominio: {
          select: {
            nome: true,
            enderecoRel: {
              select: {
                cep: true,
                rua: true,
                numero: true,
                cidade: true,
                uf: true,
              },
            },
          },
        },
      },
    });
    if (!v) throw new NotFoundException('Visitante não encontrado.');

    const outrasVisitas = await this.prisma.visitas.findMany({
      where: {
        id_condominio: v.id_condominio,
        id_pessoa: v.id_pessoa,
        NOT: { id: v.id },
      },
      include: {
        pessoa: true,
        apartamento: {
          select: {
            id: true,
            bloco: true,
            apto: true,
            users: {
              select: { user: { select: { name: true } } },
              take: 1,
            },
          },
        },
        criadoPor: { select: { name: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });

    const todasVisitas = [v, ...outrasVisitas];

    // Acessos_Facial.id_pessoa tem dois espaços (ver acesso-facial-espaco-id.util): a passagem no
    // facial/leitor grava o id da VISITA (FacialService.handleWebhook, `id_pessoa: v.id` com
    // v = a visita ativa no caminho migrado); aberturas (interfone, ponte, entrega) e negações
    // antes da baixa, o da PESSOA. Filtrar só por `v.id_pessoa` perdia as passagens desta pessoa e
    // trazia as de OUTRA pessoa cuja Visita tem o mesmo número (Task 20, 30/11). Cada evento só é
    // desta Pessoa quando o id bate no espaço em que ele foi gravado: o id da Pessoa ou o de uma
    // Visita DELA (todas, não só as 50 da lista), sempre no condomínio da visita.
    // Prestador e entregador (abertura da entrega, id da Pessoa) também entram no histórico.
    const idsVisitasDaPessoa = (
      await this.prisma.visitas.findMany({
        where: { id_pessoa: v.id_pessoa, id_condominio: v.id_condominio },
        select: { id: true },
      })
    ).map((x: any) => x.id as number);
    const visitasDaPessoa = new Set<number>([v.id, ...idsVisitasDaPessoa]);
    const acessosBrutos = await this.prisma.acessos_Facial.findMany({
      where: {
        id_condominio: v.id_condominio,
        OR: [
          // Colunas tipadas: a Pessoa e/ou a Visita exata do evento (o facial de sucesso grava o id da Visita).
          { id_pessoa_ref: v.id_pessoa },
          { id_visita: { in: [...visitasDaPessoa] } },
          // Linha antiga (sem colunas): o legado `tipo_pessoa` + `id_pessoa`, no espaço em que o
          // evento gravou o id (Pessoa ou uma Visita DELA).
          {
            id_pessoa_ref: null,
            id_visita: null,
            tipo_pessoa: { in: ['visitante', 'prestador', 'entregador'] },
            ...whereEventosDaPessoa(v.id_pessoa, [...visitasDaPessoa]),
          },
        ],
      },
      orderBy: { timestamp: 'desc' },
      take: 100,
    });
    // Rede de segurança na leitura: o mesmo critério do `where` (coluna tipada; na linha antiga, o
    // espaço do `id_pessoa` e o rosto `pessoa_<id>`).
    const tipado = (a: any) => a.id_pessoa_ref != null || a.id_visita != null;
    const acessosFacial = acessosBrutos.filter((a: any) =>
      tipado(a)
        ? a.id_pessoa_ref === v.id_pessoa || (a.id_visita != null && visitasDaPessoa.has(a.id_visita))
        : eventoEhDaPessoa(a, v.id_pessoa, visitasDaPessoa),
    );

    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: v.id_condominio },
      select: { id: true, nome: true },
    });
    const deviceNomePor = new Map(devices.map((d: any) => [d.id, d.nome]));

    const ms = (d: Date) => new Date(d).getTime();
    // Abertura pelo interfone: a entrada da visita é marcada pela mesma abertura (até 2 min
    // depois, quando o cadastro vem depois do portão), e o facial que reconhece a pessoa logo
    // depois é a mesma passagem (o webhook descarta essa janela desde a Task 8; os dados antigos,
    // não). É uma passagem só, pelo interfone.
    const aberturasInterfone = acessosFacial.filter(
      (a: any) => a.evento === 'acionado_auto' && ehAberturaPeloInterfone(a.face_id),
    );
    const passagensNoLeitor = acessosFacial.filter((a: any) => a.evento === 'entrada' || a.evento === 'saida');
    const logoDepoisDoInterfone = (ts: Date) =>
      aberturasInterfone.some((ab: any) => {
        const d = ms(ts) - ms(ab.timestamp);
        return d >= -MESMO_SEGUNDO_MS && d <= JANELA_MESMA_PASSAGEM_MS;
      });
    const pertoDoInterfone = (ts: Date) =>
      aberturasInterfone.some((ab: any) => Math.abs(ms(ts) - ms(ab.timestamp)) <= FOLGA_ENTRADA_INTERFONE_MS);
    // A ponte do leitor abre o portão logo depois da passagem (também na SAÍDA): o
    // `acionado_auto` dela é eco da passagem, não outra entrada.
    const ecoDaPonte = (a: any) =>
      a.evento === 'acionado_auto' &&
      !ehAberturaPeloInterfone(a.face_id) &&
      passagensNoLeitor.some((p: any) => Math.abs(ms(p.timestamp) - ms(a.timestamp)) <= JANELA_MESMA_PASSAGEM_MS);

    // Os eventos que vão para a linha do tempo, com entrada/saída/negado e o método (portaria
    // virtual, portaria, morador, QR/PIN, passe de entrega ou o rótulo do aparelho).
    const eventosFacial = acessosFacial
      .filter((a: any) => !ecoDaPonte(a) && !(a.evento === 'entrada' && logoDepoisDoInterfone(a.timestamp)))
      .map((a: any) => ({ a, ...eventoDaLinhaDoTempo(a, labelMetodoDispositivo(a.tipo_dispositivo)) }));

    // A data_entrada/data_saida da visita é a mesma passagem de um evento: a do leitor/abertura
    // grava o horário do evento (mesmo segundo); a do interfone, a abertura (até 2 min).
    const isDup = (evento: 'entrada' | 'saida', ts: Date) => {
      if (eventosFacial.some((e) => e.evento === evento && Math.abs(ms(e.a.timestamp) - ms(ts)) <= MESMO_SEGUNDO_MS)) {
        return true;
      }
      return evento === 'entrada' && pertoDoInterfone(ts);
    };

    // O evento que sabe a Visita (coluna `id_visita`; na linha antiga, a passagem que grava o id da
    // Visita) diz qual é; os outros (só com a Pessoa) vão para a visita cuja janela contém o horário
    // do evento; sem nenhuma, a visita atual (`v`).
    const visitaNoHorario = (ts: Date) => {
      const t = ts.getTime();
      return (
        todasVisitas.find((x) => {
          const inicio = (x.data_entrada ?? x.data_hora_inicio)?.getTime();
          const fim = (x.data_saida ?? x.data_hora_termino)?.getTime();
          if (inicio === undefined) return false;
          return t >= inicio && (fim === undefined || t <= fim);
        }) ?? v
      );
    };

    const timeline: any[] = [];
    for (const { a, evento, metodo, metodoLabel } of eventosFacial) {
      const idVisitaDoEvento: number | null =
        a.id_visita ?? (!tipado(a) && idDoEventoEhDaVisita(a.evento, a.nome_pessoa) ? a.id_pessoa : null);
      const daVisita = idVisitaDoEvento != null ? todasVisitas.find((x) => x.id === idVisitaDoEvento) : undefined;
      const visitanteReg = daVisita ?? visitaNoHorario(a.timestamp);
      const apto = visitanteReg?.apartamento;
      let obs = undefined;
      const match = a.nome_pessoa?.match(/\(([^)]+)\)/);
      if (match) {
        obs = match[1];
      }
      timeline.push({
        evento,
        timestamp: a.timestamp.toISOString(),
        metodo,
        metodoLabel,
        confianca: a.confianca ?? undefined,
        terminalNome: deviceNomePor.get(a.id_device) ?? `Terminal #${a.id_device}`,
        idApartamento: apto?.id,
        blocoApto: apto ? rotuloAptoBloco(apto.apto, apto.bloco) || undefined : undefined,
        // Visita fora das 50 da lista: o id do próprio evento ainda é o dela.
        idVisitanteRegistro: daVisita?.id ?? idVisitaDoEvento ?? visitanteReg.id,
        observacao: obs,
      });
    }

    for (const reg of todasVisitas) {
      const apto = reg.apartamento;
      const blocoApto = apto ? rotuloAptoBloco(apto.apto, apto.bloco) || undefined : undefined;
      // Visita liberada pelo interfone (categoria): a entrada diz por onde
      // (portaria virtual / portaria / morador), não "PIN / Manual".
      const metodoInterfone = metodoDaCategoriaInterfone(reg.categorias);
      if (reg.data_entrada && !isDup('entrada', reg.data_entrada)) {
        timeline.push({
          evento: 'entrada',
          timestamp: reg.data_entrada.toISOString(),
          metodo: metodoInterfone ?? 'pin',
          metodoLabel: metodoInterfone ? rotuloMetodoInterfone(metodoInterfone) : 'PIN / Manual',
          idApartamento: apto?.id,
          blocoApto,
          idVisitanteRegistro: reg.id,
        });
      }
      if (reg.data_saida && !isDup('saida', reg.data_saida)) {
        timeline.push({
          evento: 'saida',
          timestamp: reg.data_saida.toISOString(),
          metodo: 'pin',
          metodoLabel: 'PIN / Manual',
          idApartamento: apto?.id,
          blocoApto,
          idVisitanteRegistro: reg.id,
        });
      }
    }

    timeline.sort((x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime());

    const totalEntradas = timeline.filter((t) => t.evento === 'entrada').length;
    const totalSaidas = timeline.filter((t) => t.evento === 'saida').length;
    const totalNegados = timeline.filter((t) => t.evento === 'negado').length;
    const primeira = timeline.length > 0 ? timeline[timeline.length - 1].timestamp : null;
    const ultima = timeline.length > 0 ? timeline[0].timestamp : null;
    const acessosFaciais = timeline.filter((t) => t.metodo === 'facial').length;
    const acessosPin = timeline.filter((t) => t.metodo === 'pin').length;

    const cron = [...timeline].sort(
      (x, y) => new Date(x.timestamp).getTime() - new Date(y.timestamp).getTime(),
    );
    let permanenciaTotalMs = 0;
    let permanenciaCount = 0;
    let entradaAberta: any = null;
    for (const ev of cron) {
      if (ev.evento === 'entrada') {
        entradaAberta = ev;
      } else if (ev.evento === 'saida' && entradaAberta) {
        permanenciaTotalMs +=
          new Date(ev.timestamp).getTime() - new Date(entradaAberta.timestamp).getTime();
        permanenciaCount++;
        entradaAberta = null;
      }
    }
    const tempoMedioMs = permanenciaCount > 0 ? permanenciaTotalMs / permanenciaCount : null;

    const apartamentosVisitados = new Map<number, any>();
    for (const reg of todasVisitas) {
      if (!reg.apartamento) continue;
      const a = reg.apartamento;
      const key = a.id;
      const blocoApto = rotuloAptoBloco(a.apto, a.bloco);
      const dateReg = reg.data_entrada ?? reg.created_at;
      const autorizador =
        reg.criadoPor?.name ||
        (a as any).users?.[0]?.user?.name ||
        null;

      const existing = apartamentosVisitados.get(key);
      if (existing) {
        existing.visitas++;
        if (dateReg) {
          if (!existing.ultimaVisita || new Date(dateReg) > new Date(existing.ultimaVisita)) {
            existing.ultimaVisita = dateReg.toISOString();
            if (autorizador) existing.autorizadoPor = autorizador;
          }
          if (!existing.primeiraVisita || new Date(dateReg) < new Date(existing.primeiraVisita)) {
            existing.primeiraVisita = dateReg.toISOString();
          }
        }
      } else {
        apartamentosVisitados.set(key, {
          id: a.id,
          blocoApto,
          apto: a.apto ?? '',
          bloco: a.bloco ?? null,
          visitas: 1,
          autorizadoPor: autorizador,
          ultimaVisita: dateReg ? dateReg.toISOString() : null,
          primeiraVisita: dateReg ? dateReg.toISOString() : null,
        });
      }
    }

    const porRecencia = [...todasVisitas].sort(
      (a, b) => (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0),
    );
    const origemDias = origemDiasSemana(porRecencia);
    const diasSemanaPessoa = origemDias.dias_semana;
    const categoriasPessoa =
      porRecencia.map((r) => r.categorias).find((c) => c && String(c).trim()) ?? null;

    // Só id_visita (nunca id_visitante): todasVisitas aqui são Visitas
    // (Visitas.id), e Vagas.id_visitante espera um id de Visitantes — mesmo
    // defeito do C3 na timeline, um id de Visitas em id_visitante só podia
    // casar por coincidência com a vaga de OUTRA pessoa.
    const vagaAtiva = await this.prisma.vagas.findFirst({
      where: {
        id_visita: { in: todasVisitas.map((x) => x.id) },
        ativo: 1,
        ...whereVagaVigente(),
      },
      include: { titular: { select: { nome: true } } },
      orderBy: { id: 'desc' },
    });
    const vaga = vagaAtiva
      ? {
          morador: vagaAtiva.titular?.nome ?? null,
          placa: vagaAtiva.placa ?? null,
          inicio: vagaAtiva.inicio?.toISOString() ?? null,
          fim: vagaAtiva.fim?.toISOString() ?? null,
        }
      : null;

    return {
      visitante: {
        id: v.id,
        // Chave da pessoa para o olho do modal (GET /pessoas/:id/documento): `id` é o da visita.
        id_pessoa: v.id_pessoa,
        nome: v.pessoa.nome,
        doc_identificacao: v.pessoa.doc_identificacao,
        foto_pessoa: v.pessoa.foto_pessoa,
        foto_documento: v.pessoa.foto_documento,
        is_visitante: v.is_visitante,
        is_prestador: v.is_prestador,
        id_apartamento: v.id_apartamento,
        blocoAptoAtual: v.apartamento
          ? rotuloAptoBloco(v.apartamento.apto, v.apartamento.bloco)
          : null,
        face_id: v.pessoa.face_id,
        face_sync_status: v.pessoa.face_sync_status,
        condominio: v.condominio?.nome ?? null,
        criadoPor: v.criadoPor?.name ?? null,
        data_hora_inicio: v.data_hora_inicio?.toISOString() ?? null,
        data_hora_termino: v.data_hora_termino?.toISOString() ?? null,
        codigo_acesso: null,
        temPinAtivo: !!v.codigo_acesso,
        data_entrada: v.data_entrada?.toISOString() ?? null,
        data_saida: v.data_saida?.toISOString() ?? null,
        created_at: v.created_at.toISOString(),
        dias_semana: diasSemanaPessoa,
        dias_semana_inicio: origemDias.dias_semana_inicio,
        dias_semana_termino: origemDias.dias_semana_termino,
        categorias: categoriasPessoa,
        bloqueado: v.bloqueado ?? (v.pessoa.bloqueado ?? 0),
        vaga,
      },
      stats: {
        totalEntradas,
        totalSaidas,
        totalNegados,
        primeiraVisita: primeira,
        ultimaVisita: ultima,
        acessosFaciais,
        acessosPin,
        tempoMedioMs,
        permanenciaCount,
        apartamentosVisitados: Array.from(apartamentosVisitados.values()).sort(
          (a, b) =>
            b.visitas - a.visitas ||
            (b.ultimaVisita ? new Date(b.ultimaVisita).getTime() : 0) -
              (a.ultimaVisita ? new Date(a.ultimaVisita).getTime() : 0),
        ),
      },
      timeline,
    };
  }

  private async findAllViaPessoasVisitas(idCondominio: number, search?: string) {
    const visitas = await this.prisma.visitas.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(search
          ? {
              pessoa: {
                OR: [
                  { nome: { contains: search } },
                  { doc_identificacao: { contains: search } },
                ],
              },
            }
          : {}),
      },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
    });
    return visitas.map((v: any) => ({
      ...this.mapVisitaParaRespostaLegada(v),
      apartamento: v.apartamento,
    }));
  }

  private async findAllMobileViaPessoasVisitas(
    idCondominio?: number,
    idApto?: number,
    search?: string,
    offset = 0,
    userId?: number,
    userType?: string,
  ) {
    if (!userId) return [];

    const condId = idCondominio ? Number(idCondominio) : undefined;
    const vinc = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: Number(userId),
        ...(condId ? { apartamento: { id_condominio: condId } } : {}),
      },
      select: { id_apto: true },
    });
    const aptosPermitidos = [...new Set(vinc.map((v: any) => v.id_apto))];
    if (aptosPermitidos.length === 0) return [];

    const conditions: any[] = [];
    if (condId) conditions.push({ id_condominio: condId });
    if (idApto) {
      if (!aptosPermitidos.includes(Number(idApto))) {
        throw new ForbiddenException('Acesso negado: este apartamento não pertence a você.');
      }
      conditions.push({ id_apartamento: Number(idApto) });
    } else {
      conditions.push({ id_apartamento: { in: aptosPermitidos } });
    }

    if (search) {
      conditions.push({
        pessoa: {
          OR: [
            { nome: { contains: search } },
            { doc_identificacao: { contains: search } },
          ],
        },
      });
    }

    const whereClause = conditions.length > 0 ? { AND: conditions } : {};
    const list = await this.prisma.visitas.findMany({
      where: whereClause,
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
        condominio: { select: { nome: true } },
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
      take: 30,
      skip: offset,
    });

    const recortar = !isOperador({ typeAccess: userType } as JwtPayload);
    // Pessoa compartilhada com outro apartamento: a lista não mostra o rosto
    // dela ao morador (Visitas não guarda nome/foto próprios, então o nome
    // segue sendo o da Pessoa).
    const pessoasAlheias = new Set<number>();
    if (recortar && list.length > 0) {
      const fora = await this.prisma.visitas.findMany({
        where: {
          id_pessoa: { in: [...new Set(list.map((v: any) => Number(v.id_pessoa)))] },
          id_apartamento: { notIn: aptosPermitidos.map(Number) },
        },
        select: { id_pessoa: true },
      });
      for (const f of fora) pessoasAlheias.add(Number(f.id_pessoa));
    }
    // Instrução do PIN nos terminais: uma consulta por condomínio da lista (a lista tem o passe do visitante).
    const devicesPorCondominio = new Map<number, DeviceInstrucao[]>();
    for (const idCond of new Set(list.map((v: any) => Number(v.id_condominio)).filter(Boolean))) {
      devicesPorCondominio.set(idCond, await devicesParaInstrucao(this.prisma as any, idCond));
    }
    const pinVisivelDa = (v: any) =>
      aptosPermitidos.includes(Number(v.id_apartamento)) && (!v.data_saida || pinSobreviveASaida(v));
    // Estado da credencial de cada visita por portão (conflito / QR não gravado): uma leitura para a lista.
    const estadoPorVisita = await estadoCredencialDasVisitas(
      this.prisma as any,
      list.filter((v: any) => pinVisivelDa(v) && v.codigo_acesso).map((v: any) => ({ id: Number(v.id), pin: String(v.codigo_acesso) })),
    );
    return list.map((v: any) => {
      const pinVisivel = pinVisivelDa(v);
      return {
      ...this.mapVisitaParaRespostaLegada(v, {
        recortar,
        semFotoDaPessoa: pessoasAlheias.has(Number(v.id_pessoa)),
      }),
      instrucao_pin:
        pinVisivel && v.codigo_acesso
          ? instrucaoPin(
              devicesPorCondominio.get(Number(v.id_condominio)) ?? [],
              String(v.codigo_acesso),
              true,
              estadoPorVisita.get(Number(v.id)),
              v.is_prestador === 1 ? 'prestador' : 'visitante',
            )
          : null,
      // O PIN é uma credencial física: somente uma conta vinculada ao
      // apartamento exato da visita ativa pode recebê-lo no app. A que já saiu
      // mas segue liberada com término futuro ("Esta semana"/"Sempre que vier")
      // guarda o PIN para a volta: também aparece (rodada de correções 30/11, I2).
      codigo_acesso: aptosPermitidos.includes(Number(v.id_apartamento)) && (!v.data_saida || pinSobreviveASaida(v))
        ? v.codigo_acesso ?? null
        : null,
      temPinAtivo: Boolean(v.codigo_acesso && (!v.data_saida || pinSobreviveASaida(v))),
      apartamento: v.apartamento,
      condominio_nome: v.condominio?.nome || null,
      };
    });
  }

  private async listarPendentesViaPessoasVisitas(idCondominio: number | undefined, payload?: JwtPayload) {
    const userId = idUsuarioDoToken(payload);
    if (!userId) throw new ForbiddenException('Sessão sem usuário válido.');
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: userId,
        ...(idCondominio ? { apartamento: { id_condominio: Number(idCondominio) } } : {}),
      },
      select: { id_apto: true },
    });
    const aptoIds = vinculos.map((x: any) => x.id_apto);
    if (aptoIds.length === 0) return [];
    const dezMinAtras = new Date(Date.now() - AUTORIZACAO_EXPIRACAO_MS);
    const pendentes = await this.prisma.visitas.findMany({
      where: {
        id_apartamento: { in: aptoIds },
        auth_status: 'pendente',
        auth_solicitado_em: { gte: dezMinAtras },
      },
      include: {
        pessoa: true,
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: { auth_solicitado_em: 'desc' },
    });
    return pendentes.map((v: any) => ({
      id: v.id,
      nome: v.pessoa.nome,
      doc_identificacao: v.pessoa.doc_identificacao,
      photo: v.pessoa.foto_pessoa ?? null,
      apto: v.apartamento?.apto ?? null,
      apto_bloco: v.apartamento?.bloco ?? null,
      is_prestador: v.is_prestador,
      auth_solicitado_em: v.auth_solicitado_em,
    }));
  }

  async update(dto: UpdateVisitanteDto, payload?: JwtPayload) {
    if (!this.prisma.isConnected) {
      return { success: true, id: dto.id };
    }
    // Segurança 11/12 (E5): a edição confere início < término (antes só a criação) e data ilegível é 400
    // (o parse virava "agora" em silêncio). O documento não entra aqui: a edição reenvia o mascarado.
    const erroDatas = erroVisita({
      data_hora_inicio: dto.data_hora_inicio as any,
      data_hora_termino: dto.data_hora_termino as any,
    });
    if (erroDatas) throw new BadRequestException(erroDatas);

    // Task 4: com a flag ligada, `dto.id` é um id de `Visitas` (é o que
    // `create()` devolve nesse modo) — nunca resolve contra `Visitantes`.
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.updateViaPessoasVisitas(dto, payload);
    }

    // Autorização de tenant antes de qualquer escrita.
    const refLegado = await this.assertPodeAcessarVisitante(dto.id, payload);
    await this.assertFlagCadastrarVisitante(refLegado.id_condominio, payload);
    // O visitante é do solicitante, mas o apto de DESTINO também precisa ser:
    // senão dava para mover a visita (e o acesso) para a unidade do vizinho.
    await this.assertPodeUsarApartamento(dto.id_apartamento, payload);

    const fotosDaVisita = [refLegado.foto_pessoa, refLegado.foto_documento];
    const fotoDoc = dto.foto_documento !== undefined ? await this.resolveFoto(dto.foto_documento, fotosDaVisita) : undefined;
    const fotoPes = dto.foto_pessoa !== undefined ? await this.resolveFoto(dto.foto_pessoa, fotosDaVisita) : undefined;
    // E5: o lado não enviado vem do registro gravado.
    assertJanelaEditada(
      dto.data_hora_inicio !== undefined ? parseLocalTimeToUTC(dto.data_hora_inicio) : undefined,
      dto.data_hora_termino !== undefined ? parseLocalTimeToUTCNullable(dto.data_hora_termino) : undefined,
      refLegado,
    );

    try {
      const updated = await this.prisma.visitantes.update({
        where: { id: Number(dto.id) },
        data: {
          ...(dto.nome !== undefined && { nome: dto.nome }),
          ...(dto.doc_identificacao !== undefined && { doc_identificacao: dto.doc_identificacao }),
          ...(dto.data_hora_inicio !== undefined && {
            data_hora_inicio: parseLocalTimeToUTC(dto.data_hora_inicio),
          }),
          ...(dto.data_hora_termino !== undefined && {
            data_hora_termino: terminoPadraoVisita(
              parseLocalTimeToUTCNullable(dto.data_hora_termino),
              dto.is_prestador ?? refLegado.is_prestador,
              Date.now(),
              dto.data_hora_inicio !== undefined ? parseLocalTimeToUTC(dto.data_hora_inicio) : refLegado.data_hora_inicio,
              dto.dias_semana !== undefined ? dto.dias_semana : refLegado.dias_semana,
            ),
          }),
          ...(dto.is_visitante !== undefined && { is_visitante: dto.is_visitante }),
          ...(dto.is_prestador !== undefined && { is_prestador: dto.is_prestador }),
          ...(dto.id_apartamento !== undefined && { id_apartamento: dto.id_apartamento }),
          ...(fotoDoc !== undefined && { foto_documento: fotoDoc }),
          ...(fotoPes !== undefined && { foto_pessoa: fotoPes }),
          ...(dto.dias_semana !== undefined && { dias_semana: dto.dias_semana }),
          ...(dto.categorias !== undefined && { categorias: dto.categorias }),
        },
      });

      // Propaga alteração de identidade (nome/foto/documento) para todas as visitas dessa pessoa
      if (dto.nome !== undefined || fotoPes !== undefined || dto.doc_identificacao !== undefined) {
        const registros = await this.registrosDaPessoa(updated);
        const outrosIds = registros.map((r) => r.id).filter((id) => id !== updated.id);
        // Morador: só os registros dos apartamentos DELE. O do vizinho com o
        // mesmo documento/nome não é dele para renomear nem trocar a foto (que
        // iria para o terminal facial). Operador segue no condomínio inteiro.
        const aptosDoChamador = await this.aptosDoMoradorMobile(payload);
        if (outrosIds.length > 0) {
          await this.prisma.visitantes.updateMany({
            where: {
              id: { in: outrosIds },
              ...(aptosDoChamador !== undefined && { id_apartamento: { in: aptosDoChamador } }),
            },
            data: {
              ...(dto.nome !== undefined && { nome: dto.nome }),
              ...(dto.doc_identificacao !== undefined && { doc_identificacao: dto.doc_identificacao }),
              ...(fotoPes !== undefined && { foto_pessoa: fotoPes }),
              ...(fotoDoc !== undefined && { foto_documento: fotoDoc }),
            },
          }).catch(() => {});
        }
      }

      // Inclui remoção da foto (fotoPes null) → syncVisitante remove o rosto.
      // Também re-sincroniza quando muda janela de validade ou dias da semana,
      // pois o ValidTo/ValidFrom enviado ao aparelho precisa ser atualizado.
      const precisaSyncFacial =
        fotoPes !== undefined ||
        dto.data_hora_termino !== undefined ||
        dto.data_hora_inicio !== undefined ||
        (dto as any).dias_semana !== undefined;
      if (precisaSyncFacial) {
        this.fireFacialSync(updated.id, !!fotoPes && fotoPes !== (refLegado.foto_pessoa ?? null));
      }
      const label = updated.is_prestador === 1 ? 'Prestador' : 'Visitante';
      await this.auditoria.registrar({
        id_condominio: updated.id_condominio,
        usuario_nome: 'Sistema / Portaria',
        acao: 'UPDATE',
        modulo: 'visitantes',
        entidade_id: updated.id,
        descricao: `Dados da visita de ${label} "${updated.nome}" atualizados com sucesso.`,
      });
      return this.semCamposSensiveis(updated, this.respostaParaMorador(payload));
    } catch {
      throw new NotFoundException('Visitante não encontrado.');
    }
  }

  /**
   * Remove UMA visita. Serve o botão de excluir do app (POST
   * /visitantes/remove), que é o par do /prestadores/remove.
   *
   * O `payload` não é opcional por acaso: sem ele o método apagava qualquer
   * visita por id, sem conferir nada. Ficou assim porque a rota que o
   * chamava tinha sido removida do controller e ninguém mais passava por
   * aqui — mas o app continuava chamando a rota, que respondia 404, e o
   * botão de excluir falhava em silêncio.
   */
  async remove(id: number, payload?: JwtPayload) {
    if (!this.prisma.isConnected) return { success: true };

    // Task 4: com a flag ligada, `id` é um id de `Visitas` (é o que
    // `create()` devolve nesse modo) — nunca resolve contra `Visitantes`.
    // As duas tabelas crescem em paralelo a partir do 1, então um `id` que
    // "existe" em Visitantes por coincidência apagaria o cadastro, a vaga e
    // o rosto de uma pessoa completamente diferente.
    if (pessoasMigrationEnabled(this.prisma)) {
      const r = await this.removeViaPessoasVisitas(id, payload);
      this.card((c) => c.encerrar('visita', Number(id)));
      return r;
    }

    // Morador só apaga visita de apartamento dele; porteiro/síndico, do
    // condomínio deles. Mesma regra de todas as outras ações da visita.
    const refLegado = await this.assertPodeAcessarVisitante(id, payload);
    await this.assertFlagCadastrarVisitante(refLegado.id_condominio, payload);

    const v = await this.prisma.visitantes.findUnique({
      where: { id: Number(id) },
      select: { face_id: true, id_condominio: true, nome: true, is_prestador: true },
    });
    if (!v) throw new NotFoundException('Visitante não encontrado.');

    try {
      // Mesma trava do removerPessoa: a vaga referencia o visitante e o MySQL
      // recusa a exclusão. Solta a vaga junto, na mesma transação.
      await this.prisma.$transaction([
        this.prisma.vagas.updateMany({
          where: { id_visitante: Number(id) },
          data: { id_visitante: null, ativo: 0 },
        }),
        this.prisma.visitantes.delete({ where: { id: Number(id) } }),
      ]);

      const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
      await this.auditoria.registrar({
        id_condominio: v.id_condominio,
        usuario_nome: 'Sistema / Portaria',
        acao: 'DELETE',
        modulo: 'visitantes',
        entidade_id: Number(id),
        descricao: `Visita agendada de ${label} "${v.nome}" removida com sucesso.`,
      });
    } catch (err: any) {
      // O catch engolia QUALQUER erro e respondia "não encontrado" — foi assim
      // que a violação de chave estrangeira chegou na portaria disfarçada de
      // cadastro inexistente, mandando o operador procurar o problema no lugar
      // errado. A existência já foi conferida acima.
      this.logger.error(
        `[visitantes.remove] Falha ao excluir ${id}: ${err?.message ?? err}`,
        err?.stack,
      );
      throw new BadRequestException(
        `Não foi possível remover a visita. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }
    if (v?.face_id) {
      this.facial
        .unsyncVisitante(id, v.face_id, v.id_condominio, { aposExclusao: true })
        .catch((err) => this.logger.warn(`Unsync facial visitante ${id} falhou: ${err?.message ?? err}`));
    }
    // Visitante apagado leva o card ao vivo junto.
    this.card((c) => c.encerrar('visitante', Number(id)));
    return { success: true };
  }

  async validarCodigo(idCondominio: number, codigo: string) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.validarCodigoViaPessoasVisitas(idCondominio, codigo);
    }

    const v = await this.prisma.visitantes.findFirst({
      where: {
        id_condominio: Number(idCondominio),
        codigo_acesso: codigo,
        data_saida: null,
      },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
        criadoPor: { select: { name: true } },
      },
    });

    if (!v) {
      throw new NotFoundException('Código inválido ou visita não agendada/já encerrada.');
    }

    if (v.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }

    // Quem está DENTRO usa o PIN para a SAÍDA: janela, dia e liberação são
    // regras de entrada — cobrá-las prendia a saída de quem passou do horário.
    const dentro = !!v.data_entrada && !v.data_saida;
    const now = new Date();
    const inicio = v.data_hora_inicio ? new Date(v.data_hora_inicio) : now;
    // Sem término = vencida (segurança 11/12, A1): antes `now` deixava o PIN "ATIVO" para sempre.
    const termino = v.data_hora_termino ? new Date(v.data_hora_termino) : new Date(0);

    // Sem tolerância antes do início da liberação. Tolerância de 15 minutos ao término.
    const inicioComTolerancia = inicio;
    const terminoComTolerancia = new Date(termino.getTime() + TOLERANCIA_JANELA_MS);

    let status = 'ATIVO';
    if (now < inicioComTolerancia) {
      status = 'FUTURO';
    } else if (now > terminoComTolerancia) {
      status = 'EXPIRADO';
    }

    if (!dentro && status === 'EXPIRADO') {
      throw new BadRequestException('Acesso negado: O período de validade deste código já expirou.');
    }
    if (!dentro && status === 'FUTURO') {
      throw new BadRequestException('Acesso negado: O período de validade deste código ainda não iniciou.');
    }

    // Validação de dias da semana autorizados
    if (v.dias_semana && !dentro) {
      const diasPermitidos = v.dias_semana.split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
      if (diasPermitidos.length > 0) {
        const diaSemanaAtual = diaSemanaBrasilia(now);
        if (!diasPermitidos.includes(diaSemanaAtual)) {
          throw new BadRequestException('Acesso negado: Entrada não permitida no dia de hoje.');
        }
      }
    }

    if (!dentro && v.liberado !== 1) {
      throw new BadRequestException('Acesso negado: A entrada deste visitante/prestador não foi autorizada pelo morador ou portaria.');
    }

    const formatarData = (d: Date | null) => formatarDataHoraBrasilia(d);

    return {
      id: v.id,
      nome: v.nome,
      doc_identificacao: v.doc_identificacao,
      data_inicio: formatarData(v.data_hora_inicio),
      data_termino: formatarData(v.data_hora_termino),
      is_visitante: v.is_visitante,
      is_prestador: v.is_prestador,
      foto_documento: v.foto_documento,
      foto_pessoa: v.foto_pessoa,
      apto: v.apartamento?.apto ?? null,
      apto_bloco: v.apartamento?.bloco ?? null,
      morador_nome: v.criadoPor?.name ?? 'Não informado',
      // Dentro: o PIN serve para a SAÍDA (a janela não importa mais).
      status_vigencia: dentro ? 'SAIDA' : status,
      acao: dentro ? 'saida' : 'entrada',
      codigo_acesso: null, // Sanitizado conforme LGPD
      temPinAtivo: !!v.codigo_acesso,
      data_entrada: v.data_entrada,
    };
  }

  async detalhes(id: number, payload?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new NotFoundException('Banco indisponível');
    }

    if (pessoasMigrationEnabled(this.prisma)) {
      return this.detalhesViaPessoasVisitas(id, payload);
    }

    // Autorização de tenant: detalhes expõe histórico completo, doc e fotos.
    await this.assertPodeAcessarVisitante(id, payload);

    const v = await this.prisma.visitantes.findUnique({
      where: { id: Number(id) },
      include: {
        apartamento: {
          select: {
            id: true,
            bloco: true,
            apto: true,
            users: {
              select: { user: { select: { name: true } } },
              take: 1,
            },
          },
        },
        criadoPor: { select: { name: true } },
        condominio: {
          select: {
            nome: true,
            enderecoRel: {
              select: {
                cep: true,
                rua: true,
                numero: true,
                cidade: true,
                uf: true,
              },
            },
          },
        },
      },
    });
    if (!v) throw new NotFoundException('Visitante não encontrado.');

    // Outros registros do mesmo visitante (mesmo doc OU mesmo nome no mesmo condomínio)
    const docNorm = v.doc_identificacao?.trim();
    const outrasVisitas = await this.prisma.visitantes.findMany({
      where: {
        id_condominio: v.id_condominio,
        OR: [
          ...(docNorm ? [{ doc_identificacao: docNorm }] : []),
          { nome: v.nome },
        ],
        NOT: { id: v.id },
      },
      include: {
        apartamento: {
          select: {
            id: true,
            bloco: true,
            apto: true,
            users: {
              select: { user: { select: { name: true } } },
              take: 1,
            },
          },
        },
        criadoPor: { select: { name: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });

    const todasVisitas = [v, ...outrasVisitas];
    const todosVisIds = todasVisitas.map((x) => x.id);

    // Acessos faciais de qualquer um desses registros
    const acessosFacial = todosVisIds.length > 0
      ? await this.prisma.acessos_Facial.findMany({
          where: {
            id_condominio: v.id_condominio,
            ...wherePessoaDoEvento('visitante_legado', todosVisIds, ['visitante']),
          },
          orderBy: { timestamp: 'desc' },
          take: 100,
        })
      : [];

    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: v.id_condominio },
      select: { id: true, nome: true },
    });
    const deviceNomePor = new Map(devices.map((d) => [d.id, d.nome]));

    // Monta a timeline (mais recente primeiro)
    const DEDUP_MS = 15_000;
    const facialBuckets = new Set<string>();
    for (const a of acessosFacial) {
      const b = Math.floor(a.timestamp.getTime() / DEDUP_MS);
      const idReg = a.id_visitante ?? a.id_pessoa;
      facialBuckets.add(`${idReg}:${a.evento}:${b}`);
      facialBuckets.add(`${idReg}:${a.evento}:${b - 1}`);
      facialBuckets.add(`${idReg}:${a.evento}:${b + 1}`);
    }
    const isDup = (idVis: number, evento: 'entrada' | 'saida', ts: Date) => {
      const b = Math.floor(ts.getTime() / DEDUP_MS);
      return facialBuckets.has(`${idVis}:${evento}:${b}`);
    };

    type TimelineEntry = {
      evento: 'entrada' | 'saida' | 'negado';
      timestamp: string;
      metodo: 'facial' | 'pin';
      metodoLabel: string;
      confianca?: number;
      terminalNome?: string;
      idApartamento?: number;
      blocoApto?: string;
      idVisitanteRegistro: number;
      observacao?: string;
    };

    const timeline: TimelineEntry[] = [];

    // Acessos faciais
    for (const a of acessosFacial) {
      const visitanteReg = todasVisitas.find((x) => x.id === (a.id_visitante ?? a.id_pessoa));
      const apto = visitanteReg?.apartamento;
      let obs = undefined;
      const match = a.nome_pessoa.match(/\(([^)]+)\)/);
      if (match) {
        obs = match[1];
      }
      timeline.push({
        evento: a.evento === 'saida' ? 'saida' : a.evento === 'negado' ? 'negado' : 'entrada',
        timestamp: a.timestamp.toISOString(),
        metodo: 'facial',
        metodoLabel: 'Terminal Facial',
        confianca: a.confianca ?? undefined,
        terminalNome: deviceNomePor.get(a.id_device) ?? `Terminal #${a.id_device}`,
        idApartamento: apto?.id,
        blocoApto: apto ? rotuloAptoBloco(apto.apto, apto.bloco) || undefined : undefined,
        idVisitanteRegistro: (a.id_visitante ?? a.id_pessoa)!,
        observacao: obs,
      });
    }

    // Entradas/Saídas por PIN/Manual (que não casam com acesso facial)
    for (const reg of todasVisitas) {
      const apto = reg.apartamento;
      const blocoApto = apto ? rotuloAptoBloco(apto.apto, apto.bloco) || undefined : undefined;
      if (reg.data_entrada && !isDup(reg.id, 'entrada', reg.data_entrada)) {
        timeline.push({
          evento: 'entrada',
          timestamp: reg.data_entrada.toISOString(),
          metodo: 'pin',
          metodoLabel: 'PIN / Manual',
          idApartamento: apto?.id,
          blocoApto,
          idVisitanteRegistro: reg.id,
        });
      }
      if (reg.data_saida && !isDup(reg.id, 'saida', reg.data_saida)) {
        timeline.push({
          evento: 'saida',
          timestamp: reg.data_saida.toISOString(),
          metodo: 'pin',
          metodoLabel: 'PIN / Manual',
          idApartamento: apto?.id,
          blocoApto,
          idVisitanteRegistro: reg.id,
        });
      }
    }

    timeline.sort(
      (x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime(),
    );

    // Stats
    const totalEntradas = timeline.filter((t) => t.evento === 'entrada').length;
    const totalSaidas = timeline.filter((t) => t.evento === 'saida').length;
    const totalNegados = timeline.filter((t) => t.evento === 'negado').length;
    const primeira = timeline.length > 0 ? timeline[timeline.length - 1].timestamp : null;
    const ultima = timeline.length > 0 ? timeline[0].timestamp : null;
    const acessosFaciais = timeline.filter((t) => t.metodo === 'facial').length;
    const acessosPin = timeline.filter((t) => t.metodo === 'pin').length;

    // Calcula tempo médio dentro do condomínio (pareando entrada/saída em ordem)
    const cron = [...timeline].sort(
      (x, y) => new Date(x.timestamp).getTime() - new Date(y.timestamp).getTime(),
    );
    let permanenciaTotalMs = 0;
    let permanenciaCount = 0;
    let entradaAberta: TimelineEntry | null = null;
    for (const ev of cron) {
      if (ev.evento === 'entrada') {
        entradaAberta = ev;
      } else if (ev.evento === 'saida' && entradaAberta) {
        permanenciaTotalMs +=
          new Date(ev.timestamp).getTime() - new Date(entradaAberta.timestamp).getTime();
        permanenciaCount++;
        entradaAberta = null;
      }
    }
    const tempoMedioMs = permanenciaCount > 0 ? permanenciaTotalMs / permanenciaCount : null;

    // Lista detalhada de apartamentos visitados
    const apartamentosVisitados = new Map<
      number,
      {
        id: number;
        blocoApto: string;
        apto?: string;
        bloco?: string | null;
        visitas: number;
        autorizadoPor?: string | null;
        ultimaVisita?: string | null;
        primeiraVisita?: string | null;
      }
    >();

    for (const reg of todasVisitas) {
      if (!reg.apartamento) continue;
      const a = reg.apartamento;
      const key = a.id;
      const blocoApto = rotuloAptoBloco(a.apto, a.bloco);
      const dateReg = reg.data_entrada ?? reg.created_at;
      const autorizador =
        reg.criadoPor?.name ||
        (a as any).users?.[0]?.user?.name ||
        null;

      const existing = apartamentosVisitados.get(key);
      if (existing) {
        existing.visitas++;
        if (dateReg) {
          if (!existing.ultimaVisita || new Date(dateReg) > new Date(existing.ultimaVisita)) {
            existing.ultimaVisita = dateReg.toISOString();
            if (autorizador) existing.autorizadoPor = autorizador;
          }
          if (!existing.primeiraVisita || new Date(dateReg) < new Date(existing.primeiraVisita)) {
            existing.primeiraVisita = dateReg.toISOString();
          }
        }
      } else {
        apartamentosVisitados.set(key, {
          id: a.id,
          blocoApto,
          apto: a.apto ?? '',
          bloco: a.bloco ?? null,
          visitas: 1,
          autorizadoPor: autorizador,
          ultimaVisita: dateReg ? dateReg.toISOString() : null,
          primeiraVisita: dateReg ? dateReg.toISOString() : null,
        });
      }
    }

    // dias_semana/categorias são atributos da PESSOA, mas ficam por registro
    // (cada visita é uma linha). O registro clicado pode ser antigo/sem esses
    // campos — então usamos o valor do registro MAIS RECENTE que tenha, entre
    // todas as visitas dessa pessoa.
    const porRecencia = [...todasVisitas].sort(
      (a, b) => (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0),
    );
    const origemDias = origemDiasSemana(porRecencia);
    const diasSemanaPessoa = origemDias.dias_semana;
    const categoriasPessoa =
      porRecencia.map((r) => r.categorias).find((c) => c && String(c).trim()) ?? null;

    // Vaga vinculada ativa (o morador reservou uma vaga p/ o carro do visitante).
    // Mostra quem vinculou (titular da vaga) + placa/janela.
    const vagaAtiva = await this.prisma.vagas.findFirst({
      where: { id_visitante: { in: todosVisIds }, ativo: 1, ...whereVagaVigente() },
      include: { titular: { select: { nome: true } } },
      orderBy: { id: 'desc' },
    });
    const vaga = vagaAtiva
      ? {
          morador: vagaAtiva.titular?.nome ?? null,
          placa: vagaAtiva.placa ?? null,
          inicio: vagaAtiva.inicio?.toISOString() ?? null,
          fim: vagaAtiva.fim?.toISOString() ?? null,
        }
      : null;

    return {
      visitante: {
        id: v.id,
        nome: v.nome,
        doc_identificacao: v.doc_identificacao,
        foto_pessoa: v.foto_pessoa,
        foto_documento: v.foto_documento,
        is_visitante: v.is_visitante,
        is_prestador: v.is_prestador,
        id_apartamento: v.id_apartamento,
        blocoAptoAtual: v.apartamento
          ? rotuloAptoBloco(v.apartamento.apto, v.apartamento.bloco)
          : null,
        face_id: v.face_id,
        face_sync_status: v.face_sync_status,
        condominio: v.condominio?.nome ?? null,
        criadoPor: v.criadoPor?.name ?? null,
        data_hora_inicio: v.data_hora_inicio?.toISOString() ?? null,
        data_hora_termino: v.data_hora_termino?.toISOString() ?? null,
        codigo_acesso: null,
        temPinAtivo: !!v.codigo_acesso,
        data_entrada: v.data_entrada?.toISOString() ?? null,
        data_saida: v.data_saida?.toISOString() ?? null,
        created_at: v.created_at.toISOString(),
        dias_semana: diasSemanaPessoa,
        dias_semana_inicio: origemDias.dias_semana_inicio,
        dias_semana_termino: origemDias.dias_semana_termino,
        categorias: categoriasPessoa,
        bloqueado: v.bloqueado ?? 0,
        vaga,
      },
      stats: {
        totalEntradas,
        totalSaidas,
        totalNegados,
        primeiraVisita: primeira,
        ultimaVisita: ultima,
        acessosFaciais,
        acessosPin,
        tempoMedioMs,
        permanenciaCount,
        apartamentosVisitados: Array.from(apartamentosVisitados.values()).sort(
          (a, b) =>
            b.visitas - a.visitas ||
            (b.ultimaVisita ? new Date(b.ultimaVisita).getTime() : 0) -
              (a.ultimaVisita ? new Date(a.ultimaVisita).getTime() : 0),
        ),
      },
      timeline,
    };
  }

  async checkIn(id: number, payload?: JwtPayload, idApartamento?: number, esperado?: string | null) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.checkInViaPessoasVisitas(id, payload, idApartamento, esperado);
    }
    const ref = await this.assertPodeAcessarVisitante(id, payload);
    if (ref.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    this.assertNegativaConhecida(ref as any, esperado, payload);
    const targetAptoId = idApartamento ? Number(idApartamento) : ref.id_apartamento;
    if (idApartamento && targetAptoId !== ref.id_apartamento) {
      await this.assertPodeUsarApartamento(targetAptoId, payload);
    }
    const v = await this.gravarSemNegativaNova('visitantes', Number(id), ref as any, esperado, payload, {
      data_entrada: new Date(),
      data_saida: null,
      liberado: 1,
      ...(idApartamento ? { id_apartamento: targetAptoId } : {}),
      ...(idUsuarioDoToken(payload) != null && { user: idUsuarioDoToken(payload) }),
      // Override do porteiro: se havia pedido pendente, marca como resolvido.
      ...(ref.auth_status === 'pendente' && {
        auth_status: 'autorizado',
        auth_respondido_em: new Date(),
        auth_respondido_por: idUsuarioDoToken(payload),
      }),
    });
    // Re-enrola o rosto no terminal para garantir que o acesso biométrico
    // funcione (especialmente para saída posterior pelo facial).
    this.fireFacialSync(v.id);
    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'CHECK_IN',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: `Check-in de ${label} "${v.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.card(async (c) => {
      if (ref.auth_status === 'pendente') await c.respondido('visitante', v.id, 'liberado', this.quemDoToken(payload));
      await c.entrou('visitante', v.id);
    });
    return { ok: true };
  }

  async liberarAcesso(id: number, payload?: JwtPayload, idApartamento?: number, esperado?: string | null) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.liberarAcessoViaPessoasVisitas(id, payload, idApartamento, esperado);
    }
    const ref = await this.assertPodeAcessarVisitante(id, payload);
    if (ref.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    this.assertNegativaConhecida(ref as any, esperado, payload);
    const targetAptoId = idApartamento ? Number(idApartamento) : ref.id_apartamento;
    if (idApartamento && targetAptoId !== ref.id_apartamento) {
      await this.assertPodeUsarApartamento(targetAptoId, payload);
    }
    // Liberar zera data_entrada: em quem está dentro, apagava a entrada de
    // quem ainda está no prédio (mesma trava de visitaParaNovaPassagem).
    this.assertNaoEstaDentro(ref);
    const v = await this.gravarSemNegativaNova('visitantes', Number(id), ref as any, esperado, payload, {
      liberado: 1,
      data_entrada: null,
      data_saida: null,
      ...(idApartamento ? { id_apartamento: targetAptoId } : {}),
      ...(idUsuarioDoToken(payload) != null && { user: idUsuarioDoToken(payload) }),
      // Override do porteiro: se havia pedido pendente, marca como resolvido.
      ...(ref.auth_status === 'pendente' && {
        auth_status: 'autorizado',
        auth_respondido_em: new Date(),
        auth_respondido_por: idUsuarioDoToken(payload),
      }),
    });
    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: `Acesso liberado: ${label} "${v.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    await this.desativarOutrosCodigos(
      v.id_condominio, v.id, v.nome, v.doc_identificacao, await this.aptosDoMoradorMobile(payload),
    );
    // Enrola (ou re-enrola) o rosto no terminal facial agora que liberado=1.
    this.fireFacialSync(v.id);
    if (ref.auth_status === 'pendente') {
      this.card((c) => c.respondido('visitante', v.id, 'liberado', this.quemDoToken(payload)));
    }
    return { ok: true };
  }

  async checkOut(id: number, payload?: JwtPayload) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.checkOutViaPessoasVisitas(id, payload);
    }
    const ref = await this.assertPodeAcessarVisitante(id, payload);
    const v = await this.prisma.visitantes.update({
      where: { id: Number(id) },
      data: {
        data_saida: new Date(),
        codigo_acesso: null,
        // Prestador e visitante recorrente (com término futuro) voltam outro
        // dia: a saída não revoga a liberação. Avulso perde na saída.
        liberado: mantemLiberadoNaSaida(ref) ? 1 : 0,
        auth_status: null,
        auth_solicitado_em: null,
        auth_respondido_em: null,
        auth_respondido_por: null,
      },
    });
    // Rosto revogado: remove do aparelho em background para que o terminal
    // negue fisicamente. Sem isso, a face permanece no dispositivo e a porta
    // continua abrindo mesmo com liberado=0 no banco.
    this.fireFacialSync(v.id);
    const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const usuarioNome = payload?.nome ?? (payload as any)?.user?.nome ?? 'Portaria / Sistema';
    const usuarioEmail = (payload as any)?.email ?? (payload as any)?.user?.email ?? undefined;

    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      acao: 'CHECK_OUT',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: `Check-out de ${label} "${v.nome}" do ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.card((c) => c.encerrar('visitante', v.id));
    return { ok: true };
  }

  // ==========================================================================
  // PORTARIA REMOTA — autorização de visitante em tempo real
  // ==========================================================================

  /**
   * Notifica os moradores do apto que um visitante pede autorização: card ao
   * vivo (ou push comum, aparelho a aparelho — ver CardAoVivoService.abrir) +
   * WhatsApp. Sem o serviço do card, o push comum de sempre.
   */
  private async notificarMoradoresAutorizacao(v: {
    id: number;
    nome: string;
    id_apartamento: number;
    id_condominio?: number | null;
    is_prestador: number;
    foto_pessoa?: string | null;
    auth_solicitado_em?: Date | null;
  }, origem: 'visitante' | 'visita' = 'visitante'): Promise<number> {
    // Moradores alcançados por card, push ou WhatsApp (devolvido à portaria).
    let avisados = 0;
    try {
      // Sem o filtro de `notif_visitantes`: o pedido é transacional — há alguém
      // no portão esperando a resposta. A preferência vale para os avisos
      // informativos (chegou, saiu), não para o pedido.
      const moradores = await this.prisma.users.findMany({
        where: {
          apartamentosUsers: { some: { id_apto: v.id_apartamento } },
          fcm_token: { not: null },
        },
        select: { id: true, fcm_token: true, name: true, phone: true },
      });
      const tipo = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
      const photoUrl =
        v.foto_pessoa && !v.foto_pessoa.startsWith('data:') && v.foto_pessoa.length < 500
          ? v.foto_pessoa
          : '';
      let viaCard = false;
      if (this.cardAoVivo && moradores.length) {
        try {
          // Teto de espera: o pedido do porteiro não pode ficar preso num
          // APNs/FCM lento. Passado o teto, o card segue em segundo plano e a
          // reserva automática (agendada dentro do abrir) garante o aviso.
          let teto: ReturnType<typeof setTimeout> | undefined;
          const abrindo = this.cardAoVivo.abrir(
            {
              origem,
              id: v.id,
              nome: v.nome,
              isPrestador: v.is_prestador === 1,
              bloco: null,
              apto: null,
              solicitadoEm: v.auth_solicitado_em ?? new Date(),
              fotoUrl: photoUrl || null,
              fotoOrigem: v.foto_pessoa ?? null,
            },
            moradores.map((m) => m.id),
          );
          const estourou = await Promise.race([
            abrindo.then(() => false),
            new Promise<boolean>((r) => {
              teto = setTimeout(() => r(true), 12_000);
              (teto as any)?.unref?.();
            }),
          ]).finally(() => teto && clearTimeout(teto));
          if (estourou) {
            this.logger.warn(`Card ao vivo (${v.id}) passou de 12 s; segue em segundo plano.`);
            abrindo.catch((e) => this.logger.warn(`Card ao vivo não abriu (${v.id}): ${(e as any)?.message ?? e}`));
          }
          viaCard = true;
        } catch (e) {
          // Card falhou no meio: cai no push comum para ninguém ficar sem aviso.
          this.logger.warn(`Card ao vivo não abriu (${v.id}): ${(e as any)?.message ?? e}`);
        }
      }
      for (const m of moradores) {
        // Card aberto: chega no aparelho (ou no push comum de reserva do card).
        let alcancou = viaCard;
        if (!viaCard && m.fcm_token && m.fcm_token.trim().length > 10) {
          const r = await this.notifications.sendPushNotification(
            m.fcm_token.trim(),
            `${tipo} na portaria`,
            `${v.nome} quer entrar no seu apartamento. Autorizar?`,
            {
              type: 'autorizacao_visitante',
              id: v.id.toString(),
              nome: v.nome,
              // Quem tem vínculo em dois condomínios: o toque abre os pendentes
              // DESTE condomínio, não os do condomínio aberto no app.
              ...(v.id_condominio ? { id_condominio: String(v.id_condominio) } : {}),
              // Quando o porteiro pediu: o app distingue o pedido refeito (mesmo id) do já decidido.
              ...(v.auth_solicitado_em ? { auth_solicitado_em: new Date(v.auth_solicitado_em).toISOString() } : {}),
              ...(photoUrl ? { photo: photoUrl } : {}),
            },
          );
          if (r) alcancou = true;
        }
        if (m.phone) {
          const r = await this.notifications.sendWhatsApp(
            m.phone,
            `${saudacao(m.name)} ${v.nome} está na portaria pedindo autorização para entrar. Abra o app para Autorizar ou Negar.`,
          );
          if (r) alcancou = true;
        }
        if (alcancou) avisados++;
      }
    } catch (error) {
      this.logger.warn(
        `Falha ao notificar autorização do visitante ${v.id}: ${(error as any)?.message ?? error}`,
      );
    }
    return avisados;
  }

  /**
   * Porteiro solicita autorização do morador (portaria remota bloqueante).
   * Deixa o visitante PENDENTE (liberado=0, sem PIN/facial) e dispara push.
   */
  async solicitarAutorizacao(id: number, payload?: JwtPayload, idApartamento?: number) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.solicitarAutorizacaoViaPessoasVisitas(id, payload, idApartamento);
    }
    const ref = await this.assertPodeAcessarVisitante(id, payload);
    if (ref.bloqueado === 1) {
      throw new BadRequestException('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
    }
    // Porteiro pode redirecionar o pedido para outro apartamento/bloco (visitante
    // que vai a outra unidade).
    //
    // A checagem aqui era só "o apto é do mesmo condomínio", mais fraca que a
    // do create/update — que usam `assertPodeUsarApartamento` e exigem que
    // morador só aponte para apartamento DELE. Pelo caminho de baixo, um
    // morador redirecionava a própria visita para a unidade do vizinho: o
    // registro migrava de apartamento e o vizinho recebia um push pedindo
    // para autorizar um desconhecido. Passa a usar o mesmo helper, então
    // redirecionar para outra unidade continua sendo coisa de portaria.
    let redirecionarApto: number | undefined;
    if (idApartamento && Number(idApartamento) !== ref.id_apartamento) {
      await this.assertPodeUsarApartamento(Number(idApartamento), payload);
      const apto = await this.prisma.apartamentos.findUnique({ where: { id: Number(idApartamento) } });
      if (!apto || apto.id_condominio !== ref.id_condominio) {
        throw new BadRequestException('Apartamento de destino inválido.');
      }
      redirecionarApto = Number(idApartamento);
    }
    // O pedido zera data_entrada: mesma trava do Liberar para quem está dentro.
    this.assertNaoEstaDentro(ref);
    const v = await this.prisma.visitantes.update({
      where: { id: Number(id) },
      data: {
        ...(redirecionarApto ? { id_apartamento: redirecionarApto } : {}),
        auth_status: 'pendente',
        auth_solicitado_em: new Date(),
        auth_respondido_em: null,
        auth_respondido_por: null,
        liberado: 0,
        data_entrada: null,
        data_saida: null,
      },
    });
    const avisados = await this.notificarMoradoresAutorizacao(v);
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? 'Portaria / Sistema',
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: `Autorização solicitada ao morador: "${v.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.autorizacao_solicitada', { id: v.id });
    return { ok: true, avisados };
  }

  /** Morador autoriza: libera o acesso (liberado=1), opcionalmente registra entrada imediata, e enrola no facial. */
  async autorizar(id: number, payload?: JwtPayload, darEntrada?: boolean) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.autorizarViaPessoasVisitas(id, payload, darEntrada);
    }
    const ref = await this.assertPodeAcessarVisitante(id, payload);
    if (ref.bloqueado === 1) {
      throw new BadRequestException('Este visitante está bloqueado no condomínio.');
    }
    // Primeira resposta vale (como no caminho de Pessoas/Visitas): com o card
    // ao vivo, dois moradores tocam quase juntos, e a segunda resposta
    // reescrevia a primeira — um "negar" atrasado tirava o acesso já dado.
    this.assertPedidoPendente(ref);
    if (ref.auth_solicitado_em) {
      const ms = Date.now() - new Date(ref.auth_solicitado_em).getTime();
      if (ms > AUTORIZACAO_EXPIRACAO_MS) {
        throw new BadRequestException('Esta solicitação de autorização expirou (limite de 10 minutos).');
      }
    }
    const respondidoPor = idUsuarioDoToken(payload);
    const v = await this.responderPedidoPendente('visitantes', Number(id), {
      auth_status: 'autorizado',
      liberado: 1,
      ...(darEntrada ? { data_entrada: new Date(), data_saida: null } : { data_saida: null }),
      auth_respondido_em: new Date(),
      auth_respondido_por: respondidoPor,
    });
    // Enrola (ou re-enrola) o rosto no terminal agora que liberado=1.
    this.fireFacialSync(v.id);
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const equipe = await this.respondeuComoEquipe(payload, v.id_apartamento);
    const quem = equipe ? 'pela equipe do condomínio' : 'pelo morador';
    const acaoDesc = darEntrada
      ? `Visitante autorizado com entrada registrada ${quem}: "${v.nome}" no ${aptoLabel}`
      : `Visitante autorizado ${quem}: "${v.nome}" no ${aptoLabel}`;
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? (equipe ? 'Equipe' : 'Morador'),
      acao: darEntrada ? 'CHECK_IN' : 'UPDATE',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: acaoDesc,
      detalhes: ctx ?? undefined,
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.autorizado', {
      id: v.id,
      darEntrada: !!darEntrada,
    });
    if (darEntrada) {
      this.realtime.emitToCondominio(v.id_condominio, 'visitante.checkin', { id: v.id });
    }
    this.card(async (c) => {
      await c.respondido('visitante', v.id, 'liberado', { idUser: respondidoPor, pelaPortaria: equipe });
      if (darEntrada) await c.entrou('visitante', v.id);
    });
    return { ok: true };
  }

  /** Morador nega: mantém bloqueado (liberado=0) e remove do facial. */
  async negar(id: number, payload?: JwtPayload) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.negarViaPessoasVisitas(id, payload);
    }
    const refNegar = await this.assertPodeAcessarVisitante(id, payload);
    this.assertPedidoPendente(refNegar);
    const respondidoPor = idUsuarioDoToken(payload);
    const v = await this.responderPedidoPendente('visitantes', Number(id), {
      auth_status: 'negado',
      liberado: 0,
      auth_respondido_em: new Date(),
      auth_respondido_por: respondidoPor,
    });
    // liberado=0 → syncVisitante remove o rosto do terminal (se estava enrolado).
    this.fireFacialSync(v.id);
    const ctx = await this.carregarContextoVisitante(v.id);
    const aptoLabel = ctx?.apartamento?.label ?? '—';
    const equipe = await this.respondeuComoEquipe(payload, v.id_apartamento);
    await this.auditoria.registrar({
      id_condominio: v.id_condominio,
      usuario_nome: payload?.nome ?? (equipe ? 'Equipe' : 'Morador'),
      acao: 'UPDATE',
      modulo: 'visitantes',
      entidade_id: v.id,
      descricao: `Visitante negado ${equipe ? 'pela equipe do condomínio' : 'pelo morador'}: "${v.nome}" no ${aptoLabel}`,
      detalhes: ctx ?? undefined,
    });
    this.realtime.emitToCondominio(v.id_condominio, 'visitante.negado', { id: v.id });
    this.card((c) => c.respondido('visitante', v.id, 'negado', { idUser: respondidoPor, pelaPortaria: equipe }));
    return { ok: true };
  }

  /** Inbox do morador: solicitações pendentes dos apartamentos vinculados a ele (apenas dos últimos 10 minutos). */
  async listarPendentes(idCondominio: number | undefined, payload?: JwtPayload) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.listarPendentesViaPessoasVisitas(idCondominio, payload);
    }
    const userId = idUsuarioDoToken(payload);
    if (!userId) throw new ForbiddenException('Sessão sem usuário válido.');
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: userId,
        ...(idCondominio ? { apartamento: { id_condominio: Number(idCondominio) } } : {}),
      },
      select: { id_apto: true },
    });
    const aptoIds = vinculos.map((x) => x.id_apto);
    if (aptoIds.length === 0) return [];
    const dezMinAtras = new Date(Date.now() - AUTORIZACAO_EXPIRACAO_MS);
    const pendentes = await this.prisma.visitantes.findMany({
      where: {
        id_apartamento: { in: aptoIds },
        auth_status: 'pendente',
        auth_solicitado_em: { gte: dezMinAtras },
      },
      include: { apartamento: { select: { bloco: true, apto: true } } },
      orderBy: { auth_solicitado_em: 'desc' },
    });
    return pendentes.map((v) => ({
      id: v.id,
      nome: v.nome,
      doc_identificacao: v.doc_identificacao,
      photo: v.foto_pessoa ?? null,
      apto: v.apartamento?.apto ?? null,
      apto_bloco: v.apartamento?.bloco ?? null,
      is_prestador: v.is_prestador,
      auth_solicitado_em: v.auth_solicitado_em,
    }));
  }

  async findAllMobile(
    idCondominio?: number,
    idApto?: number,
    search?: string,
    offset = 0,
    userId?: number,
    userType?: string,
  ) {
    if (pessoasMigrationEnabled(this.prisma)) {
      return this.findAllMobileViaPessoasVisitas(idCondominio, idApto, search, offset, userId, userType);
    }
    const conditions: any[] = [];

    // ===== ISOLAMENTO DE DADOS (APP) =====
    // Fonte da verdade: o servidor decide quais apartamentos o usuário pode ver.
    // No APP, TODOS (morador, síndico e funcionário) só veem visitantes/prestadores
    // dos apartamentos a que estão VINCULADOS (Apartamentos_Users). "Ver todos" do
    // condomínio é exclusivo do console web. Esta é a ÚNICA regra — com ou sem
    // id_condominio (o app omite id_condominio p/ síndico, e isso não pode vazar).
    // O userType não é usado no filtro (mantido na assinatura por compat. do controller).
    if (!userId) return [];

    const condId = idCondominio ? Number(idCondominio) : undefined;
    if (condId) conditions.push({ id_condominio: condId });

    // Aptos vinculados ao usuário (escopados ao condomínio quando informado).
    const vinc = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: Number(userId),
        ...(condId ? { apartamento: { id_condominio: condId } } : {}),
      },
      select: { id_apto: true },
    });
    const aptosPermitidos = [...new Set(vinc.map((v) => v.id_apto))];

    // Sem vínculo de apto → não vê nada.
    if (aptosPermitidos.length === 0) return [];
    if (idApto) {
      if (!aptosPermitidos.includes(Number(idApto))) {
        throw new ForbiddenException('Acesso negado: este apartamento não pertence a você.');
      }
      conditions.push({ id_apartamento: Number(idApto) });
    } else {
      conditions.push({ id_apartamento: { in: aptosPermitidos } });
    }

    if (search) {
      conditions.push({
        OR: [
          { nome: { contains: search } },
          { doc_identificacao: { contains: search } },
        ],
      });
    }

    const whereClause = conditions.length > 0 ? { AND: conditions } : {};

    const list = await this.prisma.visitantes.findMany({
      where: whereClause,
      include: {
        apartamento: { select: { bloco: true, apto: true } },
        condominio: { select: { nome: true } },
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
      take: 30,
      skip: offset,
    });

    // Auto-gerar PIN apenas para visitantes legados sem código e que não saíram.
    // No caso comum (visitante já criado com PIN) este laço não faz nenhuma query.
    // Quando precisa, faz só o UPDATE (sem re-buscar o include) e atualiza o objeto
    // em memória — antes era um update + re-fetch por visitante.
    // Listagem e somente leitura: PINs devem ser criados explicitamente no
    // fluxo de cadastro/liberacao, nunca como efeito colateral de um GET.
    const recortarLista = !isOperador({ typeAccess: userType } as JwtPayload);
    return list.map((v: any) => ({
      ...this.semCamposSensiveis(v, recortarLista),
      // O PIN não é um dado de listagem geral: só segue para uma conta que
      // possui vínculo com o apartamento desta visita ainda ativa.
      codigo_acesso: aptosPermitidos.includes(Number(v.id_apartamento)) && !v.data_saida
        ? v.codigo_acesso ?? null
        : null,
      temPinAtivo: Boolean(v.codigo_acesso && !v.data_saida),
      condominio_nome: v.condominio?.nome || null,
    }));
  }

  private async desativarOutrosCodigos(
    idCondominio: number,
    idAtual: number,
    nome: string,
    doc?: string | null,
    // Morador: só revoga códigos das visitas dos apartamentos DELE (ver aptosDoMoradorMobile).
    aptosDoChamador?: number[],
  ): Promise<void> {
    if (!this.prisma.isConnected) return;
    const docNorm = doc?.trim();
    const where: any = {
      id_condominio: Number(idCondominio),
      id: { not: Number(idAtual) },
      data_entrada: null,
      data_saida: null,
      ...(aptosDoChamador ? { id_apartamento: { in: aptosDoChamador } } : {}),
    };
    if (docNorm) {
      where.doc_identificacao = docNorm;
    } else {
      where.nome = nome.trim();
      where.doc_identificacao = null;
    }

    await this.prisma.visitantes.updateMany({
      where,
      data: {
        liberado: 0,
        codigo_acesso: null,
      },
    });
  }

  /**
   * PIN de 6 dígitos único entre as visitas em aberto.
   *
   * randomInt (CSPRNG) em vez de Math.random: o PIN é credencial de entrada no
   * prédio, e o gerador do V8 tem estado recuperável a partir de saídas
   * observadas — bastaria criar algumas visitas para prever os próximos.
   */
  private async gerarPinUnico(): Promise<string> {
    let pin = '';
    let isUnique = false;
    while (!isUnique) {
      pin = randomInt(100000, 1000000).toString();
      const check = await this.prisma.visitantes.findFirst({
        where: { codigo_acesso: pin, data_saida: null },
      });
      if (!check) isUnique = true;
    }
    return pin;
  }
}
