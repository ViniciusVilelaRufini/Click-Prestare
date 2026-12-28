import { DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO } from './dispositivo-remocao.util';
import { normalizarFotoParaTerminal } from './foto-terminal.util';
import { rostosQueNaoDeviamEstar, type FonteRosto, type LinhaComRosto } from './revogados-no-aparelho.util';
import { deveAlertarReentrada, limitePosEntradaAuto } from './leitor-auto.util';
import { moradorComVinculoAtual, motivoPlacaParecida } from './lpr-vinculo.util';
import { PlacasService } from '../placas/placas.service';
import {
  aberturasDoFallback,
  chaveAvisoLeitorSemConfiguracao,
  JANELA_AVISO_LEITOR_SEM_CONFIGURACAO_MS,
} from './leitor-sem-configuracao.util';
import { AlertaPlantaoService } from '../plantao/alerta-plantao.service';
import { adquirirJanela } from '../interfone/estado-interfone';
import { moradorSemUnidade } from './morador-sem-unidade.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { CardAoVivoService } from '../card-ao-vivo/card-ao-vivo.service';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../prisma/generated';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CredencialFacial,
  ehConflitoIdNoAparelho,
  FacialDeviceClientService,
  FacialDeviceConfig,
  MotivoDiagnostico,
  soIdsDaPrestare,
} from './facial-device-client.service';
import {
  SEM_CREDENCIAL,
  capacidadeCredencial,
  ehIdDeCredencial,
  numeroQrFacial,
  pinDaVisitaParaFacial,
} from './credencial-facial.util';
import {
  CredenciaisFacialRepo,
  MARCA_QR_NAO_GRAVADO,
  MARCA_TALVEZ_NOSSO,
  ehFalhaDoAgenteComIdLivre,
  ehFalhaTransitoria,
  idsAlheiosDoDevice,
  type CredencialAtiva,
} from './credenciais-facial.repo';
import {
  FABRICANTES_SUPORTADOS,
  familiaDoFabricante,
  normalizarFabricante as normalizarFabricanteDoRegistro,
  valoresGravadosCom,
} from './fabricantes';
import { EnrollSessionService } from './enroll-session.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { TenantAccessService } from '../auth/tenant-access.service';
import { ConsentimentosService, REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AccessStateService } from './access-state.service';
import { avisarReconhecido } from './aviso-reconhecido';
import { avisarLiberado } from './aviso-liberado';
import { AgentBridgeService, type ResultadoAtrasado } from './agent-bridge.service';
import {
  bloqueadoPorRegrasAcesso,
  CategoriaPessoa,
  confiancaInsuficiente,
  RegraAcessoLike,
} from './access-rules.util';
import {
  corrigirPlacaOcr,
  normalizarPlaca,
  placaValida,
  variantesPlaca,
} from './placa.util';
import { normalizarPayloadNativo } from './webhook-payload.util';
import { gruposCodigoTag } from '../common/tag-codigo.util';
import { VISITA_NAO_ENCERRADA } from '../common/tag-em-uso.util';
import { ehJanelaRecorrente, pinSobreviveASaida, recorrenteValendo } from '../common/visita-passagem.util';
import { whereVagaVigente } from '../vagas/vaga-vigente.util';
import { AUTORIZACAO_EXPIRACAO_MS } from '../common/autorizacao-expiracao';
import { TOLERANCIA_JANELA_MS, ehAutorizacaoRemota, prazoAutorizacaoRemotaMs } from '../common/janela-visita';
import {
  contextoVisita,
  dentroDoCondominio as estaDentroDoCondominio,
  escolherVisita,
  liberaNoTerminal,
  prazoRemotoEfetivoMs,
  remotaConsumida,
  vigentesParaEntrada,
  visitaAtiva as visitaAtivaNoTerminal,
  type ContextoVisita,
} from './escolha-visita.util';
import { decryptSecret, encryptSecret } from './device-secret.util';
import { calcularIdade, temTermoResponsavel } from '../common/idade.util';
import { normalizarMac } from './descoberta.service';
import { agentesSemRedeInterna, urlExternaSegura } from '../common/url-segura.util';
import { validarIpDispositivo, validarPortaDispositivo } from './device-endereco.util';
import { StorageService } from '../common/storage/storage.service';
import { AsyncLocalStorage } from 'async_hooks';
import { comLock, executarComLock, OpcoesLock, PrazoDoLockEstouradoError, ResultadoLock } from '../common/lock-distribuido';
import { limitarConcorrencia } from '../common/limitar-concorrencia';
import { hojeBrasilia, horaBrasilia, horaMinutoBrasilia, intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { ehFotoSoDeRegistro, temFotoDeRosto } from '../common/foto-registro.util';
import { fimEmMinutos } from '../areas-sociais/fim-reserva.util';
import { CredenciaisValidacaoService, TEXTO_NEGACAO } from '../credenciais/credenciais-validacao.service';
import { ehCodigoDinamico, rotuloDeCredencial } from '../credenciais/codigo-dinamico.util';
import { MARCA_NEGADO_LIBERACAO_REVOGADA, MARCA_NEGADO_SAIDA_DUPLICADA } from '../common/acesso-facial-espaco-id.util';
// Segurança 11/12 (seg-credenciais): QR fixo do morador, trava de força bruta no leitor e hora do evento.
import { recusaQrEstatico } from './credencial-estatica.util';
import { TEXTO_LEITOR_TRAVADO, TEXTO_TRAVOU, TravaForcaBrutaLeitor } from './trava-forca-bruta-leitor';
import { horaDoEvento } from './hora-do-evento.util';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { FotoQualidadeService } from '../diagnostico/foto-qualidade.service';
import {
  limparRefs,
  origemDaLeitura,
  refsDaPessoa,
  refsDaVisita,
  refsDoMarcadorLegado,
  refsDoOperador,
  soOrigem,
  wherePessoaDoEvento,
  COLUNA_DO_ESPACO,
  type EspacoPessoa,
  type OrigemEvento,
  type RefsEvento,
} from '../common/evento-acesso.util';

/**
 * Contenção de ruído do código dinâmico por leitor (em memória): negações
 * por formato/assinatura/credencial desconhecida gravam no máximo um evento
 * `negado` a cada JANELA_RUIDO_QR_MS por leitor. Não há bloqueio do leitor:
 * o MAC de 64 bits já torna a força bruta inútil, e bloquear deixaria
 * qualquer um (10 QR forjados) travar o leitor para todos. A leitura sempre
 * é validada; só a gravação do evento repetido é contida.
 */
const JANELA_RUIDO_QR_MS = 10 * 1000;
const MSG_DEVICE_COM_ENTREGAS = 'Este aparelho tem histórico de entregas; desative-o em vez de excluir.';
/** T1: o terminal só sai de operação depois de apagados os rostos, e isso passa pelo agente. */
const MSG_TERMINAL_COM_ROSTOS_AGENTE_OFFLINE =
  'O terminal ainda tem rostos gravados e o Agente Local está offline: fora de operação ele não seria mais limpo e quem perdeu o acesso continuaria entrando. Ligue o agente e tente de novo.';
const MOTIVOS_RUIDO_QR: ReadonlySet<string> = new Set(['desconhecida', 'assinatura']);

/**
 * Validade da marca de bulk sync em andamento (`facial:bulk:<id>`). Curta de propósito (J1): a marca
 * só sai no `finally` do processo que roda o bulk, e o deploy do Elastic Beanstalk mata o processo
 * sem passar por ele. Com 2 h, o condomínio respondia `alreadyRunning` a toda carga, back-fill e
 * retry por até 2 h depois de cada deploy. Enquanto o bulk roda, o dono renova a marca a cada
 * BULK_SYNC_HEARTBEAT_MS; dono morto deixa de renovar e a marca vence em no máximo 10 min.
 */
const BULK_SYNC_TTL_MS = 10 * 60 * 1000;
/** Renovação da marca de bulk: 5 chances antes de vencer, tolera algumas falhas seguidas do banco. */
const BULK_SYNC_HEARTBEAT_MS = 2 * 60 * 1000;
/**
 * tickExpiracaoAutomatica: só olha o que venceu nesta janela (legado e Pessoas). O tick roda a cada
 * 15 min; 2 h toleram reinícios e deploys. Sem o limite inferior, todo vencido antigo que ainda tem
 * face_id voltaria a receber remoção em todo aparelho a cada tick.
 */
const JANELA_EXPIRACAO_MS = 2 * 60 * 60 * 1000;
/**
 * N1 (11/12): Pessoa com rosto no aparelho (face_id, status diferente de 'revoked') que não pode mais
 * entrar — bloqueada, ou sem nenhuma visita liberada, desbloqueada e com término futuro, e ninguém
 * dentro. Entra no retry de pendentes (onlyPending): a revogação "dispara e esquece" não tinha marca
 * prévia, e uma queda entre o commit e o sync deixava o rosto valendo. Removida, vira 'revoked' e sai.
 */
export function pessoaRevogadaComRosto(agora: Date, comCredencial: number[] = []): Prisma.PessoasWhereInput[] {
  const naoRevogado: Prisma.PessoasWhereInput[] = [{ face_sync_status: null }, { face_sync_status: { not: 'revoked' } }];
  // PIN/QR no facial: quem só tem o usuário do PIN no aparelho (face_id nulo, Facial_Credenciais
  // 'gravada'/'erro') entra do mesmo jeito.
  const comRosto: Prisma.PessoasWhereInput = comCredencial.length
    ? { AND: [{ OR: [{ face_id: { not: null } }, { id: { in: comCredencial } }] }, { OR: naoRevogado }] }
    : { face_id: { not: null }, OR: naoRevogado };
  return [
    { AND: [comRosto, { bloqueado: 1 }] },
    {
      AND: [
        comRosto,
        { visitas: { none: { liberado: 1, bloqueado: 0, data_hora_termino: { gt: agora } } } },
        { visitas: { none: { data_entrada: { not: null }, data_saida: null } } },
      ],
    },
  ];
}
/** E6: o terminal ainda aceita o PIN até 15 min depois do término; o tick só zera depois disso. */
const TOLERANCIA_PIN_VENCIDO_MS = 15 * 60 * 1000;
/** Resultado da varredura de fantasmas (roda de hora em hora) vale até a próxima, com folga. */
const FANTASMAS_TTL_MS = 3 * 60 * 60 * 1000;
/**
 * Corrida com o cadastro: o sync grava o face_id no banco só DEPOIS de passar por todos os
 * terminais, então uma varredura no meio vê o `morador_N` recém-gravado como fantasma. A varredura
 * horária só remove o id que já era candidato a fantasma NESTE aparelho numa varredura anterior com
 * pelo menos 30 min de distância (dois avistamentos). A primeira vez só anota.
 */
const CONFIRMA_FANTASMA_APOS_MS = 30 * 60 * 1000;
/** Candidatos a fantasma por aparelho (estado compartilhado): sem varredura por 3 h, recomeça. */
const CANDIDATOS_FANTASMA_TTL_MS = 3 * 60 * 60 * 1000;
const chaveCandidatosFantasma = (idDevice: number) => `facial:candidatos-fantasma:${Number(idDevice)}`;
/** Conferência facial × nuvem (spec da etapa 2): regravações por rodada; o resto fica para a próxima. */
const LIMITE_REGRAVACOES_POR_RODADA = 100;
/** Listas do resultado da conferência (faltando/sobrando) cortadas neste tamanho. */
const MAX_ITENS_CONFERENCIA = 200;
/** Prazo de quem segura o lock `facial:conferir:{deviceId}` (conferência ou varredura de fantasmas do aparelho). */
const LOCK_CONFERIR_DURACAO_MS = 15 * 60 * 1000;
/**
 * Teto de tempo das regravações de uma conferência: o pedido de suporte expira em 5 min, e cada sync
 * pode levar segundos (foto + fila do agente). Passou disso, para e o resto fica para a próxima rodada.
 */
const PRAZO_REGRAVACOES_CONFERENCIA_MS = 3 * 60 * 1000;

/** Resultado de `conferirDispositivo` (vai inteiro no pedido de suporte). */
export interface ResultadoConferencia {
  noAparelho: number;
  esperadas: number;
  /** Cortada em 200; o total está em `faltandoTotal`. */
  faltando: Array<{ face_id: string; nome: string; tipo: string }>;
  /** face_ids, cortada em 200; o total está em `sobrandoTotal`. */
  sobrando: string[];
  faltandoTotal: number;
  sobrandoTotal: number;
  /**
   * Só no `corrigir`: sobras cuja pessoa ainda existe no banco (cadastro em andamento, face_id ainda
   * não gravado) ou cujo id não diz a tabela (PIN, id interno do Control iD). NÃO são removidas aqui:
   * a varredura horária confirma em dois avistamentos. Cortada em 200; total em `sobrandoAguardandoTotal`.
   */
  sobrandoAguardando?: string[];
  sobrandoAguardandoTotal?: number;
  /** Faltantes que o sync gravou de novo neste facial. */
  regravadas: number;
  /** Faltantes que o sync, ao reavaliar, tirou por não terem mais direito (visita vencida, sem foto…). */
  revogadas: number;
  removidas: number;
  recargaCompleta: boolean;
  erro?: string;
}
/**
 * Lock por pessoa (Q1): sync e remoção da MESMA pessoa não rodam juntos — senão o update de um sync
 * em voo chegava ao terminal depois da remoção e o rosto revogado voltava. Prazo de quem segura o
 * lock: o pior caso de um sync é um enqueue de 25 s por terminal mudo e, se a autorização cair no
 * meio, mais uma remoção (15 s) por terminal; 10 min cobrem 15 terminais mudos. Passou disso, o lock
 * é solto e o sync segue sem exclusividade (a releitura antes de cada enqueue continua valendo).
 */
const LOCK_PESSOA_DURACAO_MS = 10 * 60 * 1000;
/**
 * Quanto o segundo sync/remoção da mesma pessoa espera o primeiro terminar, tentando de novo com
 * pausa (sem segurar conexão do pool esperando). Não conseguiu: o sync vira 'pending' e a remoção
 * devolve false (quem chamou grava pendente) — o tickSyncRetry refaz. Nunca espera indefinidamente.
 */
const LOCK_PESSOA_ESPERA_MS = 30 * 1000;
/**
 * Teto de locks de pessoa simultâneos no processo. Cada lock segura UMA conexão do pool (a transação
 * interativa do GET_LOCK) pelo sync inteiro, e o sync ainda precisa de outras para as próprias
 * queries: sem teto, um tick que dispara dezenas de syncs em paralelo esgotava o pool
 * (connection_limit=25) e travava a API. Quem não acha vaga espera dentro do mesmo orçamento de
 * LOCK_PESSOA_ESPERA_MS e, sem vaga, desiste como quem não pegou o lock (sync 'pending', remoção false).
 * Lido na carga: FACIAL_LOCKS_PESSOA_MAX (inteiro > 0), padrão 6.
 */
const LOCKS_PESSOA_MAX = (() => {
  const n = Number(process.env.FACIAL_LOCKS_PESSOA_MAX);
  return Number.isInteger(n) && n > 0 ? n : 6;
})();
/** Locks de pessoa (vagas do teto acima) em uso neste processo. */
let locksPessoaEmUso = 0;

/** Resultado de um sync de pessoa (morador, visitante, Pessoa, prestador de serviço) com os terminais. */
/**
 * Locks de pessoa (`facial:pessoa:*`) que o fluxo assíncrono atual já segura: o sync chama a própria
 * remoção (unsyncX) dentro do lock, e pedir o mesmo GET_LOCK por outra conexão travaria.
 */
const locksDaPessoaNoFluxo = new AsyncLocalStorage<ReadonlySet<string>>();
/** Syncs refeitos porque a autorização caiu no meio (evita refazer em laço). */
const refazendoAposRevogacao = new Set<string>();

/**
 * PIN (6 dígitos) e número do QR do facial (12 dígitos) nunca vão para log nem para o erro gravado:
 * a mensagem do aparelho/agente pode ecoar o ID do usuário (que é o PIN).
 */
function mascararCredencial(texto: unknown): string {
  return String(texto ?? '').replace(/\b[1-9]\d{11}\b|\b[1-9]\d{5}\b/g, '******');
}

type ResultadoSyncPessoa = {
  ok?: boolean;
  skipped?: boolean;
  removed?: boolean;
  reason?: string;
  status?: string;
  syncState?: string;
  face_id?: string | null;
  error?: string | null;
};

/**
 * Terminal de área social com reserva obrigatória (syncReservaArea): o sync de
 * um apartamento numa área roda sob o lock `area:<idArea>:apto:<idApto>` — sem
 * ele, aprovar e logo recusar disparavam dois syncs juntos e o remove (que não
 * baixa foto) chegava antes do enroll, deixando o rosto com a janela recusada
 * (Q3). Espera o sync anterior terminar; o prazo cobre foto + um comando por
 * morador em cada terminal.
 */
const ESPERA_LOCK_AREA_APTO_S = 60;
const DURACAO_LOCK_AREA_APTO_MS = 5 * 60 * 1000;
/**
 * Marca de "terminal da área ficou diferente do banco" por (área, apto): algum
 * remove/enroll falhou (agente offline, terminal fora) ou o lock não veio. O
 * tickReservasAreas refaz o sync de cada marca até sair limpo — inclusive de
 * reserva cancelada pelo síndico, cuja linha já foi apagada (por isso a marca é
 * do apto, não da reserva). Validade longa: reserva cancelada para daqui a
 * semanas também precisa sair do aparelho.
 */
/**
 * Teto de syncs de área com lock aberto ao mesmo tempo neste processo: cada
 * um segura uma conexão do pool (a transação do GET_LOCK) pelo sync inteiro.
 * Sem teto, uma manutenção de duas semanas (dezenas de reservas atingidas, um
 * sync por reserva) esgotava o pool (connection_limit=25) e derrubava as rotas
 * HTTP. Quem não acha vaga espera dentro do mesmo prazo do GET_LOCK; sem vaga,
 * cai no caminho de falha (marca de pendente para o tick refazer).
 */
const LOCKS_AREA_MAX = Math.max(1, Number(process.env.FACIAL_LOCKS_AREA_MAX) || 4);
let locksAreaAbertos = 0;
const filaLocksArea: Array<(ok: boolean) => void> = [];

/** Pega uma vaga do teto (true) ou desiste depois de `esperaMs` (false). */
function pegarVagaLockArea(esperaMs: number): Promise<boolean> {
  // Teste e incremento sem await no meio: duas chamadas não pegam a mesma vaga.
  if (locksAreaAbertos < LOCKS_AREA_MAX) {
    locksAreaAbertos++;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const naFila = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => {
      const i = filaLocksArea.indexOf(naFila);
      if (i >= 0) filaLocksArea.splice(i, 1);
      resolve(false);
    }, esperaMs);
    (timer as any).unref?.();
    filaLocksArea.push(naFila);
  });
}

/** Devolve a vaga; se há alguém na fila, a vaga passa direto para ele. */
function soltarVagaLockArea(): void {
  const proximo = filaLocksArea.shift();
  if (proximo) proximo(true); // a vaga muda de dono sem baixar o contador
  else locksAreaAbertos--;
}

/** Só para testes: quantos syncs de área estão com vaga agora. */
export function locksAreaEmUso(): number {
  return locksAreaAbertos;
}

const PREFIXO_AREA_PENDENTE = 'facial:area-pendente:';
const AREA_PENDENTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Resultado do sync de um (área, apto) no terminal da área — ver syncReservaAreaApto. */
type ResultadoSyncAreaApto = {
  ok: true;
  devices: number;
  moradores: number;
  reservaNoTerminal: number | null;
  falhas: number;
};
/** Mensagem de negação no terminal de área com reserva obrigatória (F6). */
const MSG_SEM_RESERVA_AREA = 'Sem reserva para esta área agora';

/** "YYYY-MM-DD HH:MM:SS" no relógio de Brasília — o formato de `janelaReserva`. */
function relogioBrasilia(d: Date = new Date()): string {
  return d
    .toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo', hour12: false })
    .replace(',', '');
}

/**
 * Ciclo de negócio do tickDiasSemanaSync (porta: hora 0 de Brasília, mesma do
 * tick): uma passada por dia no cluster, chave = data de Brasília. Com período
 * por tempo, um tick às 23:xx (porta fechada) marcaria o período e o das 0:xx
 * seria pulado.
 */
function cicloViradaDoDia(): string | null {
  if (horaBrasilia() !== 0) return null;
  return hojeBrasilia().toISOString().slice(0, 10);
}

function pessoasMigrationEnabled(prisma?: any): boolean {
  if (process.env['PESSOAS_MIGRATION_ENABLED'] !== 'true') return false;
  if (prisma && prisma.visitas === undefined && prisma.pessoas === undefined) return false;
  return true;
}

/**
 * Capacidades por fabricante — vêm do registro único (fabricantes.ts), em vez
 * de espalhar `fabricante === 'intelbras'` pelo módulo. Ao adicionar uma marca
 * nova, inclua-a LÁ e implemente o comando correspondente nos DOIS clientes
 * (facial-device-client.service.ts e agent/).
 */

/** Marcas que sabem listar/remover pessoas gravadas no aparelho (varredura de fantasmas). */
export const FABRICANTES_COM_LISTAGEM: readonly string[] = valoresGravadosCom('listagem');

/** Marcas cuja câmera devolve um quadro JPEG para usar como foto de cadastro. */
export const FABRICANTES_COM_CAMERA: readonly string[] = valoresGravadosCom('camera');

/**
 * A Intelbras é OEM da Dahua: mesmo firmware, mesmo protocolo (RPC2 + cgi).
 * Só a varredura de fantasmas reconhecia `dahua`; todo o resto comparava com
 * `'intelbras'`, então um device gravado como `dahua` caía no caminho HTTP
 * genérico `/persons` e o cadastro nunca chegava ao aparelho. Normalizar na
 * borda mantém UM caminho de código para as duas grafias.
 *
 * Delega ao registro (que também aceita caixa, espaços e aliases de grafia);
 * marca que o registro não conhece volta como veio.
 */
export function normalizarFabricante(fabricante: string): string {
  return normalizarFabricanteDoRegistro(fabricante) ?? fabricante;
}

/**
 * Forma em que o fabricante é GRAVADO no cadastro do dispositivo: a que os
 * drivers esperam, quando o registro reconhece a marca ("Intelbras",
 * " HIKVISION ", "Control iD" → chave canônica). Um valor que o banco já
 * guarda como distinto (`dahua`, opção própria na tela) NÃO é trocado pela
 * chave canônica — só perde caixa/espaços. Marca fora do registro é aceita
 * como veio, sem os espaços das pontas.
 */
function fabricanteParaGravar(bruto: string): string {
  const limpo = bruto.trim();
  const chave = normalizarFabricanteDoRegistro(limpo);
  if (chave === null) return limpo;
  const minusculo = limpo.toLowerCase();
  const gravados: readonly string[] = FABRICANTES_SUPORTADOS[chave].valoresGravados;
  return gravados.includes(minusculo) ? minusculo : chave;
}

/** Texto pronto para o operador, por motivo do diagnóstico do "Testar conexão". */
const MENSAGEM_DIAGNOSTICO_OK = 'Aparelho respondeu normalmente.';
const MENSAGENS_DIAGNOSTICO: Record<MotivoDiagnostico, string> = {
  agente_offline:
    'O Agente Local deste condomínio não está conectado. Verifique se o computador da portaria está ligado e com internet.',
  credencial_invalida:
    'O aparelho respondeu, mas recusou o usuário ou a senha. Confira as credenciais cadastradas.',
  sem_resposta:
    'O aparelho não respondeu nesse endereço. Confira o IP, o cabo de rede e se ele está ligado.',
  recusado:
    'Há um equipamento nesse IP, mas a porta informada está fechada. Confira a porta.',
  protocolo_inesperado:
    'O equipamento respondeu de um jeito inesperado para esta marca. Confira se o fabricante selecionado está correto.',
  marca_sem_http:
    'Esta marca não é controlada pela rede por aqui; o teste de conexão não se aplica.',
};

/**
 * Chamado automático de aparelho offline aberto ou fechado pela regra de sempre (R7 da Entrega 4). Quem escuta (o
 * diagnóstico) é registrado por {@link FacialService.aoChamadoAutomatico}; o FacialService não importa o diagnóstico.
 */
export type EventoChamadoAutomatico =
  | { evento: 'aberto'; idOcorrencia: number; categoria: string; device: { id: number; nome: string; tipo?: string | null; id_condominio: number } }
  | { evento: 'resolvido'; idsOcorrencia: number[]; categoria: string; device: { id: number; nome: string; tipo?: string | null; id_condominio: number } };

/**
 * Entrega C (17/12): a pessoa pode ter mudado (foto, consentimento, visita, exclusão). Quem escuta (a coleção de
 * rostos do diagnóstico) relê a verdade no banco; registrado por {@link FacialService.aoMudarPessoa}.
 */
export interface EventoPessoaFacial {
  tipo: 'morador' | 'pessoa' | 'prestador' | 'visitante';
  id: number;
  excluido?: boolean;
}

/** Descrição do chamado automático de aparelho offline (é por ela que o chamado é achado). */
export function descricaoChamadoOffline(device: { nome: string; tipo?: string | null }): string {
  return `O dispositivo "${device.nome}" (${device.tipo || 'facial'}) está offline há mais de 10 minutos.`;
}

/**
 * Leitores que ficam de UM lado do portão e só informam a credencial lida
 * (tag, QR, placa) — nunca a direção. Diferente do terminal facial único
 * bidirecional, para eles:
 *   - `sentido: 'auto'` sem direção no payload é ENTRADA para morador e
 *     funcionário (não alterna pelo último acesso — alternar fazia a cancela
 *     abrir uma vez sim, outra não); visitante/prestador seguem o estado real
 *     da visita (dentro → saída, fora → entrada);
 *   - o anti-passback por histórico não se aplica (antena só na entrada com
 *     saída livre negaria a segunda entrada para sempre), salvo
 *     ANTI_PASSBACK_MODE=hard.
 */
export const TIPOS_LEITOR_SEM_DIRECAO = ['tag_reader', 'qrcode_reader', 'lpr'] as const;

export function ehLeitorSemDirecao(tipo: string | null | undefined): boolean {
  return (TIPOS_LEITOR_SEM_DIRECAO as readonly string[]).includes(tipo ?? '');
}

/**
 * Anti-passback em modo "hard"? Mesma variável e mesmo padrão lidos pelo
 * AccessStateService (`ANTI_PASSBACK_MODE`, ausente = 'soft').
 */
function antiPassbackHard(): boolean {
  return (process.env.ANTI_PASSBACK_MODE ?? 'soft') === 'hard';
}

/** Tipos de dispositivo que o módulo conhece (os mesmos da tela de terminais). */
export const TIPOS_DISPOSITIVO = [
  'facial',
  'botoeira',
  'catraca',
  'tag_reader',
  'qrcode_reader',
  'lpr',
  // Módulo Guarita (Nice/Linear): fala com o Prestare só pelo driver
  // `linear-guarita` do agente e pelas rotas de apps/api/src/app/guarita.
  // Nunca recebe rosto (sync é só tipo 'facial'), nunca entra em
  // processAgentEvent/processWebhook e não é acionável pelo triggerDevice.
  'guarita',
] as const;

/** Módulo Guarita: tipo de dispositivo. A palavra de autorização mora em api_password (cifrada). */
export const TIPO_GUARITA = 'guarita';
/** Porta TCP principal do Guarita. */
const PORTA_PADRAO_GUARITA = 9000;
/** Palavra de autorização TCP do Guarita: até 15 caracteres ASCII imprimíveis. */
const PALAVRA_GUARITA_MAX = 15;

/**
 * Palavra de autorização do Guarita: vazia (sem autorização) ou até 15
 * caracteres ASCII de 0x20 a 0x7D. O valor nunca entra na mensagem de erro.
 */
function validarPalavraGuarita(palavra: unknown): string | null {
  if (palavra === null || palavra === undefined || palavra === '') return null;
  if (typeof palavra !== 'string' || palavra.length > PALAVRA_GUARITA_MAX || !/^[\x20-\x7D]+$/.test(palavra)) {
    throw new BadRequestException(
      `A palavra de autorização do Guarita deve ter até ${PALAVRA_GUARITA_MAX} caracteres, sem acento.`,
    );
  }
  return palavra;
}

/** Esta versão da integração trabalha com UM Módulo Guarita por condomínio. */
const MSG_UM_GUARITA = 'Esta versão aceita um Módulo Guarita por condomínio.';

/** Ruling 14: quantos 'nao_gravado' seguidos no mesmo aparelho até marcá-lo "não lê QR". */
const QR_NAO_GRAVADO_LIMITE = 3;

/** Intervalo mínimo entre avisos de "payload sem credencial" do mesmo dispositivo. */
const AVISO_SEM_CREDENCIAL_MS = 10 * 60 * 1000;

/**
 * Varredura 30/11 (item 3): o rosto do visitante reconhecido no facial até 2 min depois da
 * entrada já registrada na visita aberta (pelo interfone, PIN, console ou o próprio facial) é a
 * MESMA passagem — quem abriu o portão pelo interfone passa pelo facial logo em seguida. Sem esta
 * janela, o terminal único `auto` registrava uma "saída" segundos depois da entrada (e o terminal
 * de entrada, outra entrada).
 */
export const JANELA_MESMA_PASSAGEM_MS = 120 * 1000;

/** Visita aberta do visitante/prestador lida no webhook (ver `estadoDoVisitante`). */
interface EstadoVisitante {
  idPessoa: number;
  /** Id da Visita aberta (Visitantes no legado): é o que a passagem do facial grava. */
  idRegistro: number | null;
  dentro: boolean;
  entrada: Date | null;
}

/** Valores de `Facial_Devices.sentido`. */
export const SENTIDOS_DISPOSITIVO = ['auto', 'entrada', 'saida'] as const;

/** Limites das colunas de Facial_Devices (prisma/schema.prisma). */
const DEVICE_NOME_MAX = 100;
const DEVICE_FABRICANTE_MAX = 50;

/** Intervalo mínimo entre avisos de "agente autenticou com token de dispositivo", por token. */
const AVISO_TOKEN_DISPOSITIVO_MS = 60 * 60 * 1000;

/** Quem é o agente que autenticou — ver `FacialService.resolveAgente`. */
/** Rotação do agent_token: a cada 30 dias; o anterior vale por 24 h. */
export const INTERVALO_ROTACAO_TOKEN_MS = 30 * 24 * 60 * 60 * 1000;
export const CARENCIA_TOKEN_ANTERIOR_MS = 24 * 60 * 60 * 1000;

export interface AgenteResolvido {
  idCondominio: number;
  /** A4: condomínio desativado — o agente só recebe comandos de remoção. */
  condominioInativo?: boolean;
  /**
   * true quando o token apresentado NÃO é o agent_token do condomínio e sim o
   * webhook_token de um dispositivo (compatibilidade com agente antigo).
   */
  viaTokenDispositivo?: boolean;
  /** Rotação (11/12): autenticou com o agent_token ANTERIOR, ainda dentro das 24 h de carência. */
  tokenAnterior?: boolean;
  /** Dispositivo dono do token, quando `viaTokenDispositivo`. */
  idDispositivo?: number;
  /**
   * true quando `viaTokenDispositivo` e o condomínio não tem agent_token configurado (nulo/vazio):
   * instalação em que o agente foi configurado com a URL do webhook de um dispositivo.
   */
  condominioSemAgentToken?: boolean;
}

export interface CreateDeviceDto {
  id_condominio: number;
  nome: string;
  tipo?: string;
  /** auto | entrada | saida — como interpretar a direção dos acessos. */
  sentido?: string;
  /** Confiança mínima (%) do reconhecimento facial; 0 = desligado. */
  confianca_minima?: number;
  fabricante: string;
  modelo?: string;
  ip: string;
  porta?: number;
  api_user?: string;
  api_password?: string;
  /**
   * Área de lazer que este terminal monitora (opcional). Preenchido = os acessos
   * deste device contam para a ocupação daquela área. null/omitido = terminal comum.
   */
  id_area_social?: number | null;
  /**
   * Liga o CONTROLE DE ACESSO POR RESERVA na área vinculada (só entra quem
   * reservou). Aplicado à Areas_Sociais.controle_acesso_facial da área do
   * id_area_social. Separado da ocupação. NUNCA usar na entrada principal.
   */
  controle_acesso_facial?: number | boolean;
  /** MAC/série vindos da descoberta na rede (etapa 3) — identidade para corrigir IP. */
  mac?: string | null;
  numero_serie?: string | null;
}

export interface UpdateDeviceDto extends Partial<CreateDeviceDto> {
  /**
   * 0/false = tira o terminal de operação sem apagar o histórico (o agente para
   * de falar com ele). É a saída para terminal com acessos registrados, que
   * removeDevice recusa excluir.
   */
  ativo?: number | boolean;
}

export interface WebhookEventDto {
  device_id?: string;
  event?: string;
  person_id?: string;
  external_id?: string;
  timestamp?: string;
  confidence?: number;
  direction?: string;
  card_uid?: string;
  qrcode?: string;
  /**
   * Placa lida por câmera LPR. Câmeras que fazem push HTTP mandam aqui; as que
   * só expõem log de eventos são lidas pelo Agente Local, que preenche este
   * campo. Terminal com tipo 'lpr' também aceita a placa em external_id, que é
   * o campo genérico usado pelos demais leitores.
   */
  placa?: string;
  /** Aparência do veículo dita pela câmera LPR. Só para a tela do porteiro; nunca decide acesso. */
  veiculo_cor?: string;
  veiculo_marca?: string;
  veiculo_tipo?: string;
  /**
   * Evento REENVIADO pelo store-and-forward do agente (aconteceu enquanto a
   * internet estava fora). Processa normalmente (auditoria + estado de
   * entrada/saída com o timestamp original), mas NÃO aciona abertura
   * automática nem aplica debounce — a pessoa já passou fisicamente.
   */
  backlog?: boolean;
  /**
   * Como o terminal facial identificou (Agente Local, PIN/QR no facial): 'face' (rosto), 'senha'
   * (PIN digitado), 'cartao' ou 'qr' (QR do passe lido como cartão). Valor fora da lista é ignorado
   * (vale como rosto). Só muda a origem gravada: quem a pessoa é sai de `external_id`.
   */
  metodo?: MetodoEventoFacial | string;
}

export type MetodoEventoFacial = 'face' | 'senha' | 'cartao' | 'qr';
const METODOS_EVENTO_FACIAL: readonly MetodoEventoFacial[] = ['face', 'senha', 'cartao', 'qr'];

/** `metodo` do evento do facial; ausente ou desconhecido = rosto ('face'). */
export function metodoDoEventoFacial(m: unknown): MetodoEventoFacial {
  return typeof m === 'string' && (METODOS_EVENTO_FACIAL as readonly string[]).includes(m)
    ? (m as MetodoEventoFacial)
    : 'face';
}

/** Origem gravada do evento do facial resolvido pela credencial: senha → PIN; cartão/QR → QR; rosto → facial. */
function origemDoMetodoFacial(m: MetodoEventoFacial): OrigemEvento {
  if (m === 'senha') return 'pin_facial';
  if (m === 'cartao' || m === 'qr') return 'qr_facial';
  return 'facial';
}

/**
 * Evento do facial que resolveu por `Facial_Credenciais` (ID no aparelho = PIN): o que `runWebhook`
 * precisa para reagir à recusa da nuvem depois que o aparelho já abriu.
 */
interface CredencialFacialDoEvento {
  idNoAparelho: string;
  idPessoa: number;
  idVisita: number;
  metodo: MetodoEventoFacial;
  /** O aparelho informou sucesso (abriu); negação do próprio aparelho não abriu nada. */
  aparelhoAbriu: boolean;
}

// O enrollment liga AUTOMATICAMENTE quando há terminal facial cadastrado — a
// própria existência de devices (checada em cada sync) controla o fluxo, então
// não precisa de flag manual para "começar a funcionar". FACIAL_INTEGRATION_ENABLED
// vira um kill-switch explícito: só desliga tudo quando setado para "false".
const FACIAL_DISABLED = process.env.FACIAL_INTEGRATION_ENABLED === 'false';

/** Quem teve a foto nova salva (Entrega A, 17/12): o tipo decide a base da avaliação e o sync. */
export type TipoFotoFacial = 'morador' | 'visitante' | 'pessoa' | 'prestador';
/**
 * Teto da espera pela avaliação da foto nova antes do sync (decisão do controlador, 17/12: 3 s, não 8 s — o
 * visitante liberado no portão não pode esperar). Estourado, este sync manda o rosto sem recorte, mas a avaliação
 * continua em segundo plano e grava `recortar` no cache. Morador `synced` não é reenviado por retry, virada do dia
 * nem reconcile: a foto fica sem recorte até a próxima troca de foto ou o Resolver da Saúde.
 */
export const ESPERA_AVALIACAO_SYNC_MS = 3000;

/**
 * Ticks que disparam muita gente (virada do dia, expiração, pré-enrolamento):
 * quantos syncs correm AO MESMO TEMPO por condomínio. O agente executa um
 * comando por vez em cada aparelho e descarta o que espera mais que o prazo
 * (~20 s): disparar 40 pessoas de uma vez deixava a maior parte expirar na
 * fila (cadastro não entrava, remoção de prestador fora do dia não saía e a
 * pessoa seguia abrindo até o retry de 30 min). Com 3, cada aparelho tem no
 * máximo 3 comandos do tick na fila.
 */
const SYNCS_DE_TICK_POR_CONDOMINIO = 3;
/**
 * Teto GLOBAL (todos os condomínios somados) dos syncs que os ticks e as cargas em massa
 * (syncAllForCondominio) correm ao mesmo tempo: LOCKS_PESSOA_MAX - 2. Cada um segura uma vaga do teto
 * de locks de pessoa e, com terminal mudo, a segura por minutos; sem este teto os ticks (3 por
 * condomínio) e as cargas (uma por condomínio, em paralelo) ocupavam todas as vagas e todo sync
 * interativo (cadastro de visitante na portaria, foto nova) esperava 30 s e virava 'pending'. As 2
 * vagas que sobram ficam reservadas ao interativo.
 */
const SYNCS_DE_TICK_GLOBAL = Math.max(1, LOCKS_PESSOA_MAX - 2);
/** Quanto um sync do tick pode esperar a vez (o lock do tick dura até 60 min). */
const ESPERA_MAXIMA_SYNC_DE_TICK_MS = 30 * 60 * 1000;

// URL pública (GitHub Release) do executável do Agente Local. Fica como padrão
// para os botões/instalador funcionarem sem depender de env; pode ser
// sobrescrita por AGENT_DOWNLOAD_URL (ex.: ao publicar uma nova versão).
const AGENT_DOWNLOAD_URL =
  process.env.AGENT_DOWNLOAD_URL ||
  'https://github.com/Viniciusvile/Click-Prestare/releases/latest/download/click-agent.exe';

/**
 * Linhas "echo" que escrevem o laco de reinicio (run-agent-service.cmd) de
 * dentro de um bloco "( ... ) > arquivo" de .bat. SAO AS MESMAS LINHAS de
 * agent/install-windows.bat, e o que elas geram e exatamente
 * agent/run-agent-service.cmd (agent-installer-bat.spec.ts confere os tres).
 * Escape: `%` vira `%%`; fora de aspas, `( ) < > & |` levam `^`; linha em
 * branco e `echo:`. Comentarios em ASCII de proposito: acento/travessao
 * dentro de um "echo" num bloco "(...)" corrompe o parsing do cmd.exe.
 *
 * O que o .cmd faz: recupera uma troca de exe que parou no meio, rotaciona
 * agent-service.log (>5 MB) enquanto ninguem segura o arquivo, confia na
 * CA do Windows, roda o exe e - com uma auto-atualizacao pendente
 * (atualizacao.json) - conta as saidas com erro da versao nova; na 3a,
 * volta o click-agent.old.exe (a versao nova caia antes de o proprio
 * agente conseguir reverter). Espera com "ping" (timeout falha sem console).
 */
export const LINHAS_ECHO_LACO_SERVICO: readonly string[] = [
  'echo @echo off',
  'echo cd /d "%%~dp0"',
  'echo:',
  'echo :loop',
  'echo REM Recuperacao: se a atualizacao trocou o exe e o processo morreu no meio',
  'echo REM dos dois renames, so sobra o click-agent.old.exe no disco.',
  'echo if not exist "%%~dp0click-agent.exe" if exist "%%~dp0click-agent.old.exe" ^(',
  'echo   ren "%%~dp0click-agent.old.exe" "click-agent.exe"',
  'echo ^)',
  'echo:',
  'echo REM Sem atualizacao pendente, zera o contador de falhas da versao nova.',
  'echo if not exist "%%~dp0atualizacao.json" if exist "%%~dp0atualizacao-falhas.txt" del "%%~dp0atualizacao-falhas.txt"',
  'echo:',
  'echo REM Rotacao do log: tem que ser AQUI, nao dentro do agente. O ">>" abaixo',
  'echo REM abre o arquivo antes do processo existir e o handle fica em uso',
  'echo REM durante toda a execucao - o proprio agente tentando renomear seu',
  'echo REM stdout herdado falha com EBUSY. Aqui, entre uma execucao e a proxima,',
  'echo REM nenhum processo segura o arquivo.',
  'echo for %%%%A in ^("%%~dp0agent-service.log"^) do if %%%%~zA GTR 5242880 move /y "%%~dp0agent-service.log" "%%~dp0agent-service.1.log" ^>nul',
  'echo:',
  'echo REM Confia no repositorio de certificados do Windows - redes de condominio',
  'echo REM as vezes tem antivirus que inspeciona HTTPS.',
  'echo set "NODE_USE_SYSTEM_CA=1"',
  'echo "%%~dp0click-agent.exe" ^>^> "%%~dp0agent-service.log" 2^>^&1',
  'echo set "SAIDA=%%errorlevel%%"',
  'echo:',
  'echo REM Versao nova que cai ANTES de subir nao chega ao rollback do proprio',
  'echo REM agente. Com atualizacao.json presente, cada saida com erro conta em',
  'echo REM atualizacao-falhas.txt; na 3a, volta o click-agent.old.exe. O',
  'echo REM atualizacao.json fica: o exe antigo, ao subir, marca a versao nova',
  'echo REM como recusada e nao a baixa de novo.',
  'echo if "%%SAIDA%%"=="0" goto espera',
  'echo if not exist "%%~dp0atualizacao.json" goto espera',
  'echo set "FALHAS=0"',
  'echo if exist "%%~dp0atualizacao-falhas.txt" set /p FALHAS=^<"%%~dp0atualizacao-falhas.txt"',
  'echo set /a FALHAS+=1',
  'echo ^>"%%~dp0atualizacao-falhas.txt" echo %%FALHAS%%',
  'echo if %%FALHAS%% LSS 3 goto espera',
  'echo if not exist "%%~dp0click-agent.old.exe" goto espera',
  'echo ^>^>"%%~dp0agent-service.log" echo [servico] versao nova falhou %%FALHAS%%x ao iniciar - voltando para o click-agent.old.exe',
  'echo move /y "%%~dp0click-agent.exe" "%%~dp0click-agent.bad.exe" ^>nul',
  'echo move /y "%%~dp0click-agent.old.exe" "%%~dp0click-agent.exe" ^>nul',
  'echo del "%%~dp0atualizacao-falhas.txt"',
  'echo:',
  'echo :espera',
  'echo REM "timeout" falha na hora sem console de verdade ^(tarefa SYSTEM, sem',
  'echo REM sessao interativa^) e viraria busy-loop; "ping" nao depende de console.',
  'echo ping -n 6 127.0.0.1 ^>nul',
  'echo goto loop',
];

/** Ajusta a tarefa: o padrao do schtasks mata a tarefa com 72h e nao a
 *  roda (ou a para) na bateria - o laco do agente e infinito. */
export const COMANDO_AJUSTE_TAREFA =
  'powershell -NoProfile -Command "Set-ScheduledTask -TaskName ClickPortariaAgent -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1))"';

/**
 * Tranca a pasta do agente: a tarefa roda como SYSTEM, entao so SYSTEM
 * (S-1-5-18) e Administradores (S-1-5-32-544) podem escrever ou ler ali - sem
 * isto um usuario comum trocava o click-agent.exe/run-agent-service.cmd e
 * ganhava SYSTEM, ou lia o AGENT_TOKEN do .env. Dono vira Administradores e os
 * arquivos existentes voltam a herdar a ACL da pasta. Usa %DIR% (com a barra
 * final). As MESMAS linhas estao em agent/install-windows.bat (um teste confere).
 */
export const LINHAS_TRANCAR_PASTA_AGENTE: readonly string[] = [
  'icacls "%DIR%." /setowner *S-1-5-32-544 /T /C /Q >nul',
  'icacls "%DIR%." /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F /Q',
  'if errorlevel 1 (',
  '  echo [ERRO] Nao consegui proteger a pasta do agente. Rode este arquivo como Administrador.',
  '  pause',
  '  exit /b 1',
  ')',
  'icacls "%DIR%*" /reset /T /C /Q >nul 2>nul',
];

/**
 * instalar-agente-<condominio>.bat do portal: 1 clique instala OU ATUALIZA.
 * Para a tarefa e o processo ANTES de mexer em qualquer arquivo (o cmd.exe
 * le o .cmd em execucao pelo deslocamento - reescreve-lo com o laco rodando
 * embaralha os comandos; e o .exe em uso nao pode ser sobrescrito), baixa
 * SEMPRE o exe do portal para click-agent.new.exe e so entao o move por
 * cima do click-agent.exe (download que falha mantem o exe atual), grava a
 * configuracao, o laco de reinicio, registra a tarefa e a inicia.
 */
export function montarInstaladorBat(apiBase: string, token: string, downloadUrl: string): string {
  const baixaExe = downloadUrl
    ? [
        'echo Baixando o agente...',
        'if exist "%NOVO%" del "%NOVO%"',
        `powershell -NoProfile -Command "$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '${downloadUrl}' -OutFile '%NOVO%'"`,
        'if errorlevel 1 (',
        '  if exist "%NOVO%" del "%NOVO%"',
        '  echo [AVISO] Nao consegui baixar o agente - mantendo o que ja esta nesta pasta.',
        ')',
        'if exist "%NOVO%" move /y "%NOVO%" "%EXE%" >nul',
      ]
    : [];
  const linhas = [
    '@echo off',
    'setlocal',
    // Pasta fixa e protegida - nao a pasta de onde o .bat rodou (Downloads),
    // que qualquer usuario escreve: a tarefa roda como SYSTEM.
    'set "DIR=%ProgramFiles%\\ClickAgente\\"',
    'set "EXE=%DIR%click-agent.exe"',
    'set "NOVO=%DIR%click-agent.new.exe"',
    'set "ENVFILE=%DIR%.env"',
    'set "CMDFILE=%DIR%run-agent-service.cmd"',
    '',
    'REM 1) Para o agente antigo (tarefa + processo) antes de trocar qualquer arquivo',
    'schtasks /End /TN "ClickPortariaAgent" >nul 2>&1',
    'taskkill /F /IM click-agent.exe >nul 2>&1',
    'ping -n 3 127.0.0.1 >nul',
    'REM Instalacao manual substitui qualquer auto-atualizacao pendente',
    'if exist "%DIR%atualizacao.json" del "%DIR%atualizacao.json"',
    'if exist "%DIR%atualizacao-falhas.txt" del "%DIR%atualizacao-falhas.txt"',
    '',
    'REM 2) Pasta protegida do agente: so SYSTEM e Administradores (a tarefa roda como SYSTEM)',
    'if not exist "%DIR%" mkdir "%DIR%"',
    ...LINHAS_TRANCAR_PASTA_AGENTE,
    'if not exist "%EXE%" if exist "%~dp0click-agent.exe" copy /y "%~dp0click-agent.exe" "%EXE%" >nul',
    '',
    'REM 3) Baixa a versao atual do agente (instala ou atualiza)',
    ...baixaExe,
    'if not exist "%EXE%" (',
    '  echo [ERRO] click-agent.exe nao encontrado nesta pasta. Baixe-o pelo portal e rode de novo.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'REM 4) Escreve a configuracao do condominio',
    '(',
    `echo API_URL=${apiBase}`,
    `echo AGENT_TOKEN=${token}`,
    ') > "%ENVFILE%"',
    '',
    'REM 5) Escreve o laco de reinicio (run-agent-service.cmd)',
    '(',
    ...LINHAS_ECHO_LACO_SERVICO,
    ') > "%CMDFILE%"',
    '',
    'REM 6) Inicia com o Windows, sem limite de 72h nem parada na bateria',
    'schtasks /Create /TN "ClickPortariaAgent" /TR "\\"%CMDFILE%\\"" /SC ONSTART /RU SYSTEM /RL HIGHEST /F',
    'if errorlevel 1 (',
    '  echo [ERRO] Falha ao registrar a tarefa. Rode este arquivo como Administrador.',
    '  pause',
    '  exit /b 1',
    ')',
    `${COMANDO_AJUSTE_TAREFA} >nul`,
    'if errorlevel 1 echo [AVISO] Nao consegui ajustar as opcoes da tarefa - ela pode parar sozinha apos 72h.',
    'schtasks /Run /TN "ClickPortariaAgent"',
    'echo.',
    'echo Pronto! Agente instalado em %DIR% e rodando. Confira "Agente conectado" no portal.',
    'pause',
  ];
  return linhas.join('\r\n') + '\r\n';
}

/**
 * Filtro da credencial de visitante/prestador (PIN ou tag). A tag vem como
 * lista de variantes do código lido — ver `gruposCodigoTag`.
 */
type CredencialVisitaWhere = {
  id_condominio: number;
  /**
   * Visita exata (credencial dinâmica de visita): com ele o PIN só confirma
   * que a visita segue valendo, e nenhuma outra visita de mesmo PIN entra.
   */
  id?: number;
  codigo_acesso?: string;
  tag_rfid?: string | { in: string[] };
  /** Só visita NÃO encerrada — ver `VISITA_NAO_ENCERRADA`. */
  OR?: Array<{ data_saida: null } | { liberado: number }>;
};


@Injectable()
export class FacialService {
  private readonly logger = new Logger(FacialService.name);
  /** Quem quer saber do chamado automático de aparelho offline (aberto ou fechado). */
  private readonly ouvintesChamado: Array<(e: EventoChamadoAutomatico) => void | Promise<void>> = [];
  /** Quem quer saber que a pessoa pode ter mudado (Entrega C: coleção de rostos). */
  private readonly ouvintesPessoa: Array<(e: EventoPessoaFacial) => void | Promise<void>> = [];
  /** Condomínios cuja última passada do `tickSyncRetry` foi a carga de terminal pendente. */
  private readonly tickCargaPendenteFeita = new Set<number>();
  /** Espera pelo lock da pessoa (campo para os testes encurtarem). */
  private esperaLockPessoaMs = LOCK_PESSOA_ESPERA_MS;
  /** Último aviso de "payload sem credencial" por dispositivo (amostragem do log). */
  private readonly avisoSemCredencialEm = new Map<number, number>();
  /** Último `negado` de ruído de código dinâmico gravado por leitor (ms). Ver JANELA_RUIDO_QR_MS. */
  private readonly ruidoQrGravadoEm = new Map<number, number>();
  /**
   * Estado compartilhado entre as instâncias da API: marca de bulk sync em
   * andamento por condomínio (`facial:bulk:<id>`, evita rodar em paralelo nas
   * duas instâncias) e o resultado da última varredura de fantasmas.
   */
  private _estado?: EstadoCompartilhado;
  private get estado(): EstadoCompartilhado {
    return (this._estado ??= new EstadoCompartilhado(this.prisma));
  }
  /** Segurança 11/12 (A1/P7): trava do leitor após rajada de códigos desconhecidos. */
  private _travaLeitor?: TravaForcaBrutaLeitor;
  private get travaLeitor(): TravaForcaBrutaLeitor {
    return (this._travaLeitor ??= new TravaForcaBrutaLeitor(this.estado, () => ({ plantao: this.alertaPlantao, realtime: this.realtimeGw })));
  }

  /**
   * Tick agendado que roda UMA vez no cluster: a instância que pegar o lock
   * (GET_LOCK no MySQL) roda; a outra pula este ciclo. `periodo` é o período
   * em ms (uma vez por período no cluster — os timers das instâncias não são
   * alinhados; ver OpcoesLock.intervaloMinimoMs) ou, para job com porta de
   * calendário, as opções com `cicloDeNegocio`.
   */
  private noCluster(nome: string, tick: () => Promise<unknown>, periodo: number | OpcoesLock): () => void {
    return () =>
      void executarComLock(
        this.prisma,
        nome,
        async () => {
          // `false` = o tick não fez o trabalho (falhou ou porta interna fechada): executarComLock
          // não grava o período/ciclo e a próxima passada, em qualquer instância, tenta de novo (J15).
          // Qualquer outro retorno conta como feito.
          return (await tick()) === false ? false : undefined;
        },
        typeof periodo === 'number' ? { intervaloMinimoMs: periodo } : periodo,
      );
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: FacialDeviceClientService,
    private readonly notifications: NotificationsService,
    private readonly enrollSessions: EnrollSessionService,
    private readonly auditoria: AuditoriaService,
    private readonly accessState: AccessStateService,
    private readonly agent: AgentBridgeService,
    private readonly tenant: TenantAccessService,
    private readonly consentimentos: ConsentimentosService,
    private readonly consentimentosTerceiros: ConsentimentosTerceirosService,
    // Bucket privado: a foto que vai ao terminal é baixada por link assinado.
    private readonly storage?: StorageService,
    // Card ao vivo da portaria remota (opcional: specs instanciam com a lista curta).
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
    // QR dinâmico (opcional: specs antigos instanciam com a lista curta; sem
    // ele, código dinâmico é negado e a opção "QR no app" conta como desligada).
    @Optional() private readonly credenciais?: CredenciaisValidacaoService,
    // Segurança 11/12: aviso de leitor travado (força bruta de PIN) ao plantão e à portaria; decisão 4:
    // aviso do "leitor sem configuração".
    @Optional() private readonly alertaPlantao?: AlertaPlantaoService,
    @Optional() private readonly realtimeGw?: RealtimeGateway,
    // Entrega A (17/12): caixa do rosto do cache para recortar a cópia que vai ao terminal e avaliação da foto
    // nova ao salvar. Opcional e no fim: specs antigos instanciam por posição com a lista curta.
    @Optional() private readonly fotoQualidade?: FotoQualidadeService,
    // Painel de carros da câmera LPR (só informa).
    @Optional() private readonly placas?: PlacasService,
  ) {
    // Ruling 13: enroll/update com credencial confirmado depois do prazo — a linha vira nossa.
    this.agent?.aoResultadoAtrasado?.((r) => this.gravacaoAtrasada(r));
    // Re-sincroniza quem tem restrição de dia da semana ao virar o dia (0h BRT).
    // Delay de 5 min no boot para aguardar banco conectar após deploy.
    setTimeout(this.noCluster('facial:tickDiasSemanaSync', () => this.tickDiasSemanaSync(), { cicloDeNegocio: cicloViradaDoDia }), 5 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickDiasSemanaSync', () => this.tickDiasSemanaSync(), { cicloDeNegocio: cicloViradaDoDia }), 60 * 60 * 1000).unref?.();

    // Cron de expiração automática de visitantes e prestadores
    setTimeout(this.noCluster('facial:tickExpiracaoAutomatica', () => this.tickExpiracaoAutomatica(), 15 * 60 * 1000), 2 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickExpiracaoAutomatica', () => this.tickExpiracaoAutomatica(), 15 * 60 * 1000), 15 * 60 * 1000).unref?.();

    // Tick novo — pré-enrolamento 30 min antes da chegada (a cada 15 min, delay 3 min)
    setTimeout(this.noCluster('facial:tickPreEnrolamento', () => this.tickPreEnrolamento(), 15 * 60 * 1000), 3 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickPreEnrolamento', () => this.tickPreEnrolamento(), 15 * 60 * 1000), 15 * 60 * 1000).unref?.();

    // Tick novo — varredura de fantasmas (uma vez por dia às 3h BRT, delay 10 min)
    setTimeout(this.noCluster('facial:tickFantasmas', () => this.tickFantasmas(), 60 * 60 * 1000), 10 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickFantasmas', () => this.tickFantasmas(), 60 * 60 * 1000), 60 * 60 * 1000).unref?.();

    // Tick novo — retry automático de sync: quem ficou 'pending'/'error'
    // (upload ou REMOÇÃO que não chegou ao aparelho) é re-tentado sem
    // depender de clique manual no portal. Só roda com agente online.
    setTimeout(this.noCluster('facial:tickSyncRetry', () => this.tickSyncRetry(), 30 * 60 * 1000), 7 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickSyncRetry', () => this.tickSyncRetry(), 30 * 60 * 1000), 30 * 60 * 1000).unref?.();

    // Tick novo — áreas sociais: pré-enrola/reconcilia reservas aprovadas de
    // hoje no facial da área (delay 4 min, a cada 10 min).
    setTimeout(this.noCluster('facial:tickReservasAreas', () => this.tickReservasAreas(), 10 * 60 * 1000), 4 * 60 * 1000).unref?.();
    setInterval(this.noCluster('facial:tickReservasAreas', () => this.tickReservasAreas(), 10 * 60 * 1000), 10 * 60 * 1000).unref?.();
  }

  /**
   * Re-tenta sincronizações pendentes a cada 30 min, por condomínio que tem
   * agente ONLINE (sem agente o sync falharia de novo — não gasta ciclo).
   * Reusa o back-fill onlyPending, que já cobre upload de rostos novos,
   * remoções pendentes de revogados e a re-extensão diária de quem tem
   * restrição de dias da semana.
   */
  private async tickSyncRetry() {
    if (FACIAL_DISABLED || !this.prisma.isConnected) return;
    try {
      const devices = await this.prisma.facial_Devices.findMany({
        where: { ativo: 1, tipo: 'facial' },
        select: { id: true, id_condominio: true, ultima_sincr: true },
      });
      const porCondominio = new Map<number, number[]>();
      const cargaPendente = new Map<number, number[]>();
      for (const d of devices) {
        const ids = porCondominio.get(d.id_condominio) ?? [];
        ids.push(d.id);
        porCondominio.set(d.id_condominio, ids);
        // Terminal ONLINE que nunca recebeu a carga completa (ou cuja carga
        // falhou no meio): `ultima_sincr` nulo — ver agendarCargaDoTerminal.
        if (d.ultima_sincr === null && this.agent.isOnline(d.id)) {
          cargaPendente.set(d.id_condominio, [
            ...(cargaPendente.get(d.id_condominio) ?? []),
            d.id,
          ]);
        }
      }
      for (const [idCond, ids] of porCondominio) {
        if (!ids.some((id) => this.agent.isOnline(id))) continue;
        // Só cabe uma sincronização em massa por condomínio de cada vez: a
        // carga do terminal pendente e o back-fill se ALTERNAM a cada passada,
        // para um terminal que não responde não deixar o back-fill sem rodar.
        const pendentes = cargaPendente.get(idCond);
        if (pendentes?.length && !this.tickCargaPendenteFeita.has(idCond)) {
          this.tickCargaPendenteFeita.add(idCond);
          await this.syncAllForCondominio(idCond, { deviceIds: pendentes });
          continue;
        }
        this.tickCargaPendenteFeita.delete(idCond);
        await this.syncAllForCondominio(idCond, { onlyPending: true });
      }
    } catch (e: any) {
      this.logger.warn(`tickSyncRetry erro: ${e?.message ?? e}`);
    }
  }

  // ---------- Enrollment guiado (RFID/QR) ----------

  /**
   * Inicia sessão de captura. Operador apresenta o crachá no leitor; quando
   * uma tag não cadastrada chega no webhook desse device, o UID é desviado
   * para esta sessão em vez de processar como acesso. Portal faz polling.
   */
  async startEnrollCapture(idDevice: number) {
    const device = await this.getDevice(idDevice);
    if (device.tipo !== 'tag_reader' && device.tipo !== 'qrcode_reader') {
      throw new BadRequestException(
        'Captura guiada só funciona em leitores RFID ou QR',
      );
    }
    return await this.enrollSessions.start(idDevice);
  }

  async pollEnrollCapture(sessionId: string, user?: JwtPayload) {
    const session = await this.enrollSessions.get(sessionId);
    await this.assertSessionSameTenant(session.idDevice, user);
    return session;
  }

  async cancelEnrollCapture(sessionId: string, user?: JwtPayload) {
    const session = await this.enrollSessions.get(sessionId);
    await this.assertSessionSameTenant(session.idDevice, user);
    await this.enrollSessions.cancel(sessionId);
    return { ok: true };
  }

  private async assertSessionSameTenant(idDevice: number, user?: JwtPayload) {
    const device = await this.prisma.facial_Devices.findUnique({
      where: { id: idDevice },
      select: { id_condominio: true },
    });
    await this.tenant.assertEntidade(device?.id_condominio, user, `sessão de enrollment`);
  }

  /**
   * Este módulo usava `assertSameTenant` (tenant.util), que se AUTO-DESLIGA
   * quando o JWT não tem `id_condominio` — e nenhum token do app tem. Para
   * morador, síndico e funcionário do app a checagem era um no-op: dava para
   * ler o histórico de entradas e saídas de qualquer pessoa, de qualquer
   * condomínio, só trocando o id na URL.
   *
   * O `TenantAccessService` resolve o vínculo de verdade no banco — é
   * exatamente o caso que ele foi escrito para cobrir.
   */
  async assertMoradorSameTenant(idMorador: number, user?: JwtPayload) {
    const m = await this.prisma.moradores.findUnique({
      where: { id: idMorador },
      select: { id_condominio: true, id_user: true },
    });
    if (!m) throw new NotFoundException(`Morador ${idMorador} não encontrado`);
    await this.tenant.assertEntidade(m.id_condominio, user, `morador #${idMorador}`);

    // Histórico de acesso é o registro de ir e vir de uma pessoa. Estar no
    // mesmo prédio não dá direito a ele: morador vê só o próprio.
    if (this.ehMoradorMobile(user)) {
      const idUser = Number(user?.user?.id ?? user?.sub);
      if (!idUser || Number(m.id_user) !== idUser) {
        throw new ForbiddenException('Acesso negado: este histórico não é seu.');
      }
    }
  }

  /** Idem para visitante: morador só alcança visita de apartamento dele. */
  async assertVisitanteSameTenant(idVisitante: number, user?: JwtPayload) {
    let idCondominio: number | undefined;
    let idApartamento: number | undefined;

    if (pessoasMigrationEnabled(this.prisma)) {
      const vis = await this.prisma.visitas.findUnique({
        where: { id: idVisitante },
        select: { id_condominio: true, id_apartamento: true },
      });
      if (vis) {
        idCondominio = vis.id_condominio;
        idApartamento = vis.id_apartamento;
      } else {
        const p = await this.prisma.pessoas.findUnique({
          where: { id: idVisitante },
          include: {
            visitas: {
              select: { id_condominio: true, id_apartamento: true },
              orderBy: { created_at: 'desc' },
              take: 1,
            },
          },
        });
        if (p) {
          idCondominio = p.id_condominio;
          idApartamento = p.visitas[0]?.id_apartamento;
        }
      }
    }

    if (idCondominio === undefined) {
      const v = await this.prisma.visitantes.findUnique({
        where: { id: idVisitante },
        select: { id_condominio: true, id_apartamento: true },
      });
      if (!v)
        throw new NotFoundException(`Visitante ${idVisitante} não encontrado`);
      idCondominio = v.id_condominio;
      idApartamento = v.id_apartamento;
    }

    await this.tenant.assertEntidade(idCondominio, user, `visitante #${idVisitante}`);

    if (this.ehMoradorMobile(user)) {
      const idUser = Number(user?.user?.id ?? user?.sub);
      let vinculo = null;
      if (idUser && idApartamento) {
        vinculo = await this.prisma.apartamentos_Users.findFirst({
          where: { id_user: idUser, id_apto: idApartamento },
          select: { id_apto: true },
        });
      }
      if (!vinculo && idUser && pessoasMigrationEnabled(this.prisma)) {
        const aptoIds = await this.prisma.visitas.findMany({
          where: {
            OR: [
              { id: idVisitante },
              { id_pessoa: idVisitante },
            ],
          },
          select: { id_apartamento: true },
        });
        const ids = aptoIds.map((a: any) => a.id_apartamento).filter(Boolean);
        if (ids.length > 0) {
          vinculo = await this.prisma.apartamentos_Users.findFirst({
            where: { id_user: idUser, id_apto: { in: ids } },
            select: { id_apto: true },
          });
        }
      }
      if (!vinculo) {
        throw new ForbiddenException('Acesso negado: esta visita não é do seu apartamento.');
      }
    }
  }

  /**
   * Morador do app. Funcionário é equipe (a maioria não tem apartamento) e
   * síndico administra — mesma definição usada nos demais módulos.
   */
  private ehMoradorMobile(user?: JwtPayload): boolean {
    if (!user) return false;
    const tipo = (user.typeAccess ?? user.user?.typeAccess ?? '').toString().toLowerCase();
    return !user.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';
  }

  // ---------- Devices CRUD ----------

  async listDevices(idCondominio: number) {
    if (!this.prisma.isConnected) return [];
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { created_at: 'desc' },
    });
    // agent_online: indica se há um Agente Local fazendo polling deste device
    // agora. É o sinal de "está pronto para receber comandos da nuvem".
    const flagPorArea = await this.flagsControleAcessoPorArea(devices);
    return devices.map((d) => ({
      ...d,
      api_password: decryptSecret(d.api_password),
      agent_online: this.agent.isOnline(d.id),
      // null = desconhecido (sem reporte recente do agente); true/false = status
      // real do aparelho na LAN, atualizado pelo heartbeat do agente.
      device_online: this.agent.isDeviceOnline(d.id),
      // Controle de acesso por reserva da ÁREA vinculada (p/ o toggle na UI).
      controle_acesso_facial:
        d.id_area_social != null ? flagPorArea.get(d.id_area_social) ?? 0 : 0,
    }));
  }

  /**
   * Resumo de saúde do facial pro condomínio: terminais offline, status do
   * agente local (com last-seen) e o resultado da última varredura de
   * biometria órfã (tickFantasmas). Agrega dados que já existiam espalhados
   * (listDevices, AgentBridgeService, AuditLog) — não introduz fonte nova.
   */
  async getHealthSummary(idCondominio: number) {
    const devices = await this.listDevices(idCondominio);

    const ativos = devices.filter((d) => d.ativo === 1);
    const offline = ativos.filter((d) => d.device_online === false);
    const semReporte = ativos.filter((d) => d.device_online === null);
    const agentOnline = ativos.some((d) => d.agent_online);
    const lastSeenTimestamps = ativos
      .map((d) => this.agent.lastSeenAt(d.id))
      .filter((t): t is number => t != null);
    const agentLastSeenAt = lastSeenTimestamps.length
      ? new Date(Math.max(...lastSeenTimestamps))
      : null;

    const { inicio: inicioDoDia } = intervaloHojeBrasilia();
    const eventosFantasmas = this.prisma.isConnected
      ? await this.prisma.auditLog.findMany({
        where: {
          id_condominio: idCondominio,
          modulo: 'facial-health',
          acao: 'FANTASMAS_REMOVIDOS',
          created_at: { gte: inicioDoDia },
        },
        orderBy: { created_at: 'desc' },
        select: { created_at: true, descricao: true, detalhes: true },
      })
      : [];
    const removidosHoje = eventosFantasmas.reduce((acc, ev) => {
      try {
        const d = ev.detalhes ? JSON.parse(ev.detalhes as string) : null;
        return acc + (Number(d?.count) || 0);
      } catch {
        return acc;
      }
    }, 0);

    const varredura = (
      await this.estado.obter<{
        terminouEm: string;
        terminaisVarridos: number;
        terminaisComFalha: { id: number; nome: string; erro: string }[];
      }>(`facial:fantasmas:${idCondominio}`)
    )?.valor;

    return {
      terminais: {
        total: ativos.length,
        offline: offline.map((d) => ({ id: d.id, nome: d.nome })),
        semReporteRecente: semReporte.map((d) => ({ id: d.id, nome: d.nome })),
      },
      agente: {
        online: agentOnline,
        lastSeenAt: agentLastSeenAt,
      },
      fantasmas: {
        // Resultado da última varredura DESTE condomínio (null até a primeira
        // rodar após o boot). Terminal que não respondeu vem em terminaisComFalha.
        ultimaVarreduraEm: varredura?.terminouEm ? new Date(varredura.terminouEm) : null,
        terminaisVarridos: varredura?.terminaisVarridos ?? 0,
        terminaisComFalha: varredura?.terminaisComFalha ?? [],
        removidosHoje,
        eventosHoje: eventosFantasmas.map((ev) => ({
          em: ev.created_at,
          descricao: ev.descricao,
        })),
      },
    };
  }

  /** Mapa id_area → controle_acesso_facial p/ um conjunto de devices. */
  private async flagsControleAcessoPorArea(
    devices: { id_area_social: number | null }[],
  ): Promise<Map<number, number>> {
    const areaIds = [
      ...new Set(
        devices.map((d) => d.id_area_social).filter((x): x is number => x != null),
      ),
    ];
    if (areaIds.length === 0) return new Map();
    const areas = await this.prisma.areas_Sociais.findMany({
      where: { id: { in: areaIds } },
      select: { id: true, controle_acesso_facial: true },
    });
    return new Map(areas.map((a) => [a.id, a.controle_acesso_facial]));
  }

  /**
   * Recebe o status dos aparelhos reportado pelo Agente Local (heartbeat
   * periódico). Confina aos dispositivos do condomínio do token.
   */
  /**
   * Processa transição de status de dispositivo com verificação em banco para evitar
   * duplicações de eventos e ocorrências (especialmente após restarts ou períodos longos offline).
   */
  /**
   * Inscreve quem quer saber do chamado automático de aparelho offline (R7). O ouvinte roda solto, depois do que a
   * transição já faz: erro (síncrono ou não) vira aviso no log e nunca atrasa nem quebra o heartbeat.
   */
  aoChamadoAutomatico(fn: (e: EventoChamadoAutomatico) => void | Promise<void>): void {
    this.ouvintesChamado.push(fn);
  }

  /**
   * Inscreve quem quer saber que a pessoa pode ter mudado (Entrega C). Os sync/unsync públicos avisam em todo
   * caminho de retorno (salvo integração desligada ou sem banco); o ouvinte roda solto e erro vira aviso no log.
   */
  aoMudarPessoa(fn: (e: EventoPessoaFacial) => void | Promise<void>): void {
    this.ouvintesPessoa.push(fn);
  }

  /**
   * I1 (revisão final da Entrega C): avisa a coleção de rostos numa limpeza de foto ou cadastro que não passa pelo
   * `unsync*` (revogação de morador sem `face_id`, exclusão legada de visitante). `excluido` remove na hora. Nunca
   * lança; id inválido não emite.
   */
  avisarPessoaMudou(tipo: EventoPessoaFacial['tipo'], id: number, opts: { excluido?: boolean } = {}): void {
    this.emitirPessoa({ tipo, id: Number(id), ...(opts.excluido ? { excluido: true } : {}) });
  }

  private emitirPessoa(e: EventoPessoaFacial): void {
    if (!Number.isSafeInteger(e.id) || e.id <= 0) return;
    // `?? []`: specs antigas montam o serviço com Object.create(prototype), sem os campos da instância.
    for (const fn of this.ouvintesPessoa ?? []) {
      void Promise.resolve()
        .then(() => fn(e))
        .catch((err: any) => this.logger.warn(`Ouvinte da pessoa (${e.tipo}) falhou: ${err?.message ?? err}`));
    }
  }

  private emitirChamado(e: EventoChamadoAutomatico): void {
    for (const fn of this.ouvintesChamado) {
      void Promise.resolve()
        .then(() => fn(e))
        .catch((err: any) => this.logger.warn(`Ouvinte do chamado automático (${e.evento}) falhou: ${err?.message ?? err}`));
    }
  }

  private async handleDeviceStatusTransition(
    device: { id: number; nome: string; tipo?: string | null; id_condominio: number },
    online: boolean,
    isManual = false,
  ) {
    const { shouldOpenTicket } = await this.agent.reportDeviceStatus(
      device.id,
      online,
    );

    const ticketDesc = descricaoChamadoOffline(device);

    if (!online) {
      // 1. Log de Auditoria: registra APENAS se o último status registrado no banco não for OFFLINE
      const lastAudit = await this.prisma.auditLog.findFirst({
        where: {
          id_condominio: device.id_condominio,
          modulo: 'dispositivos',
          entidade_id: device.id,
        },
        orderBy: { created_at: 'desc' },
      });

      if (!lastAudit || lastAudit.acao !== 'OFFLINE') {
        await this.auditoria.registrar({
          id_condominio: device.id_condominio,
          usuario_nome: device.nome,
          manterNome: true,
          acao: 'OFFLINE',
          modulo: 'dispositivos',
          entidade_id: device.id,
          descricao: `O dispositivo "${device.nome}" (${device.tipo || 'facial'}) ficou offline${isManual ? ' (teste manual)' : ''}.`,
        });
      }

      // 2. Chamado de Ocorrência: abre apenas UM chamado se estiver > 10 min offline e não houver chamado aberto
      const existingTicket = await this.prisma.ocorrencias.findFirst({
        where: {
          id_condominio: device.id_condominio,
          descricao: ticketDesc,
          status: { in: ['Pendente', 'Ciente'] },
        },
      });

      const isOfflineLongEnough = shouldOpenTicket || (
        lastAudit &&
        lastAudit.acao === 'OFFLINE' &&
        Date.now() - new Date(lastAudit.created_at).getTime() >= 10 * 60 * 1000
      );

      if (isOfflineLongEnough && !existingTicket) {
        let categoria = await this.prisma.ocorrencias_Categorias.findFirst({
          where: { nome: 'Dispositivos' },
        });
        if (!categoria) {
          categoria = await this.prisma.ocorrencias_Categorias.create({
            data: { nome: 'Dispositivos', prioridade: 1, sla_horas: 4 },
          });
        }

        const ocorrencia = await this.prisma.ocorrencias.create({
          data: {
            descricao: ticketDesc,
            tipo: categoria.id,
            status: 'Pendente',
            id_condominio: device.id_condominio,
            origem: 'sistema',
          },
        });
        if (ocorrencia?.id) {
          this.emitirChamado({
            evento: 'aberto',
            idOcorrencia: ocorrencia.id,
            categoria: categoria.nome ?? 'Dispositivos',
            device: { id: device.id, nome: device.nome, tipo: device.tipo, id_condominio: device.id_condominio },
          });
        }
      }
    } else {
      // Online = true:
      // 1. Log de Auditoria: registra transição apenas se o último registro no banco era OFFLINE
      const lastAudit = await this.prisma.auditLog.findFirst({
        where: {
          id_condominio: device.id_condominio,
          modulo: 'dispositivos',
          entidade_id: device.id,
        },
        orderBy: { created_at: 'desc' },
      });

      if (lastAudit && lastAudit.acao === 'OFFLINE') {
        await this.auditoria.registrar({
          id_condominio: device.id_condominio,
          usuario_nome: device.nome,
          manterNome: true,
          acao: 'ONLINE',
          modulo: 'dispositivos',
          entidade_id: device.id,
          descricao: `O dispositivo "${device.nome}" (${device.tipo || 'facial'}) voltou a ficar online${isManual ? ' (teste manual)' : ''}.`,
        });
      }

      // 2. Resolve automaticamente chamados pendentes para esse dispositivo
      const openTickets = await this.prisma.ocorrencias.findMany({
        where: {
          id_condominio: device.id_condominio,
          descricao: ticketDesc,
          status: { in: ['Pendente', 'Ciente'] },
        },
      });

      const fechados: number[] = [];
      for (const oco of openTickets) {
        await this.prisma.ocorrencias.update({
          where: { id: oco.id },
          data: {
            status: 'Solucionado',
            resposta: 'O dispositivo voltou a ficar online.',
            resposta_at: new Date(),
          },
        });
        fechados.push(oco.id);
      }
      if (fechados.length) {
        this.emitirChamado({
          evento: 'resolvido',
          idsOcorrencia: fechados,
          categoria: 'Dispositivos',
          device: { id: device.id, nome: device.nome, tipo: device.tipo, id_condominio: device.id_condominio },
        });
      }
    }
  }

  /**
   * Fecha (Solucionado) os chamados automáticos de "offline" em aberto deste
   * aparelho, achados pelo mesmo critério do monitor: condomínio + descrição
   * (que cita o nome e o tipo) + Pendente/Ciente. Usado ao renomear ou excluir
   * o aparelho: a descrição antiga não casa mais com nada, e o chamado ficaria
   * aberto para sempre. Best-effort: falha aqui não desfaz a edição/exclusão.
   *
   * Outro aparelho ATIVO com o mesmo nome e tipo no condomínio gera a mesma
   * descrição: o chamado pode ser dele. Aí não fecha — o monitor resolve
   * quando o aparelho voltar.
   */
  private async fecharChamadosOffline(
    device: { id: number; nome: string; tipo?: string | null; id_condominio: number },
    resposta: string,
  ) {
    try {
      // A descrição escreve tipo vazio como "facial".
      const tipo = device.tipo || 'facial';
      const homonimos = await this.prisma.facial_Devices.count({
        where: {
          id_condominio: device.id_condominio,
          nome: device.nome,
          ativo: 1,
          id: { not: device.id },
          ...(tipo === 'facial' ? { OR: [{ tipo: 'facial' }, { tipo: '' }] } : { tipo }),
        },
      });
      if (homonimos > 0) return;
      await this.prisma.ocorrencias.updateMany({
        where: {
          id_condominio: device.id_condominio,
          descricao: descricaoChamadoOffline(device),
          status: { in: ['Pendente', 'Ciente'] },
        },
        data: { status: 'Solucionado', resposta, resposta_at: new Date() },
      });
    } catch (e: any) {
      this.logger.warn(`fechar chamados offline de "${device.nome}": ${e?.message ?? e}`);
    }
  }

  /**
   * Recebe o status dos aparelhos reportado pelo Agente Local (heartbeat
   * periódico). Confina aos dispositivos do condomínio do token.
   */
  async reportDeviceStatuses(
    idCondominio: number,
    statuses: { deviceId: number; online: boolean }[],
  ) {
    if (!Array.isArray(statuses) || statuses.length === 0) return { ok: true };

    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: idCondominio,
        id: { in: statuses.map((s) => Number(s?.deviceId)).filter(Boolean) },
      },
      select: { id: true, nome: true, tipo: true },
    });
    const deviceMap = new Map(devices.map((d) => [d.id, d]));

    for (const s of statuses) {
      const id = Number(s?.deviceId);
      const dev = deviceMap.get(id);
      if (dev) {
        await this.handleDeviceStatusTransition(
          { id: dev.id, nome: dev.nome, tipo: dev.tipo, id_condominio: idCondominio },
          !!s.online,
          false,
        );
      }
    }
    return { ok: true };
  }

  async getDevice(id: number) {
    const d = await this.prisma.facial_Devices.findUnique({ where: { id } });
    if (!d) throw new NotFoundException(`Terminal facial ${id} não encontrado`);
    const flagPorArea = await this.flagsControleAcessoPorArea([d]);
    return {
      ...d,
      api_password: decryptSecret(d.api_password),
      controle_acesso_facial:
        d.id_area_social != null ? flagPorArea.get(d.id_area_social) ?? 0 : 0,
    };
  }

  /**
   * Dispositivos ativos de um condomínio — usado pelo agente em "modo
   * condomínio" (um único token gerencia todos os aparelhos do condomínio).
   */
  async getActiveDevices(idCondominio: number) {
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio, ativo: 1 },
    });
    return devices.map((d) => ({
      ...d,
      api_password: decryptSecret(d.api_password),
    }));
  }

  /**
   * F1 — dispositivos do condomínio DESATIVADO para o poll só-de-remoção: o CRM grava
   * `ativo = 0` neles, então getActiveDevices voltaria vazio e a remoção nunca sairia.
   */
  async getDevicesCondominioInativo(idCondominio: number) {
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio, condominio: { ativo: 0 } },
    });
    return devices.map((d) => ({
      ...d,
      api_password: decryptSecret(d.api_password),
    }));
  }

  async findDeviceByToken(token: string) {
    const d = await this.prisma.facial_Devices.findFirst({
      // Condomínio desligado no CRM não recebe comandos nem credenciais (pentest P-11).
      where: { webhook_token: token, ativo: 1, condominio: { ativo: 1 } },
    });
    if (!d) throw new UnauthorizedException('Token de webhook inválido');
    return { ...d, api_password: decryptSecret(d.api_password) };
  }

  /**
   * Resolve o condomínio a partir do token do agente. Aceita só o agent_token
   * (escopo do condomínio); o webhook_token de um dispositivo é recusado aqui
   * (ver `resolveAgente`, que o aceita recortado ao próprio dispositivo).
   *
   * Condomínio desativado (`ativo = 0`) é recusado nos dois caminhos: a
   * desativação comercial precisa parar o controle de acesso físico junto,
   * senão o prédio continua abrindo a porta para todo mundo enquanto o
   * cliente já foi desligado do sistema.
   */
  async resolveCondominioForAgent(token: string): Promise<number> {
    // Escopo do condomínio inteiro é só do agent_token. O webhook_token de um dispositivo vale só para
    // ele (as rotas condo/* usam resolveAgente e recortam pelo idDispositivo).
    const agente = await this.resolveAgente(token);
    if (agente.viaTokenDispositivo) throw new UnauthorizedException('Token do agente inválido');
    return agente.idCondominio;
  }

  /**
   * Resolve o token do agente (agent_token ou webhook_token), dizendo também SE a
   * autenticação veio pelo token de um dispositivo (e de qual). Esse caminho
   * é compatibilidade com agente antigo: o token de UM aparelho é aceito nas
   * rotas `condo/:token/*`, mas recortado ao próprio aparelho (`idDispositivo`). Fica
   * registrado em log (uma vez por token a cada hora) para sabermos se ainda
   * há alguém dependendo dele antes de restringir.
   */
  async resolveAgente(token: string): Promise<AgenteResolvido> {
    const cond = await this.prisma.condominios.findFirst({
      where: { agent_token: token, ativo: 1 },
      select: { id: true },
    });
    if (cond) return { idCondominio: cond.id };
    const device = await this.prisma.facial_Devices.findFirst({
      where: { webhook_token: token, ativo: 1, condominio: { ativo: 1 } },
      // agent_token do condomínio na mesma consulta: sem ele, este é o único token do agente.
      select: { id: true, id_condominio: true, condominio: { select: { agent_token: true } } },
    });
    if (device) {
      this.avisarTokenDeDispositivo(token, device.id, device.id_condominio);
      const semAgentToken = !!device.condominio && !String(device.condominio.agent_token ?? '').trim();
      return {
        idCondominio: device.id_condominio,
        viaTokenDispositivo: true,
        idDispositivo: device.id,
        ...(semAgentToken && { condominioSemAgentToken: true }),
      };
    }
    // Rotação do agent_token: o anterior vale por 24 h depois da troca (o agente
    // que ainda não gravou o novo continua funcionando e recebe o novo no poll).
    if (typeof token === 'string' && token.trim()) {
      const anterior = await this.prisma.condominios.findFirst({
        where: {
          agent_token_anterior: token,
          ativo: 1,
          agent_token_trocado_em: { gt: new Date(Date.now() - CARENCIA_TOKEN_ANTERIOR_MS) },
        },
        select: { id: true },
      });
      if (anterior) return { idCondominio: anterior.id, tokenAnterior: true };
    }
    throw new UnauthorizedException('Token do agente inválido');
  }

  /**
   * Rotação automática do agent_token (11/12). Chamado só no poll de agente que
   * declara `rotacao_token` (agente antigo nunca é rotacionado). Devolve o token
   * a entregar como `novo_token`, ou null.
   *  - token usado = anterior → devolve o atual (o agente ainda não trocou);
   *  - token usado = atual com anterior pendente → zera o anterior (troca confirmada);
   *  - sem data de troca → só marca o início da contagem (não rotaciona de cara);
   *  - 30 dias desde a última troca → gera novo, guarda o anterior, devolve o novo.
   */
  async rotacaoDoToken(idCondominio: number, tokenUsado: string, agora: Date = new Date()): Promise<string | null> {
    const c = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { agent_token: true, agent_token_anterior: true, agent_token_trocado_em: true },
    });
    if (!c || !c.agent_token || !tokenUsado) return null;
    if (tokenUsado !== c.agent_token) {
      return c.agent_token_anterior && tokenUsado === c.agent_token_anterior ? c.agent_token : null;
    }
    if (c.agent_token_anterior) {
      await this.prisma.condominios.updateMany({
        where: { id: idCondominio, agent_token: c.agent_token },
        data: { agent_token_anterior: null },
      });
      return null;
    }
    if (!c.agent_token_trocado_em) {
      await this.prisma.condominios.updateMany({
        where: { id: idCondominio, agent_token: c.agent_token, agent_token_trocado_em: null },
        data: { agent_token_trocado_em: agora },
      });
      return null;
    }
    if (agora.getTime() - c.agent_token_trocado_em.getTime() < INTERVALO_ROTACAO_TOKEN_MS) return null;
    const novo = crypto.randomBytes(32).toString('hex');
    // Condicional ao token atual: duas instâncias rotacionando juntas não perdem o anterior.
    const r = await this.prisma.condominios.updateMany({
      where: { id: idCondominio, agent_token: c.agent_token },
      data: { agent_token: novo, agent_token_anterior: c.agent_token, agent_token_trocado_em: agora },
    });
    if (r.count !== 1) return null;
    this.logger.log(`agent_token do condomínio ${idCondominio} rotacionado (o anterior vale por 24 h).`);
    return novo;
  }

  /**
   * A4 — agent_token de um condomínio DESATIVADO (que o `resolveAgente` recusa),
   * marcado `condominioInativo`. Usado só no poll/result do agente, que então
   * entrega apenas comandos de remoção (agente-condominio-inativo.util).
   */
  async resolveAgenteInativo(token: string): Promise<AgenteResolvido> {
    if (typeof token !== 'string' || !token.trim()) throw new UnauthorizedException('Token do agente inválido');
    const inativo = await this.prisma.condominios.findFirst({
      where: { agent_token: token, ativo: 0 },
      select: { id: true },
    });
    if (!inativo) throw new UnauthorizedException('Token do agente inválido');
    return { idCondominio: inativo.id, condominioInativo: true };
  }

  /** Último aviso por token (hash, nunca o token em si). Em memória, por instância. */
  private readonly avisosTokenDispositivo = new Map<string, number>();

  private avisarTokenDeDispositivo(token: string, idDispositivo: number, idCondominio: number) {
    const chave = crypto.createHash('sha256').update(token).digest('hex');
    const agora = Date.now();
    const ultimo = this.avisosTokenDispositivo.get(chave);
    if (ultimo !== undefined && agora - ultimo < AVISO_TOKEN_DISPOSITIVO_MS) return;
    if (this.avisosTokenDispositivo.size > 5000) this.avisosTokenDispositivo.clear();
    this.avisosTokenDispositivo.set(chave, agora);
    this.logger.warn(
      `Agente autenticou com token de dispositivo (dispositivo ${idDispositivo}, condomínio ${idCondominio}) em vez do agent_token do condomínio — caminho de compatibilidade.`,
    );
  }

  /** Garante (e devolve) o agent_token estável do condomínio, gerando se faltar. */
  async getOrCreateAgentToken(idCondominio: number): Promise<string> {
    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { agent_token: true },
    });
    if (!cond)
      throw new NotFoundException(`Condomínio ${idCondominio} não encontrado`);
    if (cond.agent_token) return cond.agent_token;
    const token = crypto.randomBytes(32).toString('hex');
    await this.prisma.condominios.update({
      where: { id: idCondominio },
      data: { agent_token: token },
    });
    return token;
  }

  /** Token (para o portal exibir) + URL de download do executável. */
  async getAgentInfo(idCondominio: number) {
    const token = await this.getOrCreateAgentToken(idCondominio);
    return {
      agent_token: token,
      download_url: AGENT_DOWNLOAD_URL,
    };
  }

  /**
   * Gera o arquivo de configuração do agente já personalizado para o
   * condomínio: ".env" (config pura) ou "instalar.bat" (1 clique: baixa o exe,
   * grava a config e registra o serviço no Windows).
   */
  async getAgentConfigFile(
    idCondominio: number,
    apiUrl: string,
    format: 'env' | 'bat',
  ): Promise<{ filename: string; content: string; contentType: string }> {
    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { nome: true },
    });
    const token = await this.getOrCreateAgentToken(idCondominio);
    const apiBase = apiUrl.replace(/\/+$/, '');
    const slug =
      (cond?.nome ?? 'condominio')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase()
        .slice(0, 40) || 'condominio';

    if (format === 'bat') {
      return {
        filename: `instalar-agente-${slug}.bat`,
        content: montarInstaladorBat(apiBase, token, AGENT_DOWNLOAD_URL),
        contentType: 'application/octet-stream',
      };
    }

    return {
      filename: '.env',
      content: `# Agente Local — ${cond?.nome ?? ''}\r\nAPI_URL=${apiBase}\r\nAGENT_TOKEN=${token}\r\n`,
      contentType: 'text/plain; charset=utf-8',
    };
  }

  /** A área vinculada tem de ser do mesmo condomínio do dispositivo (senão grava/aciona dados de outro prédio). */
  private async assertAreaDoCondominio(idArea: number | null | undefined, idCondominio: number) {
    if (idArea == null) return;
    const area = await this.prisma.areas_Sociais.findFirst({
      where: { id: Number(idArea), id_condominio: Number(idCondominio) },
      select: { id: true },
    });
    if (!area) throw new BadRequestException('Área social não pertence a este condomínio.');
  }

  /**
   * Validação mínima dos campos do dispositivo (os DTOs são interfaces, sem
   * class-validator): devolve só os campos PRESENTES no dto, já limpos. Sem
   * isto o erro chegava ao operador como 500 cru do Prisma.
   *
   * `tipoAtual` (edição): a tela reenvia o form inteiro, então o tipo que o
   * dispositivo já tem nunca é recusado — só a troca para um tipo desconhecido.
   */
  private validarCamposDispositivo(
    dto: Partial<CreateDeviceDto>,
    opts: { criando: boolean; tipoAtual?: string },
  ): { nome?: string; tipo?: string; sentido?: string; fabricante?: string; confianca_minima?: number } {
    const out: { nome?: string; tipo?: string; sentido?: string; fabricante?: string; confianca_minima?: number } = {};

    if (opts.criando || dto.nome !== undefined) {
      const nome = typeof dto.nome === 'string' ? dto.nome.trim() : '';
      if (!nome) throw new BadRequestException('Campo "nome" é obrigatório.');
      if (nome.length > DEVICE_NOME_MAX) {
        throw new BadRequestException(`Campo "nome" deve ter no máximo ${DEVICE_NOME_MAX} caracteres.`);
      }
      out.nome = nome;
    }

    if (dto.tipo !== undefined && dto.tipo !== null) {
      const conhecido = (TIPOS_DISPOSITIVO as readonly string[]).includes(dto.tipo);
      if (!conhecido && dto.tipo !== opts.tipoAtual) {
        throw new BadRequestException(
          `Campo "tipo" inválido. Use um destes: ${TIPOS_DISPOSITIVO.join(', ')}.`,
        );
      }
      out.tipo = dto.tipo;
    }

    if (dto.sentido !== undefined && dto.sentido !== null) {
      if (!(SENTIDOS_DISPOSITIVO as readonly string[]).includes(dto.sentido)) {
        throw new BadRequestException(
          `Campo "sentido" inválido. Use um destes: ${SENTIDOS_DISPOSITIVO.join(', ')}.`,
        );
      }
      out.sentido = dto.sentido;
    }

    if (opts.criando || dto.fabricante !== undefined) {
      const fabricante = typeof dto.fabricante === 'string' ? dto.fabricante.trim() : '';
      if (!fabricante) throw new BadRequestException('Campo "fabricante" é obrigatório.');
      if (fabricante.length > DEVICE_FABRICANTE_MAX) {
        throw new BadRequestException(
          `Campo "fabricante" deve ter no máximo ${DEVICE_FABRICANTE_MAX} caracteres.`,
        );
      }
      out.fabricante = fabricanteParaGravar(fabricante);
    }

    if (dto.confianca_minima !== undefined && dto.confianca_minima !== null) {
      const bruto: unknown = dto.confianca_minima;
      const n =
        typeof bruto === 'number'
          ? bruto
          : typeof bruto === 'string' && bruto.trim() !== ''
            ? Number(bruto)
            : NaN;
      if (!Number.isInteger(n) || n < 0 || n > 100) {
        throw new BadRequestException(
          'Campo "confianca_minima" deve ser um número inteiro de 0 a 100.',
        );
      }
      out.confianca_minima = n;
    }

    return out;
  }

  /**
   * Excluir o Guarita: recusado (409) enquanto houver operação na fila
   * (pendente/enviada) ou tag saindo/entrando (`removendo`/`pendente`) — a
   * cascata levaria as remoções de ex-moradores. Fora disso, as tags dele
   * perdem os campos do Guarita (voltam a ser linha sem estado) antes do
   * delete.
   */
  private async prepararExclusaoDoGuarita(idDevice: number) {
    const abertas = await this.prisma.guarita_Operacoes.count({
      where: { id_device: idDevice, tipo: { not: 'captura' }, estado: { in: ['pendente', 'enviada', 'processando'] } },
    });
    const emCurso = await this.prisma.tags.count({
      where: { id_device: idDevice, guarita_estado: { in: ['removendo', 'pendente', 'remocao_falhou', 'incerto'] } },
    });
    if (abertas > 0 || emCurso > 0) {
      throw new ConflictException(
        'Este Guarita tem operações na fila ou dispositivos sendo gravados/removidos. Espere a fila terminar antes de excluí-lo.',
      );
    }
    await this.prisma.tags.updateMany({
      where: { id_device: idDevice },
      data: {
        id_device: null,
        guarita_tipo: null,
        guarita_serial: null,
        guarita_contador: null,
        guarita_estado: null,
        guarita_erro: null,
        guarita_frame: null,
        guarita_em: null,
      },
    });
  }

  /**
   * Módulo Guarita: no máximo UM ativo por condomínio nesta versão (as tags,
   * a saída do morador e a captura são por Guarita; dois aparelhos com o mesmo
   * controle deixariam o ex-morador entrando pelo segundo).
   */
  /** G5: desativar o Guarita com remoção na fila ou tag saindo → 409. */
  private async assertGuaritaSemRemocoesPendentes(idDevice: number) {
    const apagar = await this.prisma.guarita_Operacoes.count({
      where: { id_device: idDevice, tipo: 'apagar', estado: { in: ['pendente', 'enviada', 'processando'] } },
    });
    const saindo = await this.prisma.tags.count({
      where: { id_device: idDevice, guarita_estado: { in: ['removendo', 'remocao_falhou'] } },
    });
    if (apagar > 0 || saindo > 0) {
      throw new ConflictException(
        'Este Guarita tem dispositivos de ex-moradores sendo removidos: desativado, a remoção para e eles continuam abrindo o portão. Espere a fila terminar (ou resolva as remoções pendentes) antes de desativá-lo.',
      );
    }
  }

  /**
   * T1: terminal facial que sai de operação (desativado, trocado de tipo ou
   * excluído) some de toda a manutenção — syncs, revogações e a varredura de
   * fantasmas só enxergam `ativo: 1, tipo: 'facial'` — e os eventos dele são
   * recusados. Se seguir ligado à fechadura com os rostos gravados, morador
   * removido e visitante vencido continuam entrando, sem registro.
   *
   * Por isso os rostos saem ANTES de gravar a mudança, com o aparelho ainda no
   * estado anterior (o agente só fala com terminal ativo). Agente offline, ou
   * alguma remoção que falhou → 409 e nada é gravado.
   *
   * Não usa `unsyncAllForCondominio`: aquele roda em segundo plano (não dá para
   * recusar a operação se falhar) e zera o face_id da pessoa no banco, o que
   * vale para TODOS os terminais — aqui só este aparelho sai.
   *
   * Exceção: aparelho que NUNCA falou com o agente (sem linha de heartbeat, ou
   * `ultimo_poll_em` nulo) nunca recebeu comando de cadastro, então não tem
   * rosto nosso — sai sem limpeza (senão o terminal cadastrado por engano fica
   * preso para sempre). Quem falou um dia e está offline agora segue com 409.
   *
   * Devolve o que entra nos detalhes da auditoria: quantos rostos foram
   * apagados, ou por que a limpeza foi dispensada.
   */
  private async limparRostosDoTerminalQueSai(device: {
    id: number;
    id_condominio: number;
    nome: string;
    ip: string;
    porta: number;
    api_user: string | null;
    api_password: string | null;
    fabricante: string;
  }): Promise<{ rostos_removidos: number } | { limpeza_dispensada: string }> {
    if (FACIAL_DISABLED) return { rostos_removidos: 0 };
    // Simulador interno (só fora de produção): nenhum aparelho físico a limpar.
    if (device.ip === 'sim' || device.ip === 'simulador') return { rostos_removidos: 0 };
    if (!this.agent?.isOnline?.(device.id)) {
      // Erro ao ler o heartbeat (tabela ausente, banco fora) não prova que
      // nunca falou: recusa, como offline.
      const estado = await this.prisma.agente_Dispositivos_Estado
        .findUnique({ where: { id_device: device.id }, select: { ultimo_poll_em: true } })
        .catch(() => undefined);
      if (estado === null || (estado !== undefined && estado.ultimo_poll_em == null)) {
        return { limpeza_dispensada: 'o aparelho nunca falou com o agente: nenhum rosto foi cadastrado nele' };
      }
      throw new ConflictException(MSG_TERMINAL_COM_ROSTOS_AGENTE_OFFLINE);
    }
    const config = this.toConfig(device);
    try {
      // Marca que lista o que tem gravado: apaga tudo o que está NO APARELHO
      // (inclusive fantasma que o banco já esqueceu) — mesmo par da varredura.
      if (FABRICANTES_COM_LISTAGEM.includes(config.fabricante)) {
        // Só a Dahua/Intelbras lista o UserID de verdade (o PIN aparece como está). Nela, ID
        // numérico de credencial só sai se for nosso (houve 'gravada'): o do instalador, o
        // 'conflito' e a tentativa nunca confirmada ficam (global constraints; ruling 7). O
        // Hikvision/Control iD listam só as nossas matrículas — no Control iD pelo id INTERNO, que
        // pode ter 6 dígitos (Ruling 12): ali a listagem sai inteira, como antes do PIN no facial.
        const listaTemPin = this.listagemTrazPin(device);
        const estado = listaTemPin ? await this.credenciaisFacial.estadoPorIdNoDevice(device.id) : null;
        const ids = (await this.client.listUserIds(config)).filter(
          (id) => !estado || !ehIdDeCredencial(String(id)) || !!estado.get(String(id))?.nossa,
        );
        await this.client.removeUsers(config, ids);
        // Usuários de PIN/QR (ID = PIN) que a listagem não trouxe (Hikvision/Control iD nunca
        // trazem) saem um a um pelo que Facial_Credenciais diz que é nosso. Só depois de saírem as
        // linhas viram 'removida'.
        const credenciais = await this.credenciaisFacial.idsNoDevice(device.id);
        const listados = new Set(listaTemPin ? ids.map(String) : []);
        let extras = 0;
        for (const id of credenciais) {
          if (listados.has(id)) continue;
          await this.client.removePerson(config, id, id);
          extras++;
        }
        await this.credenciaisFacial.marcarTodasRemovidasDoDevice(device.id);
        return { rostos_removidos: ids.length + extras };
      }
      // Sem listagem: remove, uma a uma, todas as pessoas com rosto no
      // condomínio (as mesmas quatro fontes da varredura de fantasmas).
      const where = { id_condominio: device.id_condominio, face_id: { not: null } };
      const select = { id: true, face_id: true };
      const [moradores, visitantes, prestadores, pessoas] = await Promise.all([
        this.prisma.moradores.findMany({ where, select }),
        this.prisma.visitantes.findMany({ where, select }),
        this.prisma.prestadores_servico.findMany({ where, select }),
        pessoasMigrationEnabled(this.prisma)
          ? this.prisma.pessoas.findMany({ where, select })
          : Promise.resolve([] as { id: number; face_id: string | null }[]),
      ]);
      const alvos = [
        ...moradores.map((p) => ({ faceId: p.face_id!, externalId: `morador_${p.id}` })),
        ...visitantes.map((p) => ({ faceId: p.face_id!, externalId: `visitante_${p.id}` })),
        ...prestadores.map((p) => ({ faceId: p.face_id!, externalId: `prestador_servico_${p.id}` })),
        ...(pessoas ?? []).map((p) => ({ faceId: p.face_id!, externalId: `pessoa_${p.id}` })),
        // Usuários de PIN/QR deste aparelho (ID = PIN), pelo que gravamos.
        ...(await this.credenciaisFacial.idsNoDevice(device.id)).map((id) => ({ faceId: id, externalId: id })),
      ];
      const falhas: string[] = [];
      for (const a of alvos) {
        try {
          await this.client.removePerson(config, a.faceId, a.externalId);
        } catch (e: any) {
          falhas.push(a.externalId);
          this.logger.warn(
            `Limpeza do terminal ${device.id}: ${mascararCredencial(a.externalId)}: ${mascararCredencial(e?.message ?? e)}`,
          );
        }
      }
      if (falhas.length > 0) {
        throw new Error(
          `${falhas.length} de ${alvos.length} rosto(s) não saíram (${falhas.slice(0, 5).map(mascararCredencial).join(', ')})`,
        );
      }
      await this.credenciaisFacial
        .marcarTodasRemovidasDoDevice(device.id)
        .catch((e: any) => this.logger.warn(`Credenciais do terminal ${device.id} não marcadas: ${e?.message ?? e}`));
      return { rostos_removidos: alvos.length };
    } catch (e: any) {
      throw new ConflictException(
        `Não foi possível apagar os rostos do terminal "${device.nome}": ${mascararCredencial(e?.message ?? e)}. ` +
          'Fora de operação, ele deixaria de ser limpo e quem perdeu o acesso continuaria entrando. Confira o agente e o terminal e tente de novo.',
      );
    }
  }

  private async assertUmGuaritaPorCondominio(idCondominio: number, ignorarId?: number) {
    const outros = await this.prisma.facial_Devices.count({
      where: {
        id_condominio: Number(idCondominio),
        tipo: TIPO_GUARITA,
        ativo: 1,
        ...(ignorarId !== undefined ? { id: { not: ignorarId } } : {}),
      },
    });
    if (outros > 0) throw new BadRequestException(MSG_UM_GUARITA);
  }

  /**
   * Dois cadastros ATIVOS do MESMO TIPO apontando para o mesmo aparelho (mesmo
   * ip:porta, ou mesmo MAC) no condomínio: os comandos e os eventos se
   * misturam. Recusa.
   *
   * Tipo diferente no mesmo endereço/MAC é permitido de propósito: é como se
   * cadastra o relé do próprio terminal facial como botoeira/catraca, para um
   * leitor de tag acioná-lo.
   *
   * Vale SÓ para terminal facial. Em leitor e abertura o endereço não
   * identifica o aparelho: duas antenas (entrada e saída) da mesma
   * controladora só fazem push, com o mesmo ip:porta/MAC e tokens diferentes;
   * dois relés da mesma placa idem. O "IP" de simulador ('sim'/'simulador')
   * também não é endereço — vários simuladores usam o mesmo valor.
   */
  private async assertDispositivoNaoDuplicado(alvo: {
    idCondominio: number;
    tipo: string;
    ip?: string;
    porta?: number;
    mac?: string | null;
    ignorarId?: number;
  }) {
    if (alvo.tipo !== 'facial') return;
    const outro = alvo.ignorarId !== undefined ? { id: { not: alvo.ignorarId } } : {};
    const ipDeSimulador = alvo.ip === 'sim' || alvo.ip === 'simulador';
    if (alvo.ip !== undefined && alvo.porta !== undefined && !ipDeSimulador) {
      const mesmoEndereco = await this.prisma.facial_Devices.findFirst({
        where: {
          id_condominio: alvo.idCondominio,
          ativo: 1,
          tipo: alvo.tipo,
          ip: alvo.ip,
          porta: alvo.porta,
          ...outro,
        },
        select: { nome: true },
      });
      if (mesmoEndereco) {
        throw new BadRequestException(
          `Já existe o dispositivo "${mesmoEndereco.nome}" do tipo ${alvo.tipo} nesse endereço (${alvo.ip}:${alvo.porta}).`,
        );
      }
    }
    if (alvo.mac) {
      const mesmoMac = await this.prisma.facial_Devices.findFirst({
        where: {
          id_condominio: alvo.idCondominio,
          ativo: 1,
          tipo: alvo.tipo,
          mac: alvo.mac,
          ...outro,
        },
        select: { nome: true },
      });
      if (mesmoMac) {
        throw new BadRequestException(
          `Já existe o dispositivo "${mesmoMac.nome}" do tipo ${alvo.tipo} com esse MAC (${alvo.mac}).`,
        );
      }
    }
  }

  /**
   * Carga completa de rostos SÓ do terminal informado, em segundo plano.
   *
   * "Pendente" é por pessoa, não por aparelho: sem isto o 2º facial do
   * condomínio (ou um reativado/reendereçado) ficava vazio até alguém clicar
   * em "Sincronizar rostos", porque todo mundo já estava 'synced' pelo 1º.
   * Nunca bloqueia nem derruba o cadastro: erro só vai para o log.
   *
   * O terminal fica marcado com CARGA PENDENTE (`ultima_sincr = null`, que é
   * "nunca recebeu carga" e vale para todas as instâncias). Só inicia agora se
   * o agente já está em contato com ele — no cadastro de um terminal novo
   * nunca está (o heartbeat por device só chega no próximo poll): a carga
   * falhava para todos e rebaixava para 'pending' quem seguia válido nos
   * outros terminais. Offline, quem dispara é a reconexão (AgentController) ou
   * o `tickSyncRetry`. Quem tira a marca é a carga concluída
   * (`syncAllForCondominio` restrito).
   */
  private agendarCargaDoTerminal(
    device: {
      id: number;
      id_condominio: number;
      tipo: string;
      ativo: number;
      ultima_sincr?: Date | null;
    },
    motivo: string,
  ) {
    if (device.tipo !== 'facial' || device.ativo !== 1) return;
    const online = !!this.agent?.isOnline?.(device.id);
    void Promise.resolve()
      .then(async () => {
        // Terminal recém-criado já nasce com ultima_sincr nulo.
        if (device.ultima_sincr != null) {
          await this.prisma.facial_Devices.update({
            where: { id: device.id },
            data: { ultima_sincr: null },
          });
        }
        if (!online) {
          this.logger.log(
            `Carga de rostos do terminal ${device.id} (${motivo}) fica PENDENTE: o agente ainda não está em contato com ele — inicia sozinha na reconexão.`,
          );
          return { adiada: true };
        }
        return this.syncAllForCondominio(device.id_condominio, { deviceIds: [device.id] });
      })
      .then((r: any) => {
        if (r?.started) {
          this.logger.log(
            `Carga de rostos do terminal ${device.id} iniciada (${motivo}): ${r.total} pessoa(s)`,
          );
        } else if (r?.alreadyRunning) {
          this.logger.warn(
            `Carga de rostos do terminal ${device.id} (${motivo}) NÃO iniciada: já há uma sincronização em massa rodando no condomínio ${device.id_condominio}. Use "Sincronizar rostos" depois que ela terminar.`,
          );
        } else if (r?.skipped) {
          this.logger.warn(
            `Carga de rostos do terminal ${device.id} (${motivo}) não iniciada: ${r.reason}`,
          );
        }
      })
      .catch((e: any) =>
        this.logger.warn(
          `Carga de rostos do terminal ${device.id} (${motivo}) falhou: ${e?.message ?? e}`,
        ),
      );
  }

  async createDevice(dto: CreateDeviceDto, operador?: JwtPayload) {
    const campos = this.validarCamposDispositivo(dto, { criando: true });
    const ehGuarita = campos.tipo === TIPO_GUARITA;
    const ip = validarIpDispositivo(dto.ip);
    const porta = validarPortaDispositivo(dto.porta ?? (ehGuarita ? PORTA_PADRAO_GUARITA : 80));
    const palavraGuarita = ehGuarita ? validarPalavraGuarita(dto.api_password) : undefined;
    if (ehGuarita) await this.assertUmGuaritaPorCondominio(dto.id_condominio);
    await this.assertAreaDoCondominio(dto.id_area_social, dto.id_condominio);
    const mac = normalizarMac(dto.mac ?? null);
    await this.assertDispositivoNaoDuplicado({
      idCondominio: dto.id_condominio,
      tipo: campos.tipo ?? 'facial',
      ip,
      porta,
      mac,
    });
    const token = crypto.randomBytes(32).toString('hex');
    const created = await this.prisma.facial_Devices.create({
      data: {
        id_condominio: dto.id_condominio,
        nome: campos.nome as string,
        tipo: campos.tipo ?? 'facial',
        sentido: campos.sentido ?? 'auto',
        confianca_minima: campos.confianca_minima ?? 0,
        fabricante: campos.fabricante as string,
        modelo: dto.modelo ?? null,
        ip,
        porta,
        api_user: ehGuarita ? null : dto.api_user ?? null,
        api_password: encryptSecret(ehGuarita ? palavraGuarita ?? null : dto.api_password ?? null),
        id_area_social: dto.id_area_social ?? null,
        webhook_token: token,
        mac,
        numero_serie:
          typeof dto.numero_serie === 'string' && dto.numero_serie.trim()
            ? dto.numero_serie.trim().slice(0, 64)
            : null,
      },
    });
    await this.auditoria.registrar({
      id_condominio: dto.id_condominio,
      usuario_nome: operador?.nome ?? 'sistema',
      acao: 'DEVICE_CHANGE',
      modulo: 'facial',
      entidade_id: created.id,
      descricao: `Cadastrou dispositivo "${created.nome}" (${created.tipo})`,
      detalhes: {
        tipo: created.tipo,
        fabricante: created.fabricante,
        ip: created.ip,
      },
    });

    // Controle de acesso por reserva, como no updateDevice — mas na criação só
    // LIGA. A tela manda `false` por padrão; aplicar o "desligado" aqui tiraria
    // o controle de uma área que já o tinha por outro terminal (e re-enrolaria
    // todos os moradores nela). Desligar continua sendo pela edição.
    if (dto.controle_acesso_facial && created.id_area_social != null) {
      const idArea = created.id_area_social;
      await this.prisma.areas_Sociais.update({
        where: { id: idArea },
        data: { controle_acesso_facial: 1 },
      });
      this.reconcileAreaGating(idArea).catch((e) =>
        this.logger.warn(`reconcileAreaGating ${idArea}: ${e?.message ?? e}`),
      );
    }

    this.agendarCargaDoTerminal(created, 'terminal cadastrado');

    return { ...created, api_password: decryptSecret(created.api_password) };
  }

  /**
   * Gera um webhook_token NOVO para o dispositivo, invalidando o anterior
   * imediatamente (URL de webhook vazada em screenshot/log deixa de valer).
   * Auditado. Quem usa o token antigo (aparelho com push configurado ou o
   * Agente Local em modo por-device) precisa ser reconfigurado — o portal
   * avisa antes de confirmar.
   */
  async rotateWebhookToken(id: number, operador?: JwtPayload) {
    const device = await this.getDevice(id);
    const token = crypto.randomBytes(32).toString('hex');
    await this.prisma.facial_Devices.update({
      where: { id },
      data: { webhook_token: token },
    });
    await this.auditoria.registrar({
      id_condominio: device.id_condominio,
      usuario_nome: operador?.nome ?? 'sistema',
      acao: 'DEVICE_CHANGE',
      modulo: 'facial',
      entidade_id: id,
      descricao: `Rotacionou o token de webhook do dispositivo "${device.nome}" (token anterior invalidado)`,
      detalhes: { tipo: device.tipo, fabricante: device.fabricante },
    });
    return { ok: true, webhook_token: token };
  }

  async updateDevice(id: number, dto: UpdateDeviceDto, operador?: JwtPayload) {
    const antes = await this.getDevice(id);
    const campos = this.validarCamposDispositivo(dto, { criando: false, tipoAtual: antes.tipo });
    // Guarita: a tela nunca reexibe a palavra de autorização, então reenviar o
    // formulário com o campo vazio NÃO apaga a palavra gravada (só um valor
    // novo a substitui).
    const ehGuarita = (campos.tipo ?? antes.tipo) === TIPO_GUARITA;
    const palavraGuarita =
      ehGuarita && dto.api_password !== undefined && dto.api_password !== null && dto.api_password !== ''
        ? validarPalavraGuarita(dto.api_password)
        : undefined;
    // Virando Guarita sem palavra nova: a senha herdada do aparelho antigo só
    // serve se for uma palavra válida (1–15 caracteres 0x20–0x7D).
    if (ehGuarita && antes.tipo !== TIPO_GUARITA && palavraGuarita === undefined && antes.api_password) {
      try {
        validarPalavraGuarita(antes.api_password);
      } catch {
        throw new BadRequestException(
          'A senha deste aparelho não serve como palavra de autorização do Guarita. Informe a palavra (até 15 caracteres, sem acento) ou deixe em branco.',
        );
      }
    }
    const trocaSenha = ehGuarita ? palavraGuarita !== undefined : dto.api_password !== undefined;
    const ip = dto.ip !== undefined ? validarIpDispositivo(dto.ip) : undefined;
    const porta = dto.porta !== undefined ? validarPortaDispositivo(dto.porta ?? 80) : undefined;
    await this.assertAreaDoCondominio(dto.id_area_social, antes.id_condominio);

    // Duplicado: só confere quando o endereço ou o TIPO muda, ou o dispositivo
    // é reativado. A tela reenvia o form inteiro a cada edição — conferir
    // sempre travaria a edição de cadastros antigos que já estavam duplicados.
    // (A regra é por tipo: trocar o tipo pode criar um duplicado sem mexer no
    // endereço.)
    const ipFinal = ip ?? antes.ip;
    const portaFinal = porta ?? antes.porta;
    const tipoFinal = campos.tipo ?? antes.tipo;
    const ativoFinal = dto.ativo !== undefined ? (dto.ativo ? 1 : 0) : antes.ativo;
    const reativou = antes.ativo !== 1 && ativoFinal === 1;
    if (tipoFinal === TIPO_GUARITA && ativoFinal === 1 && (antes.tipo !== TIPO_GUARITA || reativou)) {
      await this.assertUmGuaritaPorCondominio(antes.id_condominio, id);
    }
    // G5: Guarita que deixa de valer (desativado ou trocado de tipo) congela a
    // fila — o agente só busca a de Guarita ativo — e as remoções de
    // ex-moradores param com o controle ainda abrindo o portão.
    if (antes.tipo === TIPO_GUARITA && antes.ativo === 1 && (ativoFinal !== 1 || tipoFinal !== TIPO_GUARITA)) {
      await this.assertGuaritaSemRemocoesPendentes(id);
    }
    const mudouEndereco = ipFinal !== antes.ip || portaFinal !== antes.porta;
    const mudouTipo = tipoFinal !== antes.tipo;
    if (ativoFinal === 1 && (mudouEndereco || mudouTipo || reativou)) {
      await this.assertDispositivoNaoDuplicado({
        idCondominio: antes.id_condominio,
        tipo: tipoFinal,
        ip: ipFinal,
        porta: portaFinal,
        mac: reativou || mudouTipo ? antes.mac : null,
        ignorarId: id,
      });
    }
    // T1: terminal facial ativo que deixa de valer (desativado ou trocado de
    // tipo) sai sem rostos — ANTES do update, enquanto o agente ainda fala com ele.
    let limpeza: Record<string, unknown> | undefined;
    if (antes.tipo === 'facial' && antes.ativo === 1 && (ativoFinal !== 1 || tipoFinal !== 'facial')) {
      limpeza = await this.limparRostosDoTerminalQueSai(antes);
    }

    const atual = await this.prisma.facial_Devices.update({
      where: { id },
      data: {
        ...(campos.nome !== undefined && { nome: campos.nome }),
        ...(campos.tipo !== undefined && { tipo: campos.tipo }),
        ...(campos.sentido !== undefined && { sentido: campos.sentido }),
        ...(campos.confianca_minima !== undefined && {
          confianca_minima: campos.confianca_minima,
        }),
        ...(campos.fabricante !== undefined && { fabricante: campos.fabricante }),
        ...(dto.modelo !== undefined && { modelo: dto.modelo }),
        ...(ip !== undefined && { ip }),
        ...(porta !== undefined && { porta }),
        ...(dto.api_user !== undefined && { api_user: dto.api_user }),
        ...(trocaSenha && {
          api_password: encryptSecret(ehGuarita ? palavraGuarita ?? null : dto.api_password ?? null),
        }),
        ...(dto.id_area_social !== undefined && {
          id_area_social: dto.id_area_social,
        }),
        ...(dto.ativo !== undefined && { ativo: dto.ativo ? 1 : 0 }),
      },
    });
    // Detalha o que mudou (campos sensíveis: ip/porta/tipo/api_user — mudança
    // pode redirecionar a abertura para hardware diferente).
    const diff: Record<string, { de: any; para: any }> = {};
    for (const k of [
      'nome',
      'tipo',
      'sentido',
      'confianca_minima',
      'fabricante',
      'modelo',
      'ip',
      'porta',
      'api_user',
      'ativo',
      'id_area_social',
    ] as const) {
      if (dto[k] !== undefined && (antes as any)[k] !== (atual as any)[k]) {
        diff[k] = { de: (antes as any)[k], para: (atual as any)[k] };
      }
    }
    if (trocaSenha)
      diff['api_password'] = { de: '***', para: '***' };
    // T2: o controle por reserva mora na área, mas é ligado/desligado por aqui.
    if (dto.controle_acesso_facial !== undefined && atual.id_area_social != null) {
      const novo = dto.controle_acesso_facial ? 1 : 0;
      if (antes.controle_acesso_facial !== novo) {
        diff['controle_acesso_facial'] = { de: antes.controle_acesso_facial, para: novo };
      }
    }
    await this.auditoria.registrar({
      id_condominio: atual.id_condominio,
      usuario_nome: operador?.nome ?? 'sistema',
      acao: 'DEVICE_CHANGE',
      modulo: 'facial',
      entidade_id: id,
      descricao: `Alterou dispositivo "${atual.nome}"`,
      detalhes: { changes: diff, ...limpeza },
    });

    // Nome ou tipo mudou: o chamado de offline com a descrição antiga não
    // casaria mais com o monitor (que abriria outro) e ficaria aberto.
    if (atual.nome !== antes.nome || (atual.tipo || 'facial') !== (antes.tipo || 'facial')) {
      await this.fecharChamadosOffline(
        antes,
        `Encerrado automaticamente: o dispositivo foi renomeado para "${atual.nome}".`,
      );
    }

    // Controle de acesso por reserva: aplica na ÁREA vinculada e reconcilia
    // (remove/re-enrola moradores conforme ligar/desligar).
    if (dto.controle_acesso_facial !== undefined && atual.id_area_social != null) {
      const valor = dto.controle_acesso_facial ? 1 : 0;
      await this.prisma.areas_Sociais.update({
        where: { id: atual.id_area_social },
        data: { controle_acesso_facial: valor },
      });
      this.reconcileAreaGating(atual.id_area_social).catch((e) =>
        this.logger.warn(`reconcileAreaGating ${atual.id_area_social}: ${e?.message ?? e}`),
      );
    }

    // Terminal facial reativado, que passou a ser OUTRO aparelho (endereço ou
    // fabricante trocado), ou que VIROU facial agora (tipo trocado): precisa
    // receber todo mundo de novo.
    // T2: terminal que DEIXOU de ser de área também — a regra de reserva tirou
    // dele os moradores sem reserva, e a reconciliação acima só roda com área.
    const saiuDaArea = antes.id_area_social != null && atual.id_area_social == null;
    if (
      reativou ||
      saiuDaArea ||
      (mudouTipo && atual.tipo === 'facial') ||
      atual.ip !== antes.ip ||
      atual.porta !== antes.porta ||
      // Só a troca REAL de marca conta: regravar "Intelbras" como "intelbras"
      // (forma padronizada) não é outro aparelho.
      normalizarFabricante(atual.fabricante) !==
        normalizarFabricante(antes.fabricante)
    ) {
      this.agendarCargaDoTerminal(
        atual,
        reativou
          ? 'terminal reativado'
          : saiuDaArea
            ? 'terminal desvinculado da área'
            : 'endereço/fabricante/tipo alterado',
      );
    }

    return { ...atual, api_password: decryptSecret(atual.api_password) };
  }

  /**
   * Reconcilia o gating de uma área ao ligar/desligar `controle_acesso_facial`.
   * LIGADO: remove do(s) terminal(is) da área todos os moradores SEM reserva
   * vigente e enrola os reservados (janela). DESLIGADO: re-enrola todos os
   * moradores do condomínio nesses terminais (restaura acesso). Os syncs rodam
   * em sequência (aguardados): remover, enrolar reservados e enrolar a
   * administração não disputam o mesmo terminal. Fire-and-forget nos chamadores.
   */
  async reconcileAreaGating(idArea: number) {
    if (FACIAL_DISABLED || !this.prisma.isConnected) return;
    const area = await this.prisma.areas_Sociais.findUnique({ where: { id: Number(idArea) } });
    if (!area) return;
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_area_social: Number(idArea), ativo: 1, tipo: 'facial' },
    });
    if (devices.length === 0) return;

    if (area.controle_acesso_facial !== 1) {
      // Desligou → re-enrola todos os moradores do condomínio nesses terminais.
      const moradores = await this.prisma.moradores.findMany({
        where: { id_condominio: area.id_condominio },
        select: { id: true },
      });
      const deviceIds = devices.map((d) => d.id);
      for (const m of moradores) {
        await this.syncMorador(m.id, { deviceIds }).catch((e) =>
          this.logger.warn(`reconcile re-enroll morador ${m.id}: ${e?.message ?? e}`),
        );
      }
      return;
    }

    // Ligou → conjunto reservado (aptos com reserva aprovada vigente/futura).
    // "Hoje" em Brasília: em UTC, depois das 21h locais as reservas da noite
    // de hoje saíam do conjunto e quem estava na área era removido (F1).
    const reservas = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: { id_area_social: Number(idArea), status: 'aprovado', data: { gte: hojeBrasilia() } },
      select: { id: true, id_apartamento: true },
    });
    const aptosReservados = [...new Set(reservas.map((r) => r.id_apartamento))];
    const usersReservados = aptosReservados.length
      ? await this.prisma.apartamentos_Users.findMany({
          where: { id_apto: { in: aptosReservados } },
          select: { id_user: true },
        })
      : [];
    const userIds = usersReservados.map((u) => u.id_user);
    const moradoresReservados = userIds.length
      ? await this.prisma.moradores.findMany({
          where: { id_user: { in: userIds }, id_condominio: area.id_condominio },
          select: { id: true },
        })
      : [];
    const reservadoSet = new Set(moradoresReservados.map((m) => m.id));

    // Remove do terminal quem NÃO tem reserva vigente — EXCETO funcionários
    // (administração acessa qualquer terminal, mesmo com a regra de reserva).
    const todos = await this.prisma.moradores.findMany({
      where: { id_condominio: area.id_condominio },
      select: { id: true, face_id: true, tipo: true },
    });
    for (const device of devices) {
      for (const m of todos) {
        const ehFuncionario = (m.tipo ?? '').toLowerCase() === 'funcionario';
        if (ehFuncionario || reservadoSet.has(m.id)) continue;
        try {
          await this.client.removePerson(this.toConfig(device), m.face_id ?? `morador_${m.id}`, `morador_${m.id}`);
        } catch (e: any) {
          this.logger.warn(`reconcile remove morador ${m.id} device ${device.id}: ${e?.message ?? e}`);
        }
      }
    }
    // Enrola os reservados (com a janela da reserva vigente ou próxima de
    // cada apto — uma por apto, não uma por reserva).
    for (const idApto of aptosReservados) {
      await this.syncReservaAreaApto(Number(idArea), idApto, area, {
        perdeuReserva: false,
        rotulo: `reconcile área ${idArea} apto ${idApto}`,
      }).catch((e) => this.logger.warn(`reconcile enroll área ${idArea} apto ${idApto}: ${e?.message ?? e}`));
    }

    // Garante que os FUNCIONÁRIOS (administração) fiquem enrolados no terminal:
    // moradores tipo='funcionario' + prestadores de serviço (com foto).
    const deviceIds = devices.map((d) => d.id);
    for (const m of todos) {
      if ((m.tipo ?? '').toLowerCase() === 'funcionario') {
        await this.syncMorador(m.id, { deviceIds }).catch((e) =>
          this.logger.warn(`reconcile enroll funcionario-morador ${m.id}: ${e?.message ?? e}`),
        );
      }
    }
    const prestadores = await this.prisma.prestadores_servico.findMany({
      where: { id_condominio: area.id_condominio, foto_pessoa: { not: null } },
      select: { id: true },
    });
    for (const p of prestadores) {
      await this.syncPrestadorServico(p.id, { deviceIds }).catch((e) =>
        this.logger.warn(`reconcile enroll prestador ${p.id}: ${e?.message ?? e}`),
      );
    }
  }

  async removeDevice(id: number, operador?: JwtPayload) {
    const device = await this.getDevice(id);

    // fk_acfac_device (RESTRICT) protege o histórico de acessos: um terminal
    // que já registrou algum evento não pode ser apagado, senão o Prisma
    // estoura P2003 com uma mensagem de constraint crua para o operador.
    const totalAcessos = await this.prisma.acessos_Facial.count({
      where: { id_device: id },
    });
    if (totalAcessos > 0) {
      await this.auditoria.registrar({
        id_condominio: device.id_condominio,
        usuario_nome: operador?.nome ?? 'sistema',
        acao: 'DEVICE_CHANGE',
        modulo: 'facial',
        entidade_id: id,
        descricao: `Tentativa de remover dispositivo "${device.nome}" recusada: ${totalAcessos} acesso(s) registrado(s)`,
        detalhes: { tipo: device.tipo, ip: device.ip, totalAcessos },
      });
      // O texto vai direto para o card do console: sem jargão de banco, e sem
      // mandar desativar um terminal que já está desativado.
      throw new ConflictException(
        `Este terminal tem ${totalAcessos} acesso(s) registrado(s) e não pode ser excluído, pois o histórico de acessos deve ser preservado. ` +
          (device.ativo === 0
            ? 'Ele já está desativado: fora de operação, o agente não fala mais com ele, e o cadastro fica na lista só para guardar o histórico.'
            : 'Para tirá-lo de operação, use "Desativar": o terminal sai de uso sem apagar o histórico.'),
      );
    }

    // fk_delivery_pedido_device (RESTRICT): pedidos de entrega no portão
    // (selfie, horários) são histórico do condomínio, como os acessos.
    const totalPedidosPortao = await (this.prisma as any).deliveryPedidosPortao.count({ where: { id_device: id } });
    if (totalPedidosPortao > 0) throw new ConflictException(MSG_DEVICE_COM_ENTREGAS);

    if (device.tipo === TIPO_GUARITA) await this.prepararExclusaoDoGuarita(id);
    // T1: terminal facial ativo sai sem rostos — antes do delete, enquanto o
    // agente ainda fala com ele (excluído, nenhuma manutenção o alcança mais).
    const limpeza =
      device.tipo === 'facial' && device.ativo === 1 ? await this.limparRostosDoTerminalQueSai(device) : undefined;

    try {
      await this.prisma.facial_Devices.delete({ where: { id } });
    } catch (err: any) {
      // Pedido gravado entre a contagem e o delete.
      if (err?.code === 'P2003' && String(err?.meta?.field_name ?? '').includes('delivery_pedido')) {
        throw new ConflictException(MSG_DEVICE_COM_ENTREGAS);
      }
      throw err;
    }
    await this.auditoria.registrar({
      id_condominio: device.id_condominio,
      usuario_nome: operador?.nome ?? 'sistema',
      acao: 'DEVICE_CHANGE',
      modulo: 'facial',
      entidade_id: id,
      descricao: `Removeu dispositivo "${device.nome}"`,
      detalhes: {
        tipo: device.tipo,
        ip: device.ip,
        ...limpeza,
      },
    });
    await this.fecharChamadosOffline(device, 'Encerrado automaticamente: o dispositivo foi excluído.');
    return { ok: true };
  }

  /**
   * "Testar conexão": além do sim/não (`online`, que a tela já usa), diz POR
   * QUÊ falhou (`motivo`/`detalhe`) e traz a `mensagem` pronta para o operador.
   *
   * Agente Local fora do ar (ou marca que nem fala HTTP) não diz nada sobre o
   * APARELHO: nesses casos não grava a transição de status — marcar o aparelho
   * como offline abriria ocorrência indevida.
   */
  async testDevice(id: number): Promise<{
    online: boolean;
    motivo: MotivoDiagnostico | null;
    detalhe?: string;
    mensagem: string;
  }> {
    const device = await this.getDevice(id);
    // Módulo Guarita: a conexão é UMA sessão TCP mantida pelo agente; testar
    // abrindo outra (ou por HTTP direto) derrubaria/ocuparia a porta. A
    // resposta sai do último estado que o agente reportou (POST .../estado).
    if (device.tipo === TIPO_GUARITA) return this.testarGuaritaPeloEstado(device);
    const diagnostico = await this.client.diagnosticar(this.toConfig(device));
    const online = diagnostico.ok === true;
    const motivo = online ? null : (diagnostico.motivo ?? 'sem_resposta');
    if (motivo !== 'agente_offline' && motivo !== 'marca_sem_http') {
      await this.handleDeviceStatusTransition(device, online, true);
    }
    return {
      online,
      motivo,
      ...(diagnostico.detalhe ? { detalhe: diagnostico.detalhe } : {}),
      mensagem: motivo === null ? MENSAGEM_DIAGNOSTICO_OK : MENSAGENS_DIAGNOSTICO[motivo],
    };
  }

  /** "Testar conexão" do Guarita: só lê o estado guardado (chave guarita:estado:<id>, GuaritaAgenteService). */
  private async testarGuaritaPeloEstado(device: { id: number }): Promise<{
    online: boolean;
    motivo: MotivoDiagnostico | null;
    detalhe?: string;
    mensagem: string;
  }> {
    const estado = (
      await this.estado.obter<{ conectado: boolean; autorizado: boolean; erro: string | null; recebido_em: string }>(
        `guarita:estado:${device.id}`,
      )
    )?.valor;
    if (!estado) {
      const agenteOnline = !!this.agent?.isOnline?.(device.id);
      return agenteOnline
        ? {
            online: false,
            motivo: 'sem_resposta',
            detalhe: 'O agente ainda não informou o estado do Guarita.',
            mensagem: 'O Agente Local ainda não informou o estado da conexão com o Guarita. Aguarde um minuto e teste de novo.',
          }
        : { online: false, motivo: 'agente_offline', mensagem: MENSAGENS_DIAGNOSTICO.agente_offline };
    }
    if (estado.conectado && estado.autorizado) {
      return { online: true, motivo: null, mensagem: 'O Guarita está conectado ao Agente Local.' };
    }
    if (estado.conectado === false && estado.autorizado === false && /recusad|negad/i.test(estado.erro ?? '')) {
      return {
        online: false,
        motivo: 'credencial_invalida',
        ...(estado.erro ? { detalhe: estado.erro } : {}),
        mensagem: 'O Guarita recusou a palavra de autorização. Confira a palavra cadastrada.',
      };
    }
    return {
      online: false,
      motivo: 'sem_resposta',
      ...(estado.erro ? { detalhe: estado.erro } : {}),
      mensagem: 'O Agente Local não está conectado ao Guarita. Confira o IP, a porta e se outro programa está usando a conexão.',
    };
  }

  /**
   * Captura uma foto da CÂMERA do terminal facial (para usar no cadastro).
   * Devolve um data URL JPEG pronto para virar foto_pessoa.
   */
  async captureSnapshot(id: number) {
    const device = await this.getDevice(id);
    const imageBase64 = await this.client.captureSnapshot(this.toConfig(device));
    return { foto: `data:image/jpeg;base64,${imageBase64}` };
  }

  /**
   * Captura da câmera de UM terminal facial do condomínio (escolhe um online),
   * para o cadastro de morador/visitante sem precisar escolher o aparelho.
   */
  async captureSnapshotForCondominio(idCondominio: number) {
    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: idCondominio,
        ativo: 1,
        tipo: 'facial',
        fabricante: { in: [...FABRICANTES_COM_CAMERA] },
      },
    });
    const device = devices.find((d) => this.agent.isOnline(d.id)) ?? devices[0];
    if (!device) {
      throw new BadRequestException(
        'Nenhum terminal facial com câmera disponível para captura.',
      );
    }
    const imageBase64 = await this.client.captureSnapshot(this.toConfig(device));
    return { foto: `data:image/jpeg;base64,${imageBase64}` };
  }

  /** Console: o terminal lê QR no facial? 'le' | 'nao_le' sobrescreve o padrão da família; null volta ao padrão. */
  async definirQrNoFacial(id: number, valor: 'le' | 'nao_le' | null, operador?: JwtPayload) {
    if (valor !== null && valor !== 'le' && valor !== 'nao_le') {
      throw new BadRequestException("qr_no_facial deve ser 'le', 'nao_le' ou null.");
    }
    const device = await this.getDevice(id);
    if (device.tipo !== 'facial') {
      throw new BadRequestException('Só terminais faciais têm leitura de QR no facial.');
    }
    await this.prisma.facial_Devices.update({ where: { id }, data: { qr_no_facial: valor } });
    await this.auditoria.registrar({
      id_condominio: device.id_condominio,
      usuario_nome: operador?.nome ?? 'sistema',
      acao: 'DEVICE_CHANGE',
      modulo: 'facial',
      entidade_id: id,
      descricao: `QR no facial do terminal "${device.nome}": ${valor ?? 'padrão da família'}`,
      detalhes: { qr_no_facial: valor },
    });
    return { ok: true, qr_no_facial: valor };
  }

  /**
   * Console: o que o terminal aceita de credencial (PIN/QR) e os PINs recusados por conflito
   * (ID já existente no aparelho). Os IDs saem mascarados — nunca o PIN inteiro.
   */
  async credencialDoTerminal(id: number) {
    const device = await this.getDevice(id);
    // C1: sem o agente novo, o terminal é "só rosto" — o console avisa para atualizar o agente.
    const agenteCredencial = await this.agenteFalaCredencial(device.id_condominio);
    const cap = agenteCredencial === false ? SEM_CREDENCIAL : capacidadeCredencial(device);
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: id, status: 'conflito' },
      select: { id_no_aparelho: true },
      orderBy: { id: 'desc' },
      take: 200,
    });
    const unicos = [...new Set((linhas ?? []).map((l) => String(l.id_no_aparelho)))];
    return {
      pin_no_facial: cap.senha ?? 'nao_suportado',
      qr_no_facial: cap.qr ? 'le' : 'nao_le',
      qr_forcado: device.qr_no_facial === 'le' || device.qr_no_facial === 'nao_le' ? device.qr_no_facial : null,
      conflitos: { total: unicos.length, ids: unicos.slice(0, 20).map((v) => `****${v.slice(-2)}`) },
      agente_credencial: agenteCredencial,
      aviso_agente:
        device.tipo === 'facial' && agenteCredencial === false ? 'Atualize o Agente Local para usar PIN/QR no facial' : null,
    };
  }

  /** C1: o último agente do condomínio declarou `credencial_facial`? null = não se sabe (trata como fora). */
  private async agenteFalaCredencial(idCondominio: number): Promise<boolean | null> {
    try {
      const r = await this.agent?.agenteFalaCredencial?.(Number(idCondominio));
      return r === true ? true : r === false ? false : null;
    } catch {
      return null;
    }
  }

  /** Console: lê/ajusta o modo de verificação do terminal pelo Agente Local. */
  async modoVerificacaoDoTerminal(id: number, acao: 'ler' | 'ajustar', operador?: JwtPayload) {
    if (acao !== 'ler' && acao !== 'ajustar') {
      throw new BadRequestException("acao deve ser 'ler' ou 'ajustar'.");
    }
    const device = await this.getDevice(id);
    if (device.tipo !== 'facial') {
      throw new BadRequestException('Só terminais faciais têm modo de verificação.');
    }
    let r;
    try {
      r = await this.client.modoVerificacao(this.toConfig(device), acao);
    } catch (e: any) {
      throw new BadRequestException(e?.message ?? 'Não foi possível falar com o terminal.');
    }
    if (acao === 'ajustar') {
      await this.auditoria.registrar({
        id_condominio: device.id_condominio,
        usuario_nome: operador?.nome ?? 'sistema',
        acao: 'DEVICE_CHANGE',
        modulo: 'facial',
        entidade_id: id,
        descricao: `Ajustou o modo de verificação do terminal "${device.nome}" para aceitar senha/cartão (resultado: ${r.ok ? 'ok' : 'falha'})`,
        detalhes: { ok: !!r.ok },
      });
    }
    return r;
  }

  async triggerDevice(id: number, operador?: JwtPayload) {
    const device = await this.getDevice(id);
    if (device.tipo !== 'botoeira' && device.tipo !== 'catraca') {
      throw new BadRequestException(
        'Apenas dispositivos do tipo Botoeira ou Catraca podem ser acionados remotamente.',
      );
    }
    // T3: desativado está fora de operação — também para a abertura manual.
    if (device.ativo !== 1) {
      throw new BadRequestException('Este dispositivo está desativado. Reative-o antes de acioná-lo.');
    }
    const result = await this.client.triggerRelay(this.toConfig(device));

    const nomeOperador = operador?.nome ?? 'Operador (Portal Web)';

    // Sempre registra o evento — sucesso vira 'acionado_manual', falha vira
    // 'falha_acionamento' (auditável). O operador NÃO pode pensar que abriu
    // quando não abriu.
    await this.registrarEvento(device, {
      face_id: 'trigger_manual',
      tipo_pessoa: 'operador',
      id_pessoa: operador?.sub ?? null,
      nome_pessoa: result.ok ? nomeOperador : `${nomeOperador} (FALHA)`,
      evento: result.ok ? 'acionado_manual' : 'falha_acionamento',
      refs: { origem: 'manual', ...refsDoOperador(operador) },
    });

    // Auditoria estruturada — quem, quando, qual porta, sucesso/falha.
    // Essencial para responder "quem abriu a porta às 3h da manhã?".
    await this.auditoria.registrar({
      id_condominio: device.id_condominio,
      usuario_nome: nomeOperador,
      acao: 'MANUAL_OVERRIDE',
      modulo: 'facial',
      entidade_id: device.id,
      descricao: result.ok
        ? `Acionou manualmente ${device.tipo} "${device.nome}"`
        : `FALHA ao acionar ${device.tipo} "${device.nome}"`,
      detalhes: {
        device_nome: device.nome,
        device_tipo: device.tipo,
        device_ip: device.ip,
        success: result.ok,
        statusCode: result.statusCode,
        error: result.error,
      },
    });

    if (!result.ok) {
      // 502 Bad Gateway: nosso backend OK, mas o hardware downstream falhou
      throw new BadRequestException(
        result.error
          ? `Falha ao acionar dispositivo: ${result.error}`
          : `Falha ao acionar dispositivo (HTTP ${result.statusCode ?? 'sem resposta'}).`,
      );
    }

    return { ok: true };
  }

  /**
   * Abre um dispositivo por decisão da nuvem (QR dinâmico já validado, passe
   * do entregador). Assinatura combinada com o projeto 2: não alterar.
   *
   * Diferente de `triggerDevice` (rota manual do porteiro, que só aceita
   * botoeira/catraca), aciona qualquer tipo — inclusive o terminal facial, que
   * abre a própria porta por `open_door` na fila do agente. Não confere
   * regras, caminhos nem sentido: quem chama já decidiu. Não é exposto em
   * controller.
   *
   * `ctx.credencial` é um rótulo (ex.: `cred:<id>`), nunca o código lido.
   * Nunca lança: falha vira `{ ok: false, erro, incerto }` e evento
   * `falha_acionamento`.
   *
   * `incerto` (grave 14/12): false só quando é certo que nada chegou ao
   * aparelho (indisponível, agente fora, comando que não saiu da fila...).
   * true = o relé pode ter disparado e a resposta se perdido (ex.: tempo
   * esgotado com o comando já com o agente): quem chama NÃO abre por outro
   * caminho — um segundo pulso para ou inverte motor de portão de botão único.
   */
  async abrirDispositivoInterno(
    idDevice: number,
    ctx: {
      origem: 'credencial_qr' | 'delivery_portao' | 'interfone' | 'suporte_remoto';
      tipoPessoa: string;
      idPessoa?: number | null;
      nomePessoa: string;
      credencial?: string | null;
      /** Origem/pessoa tipadas já conhecidas por quem abre (chamada, pedido, visita, Pessoa). */
      refs?: RefsEvento | null;
    },
  ): Promise<{ ok: boolean; erro?: string; incerto?: boolean }> {
    let device: any;
    try {
      device = await this.prisma.facial_Devices.findFirst({ where: { id: idDevice, ativo: 1 } });
    } catch (err: any) {
      this.logger.warn(`Abertura interna: falha ao carregar o dispositivo ${idDevice}: ${err?.message ?? err}`);
      return { ok: false, erro: 'dispositivo_indisponivel', incerto: false };
    }
    if (!device) return { ok: false, erro: 'dispositivo_indisponivel', incerto: false };

    let ok = false;
    let erro: string | undefined;
    // Sem a certeza do client, a falha é incerta (inclusive exceção no meio do acionamento).
    let naoAcionou = false;
    try {
      const result = await this.client.triggerRelay(this.toConfig(device));
      ok = result.ok === true;
      if (!ok) {
        erro = result.error ?? `HTTP ${result.statusCode ?? 'sem resposta'}`;
        naoAcionou = result.naoAcionou === true;
      }
    } catch (err: any) {
      erro = err?.message ?? String(err);
    }

    try {
      await this.registrarEvento(device, {
        face_id: ctx.credencial || ctx.origem,
        tipo_pessoa: ctx.tipoPessoa,
        id_pessoa: ctx.idPessoa ?? null,
        nome_pessoa: ok ? ctx.nomePessoa : `${ctx.nomePessoa} (FALHA ao acionar ${device.nome})`,
        evento: ok ? 'acionado_auto' : 'falha_acionamento',
        refs: this.refsDaAberturaInterna(ctx),
      });
    } catch (err: any) {
      this.logger.warn(
        `Abertura interna: evento do dispositivo ${device.id} não gravado: ${err?.message ?? err}`,
      );
    }

    if (!ok) {
      this.logger.warn(
        `Abertura interna (${ctx.origem}) falhou no dispositivo ${device.id} (${device.nome})${naoAcionou ? '' : ' [incerta: o relé pode ter disparado]'}: ${erro}`,
      );
      return { ok: false, erro, incerto: !naoAcionou };
    }
    return { ok: true };
  }

  /**
   * Registra uma abertura que deu certo por outro caminho (ex.: DTMF pela
   * chamada do interfone, depois de o agente falhar): evento `acionado_auto`
   * com a nota no nome. Nunca lança.
   */
  async registrarAberturaExterna(
    idDevice: number,
    ctx: {
      origem: 'interfone';
      tipoPessoa: string;
      idPessoa?: number | null;
      nomePessoa: string;
      nota: string;
      credencial?: string | null;
      refs?: RefsEvento | null;
    },
  ): Promise<void> {
    try {
      const device = await this.prisma.facial_Devices.findFirst({ where: { id: idDevice } });
      if (!device) return;
      await this.registrarEvento(device, {
        face_id: ctx.credencial || ctx.origem,
        tipo_pessoa: ctx.tipoPessoa,
        id_pessoa: ctx.idPessoa ?? null,
        nome_pessoa: `${ctx.nomePessoa} (${ctx.nota})`,
        evento: 'acionado_auto',
        refs: this.refsDaAberturaInterna(ctx),
      });
    } catch (err: any) {
      this.logger.warn(`Abertura externa: evento do dispositivo ${idDevice} não gravado: ${err?.message ?? err}`);
    }
  }

  /**
   * Refs da abertura pela nuvem: a origem (e o id da chamada/pedido) deduzidos do marcador que vai
   * no `face_id`, sobrepostos pelo que o chamador já sabe (`ctx.refs`). Sem `ctx.refs` (chamador
   * antigo), só o marcador.
   */
  private refsDaAberturaInterna(ctx: { origem: string; credencial?: string | null; refs?: RefsEvento | null }): RefsEvento {
    return { ...refsDoMarcadorLegado(ctx.credencial || ctx.origem), ...limparRefs(ctx.refs) };
  }

  /**
   * Lista pessoas com foto cadastrada no condomínio do terminal.
   * Usado pelo simulador (browser) para fazer matching local de rostos.
   * Fotos armazenadas como URL no R2 são baixadas e convertidas para
   * data URL (base64) para evitar problemas de CORS no canvas do face-api.
   */
  async listPersonsForDevice(idDevice: number) {
    const device = await this.getDevice(idDevice);
    const idCondominio = device.id_condominio;

    const [moradores, visitantes] = await Promise.all([
      this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio, foto_pessoa: { not: null } },
        select: { id: true, nome: true, foto_pessoa: true },
      }),
      this.prisma.visitantes.findMany({
        where: {
          id_condominio: idCondominio,
          foto_pessoa: { not: null },
          data_saida: null,
        },
        select: { id: true, nome: true, foto_pessoa: true },
      }),
    ]);

    const rawPersons = [
      ...moradores.map((m) => ({
        external_id: `morador_${m.id}`,
        tipo: 'morador',
        nome: m.nome,
        foto: m.foto_pessoa,
      })),
      ...visitantes.map((v) => ({
        external_id: `visitante_${v.id}`,
        tipo: 'visitante',
        nome: v.nome,
        foto: v.foto_pessoa,
      })),
    ];

    const persons = await Promise.all(
      rawPersons.map(async (p) => ({
        ...p,
        foto: await this.toDataUrl(p.foto),
      })),
    );

    return {
      device: {
        id: device.id,
        nome: device.nome,
        webhook_token: device.webhook_token,
      },
      persons,
      total: persons.length,
    };
  }

  /**
   * Converte foto (URL HTTP do R2, base64 puro ou data: URL) em data URL
   * com prefix correto. Necessário para o face-api processar a imagem em
   * canvas sem CORS taint.
   */
  private async toDataUrl(foto: string | null): Promise<string | null> {
    if (!foto) return null;
    if (foto.startsWith('data:')) return foto;
    if (foto.startsWith('http://') || foto.startsWith('https://')) {
      try {
        if (!(await urlExternaSegura(foto))) {
          this.logger.warn('toDataUrl: URL de foto bloqueada (host interno/inválido).');
          return null;
        }
        const axios = (await import('axios')).default;
        const res = await axios.get((await this.storage?.assinarUrl(foto)) ?? foto, {
          ...agentesSemRedeInterna(), // o IP checado é o IP conectado (DNS rebinding)
          responseType: 'arraybuffer',
          timeout: 15000,
          maxRedirects: 0,
          maxContentLength: 15 * 1024 * 1024,
        });
        const mimeBruto = String(res.headers['content-type'] || 'image/jpeg').split(';')[0].trim().toLowerCase();
        const mime = /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/.test(mimeBruto) ? mimeBruto : 'image/jpeg';
        const b64 = Buffer.from(res.data).toString('base64');
        return `data:${mime};base64,${b64}`;
      } catch (err: any) {
        this.logger.warn(
          `Falha ao baixar foto ${foto}: ${err?.message ?? err}`,
        );
        return null;
      }
    }
    // Já é base64 puro
    return `data:image/jpeg;base64,${foto}`;
  }

  /**
   * Único ponto de gravação de evento de acesso.
   *
   * Deriva id_condominio, tipo e nome DO APARELHO que está sendo registrado,
   * em vez de aceitar do chamador. Antes disto, o fluxo de caminho de acesso
   * gravava id_device da ABERTURA junto de id_condominio do LEITOR — dois
   * objetos distintos, coerentes só porque pertenciam ao mesmo condomínio.
   *
   * nome_dispositivo é snapshot, mesmo papel de nome_pessoa: mantém o log
   * legível depois que o aparelho for removido.
   */
  /**
   * Visita aberta do visitante/prestador agora: com a flag, a Visita da Pessoa
   * com entrada e sem saída neste condomínio (a mais recente); sem a flag, o
   * próprio cadastro de `Visitantes`. null = cadastro não achado (legado) ou
   * sem id. `entrada` é a data_entrada da visita aberta.
   */
  private async estadoDoVisitante(
    idCondominio: number,
    idPessoa: number | null,
  ): Promise<EstadoVisitante | null> {
    if (!idPessoa) return null;
    if (pessoasMigrationEnabled(this.prisma)) {
      const aberta = await this.prisma.visitas.findFirst({
        where: {
          id_pessoa: idPessoa,
          id_condominio: idCondominio,
          data_entrada: { not: null },
          data_saida: null,
        },
        orderBy: { data_entrada: 'desc' },
        select: { id: true, data_entrada: true },
      });
      return {
        idPessoa,
        idRegistro: aberta?.id ?? null,
        dentro: !!aberta,
        entrada: aberta?.data_entrada ? new Date(aberta.data_entrada) : null,
      };
    }
    const vAtual = await this.prisma.visitantes.findUnique({
      where: { id: idPessoa },
      select: { data_entrada: true, data_saida: true },
    });
    if (!vAtual) return null;
    const dentro = !!vAtual.data_entrada && !vAtual.data_saida;
    return {
      idPessoa,
      idRegistro: idPessoa,
      dentro,
      entrada: dentro && vAtual.data_entrada ? new Date(vAtual.data_entrada) : null,
    };
  }

  /**
   * A entrada da visita aberta foi uma passagem no facial/leitor (há evento
   * 'entrada' em Acessos_Facial a ±5 s da data_entrada)? A passagem grava o id
   * da Visita (ou de Visitantes, no legado); o id da Pessoa entra por garantia.
   */
  private async entradaVeioDePassagemNoLeitor(
    idCondominio: number,
    estado: EstadoVisitante,
  ): Promise<boolean> {
    if (!estado.entrada) return false;
    const ids = Array.from(
      new Set([estado.idPessoa, estado.idRegistro].filter((x): x is number => x != null)),
    );
    const ms = estado.entrada.getTime();
    const passagem = await this.prisma.acessos_Facial.findFirst({
      where: {
        id_condominio: idCondominio,
        tipo_pessoa: { in: ['visitante', 'prestador'] },
        evento: 'entrada',
        id_pessoa: { in: ids },
        timestamp: { gte: new Date(ms - 5000), lte: new Date(ms + 5000) },
      },
      select: { id: true },
    });
    return !!passagem;
  }

  private async registrarEvento(
    dispositivo: { id: number; id_condominio: number; tipo: string; nome: string },
    dados: {
      face_id: string;
      tipo_pessoa: string;
      id_pessoa?: number | null;
      nome_pessoa: string;
      evento: string;
      confianca?: number | null;
      timestamp?: Date;
      /**
       * Origem e pessoa tipadas (design 30/11, `common/evento-acesso.util.ts`). Gravadas JUNTO do
       * legado (`face_id`/`tipo_pessoa`/`id_pessoa` continuam iguais). Inválidas são descartadas.
       */
      refs?: RefsEvento | null;
      /** Sentido da leitura que acionou esta porta. Só para o aviso ao Monitoramento: não é gravado. */
      sentido?: string;
    },
  ) {
    const legado = {
      id_condominio: dispositivo.id_condominio,
      id_device: dispositivo.id,
      tipo_dispositivo: dispositivo.tipo,
      nome_dispositivo: dispositivo.nome,
      // Rede de segurança: valor que começa com P1/P2 (código dinâmico,
      // venha do campo que vier) nunca é gravado — só `cred:<id>`/`cred:?`.
      face_id: rotuloDeCredencial(dados.face_id) || dados.face_id,
      tipo_pessoa: dados.tipo_pessoa,
      id_pessoa: dados.id_pessoa ?? null,
      nome_pessoa: dados.nome_pessoa,
      evento: dados.evento,
      confianca: dados.confianca ?? null,
      timestamp: dados.timestamp ?? new Date(),
    };
    const refs = limparRefs(dados.refs);
    try {
      const gravado = await this.prisma.acessos_Facial.create({ data: { ...legado, ...refs } });
      void avisarReconhecido(this.prisma, this.realtimeGw, dispositivo, { ...legado, refs });
      void avisarLiberado(this.prisma, this.realtimeGw, this.estado, dispositivo, { ...legado, refs, sentido: dados.sentido });
      return gravado;
    } catch (err: any) {
      // FK das colunas tipadas (SET NULL no DELETE, mas o INSERT confere): o cadastro foi apagado
      // entre a resolução e a gravação. O acesso nunca deixa de ser registrado — regrava sem os
      // ids (fica a origem e o legado). Erro em `id_device` falha de novo e propaga, como antes.
      if (err?.code !== 'P2003') throw err;
      this.logger.warn(
        `Evento de acesso do dispositivo ${dispositivo.id}: referência apagada no meio do caminho (${err?.meta?.field_name ?? 'FK'}) — regravado sem os ids tipados`,
      );
      const gravado = await this.prisma.acessos_Facial.create({ data: { ...legado, ...soOrigem(refs) } });
      void avisarLiberado(this.prisma, this.realtimeGw, this.estado, dispositivo, { ...legado, refs: soOrigem(refs), sentido: dados.sentido });
      return gravado;
    }
  }

  // ---------- Sync ----------

  /**
   * Categorias fisicamente autorizadas num terminal pelas regras ATIVAS
   * (whitelist). null = terminal sem regras = todas as categorias liberadas.
   *
   * Só considera CATEGORIA porque é o que dá para impor via CADASTRO: quem não
   * é de uma categoria permitida não fica cadastrado no aparelho, então o
   * aparelho NEGA fisicamente (sem depender da nuvem no instante da abertura).
   * Horário e sentido seguem sendo auditados na nuvem — um leitor facial único
   * abre 24h ao reconhecer o rosto, então essas duas dimensões não dá para
   * impor por cadastro (precisariam ir para o agendamento do próprio aparelho).
   */
  async categoriasPermitidasNoDispositivo(device: {
    id: number;
    id_condominio: number;
  }): Promise<Set<CategoriaPessoa> | null> {
    const regras = await this.prisma.regras_Acesso.findMany({
      where: {
        id_condominio: device.id_condominio,
        ativo: 1,
        dispositivos: { some: { id_dispositivo: device.id } },
      },
      select: {
        permitir_morador: true,
        permitir_visitante: true,
        permitir_prestador: true,
        permitir_funcionario: true,
      },
    });
    if (regras.length === 0) return null; // sem regras ativas = terminal liberado
    const set = new Set<CategoriaPessoa>();
    for (const r of regras) {
      if (r.permitir_morador === 1) set.add('morador');
      if (r.permitir_visitante === 1) set.add('visitante');
      if (r.permitir_prestador === 1) set.add('prestador');
      if (r.permitir_funcionario === 1) set.add('funcionario');
    }
    return set;
  }

  categoriaAutorizada(
    permitidas: Set<CategoriaPessoa> | null,
    categoria: CategoriaPessoa,
  ): boolean {
    return permitidas === null || permitidas.has(categoria);
  }

  // ---------- Lock por pessoa (Q1): sync × revogação da mesma pessoa ----------

  /**
   * Roda `fn` com o lock `facial:pessoa:<tipo>:<id>` (GET_LOCK, ver comLock). Ocupado: tenta de
   * novo com pausa até `esperaLockPessoaMs`, sem segurar conexão esperando, e devolve
   * `{ obtido: false }` — quem chama marca pendente para o tickSyncRetry. Reentrante no mesmo fluxo
   * (o sync chama a própria remoção). Ordem de locks permitida: área → pessoa, nunca pessoa → área;
   * dentro deste lock nada pega lock de área.
   *
   * Erro do banco ao pegar o lock: segue sem exclusividade (como antes do lock) — melhor remover
   * sem lock do que não remover. Erro de `fn` é propagado.
   */
  private async comLockDaPessoa<T>(tipo: string, id: number, fn: () => Promise<T>): Promise<ResultadoLock<T>> {
    const nome = `facial:pessoa:${tipo}:${id}`;
    const seguros = locksDaPessoaNoFluxo.getStore();
    if (seguros?.has(nome)) return { obtido: true, valor: await fn() };
    const dentro = () => locksDaPessoaNoFluxo.run(new Set([...(seguros ?? []), nome]), fn);
    let rodou = false;
    const marcado = () => {
      rodou = true;
      return dentro();
    };
    // Sem banco (offline/testes) o lock não segura conexão nenhuma: o teto não se aplica.
    const p: any = this.prisma;
    const usaConexao = !!p && p.isConnected !== false && typeof p.$transaction === 'function';
    const limite = Date.now() + (this.esperaLockPessoaMs ?? LOCK_PESSOA_ESPERA_MS);
    for (let pausa = 50; ; pausa = Math.min(pausa * 2, 400)) {
      let r: ResultadoLock<T> = { obtido: false };
      if (!usaConexao || locksPessoaEmUso < LOCKS_PESSOA_MAX) {
        if (usaConexao) locksPessoaEmUso++;
        try {
          r = await comLock(this.prisma, nome, marcado, {
            esperaSegundos: 0,
            duracaoMaximaMs: LOCK_PESSOA_DURACAO_MS,
          });
        } catch (err: any) {
          if (err instanceof PrazoDoLockEstouradoError) {
            // `fn` segue rodando sem exclusividade e grava o próprio resultado; daqui fica pendente.
            this.logger.error(`${err.message} (${tipo} ${id} fica pendente)`);
            return { obtido: false };
          }
          if (rodou) throw err;
          this.logger.warn(`Lock "${nome}" indisponível (${err?.message ?? err}) — seguindo sem exclusividade`);
          return { obtido: true, valor: await dentro() };
        } finally {
          if (usaConexao) locksPessoaEmUso--;
        }
      }
      const resta = limite - Date.now();
      if (r.obtido || resta <= 0) return r;
      await new Promise<void>((ok) => {
        const t = setTimeout(ok, Math.min(pausa, resta));
        (t as any)?.unref?.();
      });
    }
  }

  /**
   * Lock do morador para a revogação de biometria (ConsentimentosService): a revogação relê a linha
   * DENTRO do lock — um 1º enroll em voo só grava o face_id no fim do sync, e a revogação que lia
   * face_id nulo por fora do lock gravava "revoked" que o sync sobrescrevia com "synced" (Q1).
   */
  async comLockDoMorador<T>(idMorador: number, fn: () => Promise<T>): Promise<ResultadoLock<T>> {
    return this.comLockDaPessoa('morador', idMorador, fn);
  }

  /** Sync que não pegou o lock da pessoa: fica 'pending' para o tickSyncRetry (não é descartado). */
  private async syncAdiadoPeloLock(
    tabela: 'moradores' | 'visitantes' | 'pessoas' | 'prestadores_servico',
    id: number,
    opts: { cargaRestrita?: boolean },
  ) {
    this.logger.warn(
      `Sync facial ${tabela} ${id} adiado: outro sync/remoção da mesma pessoa em andamento — fica pendente para o tickSyncRetry`,
    );
    // Carga restrita: quem fica pendente é o TERMINAL (o status 'pending' do retorno conta como
    // falha transitória), não o status global da pessoa — mesma regra de preservarStatusGlobal.
    if (!opts.cargaRestrita) {
      await (this.prisma as any)[tabela]
        .update({ where: { id }, data: { face_sync_status: 'pending' } })
        .catch((err: any) => this.logger.warn(`Falha ao marcar ${tabela} ${id} pendente: ${err?.message ?? err}`));
    }
    return { ok: false, status: 'pending' as const, reason: 'sync_em_andamento' };
  }

  /**
   * Remoção com o lock da pessoa. Sem o lock a tempo: false (quem chamou grava pendente).
   * `aposExclusao`: ver removerAposExclusao.
   */
  private async removerComLockDaPessoa(
    tipo: string,
    id: number,
    fn: () => Promise<boolean>,
    aposExclusao = false,
  ): Promise<boolean> {
    // Sem id (exclusão em lote só pelo face_id): não há sync com quem serializar.
    if (!id) return fn();
    if (aposExclusao) return this.removerAposExclusao(fn);
    const r = await this.comLockDaPessoa(tipo, id, fn);
    if (r.obtido) return r.valor;
    this.logger.warn(
      `Remoção facial ${tipo} ${id} adiada: sync da mesma pessoa em andamento — fica pendente para o tickSyncRetry`,
    );
    return false;
  }

  /**
   * Remoção de quem teve o cadastro APAGADO (ou vai ter, logo em seguida): sai SEM o lock da pessoa e
   * SEM o teto de locks. Ninguém grava pendente para uma linha que não existe mais, então o "false por
   * falta de vaga em 30 s" de removerComLockDaPessoa perdia a remoção e o rosto ficava no terminal. Sem
   * o lock não há corrida a temer: o sync em voo relê a linha antes de cada enqueue, não a acha e cai
   * na remoção ele mesmo. Só os caminhos de exclusão usam (opção `aposExclusao` dos unsyncX).
   */
  private async removerAposExclusao(fn: () => Promise<boolean>): Promise<boolean> {
    return fn();
  }

  /**
   * A autorização caiu no meio do sync (relida antes de enfileirar): nada mais de update/enroll —
   * o sync é refeito e, com o estado novo, cai no ramo de remoção. O rosto que ESTE sync mandou e
   * que o banco não conhece (enroll novo, ou a revogação já zerou o face_id) é gravado antes, para
   * a remoção saber o que tirar. Linha apagada: remove direto. Se a autorização mudar de novo no
   * sync refeito, fica 'pending' para o tickSyncRetry.
   */
  private async refazerSyncAposRevogacao(p: {
    tabela: 'moradores' | 'visitantes' | 'pessoas' | 'prestadores_servico';
    id: number;
    faceIdLocal: string | null;
    externalId: string;
    enviouAlgum: boolean;
    remover: (faceId: string) => Promise<boolean>;
    refazer: () => Promise<ResultadoSyncPessoa>;
  }): Promise<ResultadoSyncPessoa> {
    const tabela = (this.prisma as any)[p.tabela];
    this.logger.log(`Sync facial ${p.tabela} ${p.id}: autorização caiu durante o sync — seguindo para a remoção`);
    const linha = await tabela.findUnique({ where: { id: p.id } });
    if (!linha) {
      const ok = await p.remover(p.faceIdLocal ?? p.externalId);
      return { ok, removed: ok, reason: 'removido_durante_sync' };
    }
    const chave = `${p.tabela}:${p.id}`;
    if (refazendoAposRevogacao.has(chave)) {
      await tabela.update({ where: { id: p.id }, data: { face_sync_status: 'pending' } });
      return { ok: false, status: 'pending' as const, reason: 'autorizacao_mudou_durante_sync' };
    }
    if (p.enviouAlgum && p.faceIdLocal && linha.face_id !== p.faceIdLocal) {
      await tabela.update({ where: { id: p.id }, data: { face_id: p.faceIdLocal } });
    }
    refazendoAposRevogacao.add(chave);
    try {
      return await p.refazer();
    } finally {
      refazendoAposRevogacao.delete(chave);
    }
  }

  /**
   * Releitura da autorização do morador logo antes de enfileirar update/enroll: mesmas travas do
   * início do syncMorador (idade, marca do operador, consentimento, foto).
   */
  private async moradorAindaPodeTerRosto(idMorador: number): Promise<boolean> {
    const m = await this.prisma.moradores.findUnique({ where: { id: idMorador } });
    if (!m || !m.foto_pessoa) return false;
    return this.moradorTemBaseParaRosto(m);
  }

  /**
   * Base do morador para ter rosto (também a da avaliação da foto ao salvar): condomínio, sem a marca do
   * operador, maior de idade ou termo do responsável, e aceite vigente. Não olha a foto.
   */
  private async moradorTemBaseParaRosto(m: {
    id_condominio: number | null;
    face_sync_error: string | null;
    data_nascimento: Date | null;
    extra2: string | null;
    id_user: number;
  }): Promise<boolean> {
    if (!m.id_condominio) return false;
    if (m.face_sync_error === REVOGADO_PELO_OPERADOR) return false;
    if (!m.data_nascimento || (calcularIdade(m.data_nascimento) < 18 && !temTermoResponsavel(m.extra2))) {
      return false;
    }
    return this.consentimentos.autorizouBiometria(m.id_user);
  }

  /**
   * Avalia a foto recém-salva (Rekognition, origem `salvar`): grava no cache a caixa do rosto e `recortar = 1`,
   * que o envio ao terminal lê. Só com base para o rosto (consentimento/declaração; sem a janela da visita nem o
   * dia do prestador — a foto pode ir ao terminal depois). Nunca lança.
   */
  async avaliarFotoAoSalvar(tipo: TipoFotoFacial, id: number): Promise<'avaliada' | 'sem_base' | 'sem_foto' | 'falhou'> {
    try {
      const alvo = await this.baseDaFotoAoSalvar(tipo, Number(id));
      if (alvo === 'sem_foto' || alvo === 'sem_base') return alvo;
      if (!this.fotoQualidade) return 'falhou';
      await this.fotoQualidade.avaliar(alvo.foto, { origem: 'salvar', idCondominio: alvo.idCondominio });
      return 'avaliada';
    } catch (e) {
      this.logger.warn(`avaliação da foto ao salvar (${tipo} ${id}) falhou: ${(e as Error)?.message ?? e}`);
      return 'falhou';
    }
  }

  private async baseDaFotoAoSalvar(
    tipo: TipoFotoFacial,
    id: number,
  ): Promise<'sem_foto' | 'sem_base' | { foto: string; idCondominio: number }> {
    if (tipo === 'morador') {
      const m = await this.prisma.moradores.findUnique({ where: { id } });
      if (!m?.foto_pessoa) return 'sem_foto';
      return (await this.moradorTemBaseParaRosto(m)) ? { foto: m.foto_pessoa, idCondominio: m.id_condominio! } : 'sem_base';
    }
    if (tipo === 'visitante') {
      const v = await this.prisma.visitantes.findUnique({ where: { id } });
      if (!v?.foto_pessoa) return 'sem_foto';
      return (await this.declaracaoDoVisitante(v)) ? { foto: v.foto_pessoa, idCondominio: v.id_condominio } : 'sem_base';
    }
    if (tipo === 'pessoa') {
      const p = await this.prisma.pessoas.findUnique({ where: { id } });
      if (!p?.foto_pessoa) return 'sem_foto';
      // Foto só de registro (snapshot antigo do interfone) não é rosto.
      if (!temFotoDeRosto(p) || p.bloqueado === 1) return 'sem_base';
      return (await this.declaracaoDaPessoa(p)) ? { foto: p.foto_pessoa, idCondominio: p.id_condominio } : 'sem_base';
    }
    const pr = await this.prisma.prestadores_servico.findUnique({ where: { id } });
    if (!pr?.foto_pessoa) return 'sem_foto';
    return (await this.declaracaoDoPrestador(pr)) ? { foto: pr.foto_pessoa, idCondominio: pr.id_condominio } : 'sem_base';
  }

  /**
   * Sync depois de foto nova ou trocada: espera a avaliação (que grava a caixa do rosto no cache) até
   * ESPERA_AVALIACAO_SYNC_MS e então sincroniza. Quem chama usa sem `await` (como o fireFacialSync).
   */
  async syncDepoisDeFotoNova(tipo: TipoFotoFacial, id: number): Promise<unknown> {
    // Integração desligada: o sync só devolve `integration_disabled`; não gasta Rekognition à toa.
    if (FACIAL_DISABLED) return this.syncDaFotoNova(tipo, id);
    let relogio: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.avaliarFotoAoSalvar(tipo, id),
        new Promise<void>((resolve) => {
          relogio = setTimeout(resolve, ESPERA_AVALIACAO_SYNC_MS);
          relogio.unref?.();
        }),
      ]);
    } finally {
      if (relogio) clearTimeout(relogio);
    }
    return this.syncDaFotoNova(tipo, id);
  }

  private syncDaFotoNova(tipo: TipoFotoFacial, id: number): Promise<unknown> {
    if (tipo === 'morador') return this.syncMorador(id);
    if (tipo === 'visitante') return this.syncVisitante(id);
    if (tipo === 'pessoa') return this.syncPessoa(id);
    return this.syncPrestadorServico(id);
  }

  async syncMorador(idMorador: number, opts: { deviceIds?: number[]; cargaRestrita?: boolean } = {}) {
    if (FACIAL_DISABLED)
      return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };
    try {
      const r = await this.comLockDaPessoa('morador', idMorador, () => this.syncMoradorComLock(idMorador, opts));
      return r.obtido ? r.valor : await this.syncAdiadoPeloLock('moradores', idMorador, opts);
    } finally {
      this.emitirPessoa({ tipo: 'morador', id: Number(idMorador) });
    }
  }

  private async syncMoradorComLock(
    idMorador: number,
    opts: { deviceIds?: number[]; cargaRestrita?: boolean },
  ): Promise<ResultadoSyncPessoa> {
    const morador = await this.prisma.moradores.findUnique({
      where: { id: idMorador },
    });
    if (!morador)
      throw new NotFoundException(`Morador ${idMorador} não encontrado`);

    // Biometria revogada pelo operador neste condomínio: foto nova não basta, só um novo aceite do
    // titular (ConsentimentosService.registrar limpa a marca). Os outros condomínios não têm a marca.
    const revogadoPeloOperador = morador.face_sync_error === REVOGADO_PELO_OPERADOR;

    // Sem data de nascimento não há como saber a idade: não enrola. Menor de
    // 18 anos só com o termo de consentimento do responsável (LGPD Art. 14),
    // aceito no app e gravado em extra2 — decisão do produto em 23/09/2026.
    if (
      !morador.data_nascimento ||
      (calcularIdade(morador.data_nascimento) < 18 && !temTermoResponsavel(morador.extra2))
    ) {
      this.logger.log(
        `Morador ${idMorador} menor de 18 anos ou sem data de nascimento comprovada: enrolamento facial não realizado.`,
      );
      if (morador.face_id && morador.id_condominio) {
        const removedOk = await this.unsyncMorador(idMorador, morador.face_id, morador.id_condominio);
        if (!removedOk) {
          // Mesmo contrato de syncVisitante/syncPessoa: remoção que não
          // chegou no aparelho não pode ser tratada como concluída — o
          // rosto continuaria abrindo a porta com o banco achando que já
          // tinha revogado.
          await this.prisma.moradores.update({
            where: { id: idMorador },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.moradores.update({
          where: { id: idMorador },
          data: {
            face_id: null,
            face_sync_status: 'revoked',
            face_sync_error: revogadoPeloOperador ? REVOGADO_PELO_OPERADOR : 'menor_de_idade',
          },
        });
      }
      return { skipped: true, reason: 'menor_de_idade_ou_sem_comprovacao' };
    }

    // Biometria é dado sensível (Art. 11 da LGPD) e exige consentimento
    // específico e destacado. O app pede numa caixa separada, opcional.
    //
    // Esta checagem é o que faz aquela caixa valer: sem ela, o titular
    // recusaria e o rosto entraria no aparelho do mesmo jeito — aparência de
    // conformidade sem a substância, que é pior que não ter a caixa.
    //
    // Ausência de registro conta como NÃO autorizado.
    if (revogadoPeloOperador || !(await this.consentimentos.autorizouBiometria(morador.id_user))) {
      this.logger.log(
        revogadoPeloOperador
          ? `Morador ${idMorador} com biometria revogada pelo operador: enrolamento facial não realizado até novo consentimento do titular.`
          : `Morador ${idMorador} sem consentimento de biometria: enrolamento facial não realizado.`,
      );
      if (morador.face_id && morador.id_condominio) {
        const removedOk = await this.unsyncMorador(idMorador, morador.face_id, morador.id_condominio);
        if (!removedOk) {
          await this.prisma.moradores.update({
            where: { id: idMorador },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.moradores.update({
          where: { id: idMorador },
          data: { face_id: null, face_sync_status: 'revoked' },
        });
      }
      return {
        skipped: true,
        reason: revogadoPeloOperador ? 'revogado_pelo_operador' : 'sem_consentimento_biometria',
      };
    }
    // Seg-pessoas (11/12): morador "Sem unidade" não fica nos terminais (morador-sem-unidade.util).
    if (await moradorSemUnidade(this.prisma as any, morador)) {
      if (morador.face_id && morador.id_condominio) {
        const removedOk = await this.unsyncMorador(idMorador, morador.face_id, morador.id_condominio);
        if (!removedOk) {
          await this.prisma.moradores.update({ where: { id: idMorador }, data: { face_sync_status: 'pending' } });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.moradores.update({
          where: { id: idMorador },
          data: { face_id: null, face_sync_status: 'revoked', face_sync_error: 'sem_unidade', face_enrolled_at: null },
        });
        return { ok: true, removed: true, reason: 'sem_unidade' };
      }
      return { skipped: true, reason: 'sem_unidade' };
    }
    if (!morador.foto_pessoa) {
      // Foto removida do cadastro: se a pessoa já tinha rosto no aparelho,
      // REMOVE de todos os terminais — senão o morador continuaria abrindo com
      // um rosto órfão. E zera o face_id para não ser tratado como cadastrado.
      if (morador.face_id && morador.id_condominio) {
        const removedOk = await this.unsyncMorador(
          idMorador,
          morador.face_id,
          morador.id_condominio,
        );
        if (!removedOk) {
          await this.prisma.moradores.update({
            where: { id: idMorador },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.moradores.update({
          where: { id: idMorador },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        return { ok: true, removed: true };
      }
      return { skipped: true, reason: 'no_photo' };
    }
    if (!morador.id_condominio) {
      return { skipped: true, reason: 'no_condominio' };
    }

    // Só sincronizamos com terminais faciais — botoeira, catraca, leitores
    // de QR/RFID não têm endpoint de cadastro de pessoa (não recebem foto).
    // opts.deviceIds limita a quais terminais mandar (seleção no portal).
    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: morador.id_condominio,
        ativo: 1,
        tipo: 'facial',
        ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
      },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    const externalId = `morador_${morador.id}`;
    const fotoBase64 = await this.fetchPhotoAsBase64(morador.foto_pessoa);
    if (!fotoBase64) {
      await this.markMoradorSyncStatus(idMorador, 'error', 'Erro ao baixar foto do servidor de armazenamento.');
      return { ok: false, reason: 'photo_unreachable' };
    }

    const categoria: CategoriaPessoa =
      morador.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador';
    // Terminais de área com reserva obrigatória são geridos SÓ pelo motor de
    // reservas (syncReservaArea): morador não é enrolado por padrão aqui.
    const gatedAreaIds = await this.gatedAreaDeviceIds(morador.id_condominio);
    let faceId: string | null = morador.face_id ?? null;
    let allOk = true;
    let ultimoErro: string | null = null;
    const devicesSincronizados: number[] = [];
    // Autorização relida antes de cada update/enroll (Q1): revogação que entrou durante a E/S
    // lenta (foto, terminal mudo) não pode ser atropelada pelo update deste sync.
    let revogadoNoMeio = false;
    for (const device of devices) {
      // Terminal de área gated: pula só MORADOR comum. Funcionário (administração)
      // sempre é enrolado — acessa qualquer terminal mesmo com a regra de reserva.
      if (gatedAreaIds.has(device.id) && categoria !== 'funcionario') continue;
      try {
        const permitidas = await this.categoriasPermitidasNoDispositivo(device);
        if (!this.categoriaAutorizada(permitidas, categoria)) {
          // A regra ATIVA do terminal não permite esta categoria: remove o rosto
          // do aparelho para que ele NEGUE fisicamente (não basta logar negado).
          await this.client.removePerson(
            this.toConfig(device),
            faceId ?? externalId,
            externalId,
          );
          continue;
        }
        if (!(await this.moradorAindaPodeTerRosto(idMorador))) {
          revogadoNoMeio = true;
          break;
        }
        if (faceId) {
          await this.client.updatePerson(this.toConfig(device), faceId, {
            externalId,
            nome: morador.nome,
            fotoBase64,
          });
        } else {
          const r = await this.client.enrollPerson(this.toConfig(device), {
            externalId,
            nome: morador.nome,
            fotoBase64,
          });
          faceId = r.faceId;
        }
        devicesSincronizados.push(device.id);
      } catch (err: any) {
        allOk = false;
        ultimoErro = err?.message ?? String(err);
        this.logger.warn(
          `Sync morador ${idMorador} device ${device.id} falhou: ${ultimoErro}`,
        );
      }
    }
    // Última releitura antes de gravar "synced": revogação que entrou durante o último enqueue.
    if (!revogadoNoMeio && devicesSincronizados.length > 0 && !(await this.moradorAindaPodeTerRosto(idMorador))) {
      revogadoNoMeio = true;
    }
    if (revogadoNoMeio) {
      return this.refazerSyncAposRevogacao({
        tabela: 'moradores',
        id: idMorador,
        faceIdLocal: faceId,
        externalId,
        enviouAlgum: devicesSincronizados.length > 0,
        remover: (f) => this.unsyncMorador(idMorador, f, morador.id_condominio),
        refazer: () => this.syncMoradorComLock(idMorador, opts),
      });
    }

    // Atualiza ultima_sincr dos devices que receberam a sync com sucesso —
    // não bloqueante: erros de update são logados mas não falham o sync.
    if (devicesSincronizados.length > 0) {
      const agora = new Date();
      this.prisma.facial_Devices
        .updateMany({
          where: { id: { in: devicesSincronizados } },
          data: { ultima_sincr: agora },
        })
        .catch((err) =>
          this.logger.warn(
            `Falha ao atualizar ultima_sincr (morador ${idMorador}): ${err?.message ?? err}`,
          ),
        );
    }

    const status = this.classificarSync(allOk, ultimoErro);
    if (this.preservarStatusGlobal(opts, allOk, morador.face_sync_status)) {
      return { ok: allOk, face_id: faceId, status, error: ultimoErro };
    }
    await this.prisma.moradores.update({
      where: { id: idMorador },
      data: {
        face_id: faceId,
        face_sync_status: status,
        face_sync_error: allOk ? null : (ultimoErro ? String(ultimoErro).slice(0, 500) : null),
        face_enrolled_at: allOk ? new Date() : morador.face_enrolled_at,
      },
    });

    return { ok: allOk, face_id: faceId, status, error: ultimoErro };
  }

  /**
   * Carga restrita a alguns terminais (terminal novo/reativado) que FALHOU para
   * quem já está 'synced': o status é global (por pessoa, não por aparelho) e
   * a pessoa continua válida nos outros terminais — rebaixá-la para 'pending'
   * fazia o back-fill recarregar todo mundo em todos os terminais. O que fica
   * pendente é o TERMINAL (`ultima_sincr = null`, ver syncAllForCondominio).
   */
  private preservarStatusGlobal(
    opts: { cargaRestrita?: boolean },
    allOk: boolean,
    statusAtual: string | null | undefined,
  ): boolean {
    return !!opts.cargaRestrita && !allOk && statusAtual === 'synced';
  }

  /**
   * Classifica o resultado de um sync por pessoa:
   *   synced  = deu certo
   *   error   = foto recusada pelo aparelho (sem rosto nítido) — não adianta
   *             re-tentar até trocar a foto
   *   pending = falha transitória (agente offline/timeout) — re-tenta sozinho
   */
  private classificarSync(
    allOk: boolean,
    ultimoErro: string | null,
  ): 'synced' | 'error' | 'pending' {
    if (allOk) return 'synced';
    const e = (ultimoErro ?? '').toLowerCase();
    if (/recus|bad request|sem rosto|\bface\b|rosto/.test(e)) return 'error';
    return 'pending';
  }

  /**
   * Formata uma data no padrão Dahua "YYYY-MM-DD HH:MM:SS", no fuso do
   * condomínio (Brasília). É a validade gravada no usuário do aparelho —
   * precisa bater com o relógio LOCAL do aparelho, que está em horário local.
   */
  private formatDahuaTime(d: Date): string {
    return d
      .toLocaleString('sv-SE', {
        timeZone: 'America/Sao_Paulo',
        hour12: false,
      })
      .replace(',', '');
  }

  /**
   * "YYYY-MM-DD 23:59:59" de HOJE em Brasília. Usado como teto de validade
   * gravado no aparelho para quem tem restrição de dias da semana: o terminal
   * nega SOZINHO a partir da meia-noite (mesmo offline), e o tick da virada
   * do dia / back-fill re-estende a validade nos dias autorizados.
   */
  private fimDoDiaBRT(): string {
    const hoje = new Date()
      .toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo', hour12: false })
      .slice(0, 10);
    return `${hoje} 23:59:59`;
  }

  // ==========================================================================
  // ÁREAS SOCIAIS — check-in por facial gated por reserva
  // ==========================================================================

  /** IDs dos terminais faciais de áreas com controle de acesso por reserva. */
  async gatedAreaDeviceIds(idCondominio: number): Promise<Set<number>> {
    const areas = await this.prisma.areas_Sociais.findMany({
      where: { id_condominio: idCondominio, controle_acesso_facial: 1 },
      select: { id: true },
    });
    const areaIds = areas.map((a) => a.id);
    if (areaIds.length === 0) return new Set();
    const rows = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: idCondominio,
        ativo: 1,
        tipo: 'facial',
        id_area_social: { in: areaIds },
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Janela "YYYY-MM-DD HH:MM:SS" (BRT, wall-clock) da reserva, montada direto
   * dos campos DATE + TIME (que já são horário local, sem timezone) — é o
   * formato que o aparelho espera. Ver formatDahuaTime (que é p/ instantes).
   *
   * Término 00:00 (o "24:00" do último bloco do app) ou sem hora é a
   * meia-noite do FIM do dia — mesma regra de `fimEmMinutos` da checagem de
   * reserva. Montado no mesmo dia, o fim ficava antes do início e o terminal
   * barrava o morador a reserva inteira.
   */
  private janelaReserva(ag: {
    data: Date | null;
    hora_de: Date | null;
    hora_ate: Date | null;
  }): { validFrom?: string; validTo?: string } {
    if (!ag.data) return {};
    const dia = ag.data.toISOString().slice(0, 10); // YYYY-MM-DD
    const hhmmss = (t: Date | null) => (t ? t.toISOString().slice(11, 19) : null);
    const de = hhmmss(ag.hora_de) ?? '00:00:00';
    const ateMin = ag.hora_ate ? ag.hora_ate.getUTCHours() * 60 + ag.hora_ate.getUTCMinutes() : 0;
    if (fimEmMinutos(ateMin) === 1440) {
      const diaSeguinte = new Date(ag.data.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return { validFrom: `${dia} ${de}`, validTo: `${diaSeguinte} 00:00:00` };
    }
    return { validFrom: `${dia} ${de}`, validTo: `${dia} ${hhmmss(ag.hora_ate)}` };
  }

  /**
   * A reserva APROVADA do apartamento nesta área que está acontecendo agora ou
   * é a próxima a acontecer (ou null) — a única cuja janela vai para o
   * terminal. Aprovação, recusa, cancelamento, tick e reconcile passam todos
   * por aqui (F1).
   *
   * Por que uma só: o terminal guarda UMA janela por pessoa. Antes cada
   * chamada gravava a janela da reserva que a disparou e "a última sincronizada
   * vencia": apto com quadra 10h–12h e 19h–21h ficava com uma delas negada;
   * cancelar uma reserva deixava a janela dela no aparelho. "Ainda não
   * terminou" é no relógio de Brasília, com a mesma janela de `janelaReserva`
   * (término 00:00 = meia-noite do fim do dia).
   */
  private async reservaVigenteOuProxima(idArea: number, idApto: number, agora: Date = new Date()) {
    const agoraStr = relogioBrasilia(agora);
    const aprovadas = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        id_area_social: idArea,
        id_apartamento: idApto,
        status: 'aprovado',
        // "Hoje" em Brasília (meia-noite UTC, a forma do @db.Date).
        data: { gte: hojeBrasilia(agora) },
      },
      orderBy: [{ data: 'asc' }, { hora_de: 'asc' }, { id: 'asc' }],
    });
    return (
      aprovadas.find((r) => {
        const { validTo } = this.janelaReserva(r);
        return !!validTo && validTo > agoraStr;
      }) ?? null
    );
  }

  /**
   * F6: o morador pode entrar agora no terminal desta área? Área sem reserva
   * obrigatória → sim. Com reserva obrigatória → só se algum apartamento dele
   * neste condomínio tem reserva aprovada nesta área com `agora` (relógio de
   * Brasília) dentro da janela — a mesma de `reservaVigenteOuProxima`.
   */
  private async moradorComReservaAgora(
    idArea: number,
    idMorador: number,
    idCondominio: number,
    agora: Date,
  ): Promise<boolean> {
    const area = await this.prisma.areas_Sociais.findUnique({
      where: { id: idArea },
      select: { controle_acesso_facial: true },
    });
    if (!area || area.controle_acesso_facial !== 1) return true;
    const morador = await this.prisma.moradores.findUnique({
      where: { id: idMorador },
      select: { id_user: true },
    });
    if (!morador) return false;
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: morador.id_user, apartamento: { id_condominio: idCondominio } },
      select: { id_apto: true },
    });
    const agoraStr = relogioBrasilia(agora);
    for (const idApto of [...new Set(vinculos.map((v) => v.id_apto))]) {
      const reserva = await this.reservaVigenteOuProxima(idArea, idApto, agora);
      if (!reserva) continue;
      const { validFrom } = this.janelaReserva(reserva);
      // A primeira ainda não terminada já começou? Então é a vigente.
      if (validFrom && validFrom <= agoraStr) return true;
    }
    return false;
  }

  /** Grava a marca de sync pendente do (área, apto) — ver PREFIXO_AREA_PENDENTE. */
  private async marcarAreaPendente(idArea: number, idApto: number): Promise<void> {
    await this.estado
      .definir(`${PREFIXO_AREA_PENDENTE}${idArea}:${idApto}`, { idArea, idApto }, AREA_PENDENTE_TTL_MS)
      .catch((e: any) =>
        this.logger.error(`marca de sync pendente área ${idArea} apto ${idApto}: ${e?.message ?? e}`),
      );
  }

  /**
   * Enrola/remove os moradores do apartamento no(s) terminal(is) facial(is) da
   * área. Quem disparou (aprovação, recusa, cancelamento, manutenção) só diz
   * QUAL apartamento e área; a janela gravada é sempre a de
   * `reservaVigenteOuProxima` — se o apto não tem nenhuma, remove.
   * Fire-and-forget nos chamadores.
   */
  async syncReservaArea(
    idAgendamento: number,
    /**
     * Reserva já lida por quem chama — para quando a linha é apagada logo em seguida (cancelamento
     * pelo síndico) e o sync roda sem ser aguardado: procurada pelo id, já não existiria.
     */
    jaLida?: {
      id_area_social: number;
      id_apartamento: number;
      status: string | null;
      area: { id_condominio: number; controle_acesso_facial: number | null } | null;
    },
  ) {
    if (FACIAL_DISABLED) return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };

    const ag =
      jaLida ??
      (await this.prisma.areas_Sociais_Agendamentos.findUnique({
        where: { id: Number(idAgendamento) },
        include: { area: { select: { id_condominio: true, controle_acesso_facial: true } } },
      }));
    if (!ag || !ag.area) return { skipped: true, reason: 'not_found' };
    return this.syncReservaAreaApto(ag.id_area_social, ag.id_apartamento, ag.area, {
      // Reserva perdida: sem foto utilizável, a saída segura é remover.
      perdeuReserva: ag.status !== 'aprovado',
      rotulo: `ag ${idAgendamento}`,
    });
  }

  /**
   * Sync do (área, apto) sob o lock `area:<idArea>:apto:<idApto>` (Q3). Tudo —
   * moradores, biometria e a janela — é lido DENTRO do lock: o segundo sync
   * enxerga o status que o primeiro não via. Regra de ordem dos locks: área →
   * pessoa, nunca pessoa → área; por isso aqui o client é chamado direto, sem
   * passar por syncMorador.
   *
   * Qualquer falha (comando que não chegou ao terminal, lock que não veio)
   * deixa a marca de pendente para o tickReservasAreas refazer; um sync limpo
   * apaga a marca.
   */
  private async syncReservaAreaApto(
    idArea: number,
    idApto: number,
    area: { id_condominio: number; controle_acesso_facial: number | null },
    opts: { perdeuReserva: boolean; rotulo: string },
  ) {
    const chavePendente = `${PREFIXO_AREA_PENDENTE}${idArea}:${idApto}`;
    if (area.controle_acesso_facial !== 1) {
      // Área sem reserva obrigatória: quem cuida do terminal é o syncMorador
      // (reconcileAreaGating re-enrola todos ao desligar).
      await this.estado.remover(chavePendente).catch(() => undefined);
      return { skipped: true, reason: 'area_sem_controle' };
    }
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_area_social: idArea, ativo: 1, tipo: 'facial' },
    });
    if (devices.length === 0) {
      await this.estado.remover(chavePendente).catch(() => undefined);
      return { skipped: true, reason: 'no_area_device' };
    }

    let r: ResultadoLock<ResultadoSyncAreaApto>;
    // Vaga no teto do processo e GET_LOCK dividem o mesmo prazo de espera.
    const inicioEspera = Date.now();
    if (!(await pegarVagaLockArea(ESPERA_LOCK_AREA_APTO_S * 1000))) {
      r = { obtido: false };
    } else {
      try {
        const restanteS = Math.max(0, Math.floor(ESPERA_LOCK_AREA_APTO_S - (Date.now() - inicioEspera) / 1000));
        r = await comLock(
          this.prisma as any,
          `area:${idArea}:apto:${idApto}`,
          () => this.aplicarReservaAreaApto(idArea, idApto, area.id_condominio, devices, opts),
          { esperaSegundos: restanteS, duracaoMaximaMs: DURACAO_LOCK_AREA_APTO_MS },
        );
      } catch (e) {
        await this.marcarAreaPendente(idArea, idApto);
        throw e;
      } finally {
        soltarVagaLockArea();
      }
    }
    if (!r.obtido) {
      this.logger.warn(`syncReservaArea ${opts.rotulo}: sem vaga/lock da área ${idArea} apto ${idApto}; fica para o tick`);
      await this.marcarAreaPendente(idArea, idApto);
      return { skipped: true, reason: 'lock_ocupado' };
    }
    if (r.valor.falhas > 0) await this.marcarAreaPendente(idArea, idApto);
    else await this.estado.remover(chavePendente).catch(() => undefined);
    return r.valor;
  }

  /** Corpo do sync do (área, apto); roda com o lock na mão. */
  private async aplicarReservaAreaApto(
    idArea: number,
    idApto: number,
    idCond: number,
    devices: Array<NonNullable<Awaited<ReturnType<PrismaService['facial_Devices']['findFirst']>>>>,
    opts: { perdeuReserva: boolean; rotulo: string },
  ): Promise<ResultadoSyncAreaApto> {
    // Moradores do apartamento.
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: idApto },
      select: { id_user: true },
    });
    const userIds = vinculos.map((v) => v.id_user);
    const moradores = userIds.length
      ? await this.prisma.moradores.findMany({
          where: { id_user: { in: userIds }, id_condominio: idCond },
        })
      : [];

    // A janela gravada é sempre a da reserva que de fato dá direito de entrar.
    const reserva = await this.reservaVigenteOuProxima(idArea, idApto);
    const { validFrom, validTo } = reserva ? this.janelaReserva(reserva) : {};

    // Biometria revogada pelo operador neste condomínio (marca na linha) ou recusada pelo titular: a
    // reserva não dá rosto no terminal da área — mesma regra do syncMorador para os outros terminais.
    const semBiometria = new Set<number>();
    for (const m of moradores) {
      if (
        m.face_sync_error === REVOGADO_PELO_OPERADOR ||
        !(await this.consentimentos.autorizouBiometria(m.id_user))
      ) {
        semBiometria.add(m.id);
      }
    }

    let falhas = 0;
    for (const device of devices) {
      for (const m of moradores) {
        const externalId = `morador_${m.id}`;
        try {
          if (semBiometria.has(m.id)) {
            // Remove também com a reserva aprovada: um rosto de reserva anterior ainda pode estar lá.
            await this.client.removePerson(this.toConfig(device), m.face_id ?? externalId, externalId);
            continue;
          }
          if (reserva) {
            // Sem foto utilizável não dá para (re)enrolar. Quando a reserva
            // que disparou foi perdida, cair fora sem fazer nada deixaria a
            // janela velha no aparelho — então aqui a saída segura é REMOVER
            // (quem não tem foto não tem acesso facial nenhum de qualquer
            // forma; o tick de reservas re-enrola assim que houver foto).
            const fotoBase64 = m.foto_pessoa ? await this.fetchPhotoAsBase64(m.foto_pessoa) : null;
            if (!fotoBase64) {
              if (!opts.perdeuReserva) continue;
              await this.client.removePerson(this.toConfig(device), m.face_id ?? externalId, externalId);
              continue;
            }
            await this.client.enrollPerson(this.toConfig(device), {
              externalId,
              nome: m.nome,
              fotoBase64,
              validFrom,
              validTo,
              userTimes: -1,
            });
          } else {
            await this.client.removePerson(
              this.toConfig(device),
              m.face_id ?? externalId,
              externalId,
            );
          }
        } catch (err: any) {
          falhas++;
          this.logger.warn(
            `syncReservaArea ${opts.rotulo} morador ${m.id} device ${device.id}: ${err?.message ?? err}`,
          );
        }
      }
    }
    return {
      ok: true,
      devices: devices.length,
      moradores: moradores.length,
      // Reserva cuja janela ficou no terminal (null = removido).
      reservaNoTerminal: reserva?.id ?? null,
      falhas,
    };
  }

  /**
   * Reconciliação periódica: re-enrola (idempotente) as reservas APROVADAS de
   * hoje cujo horário ainda não terminou — cobre pré-enrolamento, re-tentativa
   * quando o agente estava offline na aprovação e a troca para a próxima
   * reserva do dia quando a anterior termina (F1). Depois refaz cada (área,
   * apto) com sync pendente — remoção de reserva recusada/cancelada que não
   * chegou ao terminal (Q3). Cleanup pós-horário é feito pelo próprio aparelho
   * (validTo). Espelha os demais ticks.
   */
  private async tickReservasAreas() {
    if (FACIAL_DISABLED || !this.prisma.isConnected) return;
    try {
      const agoraStr = relogioBrasilia();
      const ags = await this.prisma.areas_Sociais_Agendamentos.findMany({
        where: {
          status: 'aprovado',
          // "Hoje" em Brasília (meia-noite UTC, a forma do @db.Date): o dia
          // UTC já é amanhã depois das 21h locais.
          data: hojeBrasilia(),
          area: {
            controle_acesso_facial: 1,
            devices: { some: { ativo: 1, tipo: 'facial' } },
          },
        },
        select: { id: true, id_area_social: true, id_apartamento: true, data: true, hora_de: true, hora_ate: true },
        orderBy: [{ hora_de: 'asc' }, { id: 'asc' }],
      });
      let processados = 0;
      // O sync é do (área, apto): duas reservas do mesmo apto hoje = um sync só.
      const feitos = new Set<string>();
      for (const ag of ags) {
        const { validTo } = this.janelaReserva(ag);
        // Já terminou hoje? aparelho já nega sozinho — não gasta ciclo.
        if (validTo && validTo < agoraStr) continue;
        const chave = `${ag.id_area_social}:${ag.id_apartamento}`;
        if (feitos.has(chave)) continue;
        feitos.add(chave);
        await this.syncReservaArea(ag.id).catch((e) =>
          this.logger.warn(`tickReservasAreas ag ${ag.id}: ${e?.message ?? e}`),
        );
        processados++;
      }
      // Sync que ficou pela metade (remove/enroll falhou, lock ocupado).
      const pendentes = await this.estado.listarPorPrefixo<{ idArea: number; idApto: number }>(PREFIXO_AREA_PENDENTE);
      for (const p of pendentes) {
        const { idArea, idApto } = p.valor ?? ({} as any);
        if (!idArea || !idApto) {
          await this.estado.remover(p.chave).catch(() => undefined);
          continue;
        }
        if (feitos.has(`${idArea}:${idApto}`)) continue;
        feitos.add(`${idArea}:${idApto}`);
        const area = await this.prisma.areas_Sociais.findUnique({
          where: { id: idArea },
          select: { id_condominio: true, controle_acesso_facial: true },
        });
        if (!area) {
          await this.estado.remover(p.chave).catch(() => undefined);
          continue;
        }
        await this.syncReservaAreaApto(idArea, idApto, area, {
          perdeuReserva: true,
          rotulo: `pendente área ${idArea} apto ${idApto}`,
        }).catch((e) => this.logger.warn(`tickReservasAreas pendente ${p.chave}: ${e?.message ?? e}`));
        processados++;
      }
      if (processados > 0) {
        this.logger.log(`tickReservasAreas: ${processados} reserva(s) sincronizada(s)`);
      }
    } catch (e: any) {
      this.logger.warn(`tickReservasAreas erro: ${e?.message ?? e}`);
    }
  }

  async syncVisitante(idVisitante: number, opts: { deviceIds?: number[]; cargaRestrita?: boolean } = {}) {
    if (FACIAL_DISABLED)
      return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };

    if (pessoasMigrationEnabled(this.prisma)) {
      const visita = await this.prisma.visitas.findUnique({
        where: { id: idVisitante },
        select: { id_pessoa: true },
      });
      if (visita) {
        return this.syncPessoa(visita.id_pessoa, opts);
      }
      // Critical 3 (Lote B): com a flag ligada, `idVisitante` é sempre um id
      // de `Visitas` — nunca resolvido contra `Visitantes`. Cair para lá
      // colidiria com o `Visitantes.id` de outra pessoa (os dois
      // autoincrement nascem do 1) e sincronizaria/desinscreveria o rosto de
      // quem nunca foi chamado. Sem Visita para este id, não há o que
      // sincronizar.
      return { skipped: true, reason: 'visita_nao_encontrada' };
    }

    // Só o caminho legado avisa daqui: com a migração, o syncPessoa já avisou.
    try {
      const r = await this.comLockDaPessoa('visitante', idVisitante, () => this.syncVisitanteComLock(idVisitante, opts));
      return r.obtido ? r.valor : await this.syncAdiadoPeloLock('visitantes', idVisitante, opts);
    } finally {
      this.emitirPessoa({ tipo: 'visitante', id: Number(idVisitante) });
    }
  }

  /**
   * Janela, dia da semana e "está dentro" do visitante legado agora — o que decide se o rosto pode
   * ficar no aparelho. Usado no início do sync e na releitura antes de cada enqueue (Q1).
   */
  autorizacaoVisitanteAgora(visitante: any) {
    // O rosto do visitante só fica no aparelho enquanto ele está AUTORIZADO —
    // liberado=1 E dentro da janela de validade, OU atualmente DENTRO (entrou e
    // ainda não saiu, p/ poder sair). Sem isso, um visitante já sem liberação
    // (ou expirado) seria reconhecido e o aparelho ABRIRIA, mesmo a nuvem
    // negando. Prestador (liberado fixo=1) permanece enquanto na janela.
    const agora = Date.now();
    const inicioMs = visitante.data_hora_inicio
      ? new Date(visitante.data_hora_inicio).getTime()
      : null;
    const terminoMs = visitante.data_hora_termino
      ? new Date(visitante.data_hora_termino).getTime()
      : null;
    const dentroJanela =
      (inicioMs === null || agora >= inicioMs - TOLERANCIA_JANELA_MS) &&
      (terminoMs === null || agora <= terminoMs + TOLERANCIA_JANELA_MS);

    // Considera "dentro do condomínio" apenas se entrou e ainda não registrou saída,
    // e desde que a entrada tenha ocorrido há menos de 24 horas (proteção contra estado órfão).
    const VINTE_QUATRO_HORAS_MS = 24 * 60 * 60 * 1000;
    const tempoMaximoCondominio = visitante.data_entrada
      ? agora - new Date(visitante.data_entrada).getTime() < VINTE_QUATRO_HORAS_MS
      : false;
    const dentroDoCondominio =
      !!visitante.data_entrada && !visitante.data_saida && tempoMaximoCondominio;
    // Restrição de dia da semana configurada na ficha do prestador/visitante.
    // Usa horário de Brasília para bater com o relógio do aparelho.
    const mapDiasSemana = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const agoraBRT = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }),
    );
    const diaSemanaAtual = mapDiasSemana[agoraBRT.getDay()];
    const diasPermitidos: string[] = visitante.dias_semana
      ? (visitante.dias_semana as string)
          .split(',')
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean)
      : [];
    const diaAutorizado =
      diasPermitidos.length === 0 || diasPermitidos.includes(diaSemanaAtual);
    // dentroDoCondominio sempre permite (pessoa dentro pode sair mesmo fora do dia autorizado).
    const autorizado =
      visitante.bloqueado !== 1 &&
      ((visitante.liberado === 1 && dentroJanela && diaAutorizado) ||
        dentroDoCondominio);
    return { dentroJanela, dentroDoCondominio, diasPermitidos, diaAutorizado, autorizado };
  }

  /** Releitura do visitante legado antes de enfileirar update/enroll (Q1). */
  private async visitanteAindaPodeTerRosto(idVisitante: number): Promise<boolean> {
    const v = await this.prisma.visitantes.findUnique({ where: { id: idVisitante } });
    if (!v || !v.foto_pessoa || !this.autorizacaoVisitanteAgora(v).autorizado) return false;
    return this.declaracaoDoVisitante(v);
  }

  /** Declaração de biometria do visitante legado (sem a janela da visita). */
  private declaracaoDoVisitante(v: {
    id: number;
    id_condominio: number;
    is_prestador: number | null;
    doc_identificacao: string | null;
  }): Promise<boolean> {
    return this.consentimentosTerceiros.autorizouBiometria({
      idCondominio: v.id_condominio,
      tipoPessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
      idPessoa: v.id,
      doc: v.doc_identificacao,
    });
  }

  /**
   * 12/12 (revisão da integração): "sem declaração = tira o rosto" vale também para quem nunca declarou
   * (cadastro antigo), não só para quem revogou — e o tickFantasmas, a carga em massa e o reconcile
   * passam por aqui sem ninguém olhar. Cada remoção que de fato aconteceu fica na auditoria do
   * condomínio, para o síndico entender por que alguém deixou de entrar pelo rosto. O log leva só o id
   * (o nome fica na auditoria, que já é dado do condomínio). Nunca lança: a remoção já aconteceu.
   */
  private async registrarRostoSemDeclaracao(
    tipo: 'visitante' | 'pessoa' | 'prestador',
    id: number,
    idCondominio: number,
    nome: string | null | undefined,
  ): Promise<void> {
    this.logger.warn(`Rosto de ${tipo} ${id} retirado dos terminais: cadastro sem declaração de consentimento biométrico.`);
    const quem = (nome ?? '').trim() || `${tipo} #${id}`;
    const rotulo = tipo === 'prestador' ? 'prestador de serviço' : 'visitante';
    try {
      await this.auditoria.registrar({
        id_condominio: idCondominio,
        usuario_nome: 'Sistema',
        autor_id: null,
        autor_tipo: 'sistema',
        manterNome: true,
        acao: 'BIOMETRIA_SEM_DECLARACAO',
        modulo: 'facial',
        entidade_id: id,
        descricao:
          `Rosto de ${quem} (${rotulo}) retirado dos terminais faciais: o cadastro não tem a declaração de ` +
          `consentimento biométrico (autorização e maioridade). A entrada por PIN, interfone ou portaria continua; ` +
          `para voltar a entrar pelo rosto, registre a declaração no cadastro.`,
        detalhes: { tipo_pessoa: tipo, id_pessoa: id, motivo: 'sem_declaracao_consentimento' },
      });
    } catch (e: any) {
      this.logger.warn(`Auditoria da remoção do rosto (${tipo} ${id}) não gravada: ${e?.message ?? e}`);
    }
  }

  private async syncVisitanteComLock(
    idVisitante: number,
    opts: { deviceIds?: number[]; cargaRestrita?: boolean },
  ): Promise<ResultadoSyncPessoa> {
    const visitante = await this.prisma.visitantes.findUnique({
      where: { id: idVisitante },
    });
    if (!visitante)
      throw new NotFoundException(`Visitante ${idVisitante} não encontrado`);
    if (!visitante.foto_pessoa) {
      // Foto removida: remove o rosto órfão do aparelho e zera o face_id.
      if (visitante.face_id && visitante.id_condominio) {
        const removedOk = await this.unsyncVisitante(
          idVisitante,
          visitante.face_id,
          visitante.id_condominio,
        );
        if (!removedOk) {
          // Remoção não chegou a todos os terminais (agente/terminal offline).
          // MANTÉM o face_id com status 'pending' — o back-fill do reconnect
          // re-executa este sync e re-tenta a remoção.
          await this.prisma.visitantes.update({
            where: { id: idVisitante },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.visitantes.update({
          where: { id: idVisitante },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        return { ok: true, removed: true };
      }
      return { skipped: true, reason: 'no_photo' };
    }

    // Biometria é dado sensível (Art. 11 da LGPD) e o titular aqui não tem
    // conta no sistema: quem cadastrou é que declara ter colhido a autorização
    // e a maioridade. Sem declaração, o visitante entra normalmente — por PIN,
    // interfone ou liberação da portaria — só não vai rosto para o terminal.
    //
    // A checagem vem DEPOIS do bloco de remoção acima de propósito: rosto que
    // já está no aparelho e perdeu a foto continua sendo removido.
    if (
      !(await this.consentimentosTerceiros.autorizouBiometria({
        idCondominio: visitante.id_condominio,
        tipoPessoa: visitante.is_prestador === 1 ? 'prestador' : 'visitante',
        idPessoa: visitante.id,
        doc: visitante.doc_identificacao,
      }))
    ) {
      this.logger.log(
        `Visitante ${idVisitante} sem declaração de consentimento biométrico: enrolamento facial não realizado.`,
      );
      // C11 (12/12): consentimento revogado com o rosto já no aparelho — tira, como no syncPessoaComLock.
      if (visitante.face_id && visitante.id_condominio) {
        const removedOk = await this.unsyncVisitante(idVisitante, visitante.face_id, visitante.id_condominio);
        if (!removedOk) {
          await this.prisma.visitantes.update({
            where: { id: idVisitante },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.visitantes.update({
          where: { id: idVisitante },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        await this.registrarRostoSemDeclaracao('visitante', idVisitante, visitante.id_condominio, visitante.nome);
        return { ok: true, removed: true, reason: 'sem_consentimento_biometria' };
      }
      return { skipped: true, reason: 'sem_consentimento_biometria' };
    }

    // Janela, dia da semana e "está dentro" — ver autorizacaoVisitanteAgora.
    const { dentroJanela, dentroDoCondominio, diasPermitidos, diaAutorizado, autorizado } =
      this.autorizacaoVisitanteAgora(visitante);
    if (!autorizado) {
      if (visitante.face_id && visitante.id_condominio) {
        const removedOk = await this.unsyncVisitante(
          idVisitante,
          visitante.face_id,
          visitante.id_condominio,
        );
        if (!removedOk) {
          // Revogação (saída/expiração/bloqueio) não chegou ao aparelho.
          // Mantém face_id + 'pending' para o back-fill do reconnect remover
          // — sem isso a pessoa revogada continuaria abrindo fisicamente.
          await this.prisma.visitantes.update({
            where: { id: idVisitante },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.visitantes.update({
          where: { id: idVisitante },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        return { ok: true, removed: true, reason: 'nao_autorizado' };
      }
      return { skipped: true, reason: 'nao_autorizado' };
    }

    // Só terminais faciais recebem cadastro de pessoa (foto + face_id).
    // Botoeira/catraca/QR/RFID não armazenam biometria. opts.deviceIds limita.
    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: visitante.id_condominio,
        ativo: 1,
        tipo: 'facial',
        ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
      },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    const externalId = `visitante_${visitante.id}`;
    const fotoBase64 = await this.fetchPhotoAsBase64(visitante.foto_pessoa);
    if (!fotoBase64) {
      await this.markVisitanteSyncStatus(idVisitante, 'error', 'Erro ao baixar foto do servidor de armazenamento.');
      return { ok: false, reason: 'photo_unreachable' };
    }

    const categoria: CategoriaPessoa =
      visitante.is_prestador === 1 ? 'prestador' : 'visitante';
    // Validade gravada NO APARELHO (ele nega sozinho após o término, sem
    // depender da nuvem). Sem janela = permanente (prestador). Ver formatDahuaTime.
    const validFrom = visitante.data_hora_inicio
      ? this.formatDahuaTime(new Date(visitante.data_hora_inicio))
      : undefined;
    // Se a pessoa está DENTRO do condomínio mas a janela já expirou, NÃO enviar
    // o ValidTo vencido ao aparelho — o aparelho negaria saída mesmo sendo legítima.
    // A nuvem já auditará o evento independente. Sem janela = permanente.
    let validTo =
      dentroDoCondominio && !dentroJanela
        ? undefined
        : visitante.data_hora_termino
          ? this.formatDahuaTime(new Date(visitante.data_hora_termino))
          : undefined;
    // Restrição de dias da semana aplicada NO APARELHO: teto de validade no
    // fim do dia atual. Amanhã (dia possivelmente não autorizado) o terminal
    // nega sozinho, mesmo offline; o tick da virada do dia re-estende quando
    // o dia for permitido. Não se aplica a quem está DENTRO do condomínio —
    // capar a validade impediria a saída após a meia-noite.
    if (!dentroDoCondominio && diasPermitidos.length > 0) {
      const fimHoje = this.fimDoDiaBRT();
      // Strings "YYYY-MM-DD HH:MM:SS" comparam cronologicamente.
      validTo = !validTo || validTo > fimHoje ? fimHoje : validTo;
    }
    // Visitante com VAGA ativa (o morador reservou uma vaga p/ o carro dele)
    // pode entrar/sair quantas vezes quiser na janela — como prestador, UseTime
    // ilimitado. Sem isso, o contador (2 = entra+sai) esgota após a 1ª saída e
    // ele não consegue reentrar mesmo dentro da validade.
    const temVagaAtiva =
      (await this.prisma.vagas.count({
        where: { id_visitante: visitante.id, ativo: 1, ...whereVagaVigente() },
      })) > 0;

    let faceId: string | null = visitante.face_id ?? null;
    let allOk = true;
    let ultimoErro: string | null = null;
    const devicesSincronizados: number[] = [];
    let revogadoNoMeio = false;
    for (const device of devices) {
      try {
        const permitidas = await this.categoriasPermitidasNoDispositivo(device);
        if (!this.categoriaAutorizada(permitidas, categoria)) {
          await this.client.removePerson(
            this.toConfig(device),
            faceId ?? externalId,
            externalId,
          );
          continue;
        }

        // Se a pessoa está expirada ou não-liberada, e está dentro do condomínio:
        // - Pode ficar nos dispositivos de SAÍDA (sentido === 'saida') para poder sair.
        // - Não deve ficar nos dispositivos de ENTRADA (sentido === 'entrada') ou AUTO (sentido === 'auto')
        //   porque senão ela conseguiria entrar fisicamente estando expirada.
        const liberadoGeral =
          visitante.liberado === 1 && dentroJanela && diaAutorizado;
        const podeEstarNoDispositivo =
          liberadoGeral || (dentroDoCondominio && device.sentido === 'saida');

        if (!podeEstarNoDispositivo) {
          await this.client.removePerson(
            this.toConfig(device),
            faceId ?? externalId,
            externalId,
          );
          continue;
        }

        // Limite de usos gravado NO APARELHO (UseTime; ele decrementa e nega
        // sozinho, mesmo offline). O aparelho decrementa por RECONHECIMENTO, e
        // uma única aproximação dispara vários frames — a entrada pode queimar
        // mais de 1 uso. Por isso o re-sync pós-entrada regrava o contador:
        // dentro do condomínio só resta a SAÍDA → exatamente 1 uso.
        // Prestador e visitante-com-vaga: usos ILIMITADOS (-1) — entram/saem
        // livremente dentro da janela. Visitante comum: contador limitado.
        let userTimes = -1;
        if (visitante.is_prestador !== 1 && !temVagaAtiva) {
          if (dentroDoCondominio) userTimes = 1;
          else userTimes = device.sentido === 'auto' ? 2 : 1;
        }

        // Releitura antes de enfileirar (Q1): saída/bloqueio/expiração que entrou durante a E/S
        // lenta não pode ser atropelada por este update.
        if (!(await this.visitanteAindaPodeTerRosto(idVisitante))) {
          revogadoNoMeio = true;
          break;
        }
        if (faceId) {
          await this.client.updatePerson(this.toConfig(device), faceId, {
            externalId,
            nome: visitante.nome,
            fotoBase64,
            validFrom,
            validTo,
            userTimes,
          });
        } else {
          const r = await this.client.enrollPerson(this.toConfig(device), {
            externalId,
            nome: visitante.nome,
            fotoBase64,
            validFrom,
            validTo,
            userTimes,
          });
          faceId = r.faceId;
        }
        devicesSincronizados.push(device.id);
      } catch (err: any) {
        allOk = false;
        ultimoErro = err?.message ?? String(err);
        this.logger.warn(
          `Sync visitante ${idVisitante} device ${device.id} falhou: ${ultimoErro}`,
        );
      }
    }
    if (!revogadoNoMeio && devicesSincronizados.length > 0 && !(await this.visitanteAindaPodeTerRosto(idVisitante))) {
      revogadoNoMeio = true;
    }
    if (revogadoNoMeio) {
      return this.refazerSyncAposRevogacao({
        tabela: 'visitantes',
        id: idVisitante,
        faceIdLocal: faceId,
        externalId,
        enviouAlgum: devicesSincronizados.length > 0,
        remover: (f) => this.unsyncVisitante(idVisitante, f, visitante.id_condominio),
        refazer: () => this.syncVisitanteComLock(idVisitante, opts),
      });
    }

    // Mesma lógica de atualização de ultima_sincr do syncMorador.
    if (devicesSincronizados.length > 0) {
      const agora = new Date();
      this.prisma.facial_Devices
        .updateMany({
          where: { id: { in: devicesSincronizados } },
          data: { ultima_sincr: agora },
        })
        .catch((err) =>
          this.logger.warn(
            `Falha ao atualizar ultima_sincr (visitante ${idVisitante}): ${err?.message ?? err}`,
          ),
        );
    }

    const status = this.classificarSync(allOk, ultimoErro);
    if (this.preservarStatusGlobal(opts, allOk, visitante.face_sync_status)) {
      return { ok: allOk, face_id: faceId, status, error: ultimoErro };
    }
    await this.prisma.visitantes.update({
      where: { id: idVisitante },
      data: {
        face_id: faceId,
        face_sync_status: status,
        face_sync_error: allOk ? null : (ultimoErro ? String(ultimoErro).slice(0, 500) : null),
        face_enrolled_at: allOk ? new Date() : visitante.face_enrolled_at,
      },
    });

    return { ok: allOk, face_id: faceId, status, error: ultimoErro };
  }

  /**
   * Remove o rosto do morador dos terminais. Devolve `true` só quando TODAS as
   * remoções deram certo — mesmo contrato do `unsyncVisitante`, e por isso
   * mesmo: numa revogação de consentimento, "tentei apagar" não é "apaguei".
   * Com `false`, quem chamou deve manter o face_id em 'pending' para o
   * back-fill do reconnect re-tentar, senão a revogação se perde e a pessoa
   * continua abrindo a porta fisicamente.
   */
  async unsyncMorador(
    idMorador: number,
    faceId: string | null,
    idCondominio: number | null,
    opts: { deviceIds?: number[]; aposExclusao?: boolean } = {},
  ): Promise<boolean> {
    // N4 (11/12): sem face_id (o cadastro estourou o prazo da nuvem e terminou no agente depois), remove
    // pela matrícula em vez de devolver sucesso sem tocar o aparelho.
    const alvo = faceId || (idMorador > 0 ? `morador_${idMorador}` : null);
    if (FACIAL_DISABLED) return true;
    // Entrega C: remoção de todos os terminais avisa a coleção de rostos (remoção parcial, por aparelho, não).
    const avisar = !!this.prisma.isConnected && !opts.deviceIds?.length;
    try {
      if (!alvo || !idCondominio) return true;
      return await this.unsyncMoradorNosTerminais(idMorador, alvo, idCondominio, opts);
    } finally {
      if (avisar) this.emitirPessoa({ tipo: 'morador', id: Number(idMorador), excluido: !!opts.aposExclusao });
    }
  }

  private unsyncMoradorNosTerminais(
    idMorador: number,
    alvo: string,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean },
  ): Promise<boolean> {
    return this.removerComLockDaPessoa('morador', idMorador, async () => {
      // Mesmo critério do sync: só terminais faciais têm /persons.
      const devices = await this.prisma.facial_Devices.findMany({
        where: {
          id_condominio: idCondominio,
          ...DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO,
          tipo: 'facial',
          ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
        },
      });
      let allOk = true;
      for (const device of devices) {
        try {
          await this.client.removePerson(this.toConfig(device), alvo, `morador_${idMorador}`);
        } catch (err: any) {
          allOk = false;
          this.logger.warn(
            `Remoção morador ${idMorador} device ${device.id}: ${err?.message ?? err}`,
          );
        }
      }
      return allOk;
    }, !!opts.aposExclusao);
  }

  /**
   * Morador excluído (painel, app do síndico, exclusão da conta): tira o rosto
   * de todos os terminais. Com `face_id` é o `unsyncMorador` de sempre (que já
   * inclui os terminais de área). Sem `face_id` a pessoa ainda pode estar nos
   * terminais de ÁREA — syncReservaArea enrola pela matrícula `morador_<id>` e
   * não grava `face_id` (F5) —, então remove dali pela matrícula.
   */
  async unsyncMoradorExcluido(
    idMorador: number,
    faceId: string | null,
    idCondominio: number | null,
  ): Promise<boolean> {
    if (FACIAL_DISABLED) return true;
    // Só a exclusão chama: a remoção não espera lock nem vaga (ver removerAposExclusao). Com face_id, o
    // unsyncMorador já avisa a coleção de rostos (excluido: true).
    if (faceId && idCondominio) return this.unsyncMorador(idMorador, faceId, idCondominio, { aposExclusao: true });
    const avisar = !!this.prisma.isConnected;
    try {
      if (!idCondominio) return true;
      return await this.unsyncMoradorDasAreas(idMorador, idCondominio);
    } finally {
      if (avisar) this.emitirPessoa({ tipo: 'morador', id: Number(idMorador), excluido: true });
    }
  }

  /** Sem face_id: tira o morador dos terminais de ÁREA pela matrícula. */
  private async unsyncMoradorDasAreas(idMorador: number, idCondominio: number): Promise<boolean> {
    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio, ativo: 1, tipo: 'facial', id_area_social: { not: null } },
    });
    const externalId = `morador_${idMorador}`;
    let allOk = true;
    for (const device of devices) {
      try {
        await this.client.removePerson(this.toConfig(device), externalId, externalId);
      } catch (err: any) {
        allOk = false;
        this.logger.warn(`Remoção morador ${idMorador} (área) device ${device.id}: ${err?.message ?? err}`);
      }
    }
    return allOk;
  }

  /**
   * Remove o rosto do visitante dos terminais. Retorna `true` só quando TODAS
   * as remoções deram certo — o chamador usa isso para decidir se pode zerar
   * o face_id no banco. Se alguma falhou (agente offline, terminal fora),
   * quem chamou deve manter o face_id com status 'pending' para o back-fill
   * do reconnect re-tentar a remoção (senão a revogação se perde e a pessoa
   * continua abrindo a porta fisicamente).
   */
  async unsyncVisitante(
    idVisitante: number,
    faceId: string | null,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean } = {},
  ): Promise<boolean> {
    // N4 (11/12): sem face_id (o cadastro estourou o prazo da nuvem e terminou no agente depois), remove
    // pela matrícula em vez de devolver sucesso sem tocar o aparelho.
    const alvo = faceId || (idVisitante > 0 ? `visitante_${idVisitante}` : null);
    if (FACIAL_DISABLED) return true;
    const avisar = !!this.prisma.isConnected && !opts.deviceIds?.length;
    try {
      if (!alvo) return true;
      return await this.unsyncVisitanteNosTerminais(idVisitante, alvo, idCondominio, opts);
    } finally {
      if (avisar) this.emitirPessoa({ tipo: 'visitante', id: Number(idVisitante), excluido: !!opts.aposExclusao });
    }
  }

  private unsyncVisitanteNosTerminais(
    idVisitante: number,
    alvo: string,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean },
  ): Promise<boolean> {
    return this.removerComLockDaPessoa('visitante', idVisitante, async () => {
      // Mesmo critério do sync: só terminais faciais têm /persons.
      const devices = await this.prisma.facial_Devices.findMany({
        where: {
          id_condominio: idCondominio,
          ...DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO,
          tipo: 'facial',
          ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
        },
      });
      let allOk = true;
      for (const device of devices) {
        try {
          await this.client.removePerson(this.toConfig(device), alvo, `visitante_${idVisitante}`);
        } catch (err: any) {
          allOk = false;
          this.logger.warn(
            `Remoção visitante ${idVisitante} device ${device.id}: ${err?.message ?? err}`,
          );
        }
      }
      return allOk;
    }, !!opts.aposExclusao);
  }

  /**
   * Remove o rosto da Pessoa física dos terminais.
   */
  async unsyncPessoa(
    idPessoa: number,
    faceId: string | null,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean } = {},
  ): Promise<boolean> {
    // N4 (11/12): sem face_id (o cadastro estourou o prazo da nuvem e terminou no agente depois), remove
    // pela matrícula em vez de devolver sucesso sem tocar o aparelho.
    const alvo = faceId || (idPessoa > 0 ? `pessoa_${idPessoa}` : null);
    if (FACIAL_DISABLED) return true;
    const avisar = !!this.prisma.isConnected && !opts.deviceIds?.length;
    try {
      if (!alvo) return true;
      return await this.unsyncPessoaNosTerminais(idPessoa, alvo, idCondominio, opts);
    } finally {
      if (avisar) this.emitirPessoa({ tipo: 'pessoa', id: Number(idPessoa), excluido: !!opts.aposExclusao });
    }
  }

  private unsyncPessoaNosTerminais(
    idPessoa: number,
    alvo: string,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean },
  ): Promise<boolean> {
    return this.removerComLockDaPessoa('pessoa', idPessoa, async () => {
      const devices = await this.prisma.facial_Devices.findMany({
        where: {
          id_condominio: idCondominio,
          ...DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO,
          tipo: 'facial',
          ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
        },
      });
      let allOk = true;
      // PIN/QR no facial (spec 5.1): o visitante com PIN está no aparelho com ID = PIN, não
      // pessoa_N. Remove pelo que `Facial_Credenciais` diz que gravamos — nunca por suposição.
      let credenciais: CredencialAtiva[] = [];
      if (idPessoa > 0) {
        try {
          credenciais = await this.credenciaisFacial.ativasDaPessoa(idPessoa);
        } catch (err: any) {
          allOk = false;
          this.logger.warn(`Credenciais da pessoa ${idPessoa} não lidas para a remoção: ${err?.message ?? err}`);
        }
      }
      for (const device of devices) {
        try {
          await this.client.removePerson(this.toConfig(device), alvo, `pessoa_${idPessoa}`);
        } catch (err: any) {
          allOk = false;
          this.logger.warn(
            `Remoção pessoa ${idPessoa} device ${device.id}: ${err?.message ?? err}`,
          );
        }
        for (const c of credenciais.filter((x) => x.idDevice === device.id)) {
          try {
            await this.descartarCredencial(device, c, idPessoa);
          } catch (err: any) {
            allOk = false;
            this.logger.warn(
              `Remoção da credencial da pessoa ${idPessoa} device ${device.id}: ${mascararCredencial(err?.message ?? err)}`,
            );
          }
        }
      }
      return allOk;
    }, !!opts.aposExclusao);
  }

  /** Ruling 14: 'nao_gravado' seguidos por aparelho (memória desta instância). */
  private readonly qrNaoGravadoSeguidos = new Map<number, number>();

  /**
   * O aparelho não aceita o QR: `qr_no_facial = 'nao_le'`. true = resolvido (a pessoa para de ficar
   * pendente por isso). M5: só onde o síndico não definiu nada (`qr_no_facial` nulo, condição no
   * próprio UPDATE) — o "lê" forçado pelo síndico não é sobrescrito; a troca fica na auditoria como
   * "sistema".
   */
  private async marcarQrNaoLe(device: any): Promise<boolean> {
    try {
      const r = await this.prisma.facial_Devices.updateMany({
        where: { id: device.id, qr_no_facial: null },
        data: { qr_no_facial: 'nao_le' },
      });
      this.qrNaoGravadoSeguidos.delete(device.id);
      if (!r?.count) {
        this.logger.warn(
          `Device ${device.id}: ${QR_NAO_GRAVADO_LIMITE} gravações seguidas sem o QR, mas o QR no facial foi definido pelo síndico — mantido`,
        );
        return true;
      }
      this.logger.warn(
        `Device ${device.id}: ${QR_NAO_GRAVADO_LIMITE} gravações seguidas sem o QR — marcado como "não lê QR" no facial`,
      );
      await Promise.resolve(
        this.auditoria?.registrar?.({
          id_condominio: device.id_condominio,
          usuario_nome: 'sistema',
          acao: 'DEVICE_CHANGE',
          modulo: 'facial',
          entidade_id: device.id,
          descricao: `QR no facial do terminal "${device.nome ?? device.id}": não lê (${QR_NAO_GRAVADO_LIMITE} gravações seguidas recusadas pelo aparelho)`,
          detalhes: { qr_no_facial: 'nao_le', motivo: 'qr_nao_gravado_repetido' },
        }),
      ).catch(() => undefined);
      return true;
    } catch (e: any) {
      this.logger.warn(`Device ${device.id}: "não lê QR" não gravado: ${e?.message ?? e}`);
      return false;
    }
  }

  /** Repositório de `Facial_Credenciais` (criado sob demanda: specs montam o serviço sem DI). */
  private _credenciaisFacial?: CredenciaisFacialRepo;
  private get credenciaisFacial(): CredenciaisFacialRepo {
    if (!this._credenciaisFacial) this._credenciaisFacial = new CredenciaisFacialRepo(this.prisma);
    return this._credenciaisFacial;
  }

  /**
   * Tira do aparelho um ID de credencial NOSSO (vindo de `Facial_Credenciais`) e marca removido.
   * Só pelo Agente Local: o HTTP direto não remove o usuário do PIN com certeza (no Control iD apaga
   * pelo id interno, não pela matrícula, e "dá certo" sem tirar nada) — marcar 'removida' sem a
   * confirmação do agente faria a credencial sumir da nuvem e continuar abrindo. Sem agente: falha
   * (quem chamou fica pendente) e a linha fica como está.
   */
  private async removerCredencialDoDevice(device: any, idNoAparelho: string, idPessoa: number): Promise<void> {
    if (!this.agent?.isOnline?.(device.id)) {
      throw new Error('Agente Local não está conectado — a credencial do facial só sai pelo agente.');
    }
    await this.client.removePerson(this.toConfig(device), idNoAparelho, idNoAparelho);
    await this.credenciaisFacial.marcarRemovida(device.id, idNoAparelho, idPessoa);
  }

  /**
   * A credencial desta pessoa neste aparelho deixa de valer. Ruling 7: só sai DO APARELHO o ID que
   * provadamente é nosso (houve 'gravada'); a tentativa nunca confirmada ('erro' sem `gravada_em`)
   * pode ter esbarrado no usuário do instalador — é só encerrada no banco, o aparelho não é tocado.
   */
  private async descartarCredencial(
    device: any,
    c: { idNoAparelho: string; nossa: boolean },
    idPessoa: number,
  ): Promise<void> {
    if (c.nossa) return this.removerCredencialDoDevice(device, c.idNoAparelho, idPessoa);
    await this.credenciaisFacial.marcarRemovida(device.id, c.idNoAparelho, idPessoa);
  }

  /**
   * Alguma credencial nossa pode estar no aparelho? Falha na leitura = sim (erra para o lado de
   * tentar remover).
   */
  private async pessoaTemCredencialNoAparelho(idPessoa: number): Promise<boolean> {
    try {
      return (await this.credenciaisFacial.ativasDaPessoa(idPessoa)).length > 0;
    } catch (err: any) {
      this.logger.warn(`Credenciais da pessoa ${idPessoa} não lidas: ${err?.message ?? err}`);
      return true;
    }
  }

  /** Pessoas com credencial que pode estar no aparelho; falha na leitura = nenhuma (o tick seguinte tenta de novo). */
  private async pessoasComCredencialNoFacial(idCondominio?: number): Promise<number[]> {
    try {
      return await this.credenciaisFacial.pessoasComCredencial(idCondominio);
    } catch (err: any) {
      this.logger.warn(`Credenciais do facial não lidas: ${err?.message ?? err}`);
      return [];
    }
  }

  /**
   * Pessoas que podem ter algo no facial: foto, rosto enviado, visita com PIN (credencial) ou
   * credencial já gravada (PIN da visita já zerado).
   */
  private async filtroPessoaNoFacial(idCondominio?: number, jaLidas?: number[]): Promise<{ OR: any[] }> {
    const comCredencial = jaLidas ?? (await this.pessoasComCredencialNoFacial(idCondominio));
    return {
      OR: [
        { foto_pessoa: { not: null } },
        { face_id: { not: null } },
        { visitas: { some: { codigo_acesso: { not: null }, liberado: 1 } } },
        ...(comCredencial.length ? [{ id: { in: comCredencial } }] : []),
      ],
    };
  }

  /** PIN da visita que vira credencial no facial — ver `pinDaVisitaParaFacial` (a ficha de diagnóstico usa a mesma). */
  private pinParaFacial(visita: any): string | null {
    return pinDaVisitaParaFacial(visita);
  }

  /** Releitura antes de enfileirar uma credencial: a visita ainda tem o mesmo PIN e ainda vale. */
  private async pessoaAindaPodeTerCredencial(idPessoa: number, idVisita: number, pin: string): Promise<boolean> {
    const p = await this.prisma.pessoas.findUnique({ where: { id: idPessoa }, include: { visitas: true } });
    if (!p || p.bloqueado === 1) return false;
    const visitas = p.visitas ?? [];
    const v = visitas.find((x: any) => Number(x.id) === Number(idVisita));
    if (!v || this.pinParaFacial(v) !== pin) return false;
    const ctx = contextoVisita(Date.now(), await this.vagasVigentesComPrazoRemoto(visitas));
    return visitaAtivaNoTerminal(v, ctx);
  }

  /**
   * Sincroniza a Pessoa (visitante/prestador unificado) com os terminais faciais.
   * O rosto só permanece ativo no terminal se houver pelo menos uma visita válida no momento.
   */
  async syncPessoa(idPessoa: number, opts: { deviceIds?: number[]; cargaRestrita?: boolean } = {}) {
    if (FACIAL_DISABLED) return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };
    const id = Number(idPessoa);
    try {
      const r = await this.comLockDaPessoa('pessoa', id, () => this.syncPessoaComLock(id, opts));
      return r.obtido ? r.valor : await this.syncAdiadoPeloLock('pessoas', id, opts);
    } finally {
      this.emitirPessoa({ tipo: 'pessoa', id });
    }
  }

  /** Releitura da Pessoa antes de enfileirar update/enroll (Q1): mesmas travas do syncPessoa. */
  private async pessoaAindaPodeTerRosto(idPessoa: number): Promise<boolean> {
    const p = await this.prisma.pessoas.findUnique({ where: { id: idPessoa }, include: { visitas: true } });
    // Foto só de registro (snapshot do interfone, ver foto-registro.util) não é rosto.
    if (!p || !temFotoDeRosto(p) || p.bloqueado === 1) return false;
    const visitas = p.visitas ?? [];
    const ctx = contextoVisita(Date.now(), await this.vagasVigentesComPrazoRemoto(visitas));
    if (!visitas.some((v) => visitaAtivaNoTerminal(v, ctx))) return false;
    return this.declaracaoDaPessoa(p);
  }

  /** Declaração de biometria da Pessoa (sem olhar as visitas). */
  private declaracaoDaPessoa(p: {
    id: number;
    id_condominio: number;
    tipo_pessoa: string | null;
    doc_identificacao: string | null;
  }): Promise<boolean> {
    return this.consentimentosTerceiros.autorizouBiometria({
      idCondominio: p.id_condominio,
      tipoPessoa: p.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
      idPessoa: p.id,
      doc: p.doc_identificacao,
    });
  }

  private async syncPessoaComLock(
    idPessoa: number,
    opts: { deviceIds?: number[]; cargaRestrita?: boolean },
  ): Promise<ResultadoSyncPessoa> {
    const pessoa = await this.prisma.pessoas.findUnique({
      where: { id: Number(idPessoa) },
      include: { visitas: true },
    });
    if (!pessoa) throw new NotFoundException(`Pessoa ${idPessoa} não encontrada`);

    // Janela (com a tolerância) e dia da semana, prazo de 10 min da
    // autorização remota, ou já dentro do condomínio — ver escolha-visita.util.
    const visitas = pessoa.visitas ?? [];
    const ctx = contextoVisita(Date.now(), await this.vagasVigentesComPrazoRemoto(visitas));
    const autorizado = pessoa.bloqueado !== 1 && visitas.some((v) => visitaAtivaNoTerminal(v, ctx));
    // PIN/QR no facial (spec 5.1): a visita escolhida (a mesma de que sai a janela do rosto) com
    // PIN válido vira credencial no aparelho — com ou sem rosto. Sem foto/consentimento e com PIN,
    // o visitante entra só pela senha/QR.
    const temCredencial = autorizado && !!this.pinParaFacial(this.resolverVisitaAtivaPessoa(pessoa, ctx));
    // O que pode estar no aparelho: o rosto (face_id) ou um usuário de credencial (Facial_Credenciais).
    const temAlgoNoAparelho = async () =>
      !!pessoa.face_id || (await this.pessoaTemCredencialNoAparelho(Number(idPessoa)));

    // Decisão do dono (30/11): a foto só de REGISTRO (snapshot da chamada do interfone, sem a
    // conferência do rosto — foto-registro.util) fica na ficha mas nunca vai ao terminal, nem com o
    // consentimento gravado: para o facial ela conta como "sem foto".
    if (!temFotoDeRosto(pessoa)) {
      if (temCredencial) {
        // Só a credencial: o rosto que estava no aparelho sai antes (inclusive do usuário do PIN,
        // que é refeito sem rosto).
        if (pessoa.face_id && pessoa.id_condominio) {
          const removedOk = await this.unsyncPessoa(idPessoa, pessoa.face_id, pessoa.id_condominio, opts);
          if (!removedOk) {
            await this.prisma.pessoas.update({
              where: { id: idPessoa },
              data: { face_sync_status: 'pending' },
            });
            return { ok: false, removed: false, reason: 'remocao_pendente' };
          }
          await this.prisma.pessoas.update({
            where: { id: idPessoa },
            data: { face_id: null, face_sync_status: null, face_sync_error: null },
          });
        }
        return this.pushPessoaToDevices({ ...pessoa, face_id: null }, opts, { rosto: false });
      }
      if (pessoa.id_condominio && (await temAlgoNoAparelho())) {
        const removedOk = await this.unsyncPessoa(idPessoa, pessoa.face_id, pessoa.id_condominio, opts);
        if (!removedOk) {
          // Mesma regra de syncVisitante: se a remoção não chegou no
          // aparelho, mantém face_id + 'pending' pro reconnect tentar de
          // novo — senão o rosto fica ativo no terminal pra sempre e a nuvem
          // acha que já revogou.
          await this.prisma.pessoas.update({
            where: { id: idPessoa },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.pessoas.update({
          where: { id: idPessoa },
          data: { face_id: null, face_sync_status: null, face_sync_error: null },
        });
        return { ok: true, syncState: 'revoked' };
      }
      return { skipped: true, reason: pessoa.foto_pessoa ? 'foto_so_de_registro' : 'no_photo' };
    }

    // Biometria é dado sensível (Art. 11 da LGPD) e o titular aqui não tem
    // conta no sistema: quem cadastrou é que declara ter colhido a
    // autorização, igual ao caminho legado de Visitantes (syncVisitante,
    // linhas ~1762-1774) — sem essa checagem, o rosto ia pro terminal mesmo
    // sem a declaração, e a caixa de consentimento da tela virava decorativa.
    // Busca por documento primeiro (mesma pessoa que já declarou antes,
    // inclusive pelo caminho legado, não precisa declarar de novo).
    if (
      !(await this.consentimentosTerceiros.autorizouBiometria({
        idCondominio: pessoa.id_condominio,
        tipoPessoa: pessoa.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
        idPessoa: pessoa.id,
        doc: pessoa.doc_identificacao,
      }))
    ) {
      this.logger.log(
        `Pessoa ${idPessoa} sem declaração de consentimento biométrico: enrolamento facial não realizado.`,
      );
      // Com credencial, só o rosto que estava no aparelho sai (face_id); sem ela, tudo.
      const remover = pessoa.id_condominio && (temCredencial ? !!pessoa.face_id : await temAlgoNoAparelho());
      if (remover) {
        const removedOk = await this.unsyncPessoa(idPessoa, pessoa.face_id, pessoa.id_condominio, opts);
        if (!removedOk) {
          await this.prisma.pessoas.update({
            where: { id: idPessoa },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.pessoas.update({
          where: { id: idPessoa },
          data: { face_id: null, face_sync_status: null, face_sync_error: null },
        });
        if (pessoa.face_id) {
          await this.registrarRostoSemDeclaracao('pessoa', idPessoa, pessoa.id_condominio, pessoa.nome);
        }
      }
      if (temCredencial) return this.pushPessoaToDevices({ ...pessoa, face_id: null }, opts, { rosto: false });
      return { skipped: true, reason: 'sem_consentimento_biometria' };
    }

    if (!autorizado) {
      if (pessoa.id_condominio && (await temAlgoNoAparelho())) {
        const removedOk = await this.unsyncPessoa(idPessoa, pessoa.face_id, pessoa.id_condominio, opts);
        if (!removedOk) {
          // Idem: revogação (bloqueio/expiração) que não chegou no aparelho
          // não pode ser tratada como concluída — o rosto continuaria
          // abrindo fisicamente enquanto a nuvem acha que já revogou.
          await this.prisma.pessoas.update({
            where: { id: idPessoa },
            data: { face_sync_status: 'pending' },
          });
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.pessoas.update({
          where: { id: idPessoa },
          data: { face_sync_status: 'revoked' },
        });
        return { ok: true, syncState: 'revoked' };
      }
      return { ok: true, syncState: 'inactive' };
    }

    return this.pushPessoaToDevices(pessoa, opts);
  }

  /**
   * Acha, dentre as visitas incluídas na Pessoa, a que está autorizando o
   * acesso agora — mesmo critério de `syncPessoa` (janela + dia da semana,
   * ou já dentro do condomínio). É dela que a janela de validade gravada NO
   * APARELHO é derivada; sem uma visita ativa a pessoa fica sem janela
   * nenhuma (permanente), que é o ponto do Finding 4.
   */
  private resolverVisitaAtivaPessoa(
    pessoa: any,
    ctx: ContextoVisita = contextoVisita(),
    evento?: string | null,
  ): any | null {
    // Várias visitas vivas: ordem determinística (dentro na saída e no sync;
    // liberada mais recentemente na entrada) — ver escolherVisita.
    return escolherVisita(pessoa.visitas ?? [], ctx, evento);
  }

  /**
   * Visitas com autorização remota (usada ou não) que têm vaga vigente: a vaga
   * é janela própria que o morador deu e não cai nos 10 min nem na regra de
   * uma entrada. Só consulta quando há autorização remota; falha na consulta
   * = sem vaga (vale a regra curta — erra para o lado de fechar).
   */
  async vagasVigentesComPrazoRemoto(visitas: any[]): Promise<Set<number>> {
    const ids = (visitas ?? [])
      .filter((v) => ehAutorizacaoRemota(v))
      .map((v) => Number(v.id));
    if (ids.length === 0) return new Set();
    try {
      const vagas = await this.prisma.vagas.findMany({
        where: { id_visita: { in: ids }, ativo: 1, ...whereVagaVigente() },
        select: { id_visita: true },
      });
      return new Set(vagas.map((x: any) => Number(x.id_visita)));
    } catch (err: any) {
      this.logger.warn(`Vagas das visitas ${ids.join(',')} não consultadas: ${err?.message ?? err}`);
      return new Set();
    }
  }

  /**
   * Com a flag ligada, `tickDiasSemanaSync`, `tickExpiracaoAutomatica` e
   * `tickPreEnrolamento` também chamam `syncPessoa` — é o `tickDiasSemanaSync`,
   * na hora 0 BRT, que reestende o teto de validade de fim-de-dia que
   * `dias_semana` impõe (ver `fimDoDiaBRT` abaixo).
   *
   * Várias visitas vivas (ex.: a pré-autorização do 202 e a liberação da
   * portaria no 101): o aparelho guarda UMA janela por pessoa, e ela vem
   * INTEIRA de UMA visita — a escolhida por `escolherVisita`: janela, teto do
   * dia, limite de usos e categoria. Direitos de visitas diferentes nunca se
   * combinam (prestador 8–10h + avulsa de 1 uso 8–20h não vira "ilimitado até
   * 20h"). Quando a escolhida vence, o `tickExpiracaoAutomatica` (que pega a
   * pessoa por 2 h depois do término) reenvia com a próxima; nesse intervalo o
   * aparelho nega — erra para o lado de fechar.
   */
  async pushPessoaToDevices(
    pessoa: any,
    opts: { deviceIds?: number[]; cargaRestrita?: boolean } = {},
    // `rosto: false`: só a credencial (PIN/QR) vai ao aparelho — sem foto, sem consentimento
    // biométrico (syncPessoaComLock decide). Padrão: rosto, como sempre foi.
    modo: { rosto?: boolean } = {},
  ): Promise<ResultadoSyncPessoa> {
    const enviaRosto = modo.rosto !== false;
    // Público: quem chamar direto também não manda a foto só de registro ao terminal.
    if (enviaRosto && ehFotoSoDeRegistro(pessoa?.foto_pessoa)) return { skipped: true, reason: 'foto_so_de_registro' };
    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: pessoa.id_condominio,
        ativo: 1,
        tipo: 'facial',
        ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
      },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    const externalId = `pessoa_${pessoa.id}`;
    let fotoBase64: string | undefined;
    if (enviaRosto) {
      const foto = await this.fetchPhotoAsBase64(pessoa.foto_pessoa);
      if (!foto) {
        await this.prisma.pessoas.update({
          where: { id: pessoa.id },
          data: { face_sync_status: 'error', face_sync_error: 'Erro ao baixar foto.' },
        });
        return { ok: false, reason: 'photo_unreachable' };
      }
      fotoBase64 = foto;
    }

    // Janela de validade e limite de usos NO APARELHO — mesmo princípio do
    // syncVisitante (ver linhas ~1845-1923): sem isso a pessoa fica enrolada
    // permanentemente, sem expiração nenhuma no terminal.
    const agora = Date.now();
    const ctx = contextoVisita(agora, await this.vagasVigentesComPrazoRemoto(pessoa.visitas ?? []));
    const visitaAtiva = this.resolverVisitaAtivaPessoa(pessoa, ctx);
    // Só a escolhida: libera a entrada agora (até 15 min antes do início, o
    // ValidFrom barra até a hora) — sem somar outras visitas.
    const liberaEntradaAgora = !!visitaAtiva && liberaNoTerminal(visitaAtiva, ctx);
    // "Está dentro" é da visita escolhida (a escolha põe a de quem está dentro
    // na frente): a isenção do teto do dia nunca vale para outra visita.
    const dentroDoCondominio = !!visitaAtiva && estaDentroDoCondominio(visitaAtiva, agora);

    const validFrom = visitaAtiva?.data_hora_inicio
      ? this.formatDahuaTime(new Date(visitaAtiva.data_hora_inicio))
      : undefined;
    // Fim NO APARELHO: o término, o prazo de 10 min da autorização remota
    // ainda não usada (não o fim das 4 h que o pedido abriu) e, fora do
    // condomínio, o fim do dia para quem tem dias da semana (amanhã o terminal
    // nega sozinho, mesmo offline; o tick da virada reestende). Dentro do
    // condomínio sem liberação de entrada: sem ValidTo no leitor de SAÍDA — o
    // término vencido faria o aparelho negar a saída legítima; no de sentido
    // AUTO vai o limite da própria regra de "dentro" (24 h depois da entrada;
    // depois disso a nuvem não o trata mais como dentro), ver o laço abaixo.
    // undefined = sem fim (permanente).
    let validTo: string | undefined;
    const soParaSair = !!visitaAtiva && dentroDoCondominio && !liberaEntradaAgora;
    // N3: visita de um dia sai até o fim do dia da entrada (Brasília), não até +24 h.
    const limiteDeQuemEstaDentro = soParaSair
      ? this.formatDahuaTime(
          limitePosEntradaAuto(new Date(visitaAtiva.data_entrada), !ehJanelaRecorrente(visitaAtiva)),
        )
      : undefined;
    if (visitaAtiva && !soParaSair) {
      const fins: string[] = [];
      if (visitaAtiva.data_hora_termino) fins.push(this.formatDahuaTime(new Date(visitaAtiva.data_hora_termino)));
      const prazoRemoto = prazoRemotoEfetivoMs(visitaAtiva, ctx);
      if (prazoRemoto !== null) fins.push(this.formatDahuaTime(new Date(prazoRemoto)));
      if (!dentroDoCondominio && String(visitaAtiva.dias_semana ?? '').split(',').some((d: string) => d.trim())) {
        fins.push(this.fimDoDiaBRT());
      }
      // Strings "YYYY-MM-DD HH:MM:SS" comparam cronologicamente.
      validTo = fins.length ? fins.sort()[0] : undefined;
    }

    // A categoria (pra userTimes) vem da AUTORIZAÇÃO ativa (Visitas.is_prestador),
    // não da identidade (Pessoas.tipo_pessoa): tipo_pessoa é só o cadastro
    // "de costume" da pessoa, e uma mesma pessoa pode ter uma visita comum
    // mesmo tendo sido registrada uma vez como prestador. Sem visita ativa
    // (não deveria acontecer — syncPessoa só chega aqui com `autorizado`
    // true — mas por segurança), cai no cadastro da pessoa.
    const ehPrestador = visitaAtiva
      ? visitaAtiva.is_prestador === 1
      : pessoa.tipo_pessoa === 'prestador';

    // Vaga ativa (Vagas.id_visita) — best-effort: a coluna `id_visita` é
    // parte da migração Pessoas/Visitas e pode não existir ainda no banco.
    // Uma falha aqui (ex.: "Unknown column") NÃO pode derrubar o sync
    // inteiro — degrada pra "sem vaga ativa" e segue.
    let temVagaAtiva = false;
    if (visitaAtiva) {
      try {
        const count = await this.prisma.vagas.count({
          where: { id_visita: visitaAtiva.id, ativo: 1, ...whereVagaVigente() },
        });
        temVagaAtiva = count > 0;
      } catch (err: any) {
        this.logger.warn(
          `pushPessoaToDevices pessoa ${pessoa.id}: falha ao consultar Vagas.id_visita (coluna pode não existir ainda) — tratando como sem vaga ativa: ${err?.message ?? err}`,
        );
        temVagaAtiva = false;
      }
    }

    // Autorização "geral" (fora do condomínio, dentro da janela) da visita
    // escolhida — mesmo critério de `syncVisitante`.
    const liberadoGeral = liberaEntradaAgora;
    const categoria: CategoriaPessoa = ehPrestador ? 'prestador' : 'visitante';
    const remotaNaEscolhida = !!visitaAtiva && ehAutorizacaoRemota(visitaAtiva);

    // PIN/QR no facial (spec 5.1): a credencial é da MESMA visita escolhida (janela, usos,
    // categoria) e vai no MESMO usuário do rosto — ID = PIN —, para um contador só no aparelho.
    const pin = pessoa.bloqueado === 1 ? null : this.pinParaFacial(visitaAtiva);
    let cartaoQr: string | undefined;
    if (pin) {
      try {
        cartaoQr = numeroQrFacial(Number(visitaAtiva.id), pin);
      } catch (err: any) {
        // Sem segredo não há QR do facial; a senha vai mesmo assim.
        this.logger.warn(`QR do facial da pessoa ${pessoa.id} não gerado: ${err?.message ?? err}`);
      }
    }
    // O que já gravamos (fonte da troca de ID e da remoção). Sem conseguir ler, nada é enviado:
    // gravar sem saber o que está lá poderia deixar um PIN antigo valendo.
    let credenciais: CredencialAtiva[];
    let conflitos: Set<string>;
    try {
      credenciais = await this.credenciaisFacial.ativasDaPessoa(pessoa.id);
      conflitos = pin ? await this.credenciaisFacial.conflitosDaPessoa(pessoa.id) : new Set();
    } catch (err: any) {
      const erro = `Credenciais do facial não lidas: ${err?.message ?? err}`;
      await this.prisma.pessoas.update({
        where: { id: pessoa.id },
        data: { face_sync_status: 'pending', face_sync_error: erro.slice(0, 500) },
      });
      return { ok: false, status: 'pending', error: erro };
    }

    let faceId: string | null = pessoa.face_id ?? null;
    let allOk = true;
    let ultimoErro: string | null = null;
    // Releitura antes de cada update/enroll (Q1) — ver syncMorador.
    let revogadoNoMeio = false;
    let enviouAlgum = false;
    let enviouRosto = false;
    let enviouCredencial = false;
    let rostoNoUsuarioDoPin = false;
    // C1: uma leitura por sync (todos os terminais são do mesmo condomínio).
    let agenteCredencialLido: Promise<boolean | null> | undefined;
    const agenteCredencialDoCondominio = () =>
      (agenteCredencialLido ??= this.agenteFalaCredencial(pessoa.id_condominio));
    const aindaPode = async (rosto: boolean, comPin: boolean) =>
      (!rosto || (await this.pessoaAindaPodeTerRosto(pessoa.id))) &&
      (!comPin || (await this.pessoaAindaPodeTerCredencial(pessoa.id, Number(visitaAtiva.id), pin!)));
    for (const device of devices) {
      const cfg = this.toConfig(device);
      const credenciaisDoDevice = credenciais.filter((c) => c.idDevice === device.id);
      // Tudo desta pessoa sai do aparelho: o rosto (pessoa_N) e os IDs de credencial nossos.
      const removerTudo = async () => {
        await this.client.removePerson(cfg, faceId ?? externalId, externalId);
        for (const c of credenciaisDoDevice) await this.descartarCredencial(device, c, pessoa.id);
      };
      try {
        // Mesma whitelist de categoria de `syncVisitante`/`syncMorador`
        // (facial.service.ts:1909-1916): sem ela, todo visitante/prestador
        // era enrolado mesmo em terminais cuja regra ativa só permite
        // morador/funcionário — e um leitor único abre 24h ao reconhecer o
        // rosto, sem consultar a nuvem no momento da passagem.
        const permitidas = await this.categoriasPermitidasNoDispositivo(device);
        if (!this.categoriaAutorizada(permitidas, categoria)) {
          await removerTudo();
          continue;
        }

        // Mesmo filtro de `syncVisitante` (facial.service.ts:1895-1910): sem
        // ele, uma pessoa expirada mas ainda DENTRO do condomínio ficava
        // enrolada (sem validTo — ver acima) em TODO terminal, inclusive
        // entrada/auto — abrindo a porta de entrada pra quem já devia ter
        // perdido acesso. Quem está DENTRO (inclusive por autorização remota
        // já usada) fica nos leitores de SAÍDA e de sentido AUTO — o padrão,
        // e num condomínio com um facial só na portaria é por ele que se sai —
        // com 1 uso: a próxima leitura num `auto` vira SAÍDA pela alternância
        // da nuvem, e a saída tira o rosto de todos. Leitor só de ENTRADA, não.
        const sentidoSaiPorEle = device.sentido === 'saida' || !device.sentido || device.sentido === 'auto';
        const podeEstarNoDispositivo =
          liberadoGeral || (dentroDoCondominio && sentidoSaiPorEle);

        if (!podeEstarNoDispositivo) {
          await removerTudo();
          continue;
        }

        // Mesma regra do syncVisitante: prestador (pela VISITA, não pela
        // identidade — ver `ehPrestador` acima) e pessoa com vaga ativa têm
        // usos ilimitados (-1); os demais têm o contador do aparelho (UseTime).
        // Autorização remota (uma entrada) conta como avulso, mesmo para
        // prestador: offline, o aparelho não pode deixar entrar várias vezes.
        // Só para sair (dentro, sem liberação de entrada agora) num leitor que
        // NÃO é só de saída (o `auto`): SEMPRE 1 uso, para qualquer categoria
        // e com ou sem vaga — a única passagem que resta é a saída. Com usos
        // ilimitados, o prestador que saiu sem passar pelo leitor reentrava
        // à vontade, offline, até 24 h depois da entrada. A vaga vigente com a
        // janela valendo não cai aqui (libera a entrada) e segue ilimitada.
        let userTimes = -1;
        if (soParaSair && device.sentido !== 'saida') {
          userTimes = 1;
        } else if ((!ehPrestador || remotaNaEscolhida) && !temVagaAtiva) {
          if (dentroDoCondominio) userTimes = 1;
          else userTimes = device.sentido === 'auto' ? 2 : 1;
        }
        // Só para sair: no leitor de saída sem ValidTo; nos demais (auto), o
        // limite de 24 h de quem está dentro.
        const validToDispositivo = soParaSair && device.sentido !== 'saida' ? limiteDeQuemEstaDentro : validTo;

        // Credencial neste aparelho: só onde ele aceita senha e o PIN não é um ID que já existe
        // nele e não é nosso (cadastrado à mão) — esse nunca é sobrescrito nem apagado.
        let credencial: CredencialFacial | undefined;
        // PIN/cartão só pelo agente (o HTTP direto descartaria a credencial e gravaria o PIN como ID).
        // C1: e só pelo agente que declara `credencial_facial` — o antigo ignoraria a credencial e
        // gravaria o usuário com ID = PIN. Declarou que NÃO sabe: o terminal é "só rosto" (pessoa_N;
        // o PIN nosso que estiver lá sai). Não se sabe (sem poll recente): como agente fora.
        const online = !!this.agent?.isOnline?.(device.id);
        const agenteCredencial = online && pin ? await agenteCredencialDoCondominio() : null;
        const viaAgente = online && agenteCredencial === true;
        const cap = online && agenteCredencial === false ? SEM_CREDENCIAL : capacidadeCredencial(device);
        // Ruling 6/7: o PIN só é "nosso" aqui depois de um 'gravada' (desde a última remoção).
        const pinJaGravado = !!pin && credenciaisDoDevice.some((c) => c.idNoAparelho === pin && c.nossa);
        // I1: a tentativa anterior deste PIN aqui (nunca gravada) caiu no meio da gravação DO AGENTE, com
        // o ID confirmado livre por ele — o usuário pode ter ficado no aparelho. Um "conflito" no reenvio
        // é, então, o nosso próprio usuário. Depois dele (MARCA_TALVEZ_NOSSO) o envio vai com nova=false.
        const anteriorDoPin = pin ? credenciaisDoDevice.find((c) => c.idNoAparelho === pin && !c.nossa && c.status === 'erro') : undefined;
        // Ruling 16: só a falha que o PRÓPRIO agente devolveu depois de confirmar o ID livre — o tempo
        // esgotado da nuvem e a marca pré-envio não provam nada (o conflito seguinte é ID alheio).
        const anteriorFoiTransporte = !!anteriorDoPin && ehFalhaDoAgenteComIdLivre(anteriorDoPin.erro);
        const talvezNosso = !!anteriorDoPin && anteriorDoPin.erro === MARCA_TALVEZ_NOSSO;
        if (pin && cap.senha) {
          // Ruling 4: ID alheio (inventário ou conflito já devolvido pelo agente) — nada mais vai com
          // ele para este aparelho; o visitante segue só com o rosto (pessoa_N), se tiver.
          const conflitoAqui = idsAlheiosDoDevice(device).has(pin) || conflitos.has(`${device.id}|${pin}`);
          if (conflitoAqui) {
            await this.credenciaisFacial.registrar({
              idCondominio: pessoa.id_condominio,
              idDevice: device.id,
              idPessoa: pessoa.id,
              idVisita: Number(visitaAtiva.id),
              idNoAparelho: pin,
              status: 'conflito',
              erro: 'ID já existe no aparelho e não é da Prestare',
            });
          } else if (!viaAgente) {
            // Sem o agente nada de credencial é gravado nem removido. Já há usuário de PIN nosso
            // neste aparelho (talvez com o rosto): fica como está até o agente voltar — gravar
            // pessoa_N ao lado dobraria o contador de usos. Só a credencial: idem. Com rosto e
            // nenhum PIN nosso aqui: segue como pessoa_N (abaixo), nada em Facial_Credenciais.
            if (!enviaRosto || credenciaisDoDevice.length > 0) {
              throw new Error('Agente Local não está conectado — PIN no facial exige o agente.');
            }
          } else {
            // Ruling 9: QR de visitas anteriores com este PIN que podem ter ficado neste aparelho.
            const cartoesAntigos: string[] = [];
            for (const idVisitaAnterior of await this.credenciaisFacial.visitasAnterioresDoIdNoDevice(
              device.id,
              pin,
              Number(visitaAtiva.id),
            )) {
              try {
                cartoesAntigos.push(numeroQrFacial(idVisitaAnterior, pin));
              } catch {
                // Sem segredo não houve QR do facial: nada a apagar.
              }
            }
            credencial = {
              senha: pin,
              ...(cap.qr && cartaoQr ? { cartao: cartaoQr } : {}),
              modo: cap.senha,
              nova: !pinJaGravado && !talvezNosso,
              ...(cartoesAntigos.length ? { cartoesAntigos } : {}),
            };
          }
        }
        if (!enviaRosto && !credencial) {
          // Nada a gravar aqui (aparelho sem senha, ou conflito): nada desta pessoa fica nele.
          await removerTudo();
          continue;
        }

        const idAlvo = credencial ? pin! : externalId;
        // Troca de ID (PIN antigo → novo, PIN → pessoa_N): o anterior sai ANTES de gravar o novo.
        for (const c of credenciaisDoDevice) {
          if (c.idNoAparelho !== idAlvo) await this.descartarCredencial(device, c, pessoa.id);
        }

        if (!(await aindaPode(enviaRosto, !!credencial))) {
          revogadoNoMeio = true;
          break;
        }
        if (credencial) {
          if (!pinJaGravado) {
            // pessoa_N → PIN: o usuário do rosto (inclusive o que terminou no agente sem face_id, N4)
            // sai antes, para não ficar um segundo usuário com o próprio contador.
            await this.client.removePerson(cfg, faceId ?? externalId, externalId);
            // Registrado ANTES de enviar ('erro' até o aparelho confirmar): se a gravação chegar e a
            // confirmação não, o ID continua sendo nosso para a remoção.
            await this.credenciaisFacial.registrar({
              idCondominio: pessoa.id_condominio,
              idDevice: device.id,
              idPessoa: pessoa.id,
              idVisita: Number(visitaAtiva.id),
              idNoAparelho: pin!,
              status: 'erro',
              erro: 'gravação não confirmada',
            });
          }
          const payload = {
            externalId: pin!,
            nome: pessoa.nome,
            ...(enviaRosto ? { fotoBase64 } : {}),
            credencial,
            validFrom,
            validTo: validToDispositivo,
            userTimes,
          };
          let resultado: { cartao?: 'gravado' | 'nao_gravado' } | void;
          try {
            if (pinJaGravado) resultado = await this.client.updatePerson(cfg, pin!, payload);
            else resultado = await this.client.enrollPerson(cfg, payload);
          } catch (err: any) {
            if (!pinJaGravado && ehConflitoIdNoAparelho(err) && anteriorFoiTransporte) {
              // I1: o ID "que já existe" é o nosso da tentativa cuja resposta se perdeu. Nada de
              // ids_alheios nem 'conflito': fica 'erro' marcado e o próximo envio substitui (nova=false).
              // Sem pessoa_N ao lado (o usuário do PIN, talvez com o rosto, está lá: um contador só).
              await this.credenciaisFacial.registrar({
                idCondominio: pessoa.id_condominio,
                idDevice: device.id,
                idPessoa: pessoa.id,
                idVisita: Number(visitaAtiva.id),
                idNoAparelho: pin!,
                status: 'erro',
                erro: MARCA_TALVEZ_NOSSO,
              });
              this.logger.warn(
                `PIN no facial da pessoa ${pessoa.id}: ID já existe no device ${device.id} depois de uma gravação sem resposta — tratado como nosso, regrava no próximo sync`,
              );
              allOk = false;
              ultimoErro = 'Credencial do facial a confirmar (gravação anterior sem resposta)';
              continue;
            }
            if (!pinJaGravado && ehConflitoIdNoAparelho(err)) {
              // Ruling 4: o ID existe no aparelho e não é nosso — nada foi gravado. A linha vira
              // 'conflito', o ID entra no inventário de alheios e o visitante fica só com o rosto.
              await this.credenciaisFacial.registrar({
                idCondominio: pessoa.id_condominio,
                idDevice: device.id,
                idPessoa: pessoa.id,
                idVisita: Number(visitaAtiva.id),
                idNoAparelho: pin!,
                status: 'conflito',
                erro: 'ID já existe no aparelho e não é da Prestare',
              });
              // O ID pode ser nosso (credencial gravada de outra pessoa com o mesmo PIN): então não é
              // alheio — o inventário só recebe o que não está provadamente em Facial_Credenciais.
              const doId = (await this.credenciaisFacial.estadoPorIdNoDevice(device.id)).get(pin!);
              const nossoDeOutro = !!doId && doId.nossa && (doId.status === 'gravada' || doId.status === 'erro');
              if (!nossoDeOutro) await this.registrarIdsAlheios(device, [pin!]);
              this.logger.warn(`PIN no facial da pessoa ${pessoa.id}: ID já existe no device ${device.id} e não é nosso — só o rosto vai a ele`);
              if (enviaRosto) {
                const r = await this.client.enrollPerson(cfg, {
                  externalId,
                  nome: pessoa.nome,
                  fotoBase64,
                  validFrom,
                  validTo: validToDispositivo,
                  userTimes,
                });
                faceId = faceId ?? r.faceId;
                enviouAlgum = true;
                enviouRosto = true;
              }
              continue;
            }
            const motivo = mascararCredencial(err?.message ?? err);
            if (!pinJaGravado) {
              await this.credenciaisFacial
                .registrar({
                  idCondominio: pessoa.id_condominio,
                  idDevice: device.id,
                  idPessoa: pessoa.id,
                  idVisita: Number(visitaAtiva.id),
                  idNoAparelho: pin!,
                  status: 'erro',
                  erro: motivo,
                })
                .catch(() => undefined);
            }
            if (!pinJaGravado && enviaRosto && !ehFalhaTransitoria(motivo)) {
              // C2: o aparelho RECUSOU a gravação com credencial (e o agente desfez o usuário
              // recém-criado, Ruling 8): o rosto não pode sumir por isso. Vai como pessoa_N só com o
              // rosto neste aparelho (como no conflito); a linha fica 'erro' e a pessoa pendente — o
              // próximo sync tenta a credencial de novo (tirando o pessoa_N antes, um contador só).
              // Falha transitória NÃO cai aqui: o usuário do PIN pode estar no aparelho.
              const r = await this.client.enrollPerson(cfg, {
                externalId,
                nome: pessoa.nome,
                fotoBase64,
                validFrom,
                validTo: validToDispositivo,
                userTimes,
              });
              faceId = faceId ?? r.faceId;
              enviouAlgum = true;
              enviouRosto = true;
              allOk = false;
              ultimoErro = motivo;
              this.logger.warn(
                `PIN no facial da pessoa ${pessoa.id}: credencial recusada no device ${device.id} (${motivo}) — só o rosto vai a ele por ora`,
              );
              continue;
            }
            throw err;
          }
          // Ruling 5: 'nao_gravado' = a credencial vale, mas o QR não está neste portão — fica marcado
          // (a instrução não cita o QR daqui) e a pessoa pendente, para o próximo sync retentar o cartão.
          const qrNaoGravado = !!resultado && resultado.cartao === 'nao_gravado';
          await this.credenciaisFacial.registrar({
            idCondominio: pessoa.id_condominio,
            idDevice: device.id,
            idPessoa: pessoa.id,
            idVisita: Number(visitaAtiva.id),
            idNoAparelho: pin!,
            status: 'gravada',
            erro: qrNaoGravado ? MARCA_QR_NAO_GRAVADO : null,
          });
          if (qrNaoGravado) {
            // Ruling 14: 3 'nao_gravado' seguidos no mesmo aparelho = ele não aceita o QR. Vira
            // "não lê" (o console mostra) e a pessoa deixa de ficar pendente por isso.
            const seguidos = (this.qrNaoGravadoSeguidos.get(device.id) ?? 0) + 1;
            this.qrNaoGravadoSeguidos.set(device.id, seguidos);
            if (seguidos < QR_NAO_GRAVADO_LIMITE || !(await this.marcarQrNaoLe(device))) {
              allOk = false;
              ultimoErro = 'QR do facial não gravado no aparelho';
            }
          } else if (resultado && resultado.cartao === 'gravado') {
            this.qrNaoGravadoSeguidos.delete(device.id);
          }
          enviouCredencial = true;
          if (enviaRosto) rostoNoUsuarioDoPin = true;
        } else if (faceId) {
          await this.client.updatePerson(cfg, faceId, {
            externalId,
            nome: pessoa.nome,
            fotoBase64,
            validFrom,
            validTo: validToDispositivo,
            userTimes,
          });
        } else {
          const r = await this.client.enrollPerson(cfg, {
            externalId,
            nome: pessoa.nome,
            fotoBase64,
            validFrom,
            validTo: validToDispositivo,
            userTimes,
          });
          faceId = r.faceId;
        }
        enviouAlgum = true;
        if (enviaRosto) enviouRosto = true;
      } catch (err: any) {
        allOk = false;
        ultimoErro = mascararCredencial(err?.message ?? String(err));
      }
    }
    if (!revogadoNoMeio && enviouAlgum && !(await aindaPode(enviouRosto, enviouCredencial))) {
      revogadoNoMeio = true;
    }
    // face_id = "há rosto desta pessoa no aparelho": o rosto que foi no usuário do PIN conta (a
    // remoção dos IDs de credencial vem de Facial_Credenciais; pessoa_N sai sem erro se não existir).
    if (!faceId && rostoNoUsuarioDoPin) faceId = externalId;
    if (revogadoNoMeio) {
      return this.refazerSyncAposRevogacao({
        tabela: 'pessoas',
        id: pessoa.id,
        faceIdLocal: faceId,
        externalId,
        enviouAlgum,
        remover: (f) => this.unsyncPessoa(pessoa.id, f, pessoa.id_condominio, opts),
        refazer: () => this.syncPessoaComLock(pessoa.id, opts),
      });
    }

    const status = this.classificarSync(allOk, ultimoErro);
    if (this.preservarStatusGlobal(opts, allOk, pessoa.face_sync_status)) {
      return { ok: allOk, face_id: faceId, status, error: ultimoErro };
    }
    await this.prisma.pessoas.update({
      where: { id: pessoa.id },
      data: {
        face_id: faceId,
        face_sync_status: status,
        face_sync_error: allOk ? null : (ultimoErro ? String(ultimoErro).slice(0, 500) : null),
        face_enrolled_at: allOk ? new Date() : pessoa.face_enrolled_at,
      },
    });

    return { ok: allOk, face_id: faceId, status, error: ultimoErro };
  }

  /**
   * Sincroniza um prestador de serviço (tabela Prestadores_servico — a tela
   * "Cadastro de Funcionários" da Gestão de Acesso) com os terminais faciais.
   *
   * Categoria de whitelist = 'funcionario'. Sem janela de validade (acesso
   * permanente), mas respeita a restrição de dia da semana (dias_semana):
   * fora do dia autorizado o rosto é REMOVIDO do aparelho (nega fisicamente) e
   * o tickDiasSemanaSync reenrola na virada do dia. dias_semana VAZIO = nenhum
   * dia permitido (mesma semântica da tela: "Nenhum dia permitido").
   */
  async syncPrestadorServico(idPrestador: number, opts: { deviceIds?: number[]; cargaRestrita?: boolean } = {}) {
    if (FACIAL_DISABLED)
      return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };
    try {
      const r = await this.comLockDaPessoa('prestador_servico', idPrestador, () =>
        this.syncPrestadorServicoComLock(idPrestador, opts),
      );
      return r.obtido ? r.valor : await this.syncAdiadoPeloLock('prestadores_servico', idPrestador, opts);
    } finally {
      this.emitirPessoa({ tipo: 'prestador', id: Number(idPrestador) });
    }
  }

  /**
   * Restrição de dia da semana do prestador de serviço (horário de Brasília p/ bater com o
   * aparelho). Vazio = NENHUM dia permitido (semântica da tela de cadastro).
   */
  prestadorNoDiaAutorizado(prest: {
    dias_semana: string | null;
    bloqueado?: number | null;
    data_hora_termino?: Date | string | null;
  }): boolean {
    // Segurança 11/12 (E3): bloqueado ou com término vencido nunca vai ao facial (e sai se estiver).
    if (Number(prest.bloqueado ?? 0) === 1) return false;
    if (prest.data_hora_termino && new Date(prest.data_hora_termino).getTime() <= Date.now()) return false;
    const mapDiasSemana = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const agoraBRT = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }),
    );
    const diaSemanaAtual = mapDiasSemana[agoraBRT.getDay()];
    const diasPermitidos: string[] = (prest.dias_semana ?? '')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    return diasPermitidos.length > 0 && diasPermitidos.includes(diaSemanaAtual);
  }

  /** Releitura do prestador de serviço antes de enfileirar update/enroll (Q1). */
  private async prestadorAindaPodeTerRosto(idPrestador: number): Promise<boolean> {
    const p = await this.prisma.prestadores_servico.findUnique({ where: { id: idPrestador } });
    if (!p || !p.foto_pessoa || !this.prestadorNoDiaAutorizado(p)) return false;
    return this.declaracaoDoPrestador(p);
  }

  /** Declaração de biometria do prestador de serviço (sem o dia autorizado). */
  private declaracaoDoPrestador(p: { id: number; id_condominio: number }): Promise<boolean> {
    return this.consentimentosTerceiros.autorizouBiometria({
      idCondominio: p.id_condominio,
      tipoPessoa: 'prestador',
      idPessoa: p.id,
      doc: null,
    });
  }

  private async syncPrestadorServicoComLock(
    idPrestador: number,
    opts: { deviceIds?: number[]; cargaRestrita?: boolean },
  ): Promise<ResultadoSyncPessoa> {
    const prest = await this.prisma.prestadores_servico.findUnique({
      where: { id: idPrestador },
    });
    if (!prest)
      throw new NotFoundException(`Prestador ${idPrestador} não encontrado`);

    // Sem foto: remove rosto órfão do aparelho e zera o face_id.
    if (!prest.foto_pessoa) {
      if (prest.face_id && prest.id_condominio) {
        const removedOk = await this.unsyncPrestadorServico(
          idPrestador,
          prest.face_id,
          prest.id_condominio,
        );
        if (!removedOk) {
          await this.markPrestadorSyncStatus(idPrestador, 'pending');
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.prestadores_servico.update({
          where: { id: idPrestador },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        return { ok: true, removed: true };
      }
      return { skipped: true, reason: 'no_photo' };
    }

    // Mesma trava do visitante: o prestador não tem conta, então a autorização
    // e a maioridade são declaradas por quem cadastrou. `Prestadores_servico`
    // não guarda documento, então a declaração é localizada pelo par
    // (tipo, id) — ver `ConsentimentosTerceirosService`.
    if (
      !(await this.consentimentosTerceiros.autorizouBiometria({
        idCondominio: prest.id_condominio,
        tipoPessoa: 'prestador',
        idPessoa: prest.id,
        doc: null,
      }))
    ) {
      this.logger.log(
        `Prestador ${idPrestador} sem declaração de consentimento biométrico: enrolamento facial não realizado.`,
      );
      // C11 (12/12): a revogação (última declaração com aceito=0) só devolvia `skipped` e o rosto ficava
      // no terminal abrindo o portão — o tickFantasmas chamava este sync toda hora sem efeito. Mesmo
      // ramo do syncPessoaComLock: tira de todos os aparelhos; aparelho fora do ar → 'pending' e o
      // back-fill/tick re-tenta. Vem antes do E3 (bloqueio/término), então cobre os dois.
      if (prest.face_id && prest.id_condominio) {
        const removedOk = await this.unsyncPrestadorServico(idPrestador, prest.face_id, prest.id_condominio);
        if (!removedOk) {
          await this.markPrestadorSyncStatus(idPrestador, 'pending');
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.prestadores_servico.update({
          where: { id: idPrestador },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        await this.registrarRostoSemDeclaracao('prestador', idPrestador, prest.id_condominio, prest.nome);
        return { ok: true, removed: true, reason: 'sem_consentimento_biometria' };
      }
      return { skipped: true, reason: 'sem_consentimento_biometria' };
    }

    // Restrição de dia da semana — ver prestadorNoDiaAutorizado.
    const diaAutorizado = this.prestadorNoDiaAutorizado(prest);

    // Só terminais faciais recebem cadastro de pessoa (foto + face_id).
    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: prest.id_condominio,
        ativo: 1,
        tipo: 'facial',
        ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
      },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    const externalId = `prestador_servico_${prest.id}`;

    // Fora do dia autorizado: remove de todos os terminais (nega fisicamente).
    if (!diaAutorizado) {
      if (prest.face_id) {
        const removedOk = await this.unsyncPrestadorServico(
          idPrestador,
          prest.face_id,
          prest.id_condominio,
          opts,
        );
        if (!removedOk) {
          // Mantém face_id + 'pending' p/ o back-fill re-tentar a remoção.
          // Nota: com o validTo diário gravado no aparelho, ele já nega
          // localmente após a virada do dia mesmo sem esta remoção.
          await this.markPrestadorSyncStatus(idPrestador, 'pending');
          return { ok: false, removed: false, reason: 'remocao_pendente' };
        }
        await this.prisma.prestadores_servico.update({
          where: { id: idPrestador },
          data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
        });
        return { ok: true, removed: true, reason: 'dia_nao_autorizado' };
      }
      return { skipped: true, reason: 'dia_nao_autorizado' };
    }

    const fotoBase64 = await this.fetchPhotoAsBase64(prest.foto_pessoa);
    if (!fotoBase64) {
      await this.markPrestadorSyncStatus(idPrestador, 'error', 'Erro ao baixar foto do servidor de armazenamento.');
      return { ok: false, reason: 'photo_unreachable' };
    }

    const categoria: CategoriaPessoa = 'funcionario';
    let faceId: string | null = prest.face_id ?? null;
    let allOk = true;
    let ultimoErro: string | null = null;
    const devicesSincronizados: number[] = [];
    // Releitura antes de cada update/enroll (Q1) — ver syncMorador.
    let revogadoNoMeio = false;
    for (const device of devices) {
      try {
        const permitidas = await this.categoriasPermitidasNoDispositivo(device);
        if (!this.categoriaAutorizada(permitidas, categoria)) {
          await this.client.removePerson(
            this.toConfig(device),
            faceId ?? externalId,
            externalId,
          );
          continue;
        }
        // Prestador SEMPRE tem restrição de dias (vazio = nenhum dia). O teto
        // de validade no fim do dia faz o aparelho negar sozinho após a
        // meia-noite, mesmo offline; o tick da virada re-estende nos dias
        // autorizados.
        // E3: término no meio do dia corta a validade no aparelho (nega sozinho, mesmo offline).
        const fimDoDia = this.fimDoDiaBRT();
        const fimDoPrazo = prest.data_hora_termino ? this.formatDahuaTime(new Date(prest.data_hora_termino)) : null;
        const validTo = fimDoPrazo && fimDoPrazo < fimDoDia ? fimDoPrazo : fimDoDia;
        if (!(await this.prestadorAindaPodeTerRosto(idPrestador))) {
          revogadoNoMeio = true;
          break;
        }
        if (faceId) {
          await this.client.updatePerson(this.toConfig(device), faceId, {
            externalId,
            nome: prest.nome,
            fotoBase64,
            validTo,
          });
        } else {
          const r = await this.client.enrollPerson(this.toConfig(device), {
            externalId,
            nome: prest.nome,
            fotoBase64,
            validTo,
          });
          faceId = r.faceId;
        }
        devicesSincronizados.push(device.id);
      } catch (err: any) {
        allOk = false;
        ultimoErro = err?.message ?? String(err);
        this.logger.warn(
          `Sync prestador ${idPrestador} device ${device.id} falhou: ${ultimoErro}`,
        );
      }
    }
    if (!revogadoNoMeio && devicesSincronizados.length > 0 && !(await this.prestadorAindaPodeTerRosto(idPrestador))) {
      revogadoNoMeio = true;
    }
    if (revogadoNoMeio) {
      return this.refazerSyncAposRevogacao({
        tabela: 'prestadores_servico',
        id: idPrestador,
        faceIdLocal: faceId,
        externalId,
        enviouAlgum: devicesSincronizados.length > 0,
        remover: (f) => this.unsyncPrestadorServico(idPrestador, f, prest.id_condominio),
        refazer: () => this.syncPrestadorServicoComLock(idPrestador, opts),
      });
    }


    if (devicesSincronizados.length > 0) {
      const agora = new Date();
      this.prisma.facial_Devices
        .updateMany({
          where: { id: { in: devicesSincronizados } },
          data: { ultima_sincr: agora },
        })
        .catch((err) =>
          this.logger.warn(
            `Falha ao atualizar ultima_sincr (prestador ${idPrestador}): ${err?.message ?? err}`,
          ),
        );
    }

    const status = this.classificarSync(allOk, ultimoErro);
    if (this.preservarStatusGlobal(opts, allOk, prest.face_sync_status)) {
      return { ok: allOk, face_id: faceId, status, error: ultimoErro };
    }
    await this.prisma.prestadores_servico.update({
      where: { id: idPrestador },
      data: {
        face_id: faceId,
        face_sync_status: status,
        face_sync_error: allOk ? null : (ultimoErro ? String(ultimoErro).slice(0, 500) : null),
        face_enrolled_at: allOk ? new Date() : prest.face_enrolled_at,
      },
    });

    return { ok: allOk, face_id: faceId, status, error: ultimoErro };
  }

  /** Mesmo contrato do unsyncVisitante: `true` = removido de todos os terminais. */
  async unsyncPrestadorServico(
    idPrestador: number,
    faceId: string | null,
    idCondominio: number | null,
    opts: { deviceIds?: number[]; aposExclusao?: boolean } = {},
  ): Promise<boolean> {
    // N4 (11/12): sem face_id (o cadastro estourou o prazo da nuvem e terminou no agente depois), remove
    // pela matrícula em vez de devolver sucesso sem tocar o aparelho.
    const alvo = faceId || (idPrestador > 0 ? `prestador_servico_${idPrestador}` : null);
    if (FACIAL_DISABLED) return true;
    const avisar = !!this.prisma.isConnected && !opts.deviceIds?.length;
    try {
      if (!alvo || !idCondominio) return true;
      return await this.unsyncPrestadorNosTerminais(idPrestador, alvo, idCondominio, opts);
    } finally {
      if (avisar) this.emitirPessoa({ tipo: 'prestador', id: Number(idPrestador), excluido: !!opts.aposExclusao });
    }
  }

  private unsyncPrestadorNosTerminais(
    idPrestador: number,
    alvo: string,
    idCondominio: number,
    opts: { deviceIds?: number[]; aposExclusao?: boolean },
  ): Promise<boolean> {
    return this.removerComLockDaPessoa('prestador_servico', idPrestador, async () => {
      const devices = await this.prisma.facial_Devices.findMany({
        where: {
          id_condominio: idCondominio,
          ...DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO,
          tipo: 'facial',
          ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
        },
      });
      let allOk = true;
      for (const device of devices) {
        try {
          await this.client.removePerson(this.toConfig(device), alvo, `prestador_servico_${idPrestador}`);
        } catch (err: any) {
          allOk = false;
          this.logger.warn(
            `Remoção prestador ${idPrestador} device ${device.id}: ${err?.message ?? err}`,
          );
        }
      }
      return allOk;
    }, !!opts.aposExclusao);
  }

  // ---------- Sincronização em massa (back-fill) ----------

  /**
   * Reserva a marca de bulk sync do condomínio (J1). null = outro bulk já roda (aqui ou na outra
   * instância). A marca nasce com TTL curto e é renovada por heartbeat enquanto o bulk roda: se o
   * processo morrer no meio (deploy), ela vence em BULK_SYNC_TTL_MS em vez de travar o condomínio.
   *
   * Devolve `liberar`, que o `finally` do bulk chama: para o heartbeat, espera a renovação em voo
   * (senão ela recriaria a marca depois da remoção) e só remove a marca se ainda for deste dono.
   * O valor é um token do dono: se a nossa marca venceu (event loop parado, banco fora) e outro bulk
   * pegou o condomínio, o heartbeat não sobrescreve a dele e o `liberar` não a apaga.
   */
  private async reservarBulk(idCondominio: number): Promise<(() => Promise<void>) | null> {
    const chave = `facial:bulk:${idCondominio}`;
    const dono = crypto.randomBytes(12).toString('hex');
    if (!(await this.estado.criarSeAusente(chave, dono, BULK_SYNC_TTL_MS))) return null;

    let ativo = true;
    let renovacao: Promise<void> = Promise.resolve();
    const timer = setInterval(() => {
      renovacao = renovacao
        .then(async () => {
          if (!ativo) return;
          const atual = await this.estado.obter<string>(chave);
          if (!ativo || (atual && atual.valor !== dono)) return;
          await this.estado.definir(chave, dono, BULK_SYNC_TTL_MS);
        })
        .catch((e: any) => this.logger.warn(`Renovação da marca de bulk do condomínio ${idCondominio} falhou: ${e?.message ?? e}`));
    }, BULK_SYNC_HEARTBEAT_MS);
    timer.unref?.();

    return async () => {
      ativo = false;
      clearInterval(timer);
      await renovacao;
      try {
        const atual = await this.estado.obter<string>(chave);
        if (!atual || atual.valor === dono) await this.estado.remover(chave);
      } catch {
        // Sem remover, a marca vence sozinha em BULK_SYNC_TTL_MS.
      }
    };
  }

  /**
   * Envia para os terminais faciais os rostos de TODAS as pessoas já
   * cadastradas (moradores + visitantes ativos com foto) do condomínio.
   *
   * É o "back-fill" que resolve o cenário real de implantação: os moradores
   * são cadastrados ANTES do facial existir (ou enquanto o agente está offline)
   * — então as fotos existentes não subiram. Esta função empurra todas elas.
   *
   * Processa em SEGUNDO PLANO e sequencialmente (não satura o agente nem
   * bloqueia a resposta HTTP). O progresso aparece em face_sync_status, que o
   * portal exibe via getSyncStatus.
   *
   * @param opts.onlyPending true = só quem ainda não está 'synced' (usado no
   *        auto-sync quando o agente conecta). false = re-sincroniza todos
   *        (botão manual "Sincronizar rostos").
   */
  async syncAllForCondominio(
    idCondominio: number,
    opts: {
      onlyPending?: boolean;
      /** Filtra QUEM sincronizar. Vazio/ausente = todas as categorias. */
      categorias?: CategoriaPessoa[];
      /** Limita a QUAIS terminais faciais mandar. Vazio/ausente = todos. */
      deviceIds?: number[];
    } = {},
  ) {
    if (FACIAL_DISABLED)
      return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };

    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio, ativo: 1, tipo: 'facial' },
      select: { id: true },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    if (await this.estado.obter(`facial:bulk:${idCondominio}`)) {
      return { alreadyRunning: true };
    }

    // Filtro "pendente": ainda não sincronizado com sucesso.
    // Filtro "pendente" para moradores (sem campo dias_semana).
    const pendenteWhereMorador = opts.onlyPending
      ? {
          OR: [
            { face_sync_status: { not: 'synced' } },
            { face_sync_status: null },
            { face_id: null },
          ],
        }
      : {};
    // Filtro "pendente" para visitantes/prestadores: inclui também quem tem
    // dias_semana configurado — a autorização muda a cada virada de dia.
    const pendenteWhereVisitante = opts.onlyPending
      ? {
          OR: [
            { face_sync_status: { not: 'synced' } },
            { face_sync_status: null },
            { face_id: null },
            { dias_semana: { not: null } },
          ],
        }
      : {};

    // Filtro por categoria. moradores table = morador|funcionario;
    // visitantes table = visitante|prestador; prestadores_servico = funcionario.
    const cats = opts.categorias?.length ? new Set(opts.categorias) : null;
    const queryMorador =
      !cats || cats.has('morador') || cats.has('funcionario');
    const queryVisitante =
      !cats || cats.has('visitante') || cats.has('prestador');
    // Prestadores de serviço (Gestão de Acesso) entram como 'funcionario'.
    const queryPrestador = !cats || cats.has('funcionario');
    const moradorTipoWhere =
      !cats || (cats.has('morador') && cats.has('funcionario'))
        ? {}
        : cats.has('funcionario')
          ? { tipo: 'funcionario' }
          : { OR: [{ tipo: { not: 'funcionario' } }, { tipo: null }] };
    // is_prestador é Int não-nulável (0/1) — NÃO filtrar por null (quebra o
    // Prisma). visitante = is_prestador != 1; prestador = is_prestador == 1.
    const visitanteTipoWhere =
      !cats || (cats.has('visitante') && cats.has('prestador'))
        ? {}
        : cats.has('prestador')
          ? { is_prestador: 1 }
          : { is_prestador: { not: 1 } };

    // Relevante para sync = tem foto (cadastrar) OU tem face_id (pode precisar
    // RECONCILIAR/remover do aparelho — ex.: foto removida deixou rosto órfão).
    // AND evita colisão de chave 'OR' com o filtro de pendentes/categoria.
    const temFotoOuFace = {
      OR: [{ foto_pessoa: { not: null } }, { face_id: { not: null } }],
    };
    // Mesmo filtro de "pendente" dos visitantes, adaptado: dias_semana vive
    // em Visitas (não em Pessoas — uma Pessoa tem N Visitas), daí o relation
    // filter. Sem esta consulta, uma Pessoa que ficou 'pending' (remoção que
    // não chegou no aparelho, ver unsyncPessoa) nunca era retentada por
    // nenhum tick — só moradores/visitantes/prestadores eram varridos aqui.
    const comCredencialPessoas =
      queryVisitante && pessoasMigrationEnabled(this.prisma) ? await this.pessoasComCredencialNoFacial(idCondominio) : [];
    const pendenteWherePessoa = opts.onlyPending
      ? {
          OR: [
            { face_sync_status: { not: 'synced' } },
            { face_sync_status: null },
            // Rosto nunca enviado. Só com foto: quem só tem PIN fica com face_id nulo depois de
            // sincronizado e não pode voltar a cada varredura.
            { face_id: null, foto_pessoa: { not: null } },
            { visitas: { some: { dias_semana: { not: null } } } },
            // N1 (11/12): quem ficou `synced` com rosto mas já não pode entrar (bloqueado ou sem visita
            // ativa) — o processo caiu entre a revogação e o sync. O retry refaz a remoção.
            ...pessoaRevogadaComRosto(new Date(), comCredencialPessoas),
          ],
        }
      : {};
    const pessoaTipoWhere =
      !cats || (cats.has('visitante') && cats.has('prestador'))
        ? {}
        : cats.has('prestador')
          ? { tipo_pessoa: 'prestador' }
          : { tipo_pessoa: { not: 'prestador' } };
    const [moradores, visitantes, prestadores, pessoas] = await Promise.all([
      queryMorador
        ? this.prisma.moradores.findMany({
            where: {
              id_condominio: idCondominio,
              AND: [temFotoOuFace, pendenteWhereMorador, moradorTipoWhere],
            },
            select: { id: true },
          })
        : Promise.resolve([] as { id: number }[]),
      queryVisitante
        ? this.prisma.visitantes.findMany({
            where: {
              id_condominio: idCondominio,
              // Inclui quem ainda não saiu OU quem tem face_id no aparelho
              // (pode precisar ser removido mesmo após a saída).
              OR: [{ data_saida: null }, { face_id: { not: null } }],
              AND: [temFotoOuFace, pendenteWhereVisitante, visitanteTipoWhere],
            },
            select: { id: true },
          })
        : Promise.resolve([] as { id: number }[]),
      queryPrestador
        ? this.prisma.prestadores_servico.findMany({
            where: {
              id_condominio: idCondominio,
              // Mesmo filtro pendente dos visitantes (inclui dias_semana, que
              // muda a autorização a cada virada de dia).
              AND: [temFotoOuFace, pendenteWhereVisitante],
            },
            select: { id: true },
          })
        : Promise.resolve([] as { id: number }[]),
      queryVisitante && pessoasMigrationEnabled(this.prisma)
        ? this.prisma.pessoas.findMany({
            where: {
              id_condominio: idCondominio,
              AND: [await this.filtroPessoaNoFacial(idCondominio, comCredencialPessoas), pendenteWherePessoa, pessoaTipoWhere],
            },
            select: { id: true },
          })
        : Promise.resolve([] as { id: number }[]),
    ]);

    const total = moradores.length + visitantes.length + prestadores.length + pessoas.length;
    // Carga restrita a terminais (terminal novo/reativado/reendereçado).
    const cargaRestrita = !!opts.deviceIds?.length;
    if (total === 0) {
      // Ninguém para carregar: o terminal não tem carga a esperar.
      if (cargaRestrita) await this.concluirCargaDosTerminais(opts.deviceIds as number[], false);
      return { total: 0, started: false };
    }

    const liberarBulk = await this.reservarBulk(idCondominio);
    if (!liberarBulk) return { alreadyRunning: true };
    // Não await: roda em background. O event loop continua após o return.
    void (async () => {
      let ok = 0;
      // Important 4 (Lote B): com a flag ligada, `syncVisitante` resolve o
      // `Visitantes.id` contra `Visitas` (que não é migrado por este tick —
      // fora de escopo aqui) e devolve `{ skipped: true }` em vez de
      // sincronizar. Antes isso era contado como `ok++` igual um sucesso
      // real — o log dizia "N ok" quando na prática N não foram tocados.
      // `skipped` agora conta à parte, e o log/retorno distingue os dois.
      let skipped = 0;
      let falhou = 0;
      // Falha TRANSITÓRIA (agente/terminal fora): a carga do terminal não
      // terminou. Foto recusada ('error') é problema da pessoa, não do terminal.
      let transitorias = 0;
      const contar = (r: any) => {
        if (r?.skipped) skipped++;
        else ok++;
        if (r?.ok === false && r?.status === 'pending') transitorias++;
      };
      try {
        const deviceIds = opts.deviceIds;
        // Na carga restrita, falha não rebaixa quem já está 'synced' (6c).
        const optsPessoa = cargaRestrita ? { deviceIds, cargaRestrita: true } : { deviceIds };
        // Mesmo teto global dos ticks: as cargas de vários condomínios em paralelo não ocupam as vagas
        // de lock de pessoa reservadas ao sync interativo.
        const limite = this.limiteGlobalDoTick();
        for (const m of moradores) {
          try {
            contar(await limite(() => this.syncMorador(m.id, optsPessoa)));
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk sync morador ${m.id}: ${e?.message ?? e}`);
          }
        }
        for (const v of visitantes) {
          try {
            contar(await limite(() => this.syncVisitante(v.id, optsPessoa)));
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk sync visitante ${v.id}: ${e?.message ?? e}`);
          }
        }
        for (const p of prestadores) {
          try {
            contar(await limite(() => this.syncPrestadorServico(p.id, optsPessoa)));
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk sync prestador ${p.id}: ${e?.message ?? e}`);
          }
        }
        for (const pes of pessoas) {
          try {
            contar(await limite(() => this.syncPessoa(pes.id, optsPessoa)));
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk sync pessoa ${pes.id}: ${e?.message ?? e}`);
          }
        }
        this.logger.log(
          `Bulk sync condomínio ${idCondominio}: ${ok} sincronizado(s), ${skipped} ignorado(s) (skip), ${falhou} falha(s) de ${total}`,
        );
        if (cargaRestrita) {
          await this.concluirCargaDosTerminais(
            deviceIds as number[],
            transitorias > 0 || falhou > 0,
          );
        }
      } finally {
        await liberarBulk();
      }
    })();

    return { total, started: true };
  }

  /**
   * Fecha uma carga restrita a terminais. Com falha transitória o terminal
   * VOLTA a "carga pendente" (`ultima_sincr = null`) — a reconexão do agente ou
   * o `tickSyncRetry` refazem a carga só dele. Sem falha, sai de pendente (só
   * quem ainda está nulo: o sync por pessoa já grava a data a cada sucesso).
   * Nunca derruba a sincronização: erro vai para o log.
   */
  private async concluirCargaDosTerminais(deviceIds: number[], incompleta: boolean) {
    try {
      if (incompleta) {
        await this.prisma.facial_Devices.updateMany({
          where: { id: { in: deviceIds } },
          data: { ultima_sincr: null },
        });
        this.logger.warn(
          `Carga de rostos do(s) terminal(is) ${deviceIds.join(', ')} ficou INCOMPLETA (falha transitória): segue pendente e será refeita.`,
        );
      } else {
        await this.prisma.facial_Devices.updateMany({
          where: { id: { in: deviceIds }, ultima_sincr: null },
          data: { ultima_sincr: new Date() },
        });
      }
    } catch (e: any) {
      this.logger.warn(
        `Falha ao gravar o estado da carga do(s) terminal(is) ${deviceIds.join(', ')}: ${e?.message ?? e}`,
      );
    }
  }

  async unsyncAllForCondominio(
    idCondominio: number,
    opts: {
      categorias?: CategoriaPessoa[];
      deviceIds?: number[];
      keepFaceId?: boolean;
    } = {},
  ) {
    if (FACIAL_DISABLED)
      return { skipped: true, reason: 'integration_disabled' };
    if (!this.prisma.isConnected) return { skipped: true, reason: 'no_db' };

    const devices = await this.prisma.facial_Devices.findMany({
      where: {
        id_condominio: idCondominio,
        // Remoção: alcança também os aparelhos desligados de condomínio DESATIVADO (o CRM tira
        // todos os rostos ao desativar). Os unsyncX abaixo usam o mesmo filtro.
        ...DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO,
        tipo: 'facial',
        ...(opts.deviceIds?.length ? { id: { in: opts.deviceIds } } : {}),
      },
      select: { id: true },
    });
    if (devices.length === 0) {
      return { skipped: true, reason: 'no_facial_devices' };
    }

    if (await this.estado.obter(`facial:bulk:${idCondominio}`)) {
      return { alreadyRunning: true };
    }

    const cats = opts.categorias?.length ? new Set(opts.categorias) : null;
    const queryMorador =
      !cats || cats.has('morador') || cats.has('funcionario');
    const queryVisitante =
      !cats || cats.has('visitante') || cats.has('prestador');
    const queryPrestador = !cats || cats.has('funcionario');

    const moradorTipoWhere =
      !cats || (cats.has('morador') && cats.has('funcionario'))
        ? {}
        : cats.has('funcionario')
          ? { tipo: 'funcionario' }
          : { OR: [{ tipo: { not: 'funcionario' } }, { tipo: null }] };
    const visitanteTipoWhere =
      !cats || (cats.has('visitante') && cats.has('prestador'))
        ? {}
        : cats.has('prestador')
          ? { is_prestador: 1 }
          : { is_prestador: { not: 1 } };
    // Mesma regra de syncAllForCondominio: com a flag ligada, visitantes e
    // prestadores vivem em `Pessoas` (face_id `pessoa_<id>`); sem varrer essa
    // fonte, o rosto continua no aparelho abrindo a porta depois da limpeza.
    const pessoaTipoWhere =
      !cats || (cats.has('visitante') && cats.has('prestador'))
        ? {}
        : cats.has('prestador')
          ? { tipo_pessoa: 'prestador' }
          : { tipo_pessoa: { not: 'prestador' } };

    // PIN/QR no facial: quem está no aparelho só pela credencial (sem rosto, face_id nulo) também
    // sai — o unsyncPessoa remove pelos IDs de Facial_Credenciais.
    let pessoasComCredencial: number[] = [];
    if (queryVisitante && pessoasMigrationEnabled(this.prisma)) {
      try {
        pessoasComCredencial = await this.credenciaisFacial.pessoasComCredencial(idCondominio, opts.deviceIds);
      } catch (err: any) {
        this.logger.warn(`Bulk unsync ${idCondominio}: credenciais do facial não lidas: ${err?.message ?? err}`);
      }
    }

    const [moradores, visitantes, prestadores, pessoas] = await Promise.all([
      queryMorador
        ? this.prisma.moradores.findMany({
            where: {
              id_condominio: idCondominio,
              face_id: { not: null },
              AND: [moradorTipoWhere],
            },
            select: { id: true, face_id: true },
          })
        : Promise.resolve([] as { id: number; face_id: string | null }[]),
      queryVisitante
        ? this.prisma.visitantes.findMany({
            where: {
              id_condominio: idCondominio,
              face_id: { not: null },
              AND: [visitanteTipoWhere],
            },
            select: { id: true, face_id: true },
          })
        : Promise.resolve([] as { id: number; face_id: string | null }[]),
      queryPrestador
        ? this.prisma.prestadores_servico.findMany({
            where: { id_condominio: idCondominio, face_id: { not: null } },
            select: { id: true, face_id: true },
          })
        : Promise.resolve([] as { id: number; face_id: string | null }[]),
      queryVisitante && pessoasMigrationEnabled(this.prisma)
        ? this.prisma.pessoas.findMany({
            where: {
              id_condominio: idCondominio,
              ...(pessoasComCredencial.length
                ? { OR: [{ face_id: { not: null } }, { id: { in: pessoasComCredencial } }] }
                : { face_id: { not: null } }),
              AND: [pessoaTipoWhere],
            },
            select: { id: true, face_id: true },
          })
        : Promise.resolve([] as { id: number; face_id: string | null }[]),
    ]);

    const total =
      moradores.length + visitantes.length + prestadores.length + pessoas.length;
    if (total === 0) return { total: 0, started: false };

    const liberarBulk = await this.reservarBulk(idCondominio);
    if (!liberarBulk) return { alreadyRunning: true };
    void (async () => {
      let ok = 0;
      let falhou = 0;
      try {
        const deviceIds = opts.deviceIds;
        for (const m of moradores) {
          try {
            await this.unsyncMorador(m.id, m.face_id, idCondominio, { deviceIds });
            if (opts.keepFaceId) {
              await this.prisma.moradores.update({
                where: { id: m.id },
                data: { face_sync_status: 'pending' },
              });
            } else {
              await this.prisma.moradores.update({
                where: { id: m.id },
                data: { face_id: null, face_sync_status: null, face_enrolled_at: null },
              });
            }
            ok++;
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk unsync morador ${m.id}: ${e?.message ?? e}`);
          }
        }
        for (const v of visitantes) {
          try {
            await this.unsyncVisitante(v.id, v.face_id, idCondominio, { deviceIds });
            if (opts.keepFaceId) {
              await this.prisma.visitantes.update({
                where: { id: v.id },
                data: { face_sync_status: 'pending' },
              });
            } else {
              await this.prisma.visitantes.update({
                where: { id: v.id },
                data: { face_id: null, face_sync_status: null, face_enrolled_at: null },
              });
            }
            ok++;
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk unsync visitante ${v.id}: ${e?.message ?? e}`);
          }
        }
        for (const p of prestadores) {
          try {
            await this.unsyncPrestadorServico(p.id, p.face_id, idCondominio, { deviceIds });
            if (opts.keepFaceId) {
              await this.prisma.prestadores_servico.update({
                where: { id: p.id },
                data: { face_sync_status: 'pending' },
              });
            } else {
              await this.prisma.prestadores_servico.update({
                where: { id: p.id },
                data: { face_id: null, face_sync_status: null, face_enrolled_at: null },
              });
            }
            ok++;
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk unsync prestador ${p.id}: ${e?.message ?? e}`);
          }
        }
        for (const pes of pessoas) {
          try {
            const removedOk = await this.unsyncPessoa(pes.id, pes.face_id, idCondominio, {
              deviceIds,
            });
            if (!removedOk) {
              // Mesma regra de syncPessoa: a remoção não chegou a todos os
              // terminais — zerar o face_id aqui faria a nuvem achar que já
              // revogou enquanto o rosto segue ativo no aparelho. Mantém o
              // face_id + 'pending' pro reconnect/varredura tentar de novo.
              await this.prisma.pessoas.update({
                where: { id: pes.id },
                data: { face_sync_status: 'pending' },
              });
              falhou++;
              continue;
            }
            if (opts.keepFaceId) {
              await this.prisma.pessoas.update({
                where: { id: pes.id },
                data: { face_sync_status: 'pending' },
              });
            } else {
              await this.prisma.pessoas.update({
                where: { id: pes.id },
                data: {
                  face_id: null,
                  face_sync_status: null,
                  face_sync_error: null,
                  face_enrolled_at: null,
                },
              });
            }
            ok++;
          } catch (e: any) {
            falhou++;
            this.logger.warn(`Bulk unsync pessoa ${pes.id}: ${e?.message ?? e}`);
          }
        }
        this.logger.log(
          `Bulk unsync condomínio ${idCondominio}: ${ok} ok, ${falhou} falha(s) de ${total}`,
        );
      } finally {
        await liberarBulk();
      }
    })();

    return { total, started: true };
  }

  /**
   * Executor com a concorrência limitada do condomínio para os ticks (ver
   * SYNCS_DE_TICK_POR_CONDOMINIO). O mesmo condomínio divide o limite entre
   * todos os ticks — eles vão para os mesmos aparelhos.
   */
  private limiteDoTick(idCondominio: number | null | undefined) {
    const doCondominio = limitarConcorrencia(`facial:tick:cond:${idCondominio ?? 0}`, SYNCS_DE_TICK_POR_CONDOMINIO, {
      filaMaxima: 100_000,
      esperaMaximaMs: ESPERA_MAXIMA_SYNC_DE_TICK_MS,
    });
    // Primeiro a vez no condomínio, depois a vaga global: quem espera a do condomínio não ocupa a global.
    return <T>(fn: () => Promise<T>) => doCondominio(() => this.limiteGlobalDoTick()(fn));
  }

  /**
   * Executor com o teto GLOBAL dos ticks e das cargas em massa (ver SYNCS_DE_TICK_GLOBAL): deixa
   * vagas do teto de locks de pessoa para o sync interativo.
   */
  private limiteGlobalDoTick() {
    return limitarConcorrencia('facial:tick:global', SYNCS_DE_TICK_GLOBAL, {
      filaMaxima: 100_000,
      esperaMaximaMs: ESPERA_MAXIMA_SYNC_DE_TICK_MS,
    });
  }

  /**
   * Parte "Pessoas" dos ticks de autorização (só com a flag ligada): dispara
   * `syncPessoa` — que recalcula pela janela/dia das visitas e envia ou
   * remove o rosto — e loga ok/skip/falha no mesmo formato dos blocos de
   * visitantes. `{ ok: false }` (ex.: remoção pendente no aparelho) conta
   * como falha: o rosto que devia sair continua lá. Concorrência limitada por
   * condomínio; resolve quando todos terminaram (o tick segura o lock até lá).
   */
  private async sincronizarPessoasDoTick(
    tick: string,
    pessoas: { id: number; id_condominio?: number | null }[],
    rotuloOk: string,
  ) {
    const porId = new Map<number, number | null | undefined>();
    for (const p of pessoas) if (!porId.has(p.id)) porId.set(p.id, p.id_condominio);
    if (porId.size === 0) return;
    let ok = 0;
    let skipped = 0;
    let falhou = 0;
    const syncs = [...porId].map(([id, idCondominio]) =>
      this.limiteDoTick(idCondominio)(() => this.syncPessoa(id))
        .then((r: any) => {
          // 'inactive' = nada foi enviado ao aparelho: não é sincronizado.
          if (r?.skipped || r?.syncState === 'inactive') skipped++;
          else if (r?.ok === false) falhou++;
          else ok++;
        })
        .catch((e: any) => {
          falhou++;
          this.logger.warn(`${tick} pessoa ${id}: ${e?.message ?? e}`);
        }),
    );
    await Promise.allSettled(syncs);
    this.logger.log(
      `${tick} pessoas: ${ok} ${rotuloOk}, ${skipped} ignorado(s) (skip), ${falhou} falha(s) de ${porId.size}`,
    );
  }

  /**
   * Disparo horário: ao virar o dia (0h BRT), re-sincroniza todos que têm
   * restrição de dias da semana — adiciona/remove rostos conforme o dia atual.
   *
   * Devolve `false` quando não fez o trabalho (banco fora, consulta de uma
   * das fontes falhou, fora da hora 0): o wrapper `noCluster` repassa e o
   * `executarComLock` NÃO grava o ciclo do dia, então outro tick da hora 0
   * (boot, outra instância) tenta de novo (J15). Falha de UMA pessoa não
   * conta: ela fica pendente e o tickSyncRetry pega (`dias_semana not null`).
   */
  private async tickDiasSemanaSync(): Promise<boolean> {
    if (!this.prisma.isConnected) return false;
    const agoraBRT = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }),
    );
    if (agoraBRT.getHours() !== 0) return false;
    let fezTudo = true;
    try {
      const comDias = await this.prisma.visitantes.findMany({
        where: {
          dias_semana: { not: null },
          OR: [{ foto_pessoa: { not: null } }, { face_id: { not: null } }],
        },
        select: { id: true, id_condominio: true },
      });
      // Important 4 (Lote B): `syncVisitante`, com a flag ligada, resolve
      // contra `Visitas` (não `Visitantes`) e devolve `{ skipped: true }` em
      // vez de sincronizar — a modelagem nova é coberta pelo bloco de Pessoas
      // logo abaixo. Sem contar `skipped` à parte, um log de sucesso mentiria
      // sobre quantos rostos de fato foram re-sincronizados na virada do dia.
      let visOk = 0;
      let visSkipped = 0;
      let visFalhou = 0;
      const syncsVisitantes: Promise<void>[] = [];
      for (const v of comDias) {
        syncsVisitantes.push(
          this.limiteDoTick(v.id_condominio)(() => this.syncVisitante(v.id))
            .then((r: any) => {
              if (r?.skipped) visSkipped++;
              else visOk++;
            })
            .catch((e: any) => {
              visFalhou++;
              this.logger.warn(`tickDiasSemana visitante ${v.id}: ${e?.message ?? e}`);
            }),
        );
      }
      if (comDias.length > 0) {
        await Promise.allSettled(syncsVisitantes);
        this.logger.log(
          `tickDiasSemanaSync visitantes: ${visOk} sincronizado(s), ${visSkipped} ignorado(s) (skip), ${visFalhou} falha(s) de ${comDias.length}`,
        );
      }

      // Modelagem nova: a restrição mora em `Visitas.dias_semana`. Reavaliar na
      // virada reestende o teto de fim-de-dia (`fimDoDiaBRT`) — sem isso a
      // pessoa fica trancada fora depois da meia-noite mesmo num dia autorizado.
      // Só visitas ainda vigentes: revogados entram (reenrolam no dia
      // permitido), mas quem só tem visitas encerradas não é reavaliado toda
      // noite para sempre. Try próprio: falha aqui não pode pular prestadores.
      if (pessoasMigrationEnabled(this.prisma)) {
        try {
          const agora = new Date();
          const pessoasComDias = await this.prisma.pessoas.findMany({
            where: {
              ...(await this.filtroPessoaNoFacial()),
              visitas: {
                some: {
                  dias_semana: { not: null },
                  OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }],
                },
              },
            },
            select: { id: true, id_condominio: true },
          });
          await this.sincronizarPessoasDoTick('tickDiasSemanaSync', pessoasComDias, 'sincronizado(s)');
        } catch (e: any) {
          fezTudo = false;
          this.logger.warn(`tickDiasSemanaSync pessoas erro: ${e?.message ?? e}`);
        }
      }

      // Prestadores de serviço (Gestão de Acesso) também têm restrição por dia.
      // Reavalia todos com foto ou já enrolados — a autorização muda na virada.
      const prestadores = await this.prisma.prestadores_servico.findMany({
        where: {
          OR: [{ foto_pessoa: { not: null } }, { face_id: { not: null } }],
        },
        select: { id: true, id_condominio: true },
      });
      await Promise.allSettled(
        prestadores.map((p) =>
          this.limiteDoTick(p.id_condominio)(() => this.syncPrestadorServico(p.id)).catch((e: any) =>
            this.logger.warn(`tickDiasSemana prestador ${p.id}: ${e?.message ?? e}`),
          ),
        ),
      );
    } catch (e: any) {
      fezTudo = false;
      this.logger.warn(`tickDiasSemanaSync erro: ${e?.message ?? e}`);
    }
    return fezTudo;
  }

  /**
   * Segurança 11/12 (E6): visita (tabela nova) vencida e NÃO usada (sem entrada nem saída) perde
   * `liberado` e o PIN no tick — antes só o legado era zerado, e estender o término (edição ou vaga)
   * ressuscitava o PIN antigo que podia ter circulado. Passada a tolerância do terminal (15 min).
   * Quem está dentro não é tocado (sai pelo leitor). Devolve quantas zerou; nunca lança.
   */
  async zerarVisitasVencidasNaoUsadas(agora = new Date()): Promise<number> {
    try {
      const r = await this.prisma.visitas.updateMany({
        where: {
          data_hora_termino: { lt: new Date(agora.getTime() - TOLERANCIA_PIN_VENCIDO_MS) },
          data_entrada: null,
          data_saida: null,
          OR: [{ liberado: 1 }, { codigo_acesso: { not: null } }],
        },
        data: { liberado: 0, codigo_acesso: null },
      });
      if (r?.count) this.logger.log(`tickExpiracaoAutomatica: ${r.count} visita(s) vencida(s) não usada(s) sem liberação/PIN`);
      return r?.count ?? 0;
    } catch (e: any) {
      this.logger.warn(`tickExpiracaoAutomatica: zerar visitas vencidas: ${e?.message ?? e}`);
      return 0;
    }
  }

  /**
   * Cron de expiração automática: busca visitantes e prestadores cuja validade
   * expirou e que possuem face_id no banco ou estão liberados. Define liberado=0
   * e executa syncVisitante para removê-los fisicamente dos terminais faciais.
   */
  private async tickExpiracaoAutomatica() {
    if (!this.prisma.isConnected) return;
    try {
      const agora = new Date();
      // J10: mesma janela do bloco de Pessoas abaixo. O face_id do legado não
      // é limpo quando o sync não chega ao aparelho (flag ligada devolve
      // `skipped`, terminal mudo deixa pendente): sem limite inferior, todo
      // visitante antigo com face_id voltava a esta consulta e recebia remoção
      // em todo aparelho a cada tick, para sempre. Sobras mais antigas ficam
      // com o validTo do aparelho, o tickSyncRetry e o tickFantasmas.
      // `liberado = 1` fica sem janela: é zerado aqui e não casa de novo, então
      // converge numa passada mesmo depois de uma parada longa.
      const expirados = await this.prisma.visitantes.findMany({
        where: {
          data_hora_termino: { lt: agora },
          OR: [
            { face_id: { not: null }, data_hora_termino: { gte: new Date(agora.getTime() - JANELA_EXPIRACAO_MS), lt: agora } },
            { liberado: 1 }
          ]
        },
        select: { id: true, liberado: true, id_condominio: true },
      });
      // Important 4 (Lote B): mesma ressalva de `tickDiasSemanaSync` — com a
      // flag ligada `syncVisitante` devolve `{ skipped: true }` em vez de
      // sincronizar (Pessoas é coberta no bloco abaixo). Conta skip à parte
      // pra não afirmar "processados" como se tivessem sido de fato
      // re-sincronizados no aparelho.
      let ok = 0;
      let skipped = 0;
      let falhou = 0;
      const syncsExpirados: Promise<void>[] = [];
      for (const v of expirados) {
        if (v.liberado === 1) {
          await this.prisma.visitantes.update({
            where: { id: v.id },
            data: { liberado: 0 }
          });
        }
        syncsExpirados.push(
          this.limiteDoTick(v.id_condominio)(() => this.syncVisitante(v.id))
            .then((r: any) => {
              if (r?.skipped) skipped++;
              else ok++;
            })
            .catch((e: any) => {
              falhou++;
              this.logger.warn(`tickExpiracao visitante ${v.id}: ${e?.message ?? e}`);
            }),
        );
      }
      if (expirados.length > 0) {
        await Promise.allSettled(syncsExpirados);
        this.logger.log(
          `tickExpiracaoAutomatica: ${expirados.length} expirado(s) — ${ok} sincronizado(s), ${skipped} ignorado(s) (skip), ${falhou} falha(s)`,
        );
      }

      // Modelagem nova: `syncPessoa` olha TODAS as visitas da pessoa e só
      // remove o rosto quando nenhuma autoriza (janela/dia) e ela não está
      // dentro. Diferente do caminho legado, aqui NÃO se zera
      // `Visitas.liberado`: quem ainda está dentro com a visita vencida
      // perderia o rosto também no leitor de saída.
      // Revogados mantêm face_id (só o status vira 'revoked'): sem excluí-los
      // e sem limitar a visitas que venceram há pouco, todo visitante antigo
      // receberia remoção (ou re-push) em todo aparelho a cada tick.
      if (pessoasMigrationEnabled(this.prisma)) {
        await this.zerarVisitasVencidasNaoUsadas(agora);
        // Tick roda a cada 15 min; 2h tolera reinícios. Sobras mais antigas
        // ficam com o validTo do aparelho e o retry de pendentes do tickSyncRetry.
        const JANELA_EXPIRACAO_PESSOAS_MS = JANELA_EXPIRACAO_MS;
        const comCredencial = await this.pessoasComCredencialNoFacial();
        const pessoasExpiradas = await this.prisma.pessoas.findMany({
          where: {
            AND: [
              // Rosto no aparelho, ou só o usuário do PIN (o PIN da visita já pode ter sido zerado).
              comCredencial.length
                ? { OR: [{ face_id: { not: null } }, { id: { in: comCredencial } }] }
                : { face_id: { not: null } },
              { OR: [{ face_sync_status: null }, { face_sync_status: { not: 'revoked' } }] },
              {
                OR: [
                  {
                    visitas: {
                      some: {
                        data_hora_termino: {
                          gte: new Date(agora.getTime() - JANELA_EXPIRACAO_PESSOAS_MS),
                          lt: agora,
                        },
                      },
                    },
                  },
                  // N7 (11/12): vaga de visitante que venceu nesta janela — o aparelho tinha usos
                  // ilimitados (UseTime -1) e a visita ainda vale; o re-sync regrava o UseTime.
                  {
                    visitas: {
                      some: {
                        vagas: {
                          some: {
                            tipo_ocupacao: 'visitante',
                            fim: { gte: new Date(agora.getTime() - JANELA_EXPIRACAO_PESSOAS_MS), lt: agora },
                          },
                        },
                      },
                    },
                  },
                  // Autorização remota não usada cujo prazo de 10 min venceu:
                  // a janela de 4 h do pedido ainda não terminou, mas o rosto
                  // sai (mesmo critério de prazoAutorizacaoRemotaMs).
                  {
                    visitas: {
                      some: {
                        auth_status: 'autorizado',
                        auth_respondido_por: { not: null },
                        data_entrada: null,
                        auth_respondido_em: {
                          gte: new Date(agora.getTime() - AUTORIZACAO_EXPIRACAO_MS - JANELA_EXPIRACAO_PESSOAS_MS),
                          lt: new Date(agora.getTime() - AUTORIZACAO_EXPIRACAO_MS),
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
          select: { id: true, id_condominio: true },
        });
        await this.sincronizarPessoasDoTick('tickExpiracaoAutomatica', pessoasExpiradas, 'sincronizado(s)');
      }
    } catch (e: any) {
      this.logger.warn(`tickExpiracaoAutomatica erro: ${e?.message ?? e}`);
    }
  }

  /**
   * Cron de pré-enrolamento: a cada 15 minutos, busca visitantes/prestadores
   * liberados com início programado para os próximos 30 minutos e sem face_id.
   * Envia os rostos preventivamente para os aparelhos do condomínio.
   */
  private async tickPreEnrolamento() {
    if (!this.prisma.isConnected) return;
    try {
      const agora = new Date();
      const em30min = new Date(agora.getTime() + 30 * 60 * 1000);
      const prestes = await this.prisma.visitantes.findMany({
        where: {
          liberado: 1,
          foto_pessoa: { not: null },
          face_id: null,
          data_hora_inicio: {
            gte: agora,
            lte: em30min,
          },
        },
        select: { id: true, id_condominio: true },
      });
      // Important 4 (Lote B): mesma ressalva das duas ticks acima —
      // `syncVisitante` com a flag ligada devolve `{ skipped: true }` em vez
      // de pré-enrolar de fato (Pessoas é coberta no bloco abaixo). O log
      // antigo ("N pré-enrolados") afirmava sucesso mesmo quando nada foi
      // enviado ao aparelho.
      let ok = 0;
      let skipped = 0;
      let falhou = 0;
      const syncsPrestes: Promise<void>[] = [];
      for (const v of prestes) {
        syncsPrestes.push(
          this.limiteDoTick(v.id_condominio)(() => this.syncVisitante(v.id))
            .then((r: any) => {
              if (r?.skipped) skipped++;
              else ok++;
            })
            .catch((e: any) => {
              falhou++;
              this.logger.warn(`tickPreEnrolamento visitante ${v.id}: ${e?.message ?? e}`);
            }),
        );
      }
      if (prestes.length > 0) {
        await Promise.allSettled(syncsPrestes);
        this.logger.log(
          `tickPreEnrolamento: ${ok} pré-enrolado(s), ${skipped} ignorado(s) (skip), ${falhou} falha(s) de ${prestes.length}`,
        );
      }

      if (pessoasMigrationEnabled(this.prisma)) {
        const pessoasPrestes = await this.prisma.pessoas.findMany({
          where: {
            // Rosto, ou só o PIN da visita que começa (vira credencial no facial).
            AND: [
              {
                OR: [
                  { foto_pessoa: { not: null } },
                  {
                    visitas: {
                      some: { liberado: 1, codigo_acesso: { not: null }, data_hora_inicio: { gte: agora, lte: em30min } },
                    },
                  },
                ],
              },
            ],
            // Revogado mantém face_id: sem o 'revoked', o visitante que volta
            // nunca seria pré-enrolado.
            OR: [{ face_id: null }, { face_sync_status: 'revoked' }],
            visitas: {
              some: { liberado: 1, data_hora_inicio: { gte: agora, lte: em30min } },
            },
          },
          select: { id: true, id_condominio: true },
        });
        await this.sincronizarPessoasDoTick('tickPreEnrolamento', pessoasPrestes, 'pré-enrolado(s)');
      }
    } catch (e: any) {
      this.logger.warn(`tickPreEnrolamento erro: ${e?.message ?? e}`);
    }
  }

  /**
   * Resultado da última varredura POR CONDOMÍNIO fica em estado_compartilhado
   * (`facial:fantasmas:<id>`, TTL 3h): a varredura roda numa instância (lock) e
   * o portal lê em qualquer uma. Um timestamp global dizia "varrido há 16 min"
   * mesmo quando o único terminal do condomínio estava offline e nada foi de
   * fato verificado — falsa tranquilidade para o síndico.
   */

  /** Decisão 4 — "leitor sem configuração": console (auditoria) + plantão, 1 vez por hora por leitor. Nunca lança. */
  private async avisarLeitorSemConfiguracao(device: any): Promise<void> {
    try {
      const chave = chaveAvisoLeitorSemConfiguracao(device.id);
      const agora = new Date();
      if (!(await adquirirJanela(this.estado, `facial:${chave}`, agora.getTime(), JANELA_AVISO_LEITOR_SEM_CONFIGURACAO_MS))) {
        return;
      }
      const texto =
        `O leitor "${device.nome}" não tem caminho nem regra que diga qual portão abrir, e o condomínio ` +
        'tem mais de uma abertura: as leituras dele não acionam nada. Configure um caminho ou uma regra.';
      await this.auditoria.registrar({
        id_condominio: device.id_condominio,
        usuario_nome: 'Sistema (ponte de leitores)',
        acao: 'LEITOR_SEM_CONFIGURACAO',
        modulo: 'facial',
        entidade_id: device.id,
        descricao: texto,
        detalhes: { deviceId: device.id, deviceNome: device.nome, tipo: device.tipo },
      });
      await this.alertaPlantao?.avisar(
        { idCondominio: device.id_condominio, chave, titulo: 'Leitor sem configuração', corpo: texto },
        agora,
        JANELA_AVISO_LEITOR_SEM_CONFIGURACAO_MS,
      );
    } catch (e: any) {
      this.logger.warn(`aviso de leitor sem configuração falhou: ${e?.message ?? e}`);
    }
  }

  /** N3 — alerta "possível reentrada" no console (auditoria). Nunca lança. */
  private async alertarPossivelReentrada(device: any, idPessoa: number | null, entrada: Date | null): Promise<void> {
    try {
      await this.auditoria.registrar({
        id_condominio: device.id_condominio,
        usuario_nome: 'Sistema (leitor auto)',
        acao: 'POSSIVEL_REENTRADA',
        modulo: 'facial',
        entidade_id: idPessoa ?? undefined,
        descricao:
          `Possível reentrada no terminal "${device.nome}": a visita foi registrada como SAÍDA ` +
          (entrada ? `muito depois da entrada (${this.formatDahuaTime(entrada)}).` : 'sem entrada conhecida.') +
          ' Confira se ela saiu sem passar pelo leitor e voltou.',
        detalhes: { deviceId: device.id, deviceNome: device.nome, entrada: entrada?.toISOString() ?? null },
      });
    } catch (e: any) {
      this.logger.warn(`alerta de possível reentrada falhou: ${e?.message ?? e}`);
    }
  }

  /** A listagem do aparelho traz o UserID como gravado (o PIN aparece)? Só a família Dahua/Intelbras. */
  private listagemTrazPin(device: { fabricante?: string | null }): boolean {
    return familiaDoFabricante(device.fabricante) === 'dahua';
  }

  /**
   * Ruling 13: o agente confirmou DEPOIS do prazo um enroll/update com credencial. A gravação
   * aconteceu: a linha de Facial_Credenciais daquele (aparelho, PIN) vira nossa ('gravada' com
   * `gravada_em`) — sem isso ela ficava 'erro' para sempre (nunca removível pelo ruling 7) e o
   * reenvio com `nova:true` virava um falso conflito. Depois, a pessoa é re-sincronizada naquele
   * aparelho (remove se não vale mais; se era falso conflito, o pessoa_N duplicado sai antes).
   * Nunca registra o PIN.
   */
  private async gravacaoAtrasada(r: ResultadoAtrasado): Promise<void> {
    const cmd: any = r?.command;
    if (!r?.result?.ok || !cmd?.credencial || (cmd.type !== 'enroll' && cmd.type !== 'update')) return;
    const pin = String((cmd.type === 'enroll' ? cmd.externalId : (cmd.externalId ?? cmd.faceId)) ?? '');
    if (!ehIdDeCredencial(pin) || pin !== String(cmd.credencial.senha ?? '')) return;
    const linha = await this.credenciaisFacial.confirmarGravacaoAtrasada(
      Number(r.deviceId),
      pin,
      r.enfileiradoEm,
      r.result.cartao,
    );
    if (!linha) return;
    this.logger.warn(
      `Credencial do facial da pessoa ${linha.idPessoa} confirmada com atraso no device ${r.deviceId}${linha.eraConflito ? ' (era falso conflito)' : ''}`,
    );
    let device: any = null;
    try {
      device = await this.prisma.facial_Devices.findUnique({ where: { id: Number(r.deviceId) } });
    } catch {
      // Sem o aparelho: a linha já é nossa; o A6 da varredura completa o resto.
    }
    if (linha.eraConflito && device) {
      // O ID é nosso: sai do inventário de alheios (só ele; os demais ficam).
      const atuais = idsAlheiosDoDevice(device);
      if (atuais.delete(pin)) {
        try {
          await this.prisma.facial_Devices.update({
            where: { id: device.id },
            data: { ids_alheios: JSON.stringify([...atuais].sort()) },
          });
        } catch (e: any) {
          this.logger.warn(`ids_alheios do device ${device.id} não corrigido: ${e?.message ?? e}`);
        }
      }
    }
    // Em segundo plano: a resposta ao agente não espera o sync.
    void (async () => {
      const idPessoa = linha.idPessoa;
      const res = await this.comLockDaPessoa('pessoa', idPessoa, async () => {
        if (linha.eraConflito && device) {
          const externo = `pessoa_${idPessoa}`;
          await this.client.removePerson(this.toConfig(device), externo, externo);
        }
        return this.syncPessoaComLock(idPessoa, { deviceIds: [Number(r.deviceId)] });
      });
      if (!res.obtido) await this.syncAdiadoPeloLock('pessoas', idPessoa, {});
    })().catch((e: any) =>
      this.logger.warn(`Re-sync da pessoa ${linha.idPessoa} após confirmação atrasada falhou: ${mascararCredencial(e?.message ?? e)}`),
    );
  }

  /**
   * A6 para usuários de PIN/QR (ID = PIN): a credencial ativa no aparelho cuja visita não a permite
   * mais (PIN trocado/zerado, visita vencida, bloqueio) sai pelo sync da pessoa; pessoa apagada sai
   * direto. Falha aqui não derruba a varredura.
   */
  private async revogarCredenciaisIndevidas(
    device: any,
    ativas: { id: string; idPessoa: number; idVisita: number; nossa: boolean }[],
  ): Promise<void> {
    for (const c of ativas) {
      try {
        if (await this.pessoaAindaPodeTerCredencial(c.idPessoa, c.idVisita, c.id)) continue;
        try {
          await this.syncPessoa(c.idPessoa, { deviceIds: [device.id] });
        } catch (e: any) {
          if (!(e instanceof NotFoundException)) throw e;
          // Pessoa apagada: sai do aparelho só o que provadamente é nosso (ruling 7).
          await this.descartarCredencial(device, { idNoAparelho: c.id, nossa: c.nossa }, c.idPessoa);
        }
        this.logger.log(`tickFantasmas device ${device.id}: credencial da pessoa ${c.idPessoa} sem direito — revogação disparada`);
      } catch (e: any) {
        this.logger.warn(
          `tickFantasmas device ${device.id}: revogar credencial da pessoa ${c.idPessoa} falhou: ${mascararCredencial(e?.message ?? e)}`,
        );
      }
    }
  }

  /**
   * IDs numéricos do aparelho que não são nossos → `Facial_Devices.ids_alheios`. Um ID a mais aqui só
   * faz o PIN não ir àquele aparelho (e a geração de PIN evitá-lo), nunca apaga nada.
   *
   * `reconciliar` (listagem completa — Dahua/Intelbras lista todos os IDs): a lista passa a ser
   * exatamente `ids`, e o que sumiu do aparelho sai dela. Sem isso (Hikvision/Control iD só listam as
   * nossas matrículas; conflito devolvido pelo agente) só acrescenta.
   */
  private async registrarIdsAlheios(device: any, ids: string[], reconciliar = false): Promise<void> {
    const atuais = idsAlheiosDoDevice(device);
    const novos = [...new Set(reconciliar ? ids : [...atuais, ...ids])].sort();
    if (novos.length === atuais.size && novos.every((id) => atuais.has(id))) return;
    try {
      await this.prisma.facial_Devices.update({
        where: { id: device.id },
        data: { ids_alheios: JSON.stringify(novos) },
      });
    } catch (e: any) {
      this.logger.warn(`tickFantasmas device ${device.id}: ids_alheios não gravado: ${e?.message ?? e}`);
    }
  }

  /** A6 — ver revogados-no-aparelho.util. Falha aqui não derruba a varredura de fantasmas. */
  private async revogarRostosIndevidos(idDevice: number, linhas: LinhaComRosto[]): Promise<void> {
    try {
      const pode = (fonte: FonteRosto, id: number): Promise<boolean> =>
        fonte === 'morador' ? this.moradorAindaPodeTerRosto(id)
        : fonte === 'visitante' ? this.visitanteAindaPodeTerRosto(id)
        : fonte === 'prestador' ? this.prestadorAindaPodeTerRosto(id)
        : this.pessoaAindaPodeTerRosto(id);
      for (const l of await rostosQueNaoDeviamEstar(linhas, pode)) {
        const opts = { deviceIds: [idDevice] };
        try {
          if (l.fonte === 'morador') await this.syncMorador(l.id, opts);
          else if (l.fonte === 'visitante') await this.syncVisitante(l.id, opts);
          else if (l.fonte === 'prestador') await this.syncPrestadorServico(l.id, opts);
          else await this.syncPessoa(l.id, opts);
          this.logger.log(`tickFantasmas device ${idDevice}: ${l.face_id} sem direito ao rosto — revogação disparada`);
        } catch (e: any) {
          this.logger.warn(`tickFantasmas device ${idDevice}: revogar ${l.face_id} falhou: ${e?.message ?? e}`);
        }
      }
    } catch (e: any) {
      this.logger.warn(`tickFantasmas device ${idDevice}: varredura de revogados falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * Sobras de um aparelho (regra da varredura de fantasmas), sem efeito colateral: cruza os ids
   * listados com as quatro fontes de pessoa pelo face_id e com as credenciais de PIN/QR.
   * - `linhas`: quem está no aparelho e existe no banco (para o A6 decidir se ainda pode ter rosto);
   * - `fantasmas`: id no aparelho que não é de ninguém no banco nem credencial ativa nem alheio;
   * - `alheios`: IDs numéricos que não são nossos (só a listagem da Dahua/Intelbras traz o PIN).
   */
  private async analisarSobras(
    device: any,
    idsNoAparelho: string[],
  ): Promise<{ linhas: LinhaComRosto[]; fantasmas: string[]; alheios: string[]; listaTemPin: boolean }> {
    const porFace = { id_condominio: device.id_condominio, face_id: { in: idsNoAparelho } };
    const sel = { select: { id: true, face_id: true } };
    const [visitantesNoBanco, moradoresNoBanco, prestadoresNoBanco, pessoasNoBanco] = await Promise.all([
      this.prisma.visitantes.findMany({ where: porFace, ...sel }),
      this.prisma.moradores.findMany({ where: porFace, ...sel }),
      // Sem esta fonte, TODO funcionário legítimo (Prestadores_servico)
      // seria tratado como fantasma e removido — e um funcionário
      // excluído nunca seria limpo por aqui.
      this.prisma.prestadores_servico.findMany({ where: porFace, ...sel }),
      // Sem esta fonte, toda Pessoa da nova modelagem Pessoas/Visitas
      // seria tratada como fantasma e apagada do terminal ao virar a flag.
      this.prisma.pessoas.findMany({ where: porFace, ...sel }),
    ]);

    const idsNoBanco = new Set([
      ...visitantesNoBanco.map((v) => v.face_id!),
      ...moradoresNoBanco.map((m) => m.face_id!),
      ...prestadoresNoBanco.map((p) => p.face_id!),
      ...(pessoasNoBanco ?? []).map((pes) => pes.face_id!),
    ]);

    // PIN/QR no facial: usuário com ID numérico de credencial. Com linha ativa em
    // Facial_Credenciais ('gravada'/'erro') não é fantasma (o A6 decide se ainda vale);
    // removido depois de ter sido gravado (nosso) é fantasma; fora da tabela, só como
    // 'conflito' ou removido sem nunca ter sido gravado (ruling 7: pode ser do instalador) é
    // alheio — NUNCA sai daqui, e vai para `ids_alheios` do aparelho.
    // Ruling 12: só a listagem da Dahua/Intelbras traz o UserID (o PIN) — Hikvision/Control iD
    // listam só as nossas matrículas, e o Control iD pelo id INTERNO (que pode ter 6 dígitos e
    // não é PIN). Nelas a listagem é tratada como antes do PIN no facial: nada de credencial
    // nem de alheio por ela (o A6 das credenciais já vem do banco).
    const listaTemPin = this.listagemTrazPin(device);
    const credenciaisNoDevice = listaTemPin
      ? await this.credenciaisFacial.estadoPorIdNoDevice(device.id)
      : new Map<string, { status: string; nossa: boolean }>();
    const credencialAtiva = (id: string) => {
      const e = credenciaisNoDevice.get(id);
      return !!e && (e.status === 'gravada' || e.status === 'erro');
    };
    const alheio = (id: string) => {
      if (!listaTemPin || !ehIdDeCredencial(id) || idsNoBanco.has(id)) return false;
      const e = credenciaisNoDevice.get(id);
      return !e || e.status === 'conflito' || (e.status === 'removida' && !e.nossa);
    };

    // Defesa em profundidade (a listagem já filtra): fora do Control iD (id interno), só id no nosso
    // formato ou de credencial pode ser fantasma — usuário do instalador ("1", "admin") nunca sai.
    const nossos = familiaDoFabricante(device.fabricante) === 'control_id' ? null : new Set(soIdsDaPrestare(idsNoAparelho));
    const podeSerFantasma = (id: string) => !nossos || nossos.has(id);

    return {
      linhas: [
        ...visitantesNoBanco.map((v: any) => ({ fonte: 'visitante' as const, id: v.id, face_id: v.face_id })),
        ...moradoresNoBanco.map((m: any) => ({ fonte: 'morador' as const, id: m.id, face_id: m.face_id })),
        ...prestadoresNoBanco.map((p: any) => ({ fonte: 'prestador' as const, id: p.id, face_id: p.face_id })),
        ...(pessoasNoBanco ?? []).map((pes: any) => ({ fonte: 'pessoa' as const, id: pes.id, face_id: pes.face_id })),
      ],
      fantasmas: idsNoAparelho.filter((id) => podeSerFantasma(id) && !idsNoBanco.has(id) && !credencialAtiva(id) && !alheio(id)),
      alheios: idsNoAparelho.filter(alheio),
      listaTemPin,
    };
  }

  /** Log + AuditLog das sobras já removidas de um aparelho. */
  private async registrarFantasmasRemovidos(
    device: any,
    fantasmas: string[],
    usuarioNome: string,
    /** Quantos saíram de fato (remoção parcial: menos que `fantasmas.length`, sem saber quais). */
    removidos: number = fantasmas.length,
  ): Promise<void> {
    const parcial = removidos < fantasmas.length;
    this.logger.log(
      parcial
        ? `tickFantasmas device ${device.id}: remoção parcial — ${removidos} de ${fantasmas.length} fantasma(s) removido(s) — tentados: ${fantasmas.map(mascararCredencial).join(', ')}`
        : `tickFantasmas device ${device.id}: ${fantasmas.length} fantasma(s) removido(s) — ${fantasmas.map(mascararCredencial).join(', ')}`,
    );
    // Persiste o resultado — sem isso, "quantos fantasmas foram removidos
    // na última varredura" só existia nos logs do processo, invisível
    // pra qualquer painel. Mesmo padrão de reportDeviceStatuses (AuditLog).
    await this.auditoria.registrar({
      id_condominio: device.id_condominio,
      usuario_nome: usuarioNome,
      acao: 'FANTASMAS_REMOVIDOS',
      modulo: 'facial-health',
      entidade_id: device.id,
      descricao: parcial
        ? `${removidos} de ${fantasmas.length} biometria(s) órfã(s) removida(s) do terminal "${device.nome}" (remoção interrompida).`
        : `${fantasmas.length} biometria(s) órfã(s) removida(s) do terminal "${device.nome}".`,
      detalhes: parcial
        ? { count: removidos, tentados: fantasmas.length, parcial: true, deviceNome: device.nome }
        : { count: fantasmas.length, deviceNome: device.nome },
    });
  }

  /**
   * Remove `fantasmas` do aparelho e audita o que saiu — inclusive a remoção PARCIAL (agente devolveu
   * ok:false com `removidos`): esses também saíram do aparelho e precisam constar na auditoria. A
   * falha continua sendo lançada (quem chama marca o aparelho como falho). Devolve quantos saíram.
   */
  private async removerEAuditarFantasmas(config: any, device: any, fantasmas: string[], usuarioNome: string): Promise<number> {
    let removidos: number;
    try {
      const res: any = await this.client.removeUsers(config, fantasmas);
      const n = Number(res?.removidos);
      removidos = Number.isFinite(n) && n >= 0 ? n : fantasmas.length;
    } catch (e: any) {
      const parcial = Number(e?.removidos);
      if (Number.isFinite(parcial) && parcial > 0) {
        try {
          await this.registrarFantasmasRemovidos(device, fantasmas, usuarioNome, Math.min(parcial, fantasmas.length));
        } catch (ea: any) {
          this.logger.warn(`tickFantasmas device ${device.id}: auditoria da remoção parcial falhou: ${ea?.message ?? ea}`);
        }
        if (e && typeof e === 'object') e.removidosAuditados = Math.min(parcial, fantasmas.length);
      }
      throw e;
    }
    // Falha na auditoria depois da remoção não invalida a varredura (os ids já saíram).
    try {
      await this.registrarFantasmasRemovidos(device, fantasmas, usuarioNome, Math.min(removidos, fantasmas.length));
    } catch (ea: any) {
      this.logger.warn(`tickFantasmas device ${device.id}: auditoria da remoção falhou: ${ea?.message ?? ea}`);
    }
    return removidos;
  }

  /**
   * Dois avistamentos (corrida com o cadastro, ver CONFIRMA_FANTASMA_APOS_MS): guarda os candidatos
   * deste aparelho com o instante em que cada um apareceu pela primeira vez e devolve só os que já
   * eram candidatos há pelo menos 30 min. Id que deixou de ser candidato sai da lista (recomeça do
   * zero se voltar). Falha ao ler o estado = ninguém confirmado (nunca remove por engano).
   */
  private async confirmarFantasmas(idDevice: number, candidatos: string[]): Promise<string[]> {
    const chave = chaveCandidatosFantasma(idDevice);
    const agora = Date.now();
    let anteriores: Record<string, number> = {};
    let leu = false;
    try {
      const e = await this.estado.obter<Record<string, number>>(chave);
      if (e?.valor && typeof e.valor === 'object') anteriores = e.valor;
      leu = true;
    } catch (err: any) {
      this.logger.warn(`tickFantasmas device ${idDevice}: candidatos anteriores não lidos: ${err?.message ?? err}`);
    }
    const atuais: Record<string, number> = {};
    const confirmados: string[] = [];
    for (const id of new Set(candidatos)) {
      const visto = Number(anteriores[id]);
      const primeiro = leu && Number.isFinite(visto) && visto > 0 && visto <= agora ? visto : agora;
      atuais[id] = primeiro;
      if (agora - primeiro >= CONFIRMA_FANTASMA_APOS_MS) confirmados.push(id);
    }
    try {
      if (Object.keys(atuais).length) await this.estado.definir(chave, atuais, CANDIDATOS_FANTASMA_TTL_MS);
      else if (Object.keys(anteriores).length) await this.estado.remover(chave);
    } catch (err: any) {
      this.logger.warn(`tickFantasmas device ${idDevice}: candidatos não gravados: ${err?.message ?? err}`);
    }
    return confirmados;
  }

  /**
   * Conferência com `corrigir` (operador): das sobras, só sai quem provadamente não existe mais — o
   * prefixo do id diz a tabela e o id (morador_N → Moradores, visitante_N → Visitantes,
   * prestador_servico_N → Prestadores_servico, pessoa_N → Pessoas) e a linha não existe no
   * condomínio do aparelho. Pessoa que ainda existe (cadastro em andamento: o face_id só é gravado
   * depois de passar por todos os terminais) ou id sem tabela (PIN, id interno do Control iD) fica
   * `aguardando` — a varredura horária confirma em dois avistamentos. Falha na consulta = aguardando.
   */
  private async separarSobrasSemPessoa(
    device: any,
    sobras: string[],
  ): Promise<{ remover: string[]; aguardando: string[] }> {
    const fontes: Array<{ re: RegExp; tabela: any }> = [
      { re: /^morador_(\d+)$/, tabela: this.prisma.moradores },
      { re: /^visitante_(\d+)$/, tabela: this.prisma.visitantes },
      { re: /^prestador_servico_(\d+)$/, tabela: this.prisma.prestadores_servico },
      { re: /^pessoa_(\d+)$/, tabela: this.prisma.pessoas },
    ];
    const porFonte = fontes.map(() => new Map<number, string[]>());
    const aguardando: string[] = [];
    for (const id of sobras) {
      const i = fontes.findIndex((f) => f.re.test(id));
      const n = i >= 0 ? Number(fontes[i].re.exec(id)![1]) : NaN;
      if (i < 0 || !Number.isSafeInteger(n) || n <= 0) {
        aguardando.push(id);
        continue;
      }
      const m = porFonte[i];
      m.set(n, [...(m.get(n) ?? []), id]);
    }
    const remover: string[] = [];
    await Promise.all(
      fontes.map(async (f, i) => {
        const m = porFonte[i];
        if (m.size === 0) return;
        let existem: Set<number>;
        try {
          const linhas: any[] = await f.tabela.findMany({
            where: { id: { in: [...m.keys()] }, id_condominio: device.id_condominio },
            select: { id: true },
          });
          existem = new Set((linhas ?? []).map((l) => Number(l.id)));
        } catch (e: any) {
          this.logger.warn(`Conferência device ${device.id}: consulta das sobras falhou: ${e?.message ?? e}`);
          for (const ids of m.values()) aguardando.push(...ids);
          return;
        }
        for (const [n, ids] of m) (existem.has(n) ? aguardando : remover).push(...ids);
      }),
    );
    // Ordem estável (a da listagem).
    const ordem = new Map(sobras.map((id, k) => [id, k]));
    const porOrdem = (a: string, b: string) => (ordem.get(a) ?? 0) - (ordem.get(b) ?? 0);
    return { remover: remover.sort(porOrdem), aguardando: aguardando.sort(porOrdem) };
  }

  /**
   * Quem a nuvem espera ver gravado neste facial (spec da etapa 2): pessoa do condomínio com
   * face_id, `face_sync_status = 'synced'` e categoria permitida pelas Regras de Acesso do facial.
   * `'error'` (foto recusada) fica de fora para não tentar sem fim. Facial de área com reserva não
   * tem esperadas: lá só fica quem reservou no horário (quem manda é o motor de reservas).
   * Visitante/prestador revogado tem o face_id zerado pelo sync, então face_id presente já é o
   * filtro de autorização do syncAllForCondominio.
   */
  private async pessoasEsperadasNoDispositivo(
    device: { id: number; id_condominio: number },
  ): Promise<Array<{ fonte: FonteRosto; id: number; face_id: string; nome: string; tipo: CategoriaPessoa }>> {
    if ((await this.gatedAreaDeviceIds(device.id_condominio)).has(device.id)) return [];
    const permitidas = await this.categoriasPermitidasNoDispositivo(device);
    const onde = { id_condominio: device.id_condominio, face_id: { not: null }, face_sync_status: 'synced' };
    const [moradores, visitantes, prestadores, pessoas] = await Promise.all([
      this.prisma.moradores.findMany({ where: onde, select: { id: true, nome: true, face_id: true, tipo: true } }),
      this.prisma.visitantes.findMany({ where: onde, select: { id: true, nome: true, face_id: true, is_prestador: true } }),
      this.prisma.prestadores_servico.findMany({ where: onde, select: { id: true, nome: true, face_id: true } }),
      pessoasMigrationEnabled(this.prisma)
        ? this.prisma.pessoas.findMany({
            where: onde,
            select: { id: true, nome: true, face_id: true, tipo_pessoa: true, visitas: true },
          })
        : Promise.resolve([] as any[]),
    ]);
    // Pessoa: a categoria vem da visita ativa (Visitas.is_prestador), como em pushPessoaToDevices —
    // tipo_pessoa é só o cadastro "de costume"; sem visita ativa, cai nele.
    const ctxPessoas = pessoas.length
      ? contextoVisita(Date.now(), await this.vagasVigentesComPrazoRemoto(pessoas.flatMap((p: any) => p.visitas ?? [])))
      : null;
    const categoriaDaPessoa = (p: any): CategoriaPessoa => {
      const ativa = ctxPessoas ? this.resolverVisitaAtivaPessoa(p, ctxPessoas) : null;
      const ehPrestador = ativa ? ativa.is_prestador === 1 : p.tipo_pessoa === 'prestador';
      return ehPrestador ? 'prestador' : 'visitante';
    };
    const todas = [
      ...moradores.map((m: any) => ({
        fonte: 'morador' as const, id: m.id, face_id: m.face_id, nome: m.nome,
        tipo: (String(m.tipo ?? '').toLowerCase() === 'funcionario' ? 'funcionario' : 'morador') as CategoriaPessoa,
      })),
      ...visitantes.map((v: any) => ({
        fonte: 'visitante' as const, id: v.id, face_id: v.face_id, nome: v.nome,
        tipo: (v.is_prestador === 1 ? 'prestador' : 'visitante') as CategoriaPessoa,
      })),
      ...prestadores.map((p: any) => ({ fonte: 'prestador' as const, id: p.id, face_id: p.face_id, nome: p.nome, tipo: 'funcionario' as CategoriaPessoa })),
      ...pessoas.map((p: any) => ({
        fonte: 'pessoa' as const, id: p.id, face_id: p.face_id, nome: p.nome, tipo: categoriaDaPessoa(p),
      })),
    ];
    return todas.filter((p) => !!p.face_id && this.categoriaAutorizada(permitidas, p.tipo));
  }

  /**
   * Conferência de um facial × nuvem (suporte remoto, Fase 3; regras do spec da etapa 2): lista quem
   * está no aparelho, compara com as esperadas e com o banco. `corrigir: false` só informa.
   * `corrigir: true` remove as sobras (regra da varredura de fantasmas) e regrava as faltantes só
   * neste facial, em sequência, até `limite` (100); aparelho vazio com esperadas recebe a carga
   * completa só dele. Falha na listagem → `erro` e nada muda. Usa o lock `facial:conferir:{id}`,
   * o mesmo da varredura horária: ocupado → `erro`, nada muda.
   */
  async conferirDispositivo(
    deviceId: number,
    opts: { corrigir: boolean; limite?: number },
  ): Promise<ResultadoConferencia> {
    const vazio = (erro?: string): ResultadoConferencia => ({
      noAparelho: 0, esperadas: 0, faltando: [], sobrando: [], faltandoTotal: 0, sobrandoTotal: 0,
      regravadas: 0, revogadas: 0, removidas: 0, recargaCompleta: false, ...(erro ? { erro } : {}),
    });
    if (FACIAL_DISABLED) return vazio('integração facial desligada');
    if (!this.prisma.isConnected) return vazio('banco indisponível');
    const device: any = await this.prisma.facial_Devices.findUnique({ where: { id: Number(deviceId) } });
    if (!device || device.ativo !== 1) return vazio('aparelho não encontrado ou desativado');
    if (device.tipo !== 'facial' || !FABRICANTES_COM_LISTAGEM.includes(device.fabricante)) return vazio('aparelho sem listagem');
    try {
      const r = await comLock(
        this.prisma,
        `facial:conferir:${device.id}`,
        () => this.conferirComLock(device, opts, vazio),
        { duracaoMaximaMs: LOCK_CONFERIR_DURACAO_MS },
      );
      return r.obtido ? r.valor : vazio('conferência em andamento neste aparelho');
    } catch (e: any) {
      this.logger.warn(`Conferência do device ${device.id} falhou: ${mascararCredencial(e?.message ?? e)}`);
      return vazio(`falha na conferência: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }

  private async conferirComLock(
    device: any,
    opts: { corrigir: boolean; limite?: number },
    vazio: (erro?: string) => ResultadoConferencia,
  ): Promise<ResultadoConferencia> {
    const config = this.toConfig(device);
    let ids: string[];
    try {
      ids = (await this.client.listUserIds(config)).map(String);
    } catch (e: any) {
      // Lista incompleta nunca remove nem regrava.
      return vazio(`falha ao listar o aparelho: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    const noAparelho = new Set(ids);
    const sobras = ids.length ? await this.analisarSobras(device, ids) : null;
    const fantasmas = sobras?.fantasmas ?? [];
    const esperadas = await this.pessoasEsperadasNoDispositivo(device);
    const faltando = esperadas.filter((p) => !noAparelho.has(p.face_id));
    const r: ResultadoConferencia = {
      noAparelho: ids.length,
      esperadas: esperadas.length,
      faltando: faltando.slice(0, MAX_ITENS_CONFERENCIA).map((p) => ({ face_id: p.face_id, nome: p.nome, tipo: p.tipo })),
      sobrando: fantasmas.slice(0, MAX_ITENS_CONFERENCIA),
      faltandoTotal: faltando.length,
      sobrandoTotal: fantasmas.length,
      regravadas: 0,
      revogadas: 0,
      removidas: 0,
      recargaCompleta: false,
    };
    if (!opts.corrigir) return r;

    if (ids.length === 0) {
      // Aparelho zerado/trocado: carga completa só dele. Sem esperadas (condomínio novo) nada a fazer.
      if (esperadas.length === 0) return r;
      const carga: any = await this.syncAllForCondominio(device.id_condominio, { onlyPending: false, deviceIds: [device.id] });
      if (carga?.started) {
        // A auditoria é a do pedido de suporte ("… corrigiu os cadastros … (recarga completa iniciada, …)").
        r.recargaCompleta = true;
        this.logger.log(`Conferência device ${device.id}: aparelho vazio — recarga completa iniciada (${esperadas.length} esperada(s))`);
      } else if (carga?.alreadyRunning) {
        r.erro = 'recarga do condomínio já em andamento — confira de novo em alguns minutos';
      }
      return r;
    }

    if (fantasmas.length) {
      const { remover, aguardando } = await this.separarSobrasSemPessoa(device, fantasmas);
      r.sobrandoAguardando = aguardando.slice(0, MAX_ITENS_CONFERENCIA);
      r.sobrandoAguardandoTotal = aguardando.length;
      if (remover.length) {
        try {
          r.removidas = await this.removerEAuditarFantasmas(config, device, remover, 'Sistema (conferência)');
        } catch (e: any) {
          // Remoção parcial (agente ok:false com `removidos`): o que saiu conta e já foi auditado.
          const parcial = Number(e?.removidosAuditados);
          if (Number.isFinite(parcial) && parcial > 0) r.removidas = parcial;
          r.erro = `falha ao remover as sobras: ${String(e?.message ?? e).slice(0, 200)}`;
        }
      }
    }

    const limite = Math.max(0, Math.floor(opts.limite ?? LIMITE_REGRAVACOES_POR_RODADA));
    // Carga restrita: falha neste facial não rebaixa quem já está 'synced' nos outros.
    const optsSync = { deviceIds: [device.id], cargaRestrita: true };
    const ate = Date.now() + PRAZO_REGRAVACOES_CONFERENCIA_MS;
    for (const p of faltando.slice(0, limite)) {
      if (Date.now() > ate) break;
      try {
        const res: any =
          p.fonte === 'morador' ? await this.syncMorador(p.id, optsSync)
          : p.fonte === 'visitante' ? await this.syncVisitante(p.id, optsSync)
          : p.fonte === 'prestador' ? await this.syncPrestadorServico(p.id, optsSync)
          : await this.syncPessoa(p.id, optsSync);
        // ok com `removed`: o sync reavaliou e tirou a pessoa (sem direito) — não é regravação.
        if (res?.ok === true && res?.removed) r.revogadas++;
        else if (res?.ok === true && !res?.skipped) r.regravadas++;
      } catch (e: any) {
        // A função de envio já marca o status da pessoa: loga e segue.
        this.logger.warn(`Conferência device ${device.id}: regravar ${p.face_id} falhou: ${e?.message ?? e}`);
      }
    }
    return r;
  }

  /**
   * Varredura de fantasmas biométricos (de hora em hora): lista UserIDs no
   * terminal e compara com os face_ids das TRÊS fontes de pessoa no banco
   * (moradores, visitantes e prestadores_servico). Remove qualquer biometria
   * órfã — é a rede de segurança que garante que um rosto EXCLUÍDO pare de
   * abrir a porta mesmo quando o unsync do delete não chegou ao aparelho
   * (agente/terminal offline no instante do delete → registro some do banco e
   * o re-sync normal nunca mais o alcança). Roda de hora em hora (não só às 3h)
   * para fechar a janela de ~24h em que o fantasma continuava abrindo.
   */
  private async tickFantasmas() {
    if (!this.prisma.isConnected) return;
    const resultado = new Map<
      number,
      {
        terminaisVarridos: number;
        terminaisComFalha: { id: number; nome: string; erro: string }[];
      }
    >();

    try {
      // Toda marca capaz de LISTAR pessoas no aparelho entra na varredura —
      // não só a linha RPC2 (Intelbras/Dahua). Sem Hikvision e Control iD aqui,
      // um rosto excluído com o agente offline continuava abrindo a porta
      // nessas marcas para sempre: a varredura é a única rede de segurança.
      const devices = await this.prisma.facial_Devices.findMany({
        where: {
          ativo: 1,
          tipo: 'facial',
          fabricante: { in: [...FABRICANTES_COM_LISTAGEM] },
        },
      });

      for (const device of devices) {
        let res = resultado.get(device.id_condominio);
        if (!res) {
          res = { terminaisVarridos: 0, terminaisComFalha: [] };
          resultado.set(device.id_condominio, res);
        }
        const r = res;
        let varrido = false;
        try {
          // Mesmo lock da conferência do suporte (conferirDispositivo): as duas nunca removem/regravam
          // no mesmo aparelho em paralelo. Ocupado = a conferência está nele agora; a próxima hora varre.
          const lock = await comLock(
            this.prisma,
            `facial:conferir:${device.id}`,
            async () => {
              const config = this.toConfig(device);
              const idsNoAparelho = await this.client.listUserIds(config);
              // A6 das credenciais (ID = PIN) pelo banco: a listagem do Hikvision/Control iD não traz os
              // numéricos, então as linhas ativas deste aparelho cuja visita não as permite mais saem
              // pelo sync da pessoa, estejam ou não na listagem (minor T4).
              await this.revogarCredenciaisIndevidas(device, await this.credenciaisFacial.ativasDoDevice(device.id));
              if (idsNoAparelho.length === 0) {
                // Lista vazia: nada a remover, o aparelho respondeu — conta como varrido.
                await this.confirmarFantasmas(device.id, []);
                r.terminaisVarridos++;
                return;
              }

              const sobras = await this.analisarSobras(device, idsNoAparelho);
              // Dahua/Intelbras listam todos os IDs: o inventário é reconciliado (sai o que sumiu).
              if (sobras.listaTemPin) await this.registrarIdsAlheios(device, sobras.alheios, true);

              // A6: quem ainda existe no banco mas não pode mais ter rosto
              // (revogado, vencido, bloqueado) também sai — pelo sync da pessoa.
              await this.revogarRostosIndevidos(device.id, sobras.linhas);

              // Dois avistamentos com 30 min de distância (corrida com o cadastro): na primeira vez o
              // candidato só é anotado.
              const fantasmas = await this.confirmarFantasmas(device.id, sobras.fantasmas);
              if (fantasmas.length === 0) {
                r.terminaisVarridos++;
                return;
              }

              // Credencial nossa que já constava como removida e ainda estava no aparelho sai agora (a
              // linha já está 'removida': nada a marcar). Remoção parcial é auditada e o aparelho
              // fica como falho (o resto sai na próxima varredura).
              await this.removerEAuditarFantasmas(config, device, fantasmas, 'Sistema (varredura horária)');
              varrido = true;
              r.terminaisVarridos++;
            },
            { duracaoMaximaMs: LOCK_CONFERIR_DURACAO_MS },
          );
          if (!lock.obtido) {
            this.logger.log(`tickFantasmas device ${device.id}: conferência em andamento neste aparelho — fica para a próxima varredura`);
          }
        } catch (e: any) {
          this.logger.warn(
            `tickFantasmas device ${device.id}: ${e?.message ?? e}`,
          );
          // Falha na auditoria depois da remoção não invalida a varredura.
          if (!varrido) {
            r.terminaisComFalha.push({
              id: device.id,
              nome: device.nome,
              erro: String(e?.message ?? e).slice(0, 200),
            });
          }
        }
      }
      const terminouEm = new Date();
      for (const [idCondominio, r] of resultado) {
        await this.estado.definir(`facial:fantasmas:${idCondominio}`, { terminouEm, ...r }, FANTASMAS_TTL_MS);
      }
      // O findMany respondeu: condomínio sem terminal listável nesta rodada
      // (terminal removido/desativado) não pode manter alerta antigo para sempre.
      for (const e of await this.estado.listarPorPrefixo('facial:fantasmas:')) {
        const idCondominio = Number(e.chave.slice('facial:fantasmas:'.length));
        if (!resultado.has(idCondominio)) {
          await this.estado.remover(e.chave);
        }
      }
    } catch (e: any) {
      this.logger.warn(`tickFantasmas erro: ${e?.message ?? e}`);
    }
  }

  /**
   * Contadores do status de sincronização facial dos moradores do condomínio —
   * para o portal mostrar o progresso do back-fill (X enviados, Y pendentes).
   */
  async getSyncStatus(idCondominio: number) {
    if (!this.prisma.isConnected) {
      return {
        synced: 0,
        pending: 0,
        error: 0,
        aguardando_aceite: 0,
        semFoto: 0,
        comFoto: 0,
        total: 0,
        running: false,
      };
    }
    // Conta moradores E visitantes/prestadores (ativos = sem data_saida), pois
    // todos sincronizam rosto no aparelho. Antes só contava moradores.
    const vis = { id_condominio: idCondominio, data_saida: null };
    const [
      mSynced,
      mError,
      mComFoto,
      mTotal,
      vSynced,
      vError,
      vComFoto,
      vTotal,
    ] = await Promise.all([
      this.prisma.moradores.count({
        where: { id_condominio: idCondominio, face_sync_status: 'synced' },
      }),
      this.prisma.moradores.count({
        where: { id_condominio: idCondominio, face_sync_status: 'error' },
      }),
      this.prisma.moradores.count({
        where: { id_condominio: idCondominio, foto_pessoa: { not: null } },
      }),
      this.prisma.moradores.count({ where: { id_condominio: idCondominio } }),
      this.prisma.visitantes.count({
        where: { ...vis, face_sync_status: 'synced' },
      }),
      this.prisma.visitantes.count({
        where: { ...vis, face_sync_status: 'error' },
      }),
      this.prisma.visitantes.count({
        where: { ...vis, foto_pessoa: { not: null } },
      }),
      this.prisma.visitantes.count({ where: vis }),
    ]);
    const synced = mSynced + vSynced;
    const errorBruto = mError + vError;
    const comFoto = mComFoto + vComFoto;
    const total = mTotal + vTotal;
    // Pendente = tem foto mas ainda não está 'synced' nem em 'error'.
    const pendingBruto = Math.max(comFoto - synced - errorBruto, 0);
    // Morador com foto que ainda não autorizou a biometria no app não está "pendente" nem "com erro":
    // espera o aceite (o syncMorador o pula). O aceite dele dispara o envio.
    let aguardando = 0;
    let aguardandoComErro = 0;
    try {
      const rows = await this.prisma.moradores.findMany({
        where: {
          id_condominio: idCondominio,
          foto_pessoa: { not: null },
          // NULL = foto recém-colocada; `NOT synced` sozinho a deixaria de fora no SQL.
          OR: [{ face_sync_status: null }, { face_sync_status: { not: 'synced' } }],
        },
        select: { id_user: true, face_sync_status: true, face_sync_error: true },
      });
      const aguardam = await this.moradoresAguardandoAceite(rows);
      for (const r of rows) {
        if (!aguardam(r)) continue;
        aguardando++;
        if (r.face_sync_status === 'error') aguardandoComErro++;
      }
    } catch (e: any) {
      this.logger?.warn(`getSyncStatus: aceite de biometria não lido: ${e?.message ?? e}`);
    }
    const error = Math.max(errorBruto - aguardandoComErro, 0);
    const pending = Math.max(pendingBruto - (aguardando - aguardandoComErro), 0);
    return {
      synced,
      pending,
      error,
      aguardando_aceite: aguardando,
      semFoto: total - comFoto,
      comFoto,
      total,
      running: !!(await this.estado.obter(`facial:bulk:${idCondominio}`)),
    };
  }

  /**
   * Lista por PESSOA o status de sincronização facial (com motivo legível), para
   * o portal mostrar QUEM está pendente/erro — não só os números. Ordena erros e
   * pendentes primeiro. Inclui quem tem foto OU face_id (pega órfãos também).
   */
  async listSyncPessoas(idCondominio: number) {
    if (!this.prisma.isConnected) return [];
    const where = {
      OR: [{ foto_pessoa: { not: null } }, { face_id: { not: null } }],
    };
    const [moradores, visitantes] = await Promise.all([
      this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio, ...where },
        select: {
          id: true,
          id_user: true,
          nome: true,
          tipo: true,
          foto_pessoa: true,
          face_sync_status: true,
          face_sync_error: true,
        },
      }),
      this.prisma.visitantes.findMany({
        where: { id_condominio: idCondominio, data_saida: null, ...where },
        select: {
          id: true,
          nome: true,
          is_prestador: true,
          foto_pessoa: true,
          face_sync_status: true,
          face_sync_error: true,
        },
      }),
    ]);

    let aguardaAceite: ((m: any) => boolean) | null = null;
    try {
      aguardaAceite = await this.moradoresAguardandoAceite(moradores);
    } catch (e: any) {
      this.logger?.warn(`listSyncPessoas: aceite de biometria não lido: ${e?.message ?? e}`);
    }

    const lista: Array<{
      tipo: 'morador' | 'visitante';
      categoria: string;
      id: number;
      nome: string | null;
      tem_foto: boolean;
      status: string;
      motivo: string;
      motivo_detalhado: string | null;
    }> = [
      ...moradores.map((m) => {
        // Não distingue "recusou" de "não respondeu": biometria é dado sensível.
        const espera = !!aguardaAceite && aguardaAceite(m);
        return {
          tipo: 'morador' as const,
          categoria:
            m.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador',
          id: m.id,
          nome: m.nome,
          tem_foto: !!m.foto_pessoa,
          status: espera
            ? 'aguardando_aceite'
            : this.statusPessoa(m.face_sync_status, !!m.foto_pessoa),
          motivo: espera
            ? 'Aguardando o morador autorizar a biometria no app.'
            : this.motivoSync(m.face_sync_status, !!m.foto_pessoa),
          motivo_detalhado: espera ? null : m.face_sync_error,
        };
      }),
      ...visitantes.map((v) => ({
        tipo: 'visitante' as const,
        categoria: v.is_prestador === 1 ? 'prestador' : 'visitante',
        id: v.id,
        nome: v.nome,
        tem_foto: !!v.foto_pessoa,
        status: this.statusPessoa(v.face_sync_status, !!v.foto_pessoa),
        motivo: this.motivoSync(v.face_sync_status, !!v.foto_pessoa),
        motivo_detalhado: v.face_sync_error,
      })),
    ];

    const ordem: Record<string, number> = {
      error: 0,
      pending: 1,
      aguardando_aceite: 2,
      no_photo: 3,
      synced: 4,
    };
    lista.sort((a, b) => (ordem[a.status] ?? 9) - (ordem[b.status] ?? 9));
    return lista;
  }

  /**
   * Predicado "este morador espera o aceite da biometria": tem foto, ainda não está 'synced' e o
   * titular não autorizou (sem registro, recusa ou revogação do operador). Lança se a consulta de
   * consentimentos falhar (o chamador decide ignorar o aviso).
   */
  private async moradoresAguardandoAceite(
    rows: Array<{ id_user?: number | null }>,
  ): Promise<(m: any) => boolean> {
    const ids = rows.map((r) => r.id_user).filter((v): v is number => v != null);
    const autorizados = await this.consentimentos.biometriaAutorizadaPorUsuario(ids);
    return (m) =>
      (m.foto_pessoa === undefined || !!m.foto_pessoa) &&
      m.face_sync_status !== 'synced' &&
      (m.id_user == null ||
        m.face_sync_error === REVOGADO_PELO_OPERADOR ||
        autorizados.get(m.id_user) !== true);
  }

  private statusPessoa(
    faceSyncStatus: string | null,
    temFoto: boolean,
  ): 'synced' | 'error' | 'pending' | 'no_photo' {
    if (faceSyncStatus === 'synced') return 'synced';
    if (faceSyncStatus === 'error') return 'error';
    if (!temFoto) return 'no_photo';
    return 'pending';
  }

  private motivoSync(faceSyncStatus: string | null, temFoto: boolean): string {
    const s = this.statusPessoa(faceSyncStatus, temFoto);
    if (s === 'synced') return 'Enviado ao aparelho.';
    if (s === 'error')
      return 'Foto recusada pelo aparelho (rosto não detectado). Troque a foto.';
    if (s === 'no_photo') return 'Sem foto cadastrada.';
    return 'Aguardando envio (terminal ou agente).';
  }

  // ---------- Webhook ----------

  async processWebhook(token: string, payload: WebhookEventDto) {
    const device = await this.prisma.facial_Devices.findFirst({
      // Condomínio desligado no CRM não registra mais eventos (pentest P-11).
      where: { webhook_token: token, ativo: 1, condominio: { ativo: 1 } },
    });
    if (!device) throw new UnauthorizedException('Token de webhook inválido');
    // O Guarita já decide e abre o portão sozinho: um evento dele por aqui
    // passaria pela ponte leitor→abertura e acionaria botoeiras/catracas. O
    // evento do Guarita entra só pela rota própria (GuaritaAgenteController),
    // que registra e nunca aciona.
    if (device.tipo === TIPO_GUARITA) {
      throw new BadRequestException('O Módulo Guarita não envia eventos por webhook.');
    }
    return this.runWebhook(device, payload);
  }

  /**
   * Ingestão de evento de acesso vinda do Agente Local (modo condomínio).
   *
   * Aparelhos Dahua/Intelbras não fazem push HTTP para uma URL arbitrária: o
   * Agente Local assina o stream de eventos do aparelho (eventManager.cgi) e
   * repassa cada acesso por aqui. Autentica pelo token do condomínio (o mesmo
   * usado no poll) e confina o evento ao device daquele tenant. Reusa toda a
   * resolução de pessoa/regra do webhook.
   */
  async processAgentEvent(
    agentToken: string,
    deviceId: number,
    payload: WebhookEventDto,
  ) {
    if (!Number.isInteger(deviceId)) {
      throw new BadRequestException('deviceId inválido');
    }
    const agente = await this.resolveAgente(agentToken);
    // Token de dispositivo (agente antigo) só fala pelo próprio dispositivo.
    if (agente.viaTokenDispositivo && deviceId !== agente.idDispositivo) {
      throw new UnauthorizedException('Dispositivo inválido para este agente');
    }
    const idCondominio = agente.idCondominio;
    const device = await this.prisma.facial_Devices.findFirst({
      where: { id: deviceId, ativo: 1 },
    });
    if (!device || device.id_condominio !== idCondominio) {
      throw new UnauthorizedException('Dispositivo inválido para este agente');
    }
    // Só terminal facial e câmera LPR geram eventos por este canal; rejeita o
    // resto para não virar vetor de injeção de acessos em leitores de outro
    // tipo. LPR entra aqui porque as câmeras Intelbras/Dahua/Hikvision não
    // fazem push para URL arbitrária — quem lê o log delas é o Agente Local.
    if (device.tipo !== 'facial' && device.tipo !== 'lpr') {
      throw new BadRequestException(
        'Endpoint de evento é só para terminal facial ou câmera LPR',
      );
    }
    // Evento sem credencial reconhecida não vira acesso — descarta cedo (evita
    // poluir o histórico com "desconhecido" via chamadas forjadas/vazias).
    const credencial =
      payload.external_id ?? payload.person_id ?? payload.placa;
    if (!credencial) {
      throw new BadRequestException('Evento sem identificador de pessoa');
    }
    return this.runWebhook(device, payload);
  }

  /**
   * Descobre de quem é a placa lida pela câmera LPR.
   *
   * Duas fontes, nesta ordem:
   *  1. Veiculos  — carro do morador, cadastro permanente.
   *  2. Vagas     — liberação temporária (visitante/inquilino), que só vale
   *                 dentro da janela inicio/fim. Fora dela a placa não abre.
   *
   * A vaga sempre tem titular (coluna obrigatória), então há a quem atribuir o
   * acesso mesmo quando ela não aponta visitante nem beneficiário — sem isso o
   * acesso cairia em "não identificado" e seria negado.
   */
  private async resolverPlaca(
    placaNormalizada: string,
    idCondominio: number,
    quando: Date,
  ): Promise<{
    tipoPessoa: 'morador' | 'visitante' | 'prestador' | 'funcionario';
    idPessoa: number;
    nomePessoa: string;
    /** Tabela de `idPessoa` (colunas tipadas do evento). */
    espaco: EspacoPessoa;
    /** Visita da vaga, quando a vaga aponta uma (vai em `id_visita` do evento). */
    idVisita?: number;
  } | { negada: string; nomePessoa: string } | null> {
    const variantes = variantesPlaca(placaNormalizada);
    if (variantes.length === 0) return null;

    const veiculos = await this.prisma.veiculos.findMany({
      where: {
        id_condominio: idCondominio,
        ativo: 1,
        placa: { in: variantes },
      },
      include: { morador: true },
      take: 5,
    });
    // A mesma placa escrita de dois jeitos ("ABC1D23" e "ABC-1D23") pode estar
    // em veículos de moradores diferentes: não dá para dizer quem chegou, então
    // não abre para "o primeiro que o banco devolver".
    const donos = new Set(
      veiculos.filter((v) => v.morador).map((v) => v.morador!.id),
    );
    if (donos.size > 1) {
      this.logger.warn(
        `LPR: placa ${placaNormalizada} casa com veículos de ${donos.size} moradores no condomínio ${idCondominio} — acesso negado por ambiguidade`,
      );
      return null;
    }
    const veiculo = veiculos.find((v) => v.morador);
    if (veiculo?.morador) {
      const m = veiculo.morador;
      // Decisão 3 (a): só morador com vínculo ATUAL com a unidade abre pela placa.
      if (!(await moradorComVinculoAtual(this.prisma as any, m, idCondominio, quando))) {
        return { negada: 'Placa de morador sem vínculo atual com a unidade', nomePessoa: m.nome };
      }
      return {
        tipoPessoa:
          m.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador',
        idPessoa: m.id,
        nomePessoa: m.nome,
        espaco: 'morador',
      };
    }

    const vaga = await this.prisma.vagas.findFirst({
      where: {
        id_condominio: idCondominio,
        ativo: 1,
        placa: { in: variantes },
        AND: [
          { OR: [{ inicio: null }, { inicio: { lte: quando } }] },
          { OR: [{ fim: null }, { fim: { gte: quando } }] },
        ],
      },
      include: {
        visitante: true,
        visita: { include: { pessoa: true } },
        beneficiario: true,
        titular: true,
      },
    });
    if (!vaga) return null;

    if (vaga.visita?.pessoa) {
      return {
        tipoPessoa: vaga.visita.is_prestador === 1 ? 'prestador' : 'visitante',
        idPessoa: vaga.visita.pessoa.id,
        nomePessoa: vaga.visita.pessoa.nome,
        espaco: 'pessoa',
        idVisita: vaga.visita.id,
      };
    }
    if (vaga.visitante) {
      return {
        tipoPessoa: vaga.visitante.is_prestador === 1 ? 'prestador' : 'visitante',
        idPessoa: vaga.visitante.id,
        nomePessoa: vaga.visitante.nome,
        espaco: 'visitante_legado',
      };
    }
    const morador = vaga.beneficiario ?? vaga.titular;
    if (!morador) return null;
    if (!(await moradorComVinculoAtual(this.prisma as any, morador, idCondominio, quando))) {
      return { negada: 'Placa de morador sem vínculo atual com a unidade', nomePessoa: morador.nome };
    }
    return {
      tipoPessoa:
        morador.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador',
      idPessoa: morador.id,
      nomePessoa: morador.nome,
      espaco: 'morador',
    };
  }

  /**
   * Descobre de quem é a tag lida (RFID/UHF). Fontes, nesta ordem:
   *  1. Moradores.tag_rfid — tag pessoal;
   *  2. Tags               — tag do veículo: precisa estar ATIVA e ligada a um
   *                          veículo ativo; vale para o morador dono do carro;
   *  3. Visitantes/Visitas — tag entregue ao visitante/prestador.
   *
   * O código é comparado por variantes (`gruposCodigoTag`), porque o leitor e o
   * cadastro escrevem o mesmo cartão de jeitos diferentes. A igualdade exata
   * tem prioridade; as formas convertidas (decimal x hex x Wiegand 26) só
   * valem se a exata não achar ninguém — e, se casarem com mais de um
   * cadastro diferente, o acesso é negado por ambiguidade.
   *
   * Código exato que existe mas não vale (Tag bloqueada ou sem veículo ativo)
   * é NEGADO ali (`negada`, com o motivo): seguir para as formas convertidas
   * abria o portão como o dono de OUTRA tag ("1234" bloqueada → hex 0x1234 =
   * "4660" de outro morador). Código exato em pessoas diferentes (tag pessoal
   * de um e tag do carro de outro, ou dois moradores) também é ambiguidade.
   */
  private async resolverTag(
    tagLida: string,
    idCondominio: number,
    evento: string,
  ): Promise<
    | { ambigua: true }
    | { negada: string }
    | {
        tipoPessoa: 'morador' | 'visitante' | 'prestador' | 'funcionario';
        idPessoa: number;
        nomePessoa: string;
        espaco: EspacoPessoa;
        visita: any | null;
        whereVisita: CredencialVisitaWhere | null;
      }
    | null
  > {
    const { exatas, convertidas } = gruposCodigoTag(tagLida);
    if (exatas.length === 0) return null;

    const comoMorador = (m: { id: number; nome: string; tipo?: string | null }) => ({
      tipoPessoa:
        m.tipo?.toLowerCase() === 'funcionario'
          ? ('funcionario' as const)
          : ('morador' as const),
      idPessoa: m.id,
      nomePessoa: m.nome,
      espaco: 'morador' as const,
      visita: null,
      whereVisita: null,
    });
    const donosDeVeiculo = async (codigos: string[]) => {
      const tags = await this.prisma.tags.findMany({
        where: {
          id_condominio: idCondominio,
          ativo: 1,
          codigo: { in: codigos },
          veiculos: { some: { ativo: 1, id_condominio: idCondominio } },
        },
        include: {
          veiculos: {
            where: { ativo: 1, id_condominio: idCondominio },
            include: { morador: true },
          },
        },
      });
      const donos = new Map<number, { id: number; nome: string; tipo?: string | null }>();
      for (const tag of tags) {
        for (const veiculo of tag.veiculos) {
          // Defesa em profundidade: Veiculos.id_tag/id_morador referenciam só
          // por id — o dono tem de ser deste condomínio.
          if (veiculo.morador && veiculo.morador.id_condominio === idCondominio) {
            donos.set(veiculo.morador.id, veiculo.morador);
          }
        }
      }
      return [...donos.values()];
    };
    const comoVisitante = async (codigos: string[], soNaoEncerrada = false) => {
      const whereVisita: CredencialVisitaWhere = {
        tag_rfid: { in: codigos },
        id_condominio: idCondominio,
        ...(soNaoEncerrada ? { OR: VISITA_NAO_ENCERRADA } : {}),
      };
      const r = await this.resolverVisitantePorCredencial(whereVisita, evento);
      if (!r) return null;
      return {
        tipoPessoa: r.isPrestador ? ('prestador' as const) : ('visitante' as const),
        idPessoa: r.idPessoa,
        nomePessoa: r.nome,
        espaco: r.espaco,
        visita: r.visita,
        whereVisita,
      };
    };

    // --- 1ª passada: igualdade exata (normalizado ou o texto como chegou).
    // Tag pessoal e tag de veículo são conferidas JUNTAS: o mesmo código em
    // pessoas diferentes (dois moradores; tag pessoal de um e tag do carro de
    // outro) não diz quem passou — nega, em vez de "vence o primeiro".
    const moradoresExatos = await this.prisma.moradores.findMany({
      where: { tag_rfid: { in: exatas }, id_condominio: idCondominio },
    });
    const donos = await donosDeVeiculo(exatas);
    const pessoasExatas = new Map<number, { id: number; nome: string; tipo?: string | null }>();
    for (const m of moradoresExatos) pessoasExatas.set(m.id, m);
    for (const d of donos) if (!pessoasExatas.has(d.id)) pessoasExatas.set(d.id, d);
    if (pessoasExatas.size > 1) return { ambigua: true };
    if (pessoasExatas.size === 1) return comoMorador([...pessoasExatas.values()][0]);

    const visitante = await comoVisitante(exatas);
    if (visitante) return visitante;

    // O código EXATO existe em Tags mas não identificou ninguém acima: está
    // bloqueada ou sem veículo ativo. Nega aqui — a 2ª passada casaria as
    // formas convertidas com o cadastro de outra pessoa.
    const tagsExatas = await this.prisma.tags.findMany({
      where: { id_condominio: idCondominio, codigo: { in: exatas } },
      select: { ativo: true },
    });
    if (tagsExatas.length > 0) {
      return {
        negada: tagsExatas.some((t) => t.ativo !== 1)
          ? 'Tag bloqueada'
          : 'Tag sem veículo ativo',
      };
    }

    // --- 2ª passada: formas convertidas, só se forem inequívocas.
    if (convertidas.length === 0) return null;

    const moradoresConv = await this.prisma.moradores.findMany({
      where: { tag_rfid: { in: convertidas }, id_condominio: idCondominio },
    });
    const donosConv = await donosDeVeiculo(convertidas);
    // Visitante: a mesma tag fica gravada em várias visitas (e é reaproveitada
    // entre pessoas), então a identidade aqui é o CÓDIGO gravado, não a linha.
    // Só visita NÃO encerrada conta como cadastro: a tag devolvida por quem já
    // saiu não pode identificar (nem tornar ambígua) uma leitura convertida.
    const whereConv = {
      tag_rfid: { in: convertidas },
      id_condominio: idCondominio,
      OR: VISITA_NAO_ENCERRADA,
    };
    const linhasVisita: Array<{ tag_rfid: string | null }> = pessoasMigrationEnabled(
      this.prisma,
    )
      ? await this.prisma.visitas.findMany({
          where: whereConv,
          select: { tag_rfid: true },
        })
      : await this.prisma.visitantes.findMany({
          where: whereConv,
          select: { tag_rfid: true },
        });

    const cadastros = new Set<string>();
    for (const m of moradoresConv) cadastros.add(`morador:${m.id}`);
    for (const d of donosConv) cadastros.add(`morador:${d.id}`);
    for (const v of linhasVisita) {
      cadastros.add(`visita:${(v.tag_rfid ?? '').trim().toUpperCase()}`);
    }
    if (cadastros.size > 1) return { ambigua: true };

    if (moradoresConv.length > 0) return comoMorador(moradoresConv[0]);
    if (donosConv.length > 0) return comoMorador(donosConv[0]);
    if (linhasVisita.length > 0) return comoVisitante(convertidas, true);
    return null;
  }

  /** Opção "QR no app" do condomínio; sem o serviço de credenciais, desligada. */
  private async qrAppHabilitado(idCondominio: number): Promise<boolean> {
    if (!this.credenciais) return false;
    return this.credenciais.qrAppHabilitado(idCondominio);
  }

  /**
   * Contenção de ruído: true se esta negação de código dinâmico deve virar
   * evento. `reuso`, `expirado` e os demais motivos sempre gravam; formato/
   * assinatura/desconhecida gravam no máximo um a cada JANELA_RUIDO_QR_MS
   * por leitor.
   */
  private gravarNegacaoQr(idDevice: number, motivo: string): boolean {
    if (!MOTIVOS_RUIDO_QR.has(motivo)) return true;
    const agora = Date.now();
    const ultimo = this.ruidoQrGravadoEm.get(idDevice);
    if (ultimo !== undefined && agora - ultimo < JANELA_RUIDO_QR_MS) return false;
    this.ruidoQrGravadoEm.set(idDevice, agora);
    if (this.ruidoQrGravadoEm.size > 1000) {
      for (const [id, t] of this.ruidoQrGravadoEm) {
        if (agora - t >= JANELA_RUIDO_QR_MS) this.ruidoQrGravadoEm.delete(id);
      }
    }
    return true;
  }

  /**
   * PIN/QR no facial (spec 2026-12-13, §5.4): o aparelho decide sozinho e já abriu quando o evento de
   * senha/cartão/QR chega. Se a nuvem recusa (bloqueio, validade, liberação, regra…), o evento negado
   * já foi gravado com o motivo; aqui a credencial sai daquele aparelho e a portaria é avisada.
   * O rosto segue como hoje (sem remoção imediata).
   */
  private async runWebhook(
    device: NonNullable<
      Awaited<ReturnType<PrismaService['facial_Devices']['findFirst']>>
    >,
    payload: WebhookEventDto,
  ) {
    const ctx: { credencialFacial?: CredencialFacialDoEvento } = {};
    try {
      return await this.runWebhookInterno(device, payload, ctx);
    } catch (err) {
      const c = ctx.credencialFacial;
      if (
        c &&
        c.aparelhoAbriu &&
        c.metodo !== 'face' &&
        (err instanceof BadRequestException || err instanceof NotFoundException)
      ) {
        await this.reagirRecusaDaCredencialFacial(device, c, err.message);
      }
      throw err;
    }
  }

  /**
   * O aparelho abriu pela senha/cartão/QR e a nuvem recusou: re-sincroniza a pessoa naquele aparelho
   * (a credencial sai se a visita não a permite mais) e avisa a portaria pelo canal de alerta da
   * negação (tempo real + plantão). Nunca lança; o PIN não vai para o aviso nem para log.
   */
  private async reagirRecusaDaCredencialFacial(
    device: { id: number; id_condominio: number; nome: string },
    c: CredencialFacialDoEvento,
    motivo: string,
  ): Promise<void> {
    // Re-sync da pessoa SÓ neste aparelho (decisão 10 do controle): a credencial sai se não deve mais
    // existir (visita bloqueada, vencida, encerrada…); visita ainda válida — recusada por horário,
    // saída sem entrada etc. — fica com ela. Em segundo plano, como os demais re-syncs do webhook.
    void this.syncPessoa(c.idPessoa, { deviceIds: [device.id] }).catch((e: any) =>
      this.logger.warn(
        `PIN/QR no facial: re-sync da pessoa ${c.idPessoa} no device ${device.id} falhou: ${mascararCredencial(e?.message ?? e)}`,
      ),
    );
    const nome = (device.nome ?? '').trim() || `terminal ${device.id}`;
    const como = c.metodo === 'senha' ? 'PIN' : 'QR';
    const corpo =
      `${nome}: o terminal abriu pelo ${como} do visitante (visita #${c.idVisita}), mas a regra recusou ` +
      `(${mascararCredencial(String(motivo ?? '').replace(/^Acesso negado:\s*/, ''))}). Confira quem passou.`;
    try {
      this.realtimeGw?.emitirPortaria(device.id_condominio, 'alerta:novo', {
        // Negativo (não é linha de Alertas), por visita: não colide com o da trava (-id do leitor).
        id: -c.idVisita,
        id_condominio: device.id_condominio,
        tipo: 'credencial_facial_fora_da_regra',
        descricao: `Abriu fora da regra — ${corpo}`,
        created_at: new Date(),
      });
    } catch (e: any) {
      this.logger.warn(`PIN/QR no facial: aviso em tempo real falhou (${e?.message ?? e})`);
    }
    const plantao = this.alertaPlantao;
    if (plantao) {
      void Promise.resolve()
        .then(() =>
          plantao.avisar({
            idCondominio: device.id_condominio,
            chave: `credencial_facial_fora_da_regra:device:${device.id}:visita:${c.idVisita}`,
            titulo: 'Portão abriu fora da regra (PIN/QR no facial)',
            corpo,
            dados: { tipo: 'credencial_facial_fora_da_regra', id_device: String(device.id), id_visita: String(c.idVisita) },
          }),
        )
        .catch((e: any) => this.logger.warn(`PIN/QR no facial: aviso ao plantão falhou (${e?.message ?? e})`));
    }
  }

  private async runWebhookInterno(
    device: NonNullable<
      Awaited<ReturnType<PrismaService['facial_Devices']['findFirst']>>
    >,
    payload: WebhookEventDto,
    ctx: { credencialFacial?: CredencialFacialDoEvento },
  ) {
    // Antes da normalização do push nativo (que não conhece o campo): só o Agente Local o manda.
    const metodoFacial = device.tipo === 'facial' ? metodoDoEventoFacial(payload.metodo) : 'face';
    // Aceita o push NATIVO dos aparelhos (Control iD, ANPR da Hikvision, ITS
    // Dahua/Intelbras, AccessControllerEvent) além do nosso formato limpo.
    // Sem isto, uma câmera LPR apontada direto para a nossa URL tinha a leitura
    // descartada em silêncio — o campo `placa` nunca chegava preenchido.
    const normalizado = normalizarPayloadNativo(payload as unknown);
    if (normalizado) payload = normalizado;

    let tipoPessoa:
      | 'morador'
      | 'visitante'
      | 'prestador'
      | 'funcionario'
      | null = null;
    let idPessoa: number | null = null;
    let nomePessoa = 'Desconhecido';
    let faceIdSalvo = '';
    // Colunas tipadas do evento (design 30/11): em que tabela mora `idPessoa`
    // (Moradores, Prestadores_servico, Pessoas ou Visitantes — os ids se
    // misturavam em `id_pessoa`), se o QR lido era o PIN de uma visita e a
    // Visita da vaga da placa. Atribuídos em cada ramo de identificação.
    let espacoPessoa: EspacoPessoa | null = null;
    let viaPin = false;
    let idVisitaDaLeitura: number | null = null;
    // Critical 1 (Lote B): quando a credencial (QR/tag) resolve para uma
    // Visita específica (flag ligada), guarda o objeto aqui para usar
    // diretamente como `v` mais adiante — sem reeleger via
    // `resolverVisitaAtivaPessoa`. Ver `resolverVisitantePorCredencial`.
    let visitaResolvidaPorCredencial: any = null;
    // Critical follow-up (Lote B): guarda o `where` e o `evento` usados na
    // resolução acima — necessários para reresolver mais abaixo, se o
    // `isAmbiguousAuto` flipar `evento` DEPOIS que a credencial já escolheu a
    // Visita pelo palpite inicial. Ver bloco após o `isAmbiguousAuto`.
    let credencialWhereParaVisita: CredencialVisitaWhere | null = null;
    // Leitura de tag cujas variantes convertidas (decimal x hex x Wiegand)
    // casam com mais de um cadastro: nega, com o motivo no registro.
    let tagAmbigua = false;
    // Código exato cadastrado mas sem valer (Tag bloqueada / sem veículo
    // ativo): nega com o motivo no registro, sem tentar conversão.
    let tagNegadaMotivo: string | null = null;
    let eventoParaResolucaoCredencial: string | null = null;
    // PIN/QR no facial: origem do evento que resolveu por `Facial_Credenciais` ('pin_facial', 'qr_facial'
    // ou 'facial' para o rosto do mesmo usuário).
    let origemCredencialFacial: OrigemEvento | null = null;
    const confianca = payload.confidence ?? null;
    // Data ilegível no payload vira a hora de chegada (mesmo critério do
    // `isoValido` dos conversores nativos) — `Invalid Date` quebrava a gravação
    // do acesso e as comparações de janela mais abaixo.
    // Segurança 11/12 (P2): evento ao vivo com horário a mais de 10 min da hora do servidor decide
    // (e grava) pela hora do servidor; o replay offline (`backlog`) mantém o horário original.
    const horaEvento = horaDoEvento(payload.timestamp, payload.backlog === true);
    if (horaEvento.descartado) this.logger.warn(`Webhook do device ${device.id}: horário do evento fora da tolerância — usada a hora do servidor`);
    const timestamp = horaEvento.timestamp;
    let evento = this.resolveEvento(device.sentido, payload);

    const qrCodeLido =
      payload.qrcode ??
      (device.tipo === 'qrcode_reader' ? payload.external_id : undefined);
    // Código dinâmico (P1/P2…, QR do app ou do passe do visitante): validado
    // pela credencial, nunca gravado nem logado — só o rótulo `cred:<id>`.
    const leituraDinamica = ehCodigoDinamico(qrCodeLido);
    const tagRfidLida =
      payload.card_uid ??
      (device.tipo === 'tag_reader' ? payload.external_id : undefined);
    // Placa só é considerada em terminal LPR — assim uma leitura de placa não
    // pode ser injetada em leitor de outro tipo. Descarta leitura suja do OCR
    // antes de virar consulta ou evento negado no histórico.
    const placaCrua =
      device.tipo === 'lpr'
        ? (payload.placa ?? payload.external_id)
        : undefined;
    // Troca posicional de caractere parecido do OCR (0/O, 1/I, 8/B...): só
    // corrige quando o resultado é uma placa válida; leitura já válida não muda.
    const placaSemCorrecao = normalizarPlaca(placaCrua);
    const placaNormalizada = corrigirPlacaOcr(placaSemCorrecao);
    const placaLida =
      placaNormalizada && placaValida(placaNormalizada) ? placaNormalizada : '';
    const externalId = payload.external_id ?? payload.person_id ?? '';
    // F10 (11/12): leitor de tag/QR/LPR identifica SÓ pela credencial lida. `morador_N`/`pessoa_N`
    // em person_id/external_id (quem tem o webhook_token varria N e abria como o morador) não
    // resolve pessoa; só o facial (rosto) aceita o id que o próprio aparelho grava.
    const leitorDeCredencial = (TIPOS_LEITOR_SEM_DIRECAO as readonly string[]).includes(device.tipo);

    // Câmera LPR lê o tempo todo, inclusive carro passando na rua e placa suja.
    // Leitura que não forma uma placa válida é descartada em silêncio: virar
    // "negado" encheria o histórico de ruído e dispararia alerta à toa.
    if (device.tipo === 'lpr' && !placaLida) {
      this.logger.debug(
        `LPR: leitura ignorada no device ${device.id} (placa ilegível: "${rotuloDeCredencial(placaCrua ?? '')}")`,
      );
      return { ok: true, ignored: 'placa_invalida' };
    }

    // Aparelho também posta o que NÃO é tentativa de acesso: heartbeat, evento
    // de porta/alarme, corpo em formato desconhecido. Sem NENHUMA credencial
    // no payload não há o que negar — gravar "negado" só enchia o histórico de
    // ruído. Ignora em silêncio, como a placa ilegível acima.
    // Continua virando "negado" + 400 mais abaixo: credencial presente e
    // desconhecida, e negação explícita do aparelho (ex.: Control iD com
    // user_id 0 → `access_denied`), que é um desconhecido tentando entrar.
    const semCredencial = ![
      payload.qrcode,
      payload.card_uid,
      payload.placa,
      payload.external_id,
      payload.person_id,
    ].some((v) => v != null && String(v).trim() !== '');
    if (semCredencial && evento !== 'negado') {
      // Em `warn`, com amostragem (1 por dispositivo a cada 10 min, em
      // memória): heartbeat é ruído, mas leitor mal configurado — mandando um
      // corpo que os conversores não entendem — não pode sumir em `debug`.
      const agoraMs = Date.now();
      const ultimoAviso = this.avisoSemCredencialEm.get(device.id);
      if (ultimoAviso === undefined || agoraMs - ultimoAviso >= AVISO_SEM_CREDENCIAL_MS) {
        this.avisoSemCredencialEm.set(device.id, agoraMs);
        this.logger.warn(
          `Webhook ignorado no device ${device.id} ("${device.nome}", ${device.tipo}): payload sem credencial reconhecida. Se este aparelho deveria estar enviando leituras, confira o formato/URL do push. (aviso limitado a 1 a cada 10 min por dispositivo)`,
        );
      } else {
        this.logger.debug(
          `Webhook ignorado no device ${device.id}: payload sem credencial reconhecida`,
        );
      }
      return { ok: true, ignored: 'payload_nao_reconhecido' };
    }

    // Evento reenviado pelo store-and-forward do agente: aconteceu no passado,
    // enquanto a nuvem estava inalcançável. Auditoria e estado entram normais
    // (com o timestamp original), mas sem debounce (o lote chega em rajada)
    // e sem acionamento automático de abertura (a pessoa já passou).
    const isBacklog = payload.backlog === true;

    // Cooldown: descarta eventos duplicados do mesmo leitor para a mesma
    // credencial dentro da janela (default 15s). Protege contra leitor com
    // defeito disparando em loop e contra usuário batendo o crachá duas vezes.
    // Vale também para LPR: o carro fica parado no portão e a câmera relê a
    // mesma placa várias vezes por segundo.
    const credencial = qrCodeLido ?? tagRfidLida ?? (placaLida || externalId) ?? '';
    if (
      !isBacklog &&
      credencial &&
      this.accessState.shouldDebounce(device.id, credencial, evento)
    ) {
      this.logger.debug(
        `Webhook ignorado por cooldown: device ${device.id}, credencial ${
          device.tipo === 'facial' ? mascararCredencial(credencial) : rotuloDeCredencial(credencial)
        }`,
      );
      return { ok: true, debounced: true };
    }

    // Painel do porteiro: quem é o carro que está no portão. Solto e sem lançar: não atrasa nem muda a decisão.
    if (placaLida && !isBacklog) {
      void this.placas?.aoLer(device, {
        placa: placaLida, lida: placaSemCorrecao, cor: payload.veiculo_cor, marca: payload.veiculo_marca, tipo: payload.veiculo_tipo,
      });
    }

    // Segurança 11/12 (A1/P7): leitor travado por rajada de códigos desconhecidos nega TUDO.
    if (!isBacklog && (qrCodeLido || tagRfidLida) && (await this.travaLeitor.travado(device.id))) {
      if (this.travaLeitor.gravarEventoTravado(device.id)) {
        await this.registrarEvento(device, { face_id: rotuloDeCredencial(qrCodeLido ?? tagRfidLida), tipo_pessoa: 'desconhecido', id_pessoa: null, nome_pessoa: TEXTO_LEITOR_TRAVADO, evento: 'negado', confianca, timestamp });
      }
      throw new BadRequestException(`Acesso negado: ${TEXTO_LEITOR_TRAVADO}`);
    }

    if (qrCodeLido && leituraDinamica) {
      const negarDinamico = async (rotulo: string, motivo: keyof typeof TEXTO_NEGACAO): Promise<never> => {
        const texto = TEXTO_NEGACAO[motivo];
        if (this.gravarNegacaoQr(device.id, motivo)) {
          await this.registrarEvento(device, {
            face_id: rotulo,
            tipo_pessoa: 'desconhecido',
            id_pessoa: null,
            nome_pessoa: texto,
            evento: 'negado',
            confianca,
            timestamp,
            refs: { origem: 'qrcode_dinamico' },
          });
        }
        throw new BadRequestException(`Acesso negado: ${texto}`);
      };
      // O agente não enfileira QR offline: código dinâmico com `backlog` não
      // é uma passagem real a auditar. Nega sem validar (validar gravaria a
      // leitura no anti-reuso) e sem tocar na visita; sem MAC conferido, o
      // registro não é atribuído à credencial.
      if (isBacklog) await negarDinamico('cred:?', 'backlog');
      const resultado = this.credenciais
        ? await this.credenciais.validarLeitura(qrCodeLido, device, new Date())
        : ({ ok: false, rotulo: 'cred:?', motivo: 'desconhecida' } as const);
      if (!resultado.ok) {
        await negarDinamico(resultado.rotulo, resultado.motivo);
      } else if (resultado.alvo.tipo === 'morador') {
        const morador = resultado.alvo.morador;
        tipoPessoa = morador.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador';
        idPessoa = morador.id;
        nomePessoa = morador.nome;
        faceIdSalvo = resultado.rotulo;
        espacoPessoa = 'morador';
      } else {
        // Visita: segue pelo caminho do PIN, de modo que janela, dias,
        // bloqueio e baixa continuam sendo os de hoje — mas presa à visita
        // da credencial (`id`). O PIN não é único entre visitas encerradas
        // por facial/tag/manual: só por ele, a leitura podia abrir (e dar
        // baixa) na visita de outra pessoa. O mesmo `where` vale para a
        // reresolução pelo evento final mais abaixo.
        const whereCredencialQr = {
          id: resultado.alvo.idVisita,
          codigo_acesso: resultado.alvo.codigoAcesso,
          id_condominio: device.id_condominio,
        };
        const resolvido = await this.resolverVisitantePorCredencial(whereCredencialQr, evento);
        if (resolvido) {
          tipoPessoa = resolvido.isPrestador ? 'prestador' : 'visitante';
          idPessoa = resolvido.idPessoa;
          nomePessoa = resolvido.nome;
          faceIdSalvo = resultado.rotulo;
          espacoPessoa = resolvido.espaco;
          visitaResolvidaPorCredencial = resolvido.visita;
          if (resolvido.visita) {
            credencialWhereParaVisita = whereCredencialQr;
            eventoParaResolucaoCredencial = evento;
          }
        } else {
          // PIN anulado entre a validação e a resolução: visita encerrada.
          await negarDinamico(resultado.rotulo, 'visita_encerrada');
        }
      }
    } else if (qrCodeLido) {
      const moradorDoQr = await this.prisma.moradores.findFirst({
        where: {
          qrcode_acesso: qrCodeLido,
          id_condominio: device.id_condominio,
        },
      });
      // Segurança 11/12 (A3/P7/E8): QR fixo curto ou com "QR no app" ligado não abre (falha fechado).
      const recusaQrFixo = moradorDoQr ? recusaQrEstatico(moradorDoQr.qrcode_acesso, await this.qrAppHabilitado(device.id_condominio)) : null;
      if (recusaQrFixo) tagNegadaMotivo = recusaQrFixo;
      const morador = recusaQrFixo ? null : moradorDoQr;
      if (morador) {
        tipoPessoa =
          morador.tipo?.toLowerCase() === 'funcionario'
            ? 'funcionario'
            : 'morador';
        idPessoa = morador.id;
        nomePessoa = morador.nome;
        faceIdSalvo = qrCodeLido;
        espacoPessoa = 'morador';
      } else if (!(await this.qrAppHabilitado(device.id_condominio))) {
        // Com "QR no app" ligado, o PIN da visita lido como QR deixa de abrir
        // (um print do QR antigo, que é o PIN, continuaria valendo); ele segue
        // valendo digitado na portaria. Cai no negado comum abaixo.
        //
        // Critical 1 (Lote B): dispatch pela flag — com ela ligada, o PIN
        // (codigo_acesso) mora em `Visitas`, não mais em `Visitantes`.
        const whereCredencialQr = {
          codigo_acesso: qrCodeLido,
          id_condominio: device.id_condominio,
        };
        const resolvido = await this.resolverVisitantePorCredencial(
          whereCredencialQr,
          evento,
        );
        if (resolvido) {
          tipoPessoa = resolvido.isPrestador ? 'prestador' : 'visitante';
          idPessoa = resolvido.idPessoa;
          nomePessoa = resolvido.nome;
          faceIdSalvo = qrCodeLido;
          espacoPessoa = resolvido.espaco;
          viaPin = true;
          visitaResolvidaPorCredencial = resolvido.visita;
          if (resolvido.visita) {
            credencialWhereParaVisita = whereCredencialQr;
            eventoParaResolucaoCredencial = evento;
          }
        }
      }
    } else if (tagRfidLida) {
      const resolvido = await this.resolverTag(
        tagRfidLida,
        device.id_condominio,
        evento,
      );
      if (resolvido && 'ambigua' in resolvido) {
        tagAmbigua = true;
      } else if (resolvido && 'negada' in resolvido) {
        tagNegadaMotivo = resolvido.negada;
      } else if (resolvido) {
        tipoPessoa = resolvido.tipoPessoa;
        idPessoa = resolvido.idPessoa;
        nomePessoa = resolvido.nomePessoa;
        faceIdSalvo = tagRfidLida;
        espacoPessoa = resolvido.espaco;
        visitaResolvidaPorCredencial = resolvido.visita;
        if (resolvido.visita) {
          credencialWhereParaVisita = resolvido.whereVisita;
          eventoParaResolucaoCredencial = evento;
        }
      }
    } else if (placaLida) {
      const resolvido = await this.resolverPlaca(
        placaLida,
        device.id_condominio,
        timestamp,
      );
      // Decisão 3 (b): placa que só casou depois da correção de OCR NÃO abre — fica
      // registrada como "placa parecida" para o porteiro conferir.
      const soPelaCorrecao = placaLida !== placaSemCorrecao;
      if (resolvido && 'negada' in resolvido) {
        tagNegadaMotivo = soPelaCorrecao
          ? motivoPlacaParecida(placaSemCorrecao, placaLida, resolvido.nomePessoa)
          : `${resolvido.negada} (${resolvido.nomePessoa})`;
      } else if (resolvido && soPelaCorrecao) {
        tagNegadaMotivo = motivoPlacaParecida(placaSemCorrecao, placaLida, resolvido.nomePessoa);
      } else if (resolvido) {
        tipoPessoa = resolvido.tipoPessoa;
        idPessoa = resolvido.idPessoa;
        nomePessoa = resolvido.nomePessoa;
        faceIdSalvo = placaLida;
        espacoPessoa = resolvido.espaco;
        idVisitaDaLeitura = resolvido.idVisita ?? null;
      }
    } else if (device.tipo === 'facial' && ehIdDeCredencial(externalId)) {
      // PIN/QR no facial (spec 2026-12-13, §5.4): o visitante com PIN está no aparelho com ID = PIN
      // (rosto, senha e cartão no mesmo usuário). O ID só é nosso se `Facial_Credenciais` DESTE
      // terminal o registrou — inclusive já removido (replay do backlog depois do PIN zerado na
      // saída: nunca por `Visitas.codigo_acesso`; o replay usa a linha vigente na hora do evento, para o
      // mesmo PIN reaproveitado depois por outra visita não roubar o evento antigo). Sem linha (ou com o ID em conflito, cadastrado à
      // mão no aparelho) o evento não é nosso: ignorado, nunca procurado por `face_id`.
      // Credenciais só existem com a migração de Pessoas ligada; sem ela, nada é nosso.
      const dono = pessoasMigrationEnabled(this.prisma)
        ? await this.credenciaisFacial.resolver(device.id, externalId, isBacklog ? timestamp : undefined)
        : null;
      if (!dono) {
        this.logger.debug(
          `Evento do facial ${device.id} com ID numérico que não é nosso (${mascararCredencial(externalId)}) — ignorado`,
        );
        return { ok: true, ignored: 'credencial_alheia' };
      }
      origemCredencialFacial = origemDoMetodoFacial(metodoFacial);
      // O PIN (ID no aparelho) nunca vai para o histórico: a marca leva a visita.
      faceIdSalvo = `${origemCredencialFacial}:v${dono.idVisita}`;
      // Presa à visita do registro (mesmo caminho do PIN): janela, dias, bloqueio, liberado,
      // autorização remota, baixa e saída são os da visita; nenhuma outra visita de mesmo PIN entra.
      const whereCredencialFacial = { id: dono.idVisita, id_condominio: device.id_condominio };
      const resolvido = await this.resolverVisitantePorCredencial(whereCredencialFacial, evento);
      const visitaDoDono = resolvido?.visita && resolvido.idPessoa === dono.idPessoa ? resolvido : null;
      ctx.credencialFacial = {
        idNoAparelho: externalId,
        idPessoa: dono.idPessoa,
        idVisita: dono.idVisita,
        metodo: metodoFacial,
        aparelhoAbriu: evento !== 'negado',
      };
      if (!visitaDoDono) {
        // A credencial é nossa mas a visita sumiu (ou é de outra pessoa/condomínio): o aparelho
        // abriu para quem a nuvem não reconhece mais.
        await this.registrarEvento(device, {
          face_id: faceIdSalvo,
          tipo_pessoa: 'visitante',
          id_pessoa: dono.idPessoa,
          nome_pessoa: 'Credencial do facial sem visita válida',
          evento: 'negado',
          confianca,
          timestamp,
          refs: { origem: origemCredencialFacial, ...refsDaPessoa('pessoa', dono.idPessoa) },
        });
        throw new BadRequestException('Acesso negado: a credencial do facial não tem visita válida.');
      }
      tipoPessoa = visitaDoDono.isPrestador ? 'prestador' : 'visitante';
      idPessoa = visitaDoDono.idPessoa;
      nomePessoa = visitaDoDono.nome;
      espacoPessoa = visitaDoDono.espaco;
      visitaResolvidaPorCredencial = visitaDoDono.visita;
      credencialWhereParaVisita = whereCredencialFacial;
      eventoParaResolucaoCredencial = evento;
    } else if (externalId && !leitorDeCredencial) {
      const parsed = this.parseExternalId(externalId);
      // findFirst + id_condominio do dispositivo em vez de findUnique só por id:
      // sem o escopo de tenant, um device do condomínio A relatando
      // "morador_42" (ou visitante_/prestador_servico_/pessoa_) identificava o
      // registro #42 de QUALQUER condomínio, e a decisão de porta seguia com
      // os dados (e a autorização) de uma pessoa de outro condomínio.
      if (parsed.tipo === 'morador') {
        const m = await this.prisma.moradores.findFirst({
          where: { id: parsed.id, id_condominio: device.id_condominio },
        });
        if (m) {
          tipoPessoa =
            m.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador';
          idPessoa = m.id;
          nomePessoa = m.nome;
          faceIdSalvo = m.face_id ?? externalId;
          espacoPessoa = 'morador';
        }
      } else if (parsed.tipo === 'visitante') {
        const v = await this.prisma.visitantes.findFirst({
          where: { id: parsed.id, id_condominio: device.id_condominio },
        });
        if (v) {
          tipoPessoa = v.is_prestador === 1 ? 'prestador' : 'visitante';
          idPessoa = v.id;
          nomePessoa = v.nome;
          faceIdSalvo = v.face_id ?? externalId;
          espacoPessoa = 'visitante_legado';
        }
      } else if (parsed.tipo === 'prestador_servico') {
        const p = await this.prisma.prestadores_servico.findFirst({
          where: { id: parsed.id, id_condominio: device.id_condominio },
        });
        if (p) {
          // Prestadores da Gestão de Acesso contam como 'funcionario' na whitelist.
          tipoPessoa = 'funcionario';
          idPessoa = p.id;
          nomePessoa = p.nome;
          faceIdSalvo = p.face_id ?? externalId;
          espacoPessoa = 'prestador';
        }
      } else if (parsed.tipo === 'pessoa' && pessoasMigrationEnabled(this.prisma)) {
        // Gateado pela flag de propósito: com ela desligada, o resto do
        // webhook assume que `idPessoa` de visitante/prestador é um id de
        // `Visitantes` (ver o fallback `visitantes.findUnique({id:idPessoa})`
        // mais abaixo) — resolver aqui contra `Pessoas` vazaria um id daquele
        // espaço pra um código que vai reconsultar a tabela errada.
        const pes = await this.prisma.pessoas.findFirst({
          where: { id: parsed.id, id_condominio: device.id_condominio },
        });
        if (pes) {
          tipoPessoa = pes.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante';
          idPessoa = pes.id;
          nomePessoa = pes.nome;
          faceIdSalvo = pes.face_id ?? externalId;
          espacoPessoa = 'pessoa';
        }
      } else {
        // Identificador fora do padrão morador_X/visitante_X (ex.: user_id
        // numérico do Control iD) — resolve pela coluna face_id, que o
        // enrollment grava com o id interno do aparelho.
        const m = await this.prisma.moradores.findFirst({
          where: { face_id: externalId, id_condominio: device.id_condominio },
        });
        if (m) {
          tipoPessoa =
            m.tipo?.toLowerCase() === 'funcionario' ? 'funcionario' : 'morador';
          idPessoa = m.id;
          nomePessoa = m.nome;
          faceIdSalvo = m.face_id ?? externalId;
          espacoPessoa = 'morador';
        } else {
          const v = await this.prisma.visitantes.findFirst({
            where: { face_id: externalId, id_condominio: device.id_condominio },
          });
          if (v) {
            tipoPessoa = v.is_prestador === 1 ? 'prestador' : 'visitante';
            idPessoa = v.id;
            nomePessoa = v.nome;
            faceIdSalvo = v.face_id ?? externalId;
            espacoPessoa = 'visitante_legado';
          } else {
            const p = await this.prisma.prestadores_servico.findFirst({
              where: { face_id: externalId, id_condominio: device.id_condominio },
            });
            if (p) {
              tipoPessoa = 'funcionario';
              idPessoa = p.id;
              nomePessoa = p.nome;
              faceIdSalvo = p.face_id ?? externalId;
              espacoPessoa = 'prestador';
            } else if (pessoasMigrationEnabled(this.prisma)) {
              // Mesmo motivo do ramo `pessoa_` acima: com a flag desligada,
              // não resolve contra `Pessoas`.
              const pes = await this.prisma.pessoas.findFirst({
                where: { face_id: externalId, id_condominio: device.id_condominio },
              });
              if (pes) {
                tipoPessoa = pes.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante';
                idPessoa = pes.id;
                nomePessoa = pes.nome;
                faceIdSalvo = pes.face_id ?? externalId;
                espacoPessoa = 'pessoa';
              }
            }
          }
        }
      }
    }

    // Origem da leitura e refs tipadas da pessoa identificada (gravadas junto
    // do legado em todo evento deste webhook). `refsDaLeitura` lê o estado
    // ATUAL: a reresolução da credencial mais abaixo pode trocar a pessoa.
    const origemLeitura = origemDaLeitura({
      credencialFacial: origemCredencialFacial,
      dinamica: leituraDinamica,
      qr: qrCodeLido,
      viaPin,
      tag: tagRfidLida,
      placa: placaLida,
      externalId,
    });
    const refsDaLeitura = (): RefsEvento => {
      const idVisita = visitaResolvidaPorCredencial?.id ?? idVisitaDaLeitura;
      return {
        origem: origemLeitura,
        ...refsDaPessoa(espacoPessoa, idPessoa),
        ...(idVisita ? { id_visita: idVisita } : {}),
      };
    };
    // Filtro da pessoa ATUAL nos eventos já gravados (decisões abaixo): a coluna
    // tipada do espaço e, para linha antiga sem pessoa tipada, o legado
    // `tipo_pessoa` + `id_pessoa` igual a antes. Separa o prestador do
    // morador-funcionário de mesmo id e acha os sucessos do visitante migrado
    // gravados com o id da Visita (têm `id_pessoa_ref`).
    //
    // O ramo legado exige TODAS as colunas de pessoa NULL (não só a do espaço,
    // como `wherePessoaDoEvento`): `tipo_pessoa='funcionario'` é gravado para
    // o morador-funcionário E para o prestador, e o evento novo de um teria só
    // a coluna do outro preenchida — casaria pelo legado.
    const wherePessoaAtual = (): object => {
      if (!(espacoPessoa && idPessoa && tipoPessoa)) return { tipo_pessoa: tipoPessoa, id_pessoa: idPessoa };
      return {
        OR: [
          { [COLUNA_DO_ESPACO[espacoPessoa]]: idPessoa },
          {
            id_morador: null,
            id_prestador: null,
            id_pessoa_ref: null,
            id_visitante: null,
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
          },
        ],
      };
    };

    if (!idPessoa || !tipoPessoa) {
      // Antes de negar, checa se há uma sessão de enrollment aguardando
      // capturar um UID/QR justamente para este leitor. Se sim, desvia o
      // valor para a sessão e responde "captured" sem registrar como acesso.
      const isLeitor =
        device.tipo === 'tag_reader' ||
        device.tipo === 'qrcode_reader' ||
        device.tipo === 'lpr';
      const valorLido = qrCodeLido ?? tagRfidLida ?? (placaLida || externalId);
      if (isLeitor && valorLido) {
        const captured = await this.enrollSessions.consumeForDevice(
          device.id,
          valorLido,
        );
        if (captured) {
          this.logger.log(
            `Enrollment capture: sessão ${captured.id} recebeu ${rotuloDeCredencial(valorLido)} no device ${device.id}`,
          );
          return {
            ok: true,
            captured: true,
            sessionId: captured.id,
            value: valorLido,
          };
        }
      }

      // A placa entra aqui: é o que a portaria precisa ver para decidir
      // sobre um veículo não cadastrado. Sem isso o registro saía vazio,
      // porque a placa não chega por external_id.
      await this.registrarEvento(device, {
        // Qualquer campo lido (qrcode, card_uid, external_id) que comece com
        // P1/P2 sai mascarado: o código dinâmico nunca vai para face_id.
        face_id: rotuloDeCredencial(qrCodeLido ?? tagRfidLida ?? (placaLida || externalId)),
        tipo_pessoa: 'desconhecido',
        id_pessoa: null,
        nome_pessoa: tagAmbigua
          ? 'Não identificado (tag ambígua: o código casa com mais de um cadastro)'
          : (tagNegadaMotivo ?? 'Não identificado ou expirado'),
        evento: 'negado',
        confianca,
        timestamp,
        refs: { origem: origemLeitura },
      });
      // Segurança 11/12 (A1/P7): QR/PIN ou tag desconhecidos contam para a trava do leitor — só código
      // DISTINTO, janela deslizante de 10 min: 8 no leitor ou 20 no condomínio → 5 min travado (regressão I5:
      // o mesmo PIN vencido repetido não trava). Tag bloqueada/ambígua é conhecida: não conta.
      if (
        !isBacklog &&
        (qrCodeLido || tagRfidLida) &&
        !tagNegadaMotivo &&
        !tagAmbigua &&
        (await this.travaLeitor.registrarDesconhecida(device, qrCodeLido ?? tagRfidLida))
      ) {
        await this.registrarEvento(device, { face_id: 'leitor_travado', tipo_pessoa: 'desconhecido', id_pessoa: null, nome_pessoa: TEXTO_TRAVOU, evento: 'negado', confianca, timestamp });
      }
      if (tagAmbigua) {
        this.logger.warn(
          `Tag ambígua no device ${device.id}: "${rotuloDeCredencial(tagRfidLida)}" casa com mais de um cadastro — acesso negado`,
        );
        throw new BadRequestException(
          'Acesso negado: tag ambígua (o código casa com mais de um cadastro)',
        );
      }
      if (tagNegadaMotivo) {
        this.logger.warn(
          `${tagNegadaMotivo} no device ${device.id}: "${rotuloDeCredencial(tagRfidLida)}" — acesso negado`,
        );
        throw new BadRequestException(`Acesso negado: ${tagNegadaMotivo}`);
      }
      throw new BadRequestException(
        'Acesso negado: Credencial não encontrada ou inválida',
      );
    }

    // Dedup de backlog: guarda mínima contra o MESMO evento reprocessado com
    // timestamp ~idêntico (reenvio duplicado da fila offline). A janela é
    // CURTA (5s) de propósito: o relógio do aparelho atrasa em relação à
    // nuvem, e uma janela larga engolia a saída real logo após a entrada
    // (visto em produção: saída deduplicada por "estar a 14s" da entrada).
    // O ECO da mesma passagem (ao vivo + replay do log) não é tratado aqui:
    // ele sempre chega com timestamp <= evento já registrado, e as guardas de
    // entrada/saída abaixo o descartam quietas (sem 'negado' falso).
    if (isBacklog && idPessoa != null && tipoPessoa) {
      const JANELA_MS = 5 * 1000;
      const dup = await this.prisma.acessos_Facial.findFirst({
        where: {
          id_condominio: device.id_condominio,
          ...wherePessoaAtual(),
          timestamp: {
            gte: new Date(timestamp.getTime() - JANELA_MS),
            lte: new Date(timestamp.getTime() + JANELA_MS),
          },
        },
        select: { id: true },
      });
      if (dup) {
        return { ok: true, backlog: true, deduped: true };
      }
    }

    // Regras ativas para este terminal — buscadas aqui para serem usadas tanto
    // na resolução de direção (bloco abaixo) quanto na validação whitelist adiante.
    const regrasDispositivo = await this.prisma.regras_Acesso.findMany({
      where: {
        id_condominio: device.id_condominio,
        ativo: 1,
        dispositivos: { some: { id_dispositivo: device.id } },
      },
    });

    // Terminal único bidirecional (sentido "auto") que NÃO informa a direção —
    // caso dos faciais Intelbras/Dahua, que só dizem "reconheci o UserID". Sem
    // tratar, todo reconhecimento viraria "entrada" e o anti-passback bloquearia
    // do 2º acesso em diante. Resolvemos alternando pelo último acesso da pessoa:
    // entrada → saída → entrada... que é o comportamento real de um leitor único.
    //
    // Exceção: se a alternância produziria 'saida' mas nenhuma regra ativa do
    // terminal permite saída para esta categoria (ex.: visitante/prestador num
    // leitor compartilhado com regra "Apenas Entrada"), trata como 'entrada'.
    //
    // Só vale para terminal que fica nos DOIS sentidos (facial). Leitor de tag,
    // QR e câmera LPR ficam de um lado só: sem direção, a leitura é a que o
    // `resolveEvento` já deu (entrada) — ver TIPOS_LEITOR_SEM_DIRECAO.
    //
    // Isso vale para MORADOR/FUNCIONÁRIO. VISITANTE/PRESTADOR num leitor em
    // `auto` continuam sendo resolvidos pelo estado REAL da visita (dentro →
    // saída/baixa; fora → entrada): é a credencial apresentada no leitor que
    // dá a baixa de quem está dentro. Nunca pelo histórico de eventos.
    const leitorSemDirecao = ehLeitorSemDirecao(device.tipo);
    // A direção saiu da alternância abaixo (o aparelho não a informou).
    let direcaoInferida = false;
    // Visita aberta do visitante/prestador ANTES deste evento (lida uma vez:
    // serve à alternância, à janela da mesma passagem e ao anti-passback).
    let estadoVisitante: EstadoVisitante | null | undefined;
    if (
      (!leitorSemDirecao ||
        tipoPessoa === 'visitante' ||
        tipoPessoa === 'prestador') &&
      // Negação informada pelo próprio aparelho nunca é reclassificada: sem
      // isto, um "denied" de pessoa conhecida virava entrada/saída no histórico.
      evento !== 'negado' &&
      this.isAmbiguousAuto(device.sentido, payload)
    ) {
      // Para visitante/prestador a fonte de verdade é o estado REAL da pessoa
      // (Visitantes.data_entrada/data_saida), não o histórico de Acessos_Facial.
      // data_saida pode ser setada por outro caminho (checkOut manual da
      // portaria, expiração automática) sem gerar um evento 'saida' aqui — se
      // a alternância continuasse olhando só o último evento bem-sucedido, ela
      // ficaria travada perpetuamente pedindo 'saida' para quem já saiu (e
      // sendo negada por "não possui entrada ativa"), num loop sem saída.
      direcaoInferida = true;
      let dentroAgora: boolean | null = null;
      if (tipoPessoa === 'visitante' || tipoPessoa === 'prestador') {
        estadoVisitante = await this.estadoDoVisitante(device.id_condominio, idPessoa);
        if (pessoasMigrationEnabled(this.prisma)) {
          // Critical 3 (Lote B): sem Visita ativa, NÃO cai para `Visitantes`
          // — `idPessoa` aqui é um id de `Pessoas`, e resolvê-lo contra
          // `Visitantes` colidiria com o registro de outra pessoa. Fica
          // `dentroAgora = null` (mesmo estado do "não achei nada"): a
          // alternância cai para o histórico de `Acessos_Facial` logo
          // abaixo, e a checagem de autorização ativa (mais adiante, no
          // bloco que decide `v`) é quem de fato nega o acesso.
          if (estadoVisitante?.dentro) dentroAgora = true;
        } else if (estadoVisitante) {
          dentroAgora = estadoVisitante.dentro;
        }
      }

      let eventoAlternado: string;
      if (dentroAgora !== null) {
        eventoAlternado = dentroAgora ? 'saida' : 'entrada';
      } else if (leitorSemDirecao) {
        // Leitor não alterna pelo histórico: sem visita com entrada ativa a
        // pessoa está FORA → entrada (a autorização é conferida mais abaixo).
        eventoAlternado = 'entrada';
      } else {
        // Visitante/prestador só chega aqui sem visita aberta (pessoa FORA):
        // mantém o filtro legado de antes (só negados/ponte com o id da
        // Pessoa — na prática "entrada"). Ler pela coluna tipada acharia a
        // entrada antiga gravada com o id da Visita e pediria "saída" para
        // quem já saiu, negando a entrada (laço descrito acima).
        const ehVisita = tipoPessoa === 'visitante' || tipoPessoa === 'prestador';
        const ultimo = await this.prisma.acessos_Facial.findFirst({
          where: {
            id_condominio: device.id_condominio,
            ...(ehVisita ? { id_pessoa: idPessoa, tipo_pessoa: tipoPessoa } : wherePessoaAtual()),
            evento: { in: ['entrada', 'saida'] },
          },
          orderBy: { timestamp: 'desc' },
        });
        eventoAlternado = ultimo?.evento === 'entrada' ? 'saida' : 'entrada';
      }
      if (
        eventoAlternado === 'saida' &&
        tipoPessoa &&
        // F13: horário de Brasília, como a checagem de entrada (servidor em UTC).
        bloqueadoPorRegrasAcesso(
          regrasDispositivo as unknown as RegraAcessoLike[],
          'saida',
          tipoPessoa as CategoriaPessoa,
          horaMinutoBrasilia(timestamp),
        )
      ) {
        evento = 'entrada';
      } else {
        evento = eventoAlternado;
      }
    }

    // N3: no leitor `auto`, "saída" inferida muito depois da entrada provavelmente
    // é a visita VOLTANDO (saiu sem passar pelo leitor) — alerta no console.
    if (direcaoInferida && evento === 'saida' && (tipoPessoa === 'visitante' || tipoPessoa === 'prestador')) {
      if (estadoVisitante === undefined) {
        estadoVisitante = await this.estadoDoVisitante(device.id_condominio, idPessoa);
      }
      const instanteEvento = isBacklog ? timestamp : new Date();
      if (
        deveAlertarReentrada({
          direcaoInferida,
          evento,
          tipoPessoa,
          entrada: estadoVisitante?.entrada ?? null,
          instante: instanteEvento,
        })
      ) {
        void this.alertarPossivelReentrada(device, idPessoa, estadoVisitante?.entrada ?? null);
      }
    }

    // Mesma passagem (varredura 30/11, item 3): o facial reconheceu o
    // visitante até 2 min depois da entrada que a portaria/interfone/PIN/
    // console registrou na visita aberta — abriram o portão e ele passou pelo
    // terminal. Não é saída (terminal `auto`) nem outra entrada: o registro é
    // ignorado e o acesso segue (o facial abre sozinho; nada a acionar).
    //  - Só quando a entrada NÃO veio de uma passagem no próprio facial/leitor:
    //    quem entrou pelo facial e sai pelo mesmo terminal 14 s depois (já
    //    visto em produção) tem de ter a saída gravada, com a baixa da visita
    //    e o re-sync que tira o rosto do aparelho.
    //  - Hora do SERVIDOR no evento ao vivo: a entrada do interfone/console é
    //    gravada com ela, e o relógio do aparelho pode estar minutos fora. O
    //    backlog é julgado pela hora do evento.
    //  - Só terminal facial: leitor de tag/QR/LPR depende desta resposta para
    //    abrir e segue o fluxo de sempre.
    if (
      (tipoPessoa === 'visitante' || tipoPessoa === 'prestador') &&
      !leitorSemDirecao &&
      evento !== 'negado' &&
      (direcaoInferida || evento === 'entrada')
    ) {
      if (estadoVisitante === undefined) {
        estadoVisitante = await this.estadoDoVisitante(device.id_condominio, idPessoa);
      }
      const entradaAberta = estadoVisitante?.dentro ? estadoVisitante.entrada : null;
      const instante = isBacklog ? timestamp.getTime() : Date.now();
      if (
        entradaAberta &&
        estadoVisitante &&
        Math.abs(instante - entradaAberta.getTime()) < JANELA_MESMA_PASSAGEM_MS &&
        !(await this.entradaVeioDePassagemNoLeitor(device.id_condominio, estadoVisitante))
      ) {
        this.logger.log(
          `Facial: ${tipoPessoa} #${idPessoa} reconhecido ${Math.round(
            (instante - entradaAberta.getTime()) / 1000,
          )}s depois da entrada registrada pela portaria no device ${device.id} — mesma passagem, registro ignorado`,
        );
        // Nada a gravar, mas o terminal abriu: a câmera da porta vai ver esta pessoa.
        void avisarLiberado(this.prisma, this.realtimeGw, this.estado, device, {
          evento: 'entrada', tipo_pessoa: tipoPessoa, nome_pessoa: nomePessoa, timestamp, refs: refsDaLeitura(),
        });
        return { ok: true, deduped: true, mesmaPassagem: true };
      }
    }

    // Critical follow-up (Lote B): o bloco `isAmbiguousAuto` ACIMA pode ter
    // acabado de flipar `evento` (ex.: 'entrada' → 'saida') DEPOIS que a
    // credencial (QR/tag) já havia desempatado `visitaResolvidaPorCredencial`
    // usando o palpite inicial de `evento`, ainda não finalizado. Se ficasse
    // assim, `v` mais abaixo seria a Visita escolhida para o sentido ERRADO —
    // ex.: pessoa DENTRO apresenta a credencial num terminal 'auto', o
    // palpite inicial é 'entrada', a credencial desempata para a Visita ainda
    // sem uso (não a que está com a pessoa dentro), e só depois o terminal é
    // corretamente reclassificado para 'saida' — negando por "sem entrada
    // ativa" numa Visita que nunca teve entrada. Reresolve com o evento FINAL.
    if (
      pessoasMigrationEnabled(this.prisma) &&
      visitaResolvidaPorCredencial &&
      credencialWhereParaVisita &&
      evento !== eventoParaResolucaoCredencial
    ) {
      const revisado = await this.resolverVisitantePorCredencial(
        credencialWhereParaVisita,
        evento,
      );
      if (revisado?.visita) {
        // A reresolução pode escolher uma Visita de OUTRA pessoa: a mesma
        // tag/PIN pode estar gravada em Visitas de pessoas diferentes (tag
        // nunca é limpa na saída) e findVisitaByCredencial não escopa por
        // pessoa. Sem atualizar idPessoa/nomePessoa/tipoPessoa junto, a
        // baixa (updateMany) e o syncPessoa acertam a Visita nova mas a
        // auditoria e a categoria (is_prestador) ficam presas na pessoa/
        // visita antiga — mesma classe do bug original, deslocada.
        visitaResolvidaPorCredencial = revisado.visita;
        idPessoa = revisado.idPessoa;
        nomePessoa = revisado.nome;
        tipoPessoa = revisado.isPrestador ? 'prestador' : 'visitante';
        espacoPessoa = revisado.espaco;
      }
    }

    // Rede de segurança anti falso positivo: se o terminal tem confiança mínima
    // configurada e o match veio abaixo dela, NEGA (a identificação não é
    // confiável o suficiente). 0 = desligado; confiança ausente não bloqueia.
    if (confiancaInsuficiente(confianca, device.confianca_minima ?? 0)) {
      await this.registrarEvento(device, {
        face_id:
          faceIdSalvo ||
          qrCodeLido ||
          tagRfidLida ||
          externalId ||
          'desconhecido',
        tipo_pessoa: tipoPessoa,
        id_pessoa: idPessoa,
        nome_pessoa: `${nomePessoa} (Bloqueado por baixa confiança)`,
        evento: 'negado',
        confianca,
        timestamp,
        refs: refsDaLeitura(),
      });
      throw new BadRequestException(
        `Acesso negado: confiança do reconhecimento (${
          confianca != null
            ? Math.round(confianca <= 1 ? confianca * 100 : confianca) + '%'
            : 'não informada'
        }) abaixo do mínimo de ${device.confianca_minima}% deste terminal.`,
      );
    }

    // Regra: Visitantes e Prestadores só podem acessar se a entrada foi ativamente liberada/registrada via app ou web
    let visitaAtivaMigrada: any = null;
    let v: any = null;

    if (tipoPessoa === 'visitante' || tipoPessoa === 'prestador') {
      const migrado = pessoasMigrationEnabled(this.prisma) && !!idPessoa;
      if (migrado) {
        if (visitaResolvidaPorCredencial) {
          // Critical 1 (Lote B): a credencial (QR/tag) já escolheu a Visita
          // certa em `findVisitaByCredencial` — reconsultar `Pessoas` aqui e
          // reeleger via `resolverVisitaAtivaPessoa` (critério diferente,
          // `.find()` sem `orderBy`) podia devolver uma Visita DIFERENTE da
          // pessoa (ex.: uma revogada versus a ativa, ou uma antiga não usada
          // versus a que está com a pessoa DENTRO agora). Usa o objeto já
          // resolvido diretamente como `v`, sem reeleger.
          visitaAtivaMigrada = visitaResolvidaPorCredencial;
          v = {
            ...visitaResolvidaPorCredencial,
            nome: visitaResolvidaPorCredencial.pessoa?.nome ?? nomePessoa,
            bloqueado:
              visitaResolvidaPorCredencial.bloqueado === 1 ||
              visitaResolvidaPorCredencial.pessoa?.bloqueado === 1
                ? 1
                : 0,
          };
        } else {
          const pessoaComVisitas = await this.prisma.pessoas.findUnique({
            where: { id: idPessoa },
            include: { visitas: true },
          });
          if (pessoaComVisitas) {
            // Evento do backlog é julgado na hora em que aconteceu: o rosto
            // passou aos 9 min de uma autorização remota (o aparelho tinha o
            // prazo) e o evento só chegou depois dos 10.
            const ctxVisita = contextoVisita(
              isBacklog ? timestamp.getTime() : Date.now(),
              await this.vagasVigentesComPrazoRemoto(pessoaComVisitas.visitas ?? []),
            );
            // Pelo evento FINAL (depois da alternância do "auto"): na saída, a
            // visita em que a pessoa está dentro; na entrada, a liberada mais
            // recentemente — é dela a unidade do aviso "chegou".
            visitaAtivaMigrada = this.resolverVisitaAtivaPessoa(pessoaComVisitas, ctxVisita, evento);
            if (visitaAtivaMigrada) {
              v = {
                id: visitaAtivaMigrada.id,
                id_condominio: visitaAtivaMigrada.id_condominio,
                // Destino do push "entrou/saiu": sem ele o filtro de moradores
                // virava `id_apto: undefined` e o aviso ia para todo mundo.
                id_apartamento: visitaAtivaMigrada.id_apartamento,
                nome: pessoaComVisitas.nome,
                is_prestador: visitaAtivaMigrada.is_prestador,
                liberado: visitaAtivaMigrada.liberado,
                bloqueado: visitaAtivaMigrada.bloqueado || pessoaComVisitas.bloqueado,
                data_hora_inicio: visitaAtivaMigrada.data_hora_inicio,
                data_hora_termino: visitaAtivaMigrada.data_hora_termino,
                // Base da janela quando não há início (ehJanelaRecorrente, saída abaixo).
                created_at: visitaAtivaMigrada.created_at,
                dias_semana: visitaAtivaMigrada.dias_semana,
                data_entrada: visitaAtivaMigrada.data_entrada,
                data_saida: visitaAtivaMigrada.data_saida,
                codigo_acesso: visitaAtivaMigrada.codigo_acesso,
                // Prazo da autorização remota (ver prazoAutorizacaoRemotaMs).
                auth_status: visitaAtivaMigrada.auth_status,
                auth_respondido_em: visitaAtivaMigrada.auth_respondido_em,
                auth_respondido_por: visitaAtivaMigrada.auth_respondido_por,
                id_pessoa: pessoaComVisitas.id,
              };
            }
          }
        }
        // Critical 3 (Lote B): com a flag ligada, `idPessoa` é um id de
        // `Pessoas` — sem visita ativa (ou sem a própria Pessoa), o código
        // NUNCA cai para `prisma.visitantes.findUnique({ where: { id:
        // idPessoa } })`. Esse fallback resolveria um id de `Pessoas` contra
        // `Visitantes` (os dois autoincrement nascem do 1 e crescem em
        // paralelo) e podia decidir `liberado`/janela/`dias_semana` — abrir
        // ou não a porta — com base no cadastro de uma pessoa completamente
        // diferente. Sem autorização ativa aqui = nega, no mesmo formato das
        // outras negações deste webhook (registra o evento antes de lançar).
        if (!v) {
          await this.registrarEvento(device, {
            face_id:
              faceIdSalvo ||
              qrCodeLido ||
              tagRfidLida ||
              externalId ||
              'desconhecido',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: `${nomePessoa} (Sem visita/autorização ativa)`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: refsDaLeitura(),
          });
          throw new BadRequestException(
            'Acesso negado: nenhuma visita/autorização ativa encontrada para esta pessoa.',
          );
        }
      } else {
        v = await this.prisma.visitantes.findUnique({
          where: { id: idPessoa },
        });
      }
      if (!v) {
        throw new NotFoundException(
          'Cadastro de visitante/prestador não encontrado',
        );
      }

      if (evento === 'entrada') {
        // Segurança 11/12 (A3): visita OU Pessoa bloqueada não entra — por nenhum caminho (rosto,
        // PIN, QR, tag). `v.bloqueado` já soma a Pessoa no caminho migrado; a credencial resolvida
        // direto traz `pessoa`.
        if (v.bloqueado === 1 || v.pessoa?.bloqueado === 1) {
          await this.registrarEvento(device, {
            face_id: faceIdSalvo || qrCodeLido || tagRfidLida || externalId || 'desconhecido',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: `${nomePessoa} (Bloqueado no condomínio)`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: refsDaLeitura(),
          });
          throw new BadRequestException('Acesso negado: este visitante/prestador está bloqueado no condomínio.');
        }
        // Validação de janela temporal (Vigência da visita/agendamento)
        const now = timestamp;
        const inicio = v.data_hora_inicio ? new Date(v.data_hora_inicio) : now;
        const termino = v.data_hora_termino
          ? new Date(v.data_hora_termino)
          : null;

        // A entrada só é permitida a partir do horário de início exato (sem tolerância prévia)
        const inicioComTolerancia = inicio;

        if (now < inicioComTolerancia) {
          await this.registrarEvento(device, {
            face_id:
              faceIdSalvo ||
              qrCodeLido ||
              tagRfidLida ||
              externalId ||
              'desconhecido',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: `${nomePessoa} (Bloqueado por validade futura)`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: refsDaLeitura(),
          });
          throw new BadRequestException(
            'Acesso negado: O período de validade desta autorização ainda não iniciou.',
          );
        }

        // Sem término = vencida (segurança 11/12, A1): nenhum acesso vale para sempre.
        {
          const terminoComTolerancia = termino
            ? new Date(termino.getTime() + TOLERANCIA_JANELA_MS)
            : null;
          if (!terminoComTolerancia || now > terminoComTolerancia) {
            // Se expirou temporalmente, revoga a flag liberado no banco para 0
            if (visitaAtivaMigrada) {
              await this.prisma.visitas.update({
                where: { id: visitaAtivaMigrada.id },
                data: { liberado: 0 },
              });
              void this.syncPessoa(idPessoa).catch((err) =>
                this.logger.warn(
                  `Re-sync pós-expiração da pessoa ${idPessoa} falhou: ${err?.message ?? err}`,
                ),
              );
            } else {
              await this.prisma.visitantes.update({
                where: { id: v.id },
                data: { liberado: 0 },
              });
              // Rede de segurança: remove o rosto do aparelho (em background) para
              // que a PRÓXIMA tentativa seja negada FISICAMENTE, não só na nuvem.
              void this.syncVisitante(v.id).catch((err) =>
                this.logger.warn(
                  `Re-sync pós-expiração do visitante ${v.id} falhou: ${err?.message ?? err}`,
                ),
              );
            }

            await this.registrarEvento(device, {
              face_id:
                faceIdSalvo ||
                qrCodeLido ||
                tagRfidLida ||
                externalId ||
                'desconhecido',
              tipo_pessoa: tipoPessoa,
              id_pessoa: idPessoa,
              nome_pessoa: `${nomePessoa} (Bloqueado por validade expirada)`,
              evento: 'negado',
              confianca,
              timestamp,
              refs: refsDaLeitura(),
            });
            throw new BadRequestException(
              'Acesso negado: O período de validade desta autorização já expirou.',
            );
          }
        }

        // Autorização remota (o morador respondeu ao pedido da portaria): abre
        // UMA entrada, até 10 min depois da resposta, como o console. Vaga
        // vigente cedida pelo morador tem janela própria. `liberado` não é
        // mexido: a portaria vê "Autorização expirada" e pede de novo ou libera.
        // Evento ao vivo: hora do SERVIDOR (o relógio do aparelho pode estar
        // errado); só o backlog marcado como tal é julgado pela hora do evento.
        if (visitaAtivaMigrada && ehAutorizacaoRemota(v)) {
          const horaDecisao = isBacklog ? timestamp.getTime() : Date.now();
          const prazoRemoto = prazoAutorizacaoRemotaMs(v);
          const vagas = await this.vagasVigentesComPrazoRemoto([v]);
          // Backlog com hora até a entrada registrada é o eco da própria entrada.
          const ecoDaEntrada =
            isBacklog && !!v.data_entrada && timestamp.getTime() <= new Date(v.data_entrada).getTime();
          if (remotaConsumida(v, { comVagaVigente: vagas }) && !ecoDaEntrada) {
            void this.syncPessoa(idPessoa).catch((err) =>
              this.logger.warn(
                `Re-sync pós-uso da autorização da pessoa ${idPessoa} falhou: ${err?.message ?? err}`,
              ),
            );
            await this.registrarEvento(device, {
              face_id:
                faceIdSalvo ||
                qrCodeLido ||
                tagRfidLida ||
                externalId ||
                'desconhecido',
              tipo_pessoa: tipoPessoa,
              id_pessoa: idPessoa,
              nome_pessoa: `${nomePessoa} (Bloqueado: autorização do morador já usada)`,
              evento: 'negado',
              confianca,
              timestamp,
              refs: refsDaLeitura(),
            });
            throw new BadRequestException(
              'Acesso negado: a autorização do morador vale para uma entrada e já foi usada. Peça de novo na portaria.',
            );
          }
          if (prazoRemoto !== null && horaDecisao > prazoRemoto && vagas.size === 0) {
            void this.syncPessoa(idPessoa).catch((err) =>
              this.logger.warn(
                `Re-sync pós-expiração da pessoa ${idPessoa} falhou: ${err?.message ?? err}`,
              ),
            );
            await this.registrarEvento(device, {
              face_id:
                faceIdSalvo ||
                qrCodeLido ||
                tagRfidLida ||
                externalId ||
                'desconhecido',
              tipo_pessoa: tipoPessoa,
              id_pessoa: idPessoa,
              nome_pessoa: `${nomePessoa} (Bloqueado: autorização do morador expirada)`,
              evento: 'negado',
              confianca,
              timestamp,
              refs: refsDaLeitura(),
            });
            throw new BadRequestException(
              `Acesso negado: a autorização do morador expirou (vale ${AUTORIZACAO_EXPIRACAO_MS / 60000} minutos depois da resposta). Peça de novo na portaria.`,
            );
          }
        }

        // Validação de dias da semana autorizados
        if (v.dias_semana) {
          const diasPermitidos: string[] = String(v.dias_semana)
            .split(',')
            .map((d: string) => d.trim().toLowerCase())
            .filter(Boolean);
          if (diasPermitidos.length > 0) {
            const mapDias = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
            // Usa horário de Brasília para que meia-noite local não resulte em
            // dia errado quando o servidor está em UTC (Railway default é UTC).
            const nowBRT = new Date(
              now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }),
            );
            const diaSemanaAtual = mapDias[nowBRT.getDay()];
            if (!diasPermitidos.includes(diaSemanaAtual)) {
              await this.registrarEvento(device, {
                face_id:
                  faceIdSalvo ||
                  qrCodeLido ||
                  tagRfidLida ||
                  externalId ||
                  'desconhecido',
                tipo_pessoa: tipoPessoa,
                id_pessoa: idPessoa,
                nome_pessoa: `${nomePessoa} (Bloqueado por dia da semana não autorizado)`,
                evento: 'negado',
                confianca,
                timestamp,
                refs: refsDaLeitura(),
              });
              throw new BadRequestException(
                'Acesso negado: Entrada não permitida no dia de hoje.',
              );
            }
          }
        }

        if (v.liberado !== 1) {
          await this.registrarEvento(device, {
            face_id:
              faceIdSalvo ||
              qrCodeLido ||
              tagRfidLida ||
              externalId ||
              'desconhecido',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: `${nomePessoa} (Bloqueado por falta de liberação)`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: refsDaLeitura(),
          });
          throw new BadRequestException(
            'Acesso negado: A entrada deste visitante não foi autorizada pelo morador ou portaria.',
          );
        }
      } else if (evento === 'saida') {
        if (!v.data_entrada || v.data_saida) {
          await this.registrarEvento(device, {
            face_id:
              faceIdSalvo ||
              qrCodeLido ||
              tagRfidLida ||
              externalId ||
              'desconhecido',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: `${nomePessoa} (Bloqueado por não estar no condomínio)`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: refsDaLeitura(),
          });
          throw new BadRequestException(
            'Acesso negado: Este visitante não possui uma entrada ativa no condomínio para poder registrar saída.',
          );
        }
      }
    }

    // Área social com reserva obrigatória (F6): o terminal da área só deixa o
    // MORADOR entrar com reserva aprovada do apartamento acontecendo agora. O
    // rosto já é barrado pela janela gravada no aparelho; tag e QR (e um rosto
    // que ficou no aparelho) passavam sem reserva. Funcionário e prestador
    // (administração) seguem pelas regras do terminal; a saída não é barrada
    // (não prende ninguém dentro da área).
    if (
      tipoPessoa === 'morador' &&
      idPessoa != null &&
      device.id_area_social != null &&
      evento !== 'saida' &&
      !(await this.moradorComReservaAgora(device.id_area_social, idPessoa, device.id_condominio, timestamp))
    ) {
      await this.registrarEvento(device, {
        face_id:
          faceIdSalvo ||
          qrCodeLido ||
          tagRfidLida ||
          externalId ||
          'desconhecido',
        tipo_pessoa: tipoPessoa,
        id_pessoa: idPessoa,
        nome_pessoa: `${nomePessoa} (${MSG_SEM_RESERVA_AREA})`,
        evento: 'negado',
        confianca,
        timestamp,
        refs: refsDaLeitura(),
      });
      throw new BadRequestException(`Acesso negado: ${MSG_SEM_RESERVA_AREA}.`);
    }

    // Validação de Regras de Acesso (Sprint 3 com Horários e Sentidos)
    // regrasDispositivo já foi buscado acima para resolver a direção da alternância.
    if (regrasDispositivo.length > 0) {
      // Modelo WHITELIST (engine extraída em access-rules.util.ts, testada
      // exaustivamente). Se o terminal tem regras ativas, só passa se alguma
      // cobrir simultaneamente sentido + horário + categoria; senão, NEGA.
      // Brasília, não a hora do servidor (UTC): a regra "08:00–17:00" é do relógio do condomínio.
      const horaMinutoAtual = horaMinutoBrasilia(timestamp); // "HH:MM"

      if (
        bloqueadoPorRegrasAcesso(
          regrasDispositivo as unknown as RegraAcessoLike[],
          evento,
          tipoPessoa as CategoriaPessoa,
          horaMinutoAtual,
        )
      ) {
        await this.registrarEvento(device, {
          face_id:
            faceIdSalvo ||
            qrCodeLido ||
            tagRfidLida ||
            externalId ||
            'desconhecido',
          tipo_pessoa: tipoPessoa,
          id_pessoa: idPessoa,
          nome_pessoa: `${nomePessoa} (Bloqueado por Regra de Acesso)`,
          evento: 'negado',
          confianca,
          timestamp,
          refs: refsDaLeitura(),
        });

        const sentidoLabel =
          evento === 'entrada'
            ? 'entrada'
            : evento === 'saida'
              ? 'saída'
              : evento;
        const categoriaLabel =
          tipoPessoa === 'morador'
            ? 'Moradores'
            : tipoPessoa === 'prestador'
              ? 'Prestadores'
              : tipoPessoa === 'funcionario'
                ? 'Funcionários'
                : 'Visitantes';
        throw new BadRequestException(
          `Acesso negado: as regras deste terminal não permitem ${sentidoLabel} para ${categoriaLabel} neste horário.`,
        );
      }
    }

    // Controle de Anti-passback (Evita registro duplicado sequencial de entrada ou saída).
    //
    // Para VISITANTE/PRESTADOR o estado real é data_entrada/data_saida do próprio
    // registro, já validado acima (saída exige entrada ativa; entrada não duplica).
    // Basear o anti-passback no histórico de eventos aqui causava falso bloqueio:
    // um evento de saída antigo em Acessos_Facial barrava nova saída mesmo o
    // visitante estando DENTRO (data_saida=null) — agravado por registros
    // duplicados da mesma pessoa. Por isso só aplicamos este anti-passback a
    // morador/funcionário, que não têm data_entrada/data_saida persistidas.
    //
    // Também não vale para leitura de tag/QR/LPR (TIPOS_LEITOR_SEM_DIRECAO):
    // com antena só na entrada e saída livre não existe evento de saída, e a
    // segunda entrada ficaria negada para sempre. Quem quer esse bloqueio nos
    // leitores liga ANTI_PASSBACK_MODE=hard.
    const aplicarAntiPassbackEvento =
      (tipoPessoa === 'morador' || tipoPessoa === 'funcionario') &&
      (!ehLeitorSemDirecao(device.tipo) || antiPassbackHard());
    if (
      aplicarAntiPassbackEvento &&
      (evento === 'entrada' || evento === 'saida')
    ) {
      const ultimoAcesso = await this.prisma.acessos_Facial.findFirst({
        where: {
          id_condominio: device.id_condominio,
          ...wherePessoaAtual(),
          evento: { in: ['entrada', 'saida'] },
        },
        orderBy: { timestamp: 'desc' },
      });

      if (ultimoAcesso && ultimoAcesso.evento === evento) {
        await this.registrarEvento(device, {
          face_id:
            faceIdSalvo ||
            qrCodeLido ||
            tagRfidLida ||
            externalId ||
            'desconhecido',
          tipo_pessoa: tipoPessoa,
          id_pessoa: idPessoa,
          nome_pessoa: `${nomePessoa} (Bloqueado por Anti-passback)`,
          evento: 'negado',
          confianca,
          timestamp,
          refs: refsDaLeitura(),
        });

        const sentidoLabel = evento === 'entrada' ? 'entrada' : 'saída';
        throw new BadRequestException(
          `Acesso negado: O usuário já registrou uma ${sentidoLabel} e não pode registrar outra sequencialmente (Regra de Anti-passback).`,
        );
      }
    }

    // Anti-passback em memória (AccessStateService): estado dentro/fora por
    // condomínio, configurável via ANTI_PASSBACK_MODE (off/soft/hard). Estava
    // implementado mas nunca era chamado — código morto. Cobre crachá clonado
    // tentando entrar enquanto o original está dentro, cenário que o
    // anti-passback por histórico acima não pega para visitante/prestador.
    // "off" (default) só acumula estado; "soft" deixa passar mas marca o
    // registro como suspeito; "hard" nega. Estado é perdido em restart
    // (limitação documentada no serviço — mitigar com Redis se houver SLA).
    if (evento === 'entrada' || evento === 'saida') {
      // A presença vem SEMPRE do último evento persistido em Acessos_Facial
      // (o Map do AccessStateService é só o lugar onde a decisão é tomada).
      // Com 2 instâncias, o Map desta instância não vê a saída registrada
      // pela outra — confiar nele faria o modo "hard" negar a entrada de quem
      // de fato saiu. Também cobre o pós-restart (Map vazio).
      if (idPessoa != null && (tipoPessoa === 'visitante' || tipoPessoa === 'prestador')) {
        // Visitante/prestador: a presença é a visita aberta, não o histórico
        // do facial. A entrada pelo interfone, PIN ou console não passa por
        // este webhook, e a passagem do facial é gravada com o id da Visita
        // (não o da Pessoa): pelo histórico, quem entrou pelo interfone
        // "estava fora" e a saída legítima levava "Suspeita de anti-passback"
        // (varredura 30/11, 12:00:25).
        // A credencial (QR/tag) pode ter trocado a pessoa depois da leitura.
        if (estadoVisitante === undefined || estadoVisitante?.idPessoa !== idPessoa) {
          estadoVisitante = await this.estadoDoVisitante(device.id_condominio, idPessoa);
        }
        this.accessState.setPresenca(
          device.id_condominio,
          tipoPessoa,
          idPessoa,
          estadoVisitante?.dentro ? 'dentro' : 'fora',
        );
      } else if (idPessoa != null) {
        const ultimo = await this.prisma.acessos_Facial.findFirst({
          where: {
            id_condominio: device.id_condominio,
            ...wherePessoaAtual(),
            evento: { in: ['entrada', 'saida'] },
          },
          orderBy: { timestamp: 'desc' },
          select: { evento: true },
        });
        if (ultimo) {
          this.accessState.setPresenca(
            device.id_condominio,
            tipoPessoa,
            idPessoa,
            ultimo.evento === 'entrada' ? 'dentro' : 'fora',
          );
        }
      }

      const apbBruto = this.accessState.checkAntiPassback(
        device.id_condominio,
        tipoPessoa,
        idPessoa,
        evento,
      );
      // Backlog nunca é negado por APB: o evento já aconteceu fisicamente —
      // negar agora só falsificaria a auditoria. Rebaixa para "suspeito".
      const apb =
        apbBruto === 'deny' && isBacklog ? 'allow_with_warning' : apbBruto;
      if (apb === 'deny') {
        await this.registrarEvento(device, {
          face_id:
            faceIdSalvo ||
            qrCodeLido ||
            tagRfidLida ||
            externalId ||
            'desconhecido',
          tipo_pessoa: tipoPessoa,
          id_pessoa: idPessoa,
          nome_pessoa: `${nomePessoa} (Bloqueado por Anti-passback)`,
          evento: 'negado',
          confianca,
          timestamp,
          refs: refsDaLeitura(),
        });
        const sentidoLabel = evento === 'entrada' ? 'entrada' : 'saída';
        throw new BadRequestException(
          `Acesso negado: ${sentidoLabel} repetida detectada (Anti-passback). Procure a portaria.`,
        );
      }
      // Leitor de tag/QR/LPR com antena só na entrada (saída livre): a entrada
      // repetida de morador/funcionário é o normal — no modo soft a marca
      // cairia em quase toda entrada. Só a marca é dispensada: o estado de
      // presença já foi atualizado acima e o modo hard ('deny') segue negando
      // (ou, em backlog, marcando).
      const entradaRepetidaEsperada =
        apbBruto === 'allow_with_warning' &&
        evento === 'entrada' &&
        ehLeitorSemDirecao(device.tipo) &&
        (tipoPessoa === 'morador' || tipoPessoa === 'funcionario');
      if (apb === 'allow_with_warning' && !entradaRepetidaEsperada) {
        // Modo soft: o acesso passa, mas o registro fica marcado para auditoria.
        nomePessoa = `${nomePessoa} (Suspeita de anti-passback)`;
      }
    }

    if (tipoPessoa === 'morador' || tipoPessoa === 'funcionario') {
      await this.registrarEvento(device, {
        face_id: faceIdSalvo,
        tipo_pessoa: tipoPessoa,
        id_pessoa: idPessoa,
        nome_pessoa: nomePessoa,
        evento,
        confianca,
        timestamp,
        refs: refsDaLeitura(),
      });
    } else {
      const isEntrada = evento === 'entrada';
      if (!v) {
        v = await this.prisma.visitantes.findUnique({
          where: { id: idPessoa },
        });
      }
      if (!v)
        throw new NotFoundException(
          'Cadastro de visitante/prestador não encontrado',
        );

      // Updates ATÔMICOS com guarda no where: a validação feita acima leu o
      // visitante num findUnique separado, então dois webhooks simultâneos da
      // mesma credencial (leitor com bounce, tag clonada em dois leitores)
      // passavam ambos pela validação antes de qualquer um gravar. A condição
      // no where garante que só UM update vence; count===0 significa que outro
      // evento concorrente chegou primeiro (ou a liberação foi revogada) e
      // este deve ser negado.
      if (isEntrada) {
        let r: { count: number };
        if (visitaAtivaMigrada) {
          r = await this.prisma.visitas.updateMany({
            where: { id: visitaAtivaMigrada.id, liberado: 1 },
            data: { data_entrada: timestamp, data_saida: null },
          });
        } else {
          r = await this.prisma.visitantes.updateMany({
            where: { id: v.id, liberado: 1 },
            data: { data_entrada: timestamp, data_saida: null },
          });
        }
        if (r.count === 0) {
          // Eco da própria saída no replay do backlog (mesma passagem física
          // reportada 2x; a alternância a reclassificou como 'entrada' porque
          // a saída já estava registrada). Descarta quieto — sem 'negado' falso.
          if (
            isBacklog &&
            v.data_saida &&
            timestamp.getTime() <= new Date(v.data_saida).getTime()
          ) {
            return { ok: true, backlog: true, deduped: true };
          }
          await this.registrarEvento(device, {
            face_id: faceIdSalvo,
            tipo_pessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
            id_pessoa: v.id,
            // A marca diz ao histórico do visitante que este negado grava o id da Visita.
            nome_pessoa: `${nomePessoa} (${MARCA_NEGADO_LIBERACAO_REVOGADA})`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: { origem: origemLeitura, ...refsDaVisita(v, !!visitaAtivaMigrada) },
          });
          throw new BadRequestException(
            'Acesso negado: A liberação deste visitante foi revogada ou já consumida.',
          );
        }

        // Card ao vivo: o morador vê o visitante ENTROU (melhor esforço).
        if (this.cardAoVivo) {
          const origemCard = visitaAtivaMigrada ? 'visita' : 'visitante';
          const idCard = visitaAtivaMigrada ? visitaAtivaMigrada.id : v.id;
          void this.cardAoVivo
            .entrou(origemCard, idCard, timestamp)
            .catch((err) => this.logger.warn(`Card ao vivo (entrada ${idCard}): ${err?.message ?? err}`));
        }

        // A entrada consumiu uso(s) do contador local do aparelho (UseTime) —
        // e o burst de reconhecimento (vários frames por aproximação) pode ter
        // queimado mais de um. Re-sincroniza em background para regravar o
        // cadastro com exatamente 1 uso restante (a saída): é isso que garante
        // que a saída libera UMA única vez mesmo com o aparelho offline.
        // Prestador também quando entrou por autorização remota: ela valia uma
        // entrada, e o rosto tem de sair do leitor de entrada.
        if (v.is_prestador !== 1 || (visitaAtivaMigrada && ehAutorizacaoRemota(v))) {
          if (visitaAtivaMigrada) {
            void this.syncPessoa(idPessoa).catch((err) =>
              this.logger.warn(
                `Re-sync pós-entrada da pessoa ${idPessoa} falhou: ${err?.message ?? err}`,
              ),
            );
          } else {
            void this.syncVisitante(v.id).catch((err) =>
              this.logger.warn(
                `Re-sync pós-entrada do visitante ${v.id} falhou: ${err?.message ?? err}`,
              ),
            );
          }
        }
      } else if (evento === 'saida') {
        // Visitante com VAGA ativa (o morador reservou vaga p/ o carro) NÃO é
        // deautorizado ao sair — pode reentrar quantas vezes quiser na janela,
        // como prestador. Sem isso, a 1ª saída zera liberado e o remove do
        // aparelho, impedindo a reentrada.
        // Prestador com vaga vigente também (A2: o prestador de um dia sem vaga perde na saída).
        let temVagaAtiva = false;
        if (visitaAtivaMigrada) {
          temVagaAtiva =
            (await this.prisma.vagas.count({
              where: { id_visita: visitaAtivaMigrada.id, ativo: 1, ...whereVagaVigente() },
            })) > 0;
        } else {
          temVagaAtiva =
            (await this.prisma.vagas.count({
              where: { id_visitante: v.id, ativo: 1, ...whereVagaVigente() },
            })) > 0;
        }
        // Visitante recorrente (dias da semana, com término no futuro) volta
        // outro dia: a saída não revoga a liberação, como o prestador (mesma
        // regra do check-out manual). Sem término viraria acesso permanente.
        // Recorrente = janela (término − início) maior que 24 h e ainda valendo (ehJanelaRecorrente,
        // dono 11/12): a janela de até 24 h, mesmo atravessando a meia-noite, perde na saída.
        const visitanteRecorrente =
          !!String(v.dias_semana ?? '').trim() && recorrenteValendo(v);
        // Autorização remota vale para UMA entrada: na saída não sobra
        // liberação, nem para prestador/recorrente cuja janela veio do pedido
        // (nova entrada = novo pedido ou a portaria liberar). Vaga vigente
        // cedida pelo morador é janela própria dele.
        const remotaSemVaga =
          !!visitaAtivaMigrada &&
          ehAutorizacaoRemota(v) &&
          (await this.vagasVigentesComPrazoRemoto([v])).size === 0;
        // Segurança 11/12 (A2): prestador segue a regra do visitante — só mantém com janela recorrente
        // (> 24 h) ainda valendo; vaga vigente mantém. Mesma regra de mantemLiberadoNaSaida.
        const prestadorValendo = v.is_prestador === 1 && recorrenteValendo(v);
        const manterLiberado =
          !remotaSemVaga && (prestadorValendo || temVagaAtiva || visitanteRecorrente);
        // Rodada de correções 30/11 (I2): liberada com término futuro ("Esta semana"/"Sempre que
        // vier" do interfone, recorrente) guarda o PIN para a volta. Segurança 11/12 (A5): qualquer
        // leitor (facial, tag, PIN) apaga o PIN quando a liberação acaba (ou a visita não tem fim).
        const apagarPin = !(
          manterLiberado && pinSobreviveASaida({ liberado: 1, data_hora_termino: v.data_hora_termino })
        );
        // data_entrada < timestamp: um replay de backlog com timestamp ANTERIOR
        // à entrada registrada é o eco da própria entrada (mesma passagem
        // reportada 2x: ao vivo e pelo log do aparelho) — nunca uma saída real.
        // Sem esta guarda, data_saida ficava antes de data_entrada.
        let r: { count: number };
        if (visitaAtivaMigrada) {
          r = await this.prisma.visitas.updateMany({
            where: {
              id: visitaAtivaMigrada.id,
              data_entrada: { not: null, lt: timestamp },
              data_saida: null,
            },
            data: {
              data_saida: timestamp,
              ...(apagarPin ? { codigo_acesso: null } : {}),
              liberado: manterLiberado ? 1 : 0,
            },
          });
        } else {
          r = await this.prisma.visitantes.updateMany({
            where: {
              id: v.id,
              data_entrada: { not: null, lt: timestamp },
              data_saida: null,
            },
            data: {
              data_saida: timestamp,
              ...(apagarPin ? { codigo_acesso: null } : {}),
              liberado: manterLiberado ? 1 : 0,
            },
          });
        }
        if (r.count === 0) {
          // Eco da própria entrada no replay do backlog: timestamp do aparelho
          // <= entrada registrada (o evento ao vivo usa hora de chegada, que é
          // sempre posterior). Mesma passagem física — descarta QUIETO, sem
          // poluir a auditoria com um 'negado' falso.
          if (
            isBacklog &&
            v.data_entrada &&
            timestamp.getTime() <= new Date(v.data_entrada).getTime()
          ) {
            return { ok: true, backlog: true, deduped: true };
          }
          await this.registrarEvento(device, {
            face_id: faceIdSalvo,
            tipo_pessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
            id_pessoa: v.id,
            // A marca diz ao histórico do visitante que este negado grava o id da Visita.
            nome_pessoa: `${nomePessoa} (${MARCA_NEGADO_SAIDA_DUPLICADA})`,
            evento: 'negado',
            confianca,
            timestamp,
            refs: { origem: origemLeitura, ...refsDaVisita(v, !!visitaAtivaMigrada) },
          });
          throw new BadRequestException(
            'Acesso negado: Este visitante não possui uma entrada ativa no condomínio para poder registrar saída.',
          );
        }

        // Saiu: a autorização do visitante (não-prestador) foi consumida
        // (liberado=0). Re-sincroniza em background para REMOVER o rosto do
        // aparelho — senão ele continuaria abrindo no próximo reconhecimento,
        // mesmo a nuvem negando. syncVisitante decide (prestador permanece).
        if (visitaAtivaMigrada) {
          void this.syncPessoa(idPessoa).catch((err) =>
            this.logger.warn(
              `Re-sync pós-saída da pessoa ${idPessoa} falhou: ${err?.message ?? err}`,
            ),
          );
        } else {
          void this.syncVisitante(v.id).catch((err) =>
            this.logger.warn(
              `Re-sync pós-saída do visitante ${v.id} falhou: ${err?.message ?? err}`,
            ),
          );
        }
      }

      await this.registrarEvento(device, {
        face_id: faceIdSalvo,
        tipo_pessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
        id_pessoa: v.id,
        nome_pessoa: nomePessoa,
        evento,
        confianca,
        timestamp,
        refs: { origem: origemLeitura, ...refsDaVisita(v, !!visitaAtivaMigrada) },
      });

      // Backlog não notifica em tempo real — o evento é antigo; uma rajada
      // de "fulano entrou" horas depois só confunde o morador. Fica na auditoria.
      // Sem apartamento não há a quem avisar. Nunca consultar com
      // `id_apto: undefined`: o Prisma ignora o filtro e o push iria para
      // todos os usuários de todos os condomínios.
      if ((evento === 'entrada' || evento === 'saida') && !isBacklog && v.id_apartamento) {
        try {
          const moradores = await this.prisma.users.findMany({
            where: {
              apartamentosUsers: { some: { id_apto: v.id_apartamento } },
              fcm_token: { not: null },
              notif_visitantes: 1,
            },
            select: { fcm_token: true },
          });
          const label = v.is_prestador === 1 ? 'Prestador' : 'Visitante';
          const titulo =
            evento === 'entrada' ? `${label} entrou` : `${label} saiu`;
          const corpo =
            evento === 'entrada'
              ? `${v.nome} acabou de entrar no condomínio.`
              : `${v.nome} acabou de sair do condomínio.`;
          for (const u of moradores) {
            if (u.fcm_token) {
              await this.notifications.sendPushNotification(
                u.fcm_token,
                titulo,
                corpo,
                { id: v.id.toString(), type: 'visitante_acesso' },
              );
            }
          }
        } catch (err) {
          this.logger.warn(`Push de acesso falhou: ${err}`);
        }
      }
    }

    // === PONTE: leitor identificou → aciona dispositivo de abertura ===
    //
    // Leitores RFID e QR Code só LEEM credenciais — eles não abrem a porta
    // sozinhos. Quando o webhook recebe uma identificação bem-sucedida
    // desses tipos, automaticamente acionamos todas as botoeiras e catracas
    // ativas do mesmo condomínio.
    //
    // Cenário típico: condomínio tem 1 leitor RFID na entrada + 1 botoeira
    // que abre o portão. Morador encosta o crachá → leitor identifica →
    // ponte aciona botoeira → portão abre.
    //
    // Para setups com múltiplas entradas, configure Regras_Dispositivos:
    // crie uma regra ativa que inclua o leitor X E a(s) abertura(s) que ele
    // deve acionar. Só essas aberturas serão disparadas.
    //
    // Se NENHUMA regra mapeia o leitor para aberturas específicas, cai no
    // fallback: aciona todas as aberturas ativas do condomínio (comportamento
    // legado, útil pra condomínios simples com 1 entrada).
    //
    // SAÍDA só aciona quando o destino é explícito: o leitor é etapa de um
    // caminho (1º) ou está mapeado numa regra que vale para saída (2º). O
    // fallback "aciona tudo" (3º) é exclusivo de ENTRADA — um leitor de saída
    // sem mapeamento não pode abrir todos os portões do condomínio.
    //
    // A câmera LPR entra aqui pelo mesmo caminho: ela só LÊ a placa, quem abre
    // o portão é a botoeira/catraca acionada por esta ponte.
    const isLeitor =
      device.tipo === 'tag_reader' ||
      device.tipo === 'qrcode_reader' ||
      device.tipo === 'lpr';
    // Backlog NUNCA aciona abertura: o evento é antigo (a pessoa já passou
    // enquanto a nuvem estava fora) — abrir a porta agora seria um furo.
    const ehSaida = evento === 'saida';
    // Saída só aciona abertura com direção EXPLÍCITA: leitor configurado como
    // `saida` ou direção de saída informada no payload. Saída INFERIDA pelo
    // estado da visita (leitor em `auto`: "está dentro → saída") só registra a
    // baixa — ela não passa por validade/dias/liberado/bloqueio, e abrir aqui
    // deixava quem ficou "dentro" para sempre entrar com a autorização vencida.
    const saidaExplicita =
      device.sentido === 'saida' ||
      this.normalizeEvento(payload.event, payload.direction) === 'saida';
    if (
      isLeitor &&
      (evento === 'entrada' || (ehSaida && saidaExplicita)) &&
      !isBacklog
    ) {
      // 1º) Caminho de leitores: se este leitor é etapa de um caminho ativo,
      // ele aciona SOMENTE a abertura daquela etapa.
      //
      // É o que separa portão da rua e portão interno: sem isso, o fallback
      // abaixo abriria os dois de uma vez na primeira identificação, e a
      // segunda etapa perderia o sentido.
      const etapa = await this.prisma.caminhos_Etapas.findFirst({
        where: {
          id_leitor: device.id,
          caminho: { id_condominio: device.id_condominio, ativo: 1 },
        },
        include: { abertura: true, caminho: { select: { nome: true } } },
      });

      let aberturasParaAcionar: any[];

      if (etapa) {
        // Etapa sem abertura é intencional (só registra a passagem) ou está com
        // o aparelho desativado/removido. Nos dois casos NÃO cai no fallback:
        // abrir tudo aqui seria pior do que não abrir nada.
        const alvo =
          etapa.abertura && etapa.abertura.ativo === 1 ? [etapa.abertura] : [];
        aberturasParaAcionar = alvo;
        this.logger.log(
          `Caminho "${etapa.caminho?.nome}" etapa ${etapa.ordem}: leitor ${device.id} → ${
            alvo.length ? `abertura ${alvo[0].id}` : 'nenhuma abertura vinculada'
          }`,
        );
      } else {
        // 2º) Sem caminho: mantém o roteamento por regras já existente.
        // Busca aberturas vinculadas a esse leitor via regras ativas.
        // Uma regra que tenha o leitor E aberturas define o roteamento.
        const regrasDoLeitor = await this.prisma.regras_Acesso.findMany({
          where: {
            id_condominio: device.id_condominio,
            ativo: 1,
            dispositivos: { some: { id_dispositivo: device.id } },
          },
          include: {
            dispositivos: {
              include: { dispositivo: true },
            },
          },
        });

        const aberturasMapeadas = new Map<number, typeof device>();
        for (const regra of regrasDoLeitor) {
          // Regra "só entrada" não roteia a abertura de uma saída.
          if (ehSaida && regra.sentido !== 'ambos' && regra.sentido !== 'saida') {
            continue;
          }
          for (const link of regra.dispositivos) {
            const d = link.dispositivo;
            if (
              d &&
              d.id !== device.id &&
              d.id_condominio === device.id_condominio &&
              d.ativo === 1 &&
              (d.tipo === 'botoeira' || d.tipo === 'catraca')
            ) {
              aberturasMapeadas.set(d.id, d as any);
            }
          }
        }

        if (aberturasMapeadas.size > 0) {
          aberturasParaAcionar = Array.from(aberturasMapeadas.values());
        } else if (ehSaida) {
          aberturasParaAcionar = [];
        } else {
          // Decisão 4: o fallback só aciona com exatamente UMA abertura ativa; com mais de
          // uma, falha fechado e avisa (leitor-sem-configuracao.util).
          const fallback = aberturasDoFallback(
            await this.prisma.facial_Devices.findMany({
              where: {
                id_condominio: device.id_condominio,
                ativo: 1,
                tipo: { in: ['botoeira', 'catraca'] },
              },
            }),
          );
          aberturasParaAcionar = fallback.acionar;
          if (fallback.semConfiguracao) {
            this.logger.warn(
              `Leitor ${device.id} sem caminho e sem regra, com várias aberturas no condomínio: nada acionado`,
            );
            await this.registrarEvento(device, {
              face_id: faceIdSalvo || 'ponte_auto',
              tipo_pessoa: tipoPessoa,
              id_pessoa: idPessoa,
              nome_pessoa: `${nomePessoa} (Leitor sem configuração: nenhuma abertura acionada)`,
              evento: 'falha_acionamento',
              refs: refsDaLeitura(),
            });
            void this.avisarLeitorSemConfiguracao(device);
          } else if (aberturasParaAcionar.length > 0) {
            this.logger.log(`Ponte: leitor ${device.id} sem mapeamento aciona a única abertura do condomínio`);
          }
        }
      }

      for (const abertura of aberturasParaAcionar) {
        try {
          const result = await this.client.triggerRelay(
            this.toConfig(abertura),
          );
          await this.registrarEvento(abertura, {
            face_id: faceIdSalvo || 'ponte_auto',
            tipo_pessoa: tipoPessoa,
            id_pessoa: idPessoa,
            nome_pessoa: result.ok
              ? `${nomePessoa} (acionado por ${device.nome})`
              : `${nomePessoa} (FALHA ao acionar ${abertura.nome})`,
            evento: result.ok ? 'acionado_auto' : 'falha_acionamento',
            sentido: evento,
            refs: {
              ...refsDaLeitura(),
              ...(visitaAtivaMigrada ? { id_visita: visitaAtivaMigrada.id } : {}),
            },
          });
          if (!result.ok) {
            this.logger.warn(
              `Ponte falhou: leitor ${device.id} identificou ${nomePessoa} mas trigger em ${abertura.id} (${abertura.nome}) deu erro: ${result.error ?? result.statusCode}`,
            );
          }
        } catch (err: any) {
          this.logger.warn(
            `Ponte erro inesperado: leitor ${device.id} → abertura ${abertura.id}: ${err?.message ?? err}`,
          );
        }
      }
    }

    return { ok: true, tipo: tipoPessoa, id: idPessoa, evento };
  }

  async listAcessos(idCondominio: number, limit = 50) {
    const list = await this.prisma.acessos_Facial.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { timestamp: 'desc' },
      take: Math.min(limit, 200),
    });
    return list.map((a) => {
      let observacao = null;
      const match = a.nome_pessoa.match(/\(([^)]+)\)/);
      if (match) {
        observacao = match[1];
      }
      return {
        ...a,
        observacao,
      };
    });
  }

  async listAcessosPessoa(
    tipo: 'morador' | 'visitante',
    idPessoa: number,
    limit = 30,
  ) {
    if (tipo === 'morador') {
      // Coluna tipada (inclui o morador-funcionário); linha antiga só como
      // `tipo_pessoa='morador'`, igual a antes — `funcionario` antigo pode ser
      // de um prestador de mesmo id e não entra no histórico do morador.
      const list = await this.prisma.acessos_Facial.findMany({
        where: wherePessoaDoEvento('morador', idPessoa, ['morador']),
        orderBy: { timestamp: 'desc' },
        take: Math.min(limit, 100),
      });
      return list.map((a) => {
        let observacao = null;
        const match = a.nome_pessoa.match(/\(([^)]+)\)/);
        if (match) {
          observacao = match[1];
        }
        return {
          ...a,
          observacao,
        };
      });
    }

    type MergedEntry = {
      id: number;
      id_condominio: number;
      id_device?: number | null;
      tipo_dispositivo?: string | null;
      face_id?: string | null;
      tipo_pessoa: 'visitante';
      id_pessoa: number;
      nome_pessoa: string;
      evento: 'entrada' | 'saida' | 'negado';
      confianca?: number | null;
      timestamp: Date;
      observacao?: string | null;
    };

    const DEDUP_MS = 15_000;

    // Para o caminho migrado (Pessoas / Visitas): consolida acessos faciais e entradas/saídas por PIN/manual
    if (pessoasMigrationEnabled(this.prisma)) {
      let pessoa: any = null;
      const vis = await this.prisma.visitas.findUnique({
        where: { id: idPessoa },
        include: { pessoa: true },
      });
      if (vis?.pessoa) {
        pessoa = vis.pessoa;
      } else {
        pessoa = await this.prisma.pessoas.findUnique({
          where: { id: idPessoa },
        });
      }

      if (pessoa) {
        const todasVisitas = await this.prisma.visitas.findMany({
          where: {
            id_pessoa: pessoa.id,
            id_condominio: pessoa.id_condominio,
          },
          orderBy: { created_at: 'desc' },
        });
        const todosVisIds = todasVisitas.map((x: any) => x.id);

        const acessosFacial = await this.prisma.acessos_Facial.findMany({
          where: {
            id_condominio: pessoa.id_condominio,
            OR: [
              { id_pessoa_ref: pessoa.id },
              ...(todosVisIds.length ? [{ id_visita: { in: todosVisIds } }] : []),
              // Legado (linha antiga ou gravada sem a Pessoa): só sem `id_pessoa_ref`
              // — com ela preenchida, a coluna tipada já disse de quem é.
              {
                id_pessoa_ref: null,
                OR: [
                  { tipo_pessoa: 'visitante', id_pessoa: { in: [...todosVisIds, pessoa.id] } },
                  { tipo_pessoa: 'prestador', id_pessoa: { in: [...todosVisIds, pessoa.id] } },
                  { face_id: `pessoa_${pessoa.id}` },
                  ...(pessoa.face_id ? [{ face_id: pessoa.face_id }] : []),
                ],
              },
            ],
          },
          orderBy: { timestamp: 'desc' },
          take: 100,
        });

        const facialBuckets = new Set<string>();
        for (const a of acessosFacial) {
          const b = Math.floor(a.timestamp.getTime() / DEDUP_MS);
          facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b}`);
          facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b - 1}`);
          facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b + 1}`);
          facialBuckets.add(`${pessoa.id}:${a.evento}:${b}`);
          // Evento com a visita tipada casa com a entrada/saída manual dela.
          if (a.id_visita) {
            for (const d of [b - 1, b, b + 1]) facialBuckets.add(`${a.id_visita}:${a.evento}:${d}`);
          }
        }
        const isDup = (idVis: number, evento: 'entrada' | 'saida', ts: Date) => {
          const b = Math.floor(ts.getTime() / DEDUP_MS);
          return (
            facialBuckets.has(`${idVis}:${evento}:${b}`) ||
            facialBuckets.has(`${pessoa.id}:${evento}:${b}`)
          );
        };

        const mergedList: MergedEntry[] = [];

        for (const a of acessosFacial) {
          let observacao = null;
          const match = a.nome_pessoa.match(/\(([^)]+)\)/);
          if (match) {
            observacao = match[1];
          }
          mergedList.push({
            id: a.id,
            id_condominio: a.id_condominio,
            id_device: a.id_device,
            tipo_dispositivo: a.tipo_dispositivo,
            face_id: a.face_id,
            tipo_pessoa: 'visitante',
            id_pessoa: a.id_pessoa ?? pessoa.id,
            nome_pessoa: a.nome_pessoa,
            evento:
              a.evento === 'saida'
                ? 'saida'
                : a.evento === 'negado'
                  ? 'negado'
                  : 'entrada',
            confianca: a.confianca,
            timestamp: a.timestamp,
            observacao,
          });
        }

        for (const reg of todasVisitas) {
          if (reg.data_entrada && !isDup(reg.id, 'entrada', reg.data_entrada)) {
            mergedList.push({
              id: reg.id * 1000 + 1,
              id_condominio: reg.id_condominio,
              tipo_dispositivo: 'pin',
              tipo_pessoa: 'visitante',
              id_pessoa: reg.id,
              nome_pessoa: pessoa.nome,
              evento: 'entrada',
              timestamp: reg.data_entrada,
            });
          }
          if (reg.data_saida && !isDup(reg.id, 'saida', reg.data_saida)) {
            mergedList.push({
              id: reg.id * 1000 + 2,
              id_condominio: reg.id_condominio,
              tipo_dispositivo: 'pin',
              tipo_pessoa: 'visitante',
              id_pessoa: reg.id,
              nome_pessoa: pessoa.nome,
              evento: 'saida',
              timestamp: reg.data_saida,
            });
          }
        }

        mergedList.sort((x, y) => y.timestamp.getTime() - x.timestamp.getTime());
        return mergedList.slice(0, limit);
      }
    }

    // Para visitantes, precisamos consolidar o histórico completo (acessos faciais + PIN/manual) de todas as visitas da mesma identidade
    const v = await this.prisma.visitantes.findUnique({
      where: { id: idPessoa },
    });
    if (!v) return [];

    const todasVisitas = await this.prisma.visitantes.findMany({
      where: {
        id_condominio: v.id_condominio,
        nome: v.nome,
        doc_identificacao: v.doc_identificacao || undefined,
      },
      orderBy: { created_at: 'desc' },
    });
    const todosVisIds = todasVisitas.map((x) => x.id);

    const acessosFacial =
      todosVisIds.length > 0
        ? await this.prisma.acessos_Facial.findMany({
            where: {
              id_condominio: v.id_condominio,
              ...wherePessoaDoEvento('visitante_legado', todosVisIds, ['visitante']),
            },
            orderBy: { timestamp: 'desc' },
            take: 100,
          })
        : [];

    // Deduplicação (evita duplicar se casar com acesso facial)
    const facialBuckets = new Set<string>();
    for (const a of acessosFacial) {
      const b = Math.floor(a.timestamp.getTime() / DEDUP_MS);
      facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b}`);
      facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b - 1}`);
      facialBuckets.add(`${a.id_pessoa}:${a.evento}:${b + 1}`);
    }
    const isDup = (idVis: number, evento: 'entrada' | 'saida', ts: Date) => {
      const b = Math.floor(ts.getTime() / DEDUP_MS);
      return facialBuckets.has(`${idVis}:${evento}:${b}`);
    };

    const mergedList: MergedEntry[] = [];

    // Adiciona acessos faciais
    for (const a of acessosFacial) {
      let observacao = null;
      const match = a.nome_pessoa.match(/\(([^)]+)\)/);
      if (match) {
        observacao = match[1];
      }
      mergedList.push({
        id: a.id,
        id_condominio: a.id_condominio,
        id_device: a.id_device,
        tipo_dispositivo: a.tipo_dispositivo,
        face_id: a.face_id,
        tipo_pessoa: 'visitante',
        id_pessoa: a.id_pessoa!,
        nome_pessoa: a.nome_pessoa,
        evento:
          a.evento === 'saida'
            ? 'saida'
            : a.evento === 'negado'
              ? 'negado'
              : 'entrada',
        confianca: a.confianca,
        timestamp: a.timestamp,
        observacao,
      });
    }

    // Adiciona entradas/saídas por PIN/manual
    for (const reg of todasVisitas) {
      if (reg.data_entrada && !isDup(reg.id, 'entrada', reg.data_entrada)) {
        mergedList.push({
          id: reg.id * 1000 + 1,
          id_condominio: reg.id_condominio,
          tipo_dispositivo: 'pin',
          tipo_pessoa: 'visitante',
          id_pessoa: reg.id,
          nome_pessoa: reg.nome,
          evento: 'entrada',
          timestamp: reg.data_entrada,
        });
      }
      if (reg.data_saida && !isDup(reg.id, 'saida', reg.data_saida)) {
        mergedList.push({
          id: reg.id * 1000 + 2,
          id_condominio: reg.id_condominio,
          tipo_dispositivo: 'pin',
          tipo_pessoa: 'visitante',
          id_pessoa: reg.id,
          nome_pessoa: reg.nome,
          evento: 'saida',
          timestamp: reg.data_saida,
        });
      }
    }

    mergedList.sort((x, y) => y.timestamp.getTime() - x.timestamp.getTime());
    return mergedList.slice(0, limit);
  }

  // ---------- Helpers ----------

  private toConfig(device: any): FacialDeviceConfig {
    return {
      id: device.id,
      ip: device.ip,
      porta: device.porta,
      api_user: device.api_user,
      // Idempotente: decifra se vier cifrado; texto puro passa direto.
      api_password: decryptSecret(device.api_password),
      fabricante: normalizarFabricante(device.fabricante),
    };
  }

  private parseExternalId(externalId: string): { tipo: string; id: number } {
    const match = externalId.match(
      /^(morador|visitante|prestador_servico|pessoa)_(\d+)$/,
    );
    if (!match) return { tipo: 'desconhecido', id: 0 };
    return { tipo: match[1], id: Number(match[2]) };
  }

  /**
   * Escolhe o registro de visitante CORRETO quando a mesma credencial (tag/QR)
   * aparece em vários registros da mesma pessoa (várias visitas).
   *
   * - SAÍDA: prioriza quem está DENTRO (data_entrada != null, data_saida == null).
   *   Um findFirst ingênuo pegava um registro sem entrada ativa e negava a saída.
   * - ENTRADA/demais: prioriza quem está liberado e ainda NÃO entrou nem saiu
   *   (a visita "agendada/pronta"); senão o registro mais recente.
   */
  private async findVisitanteByCredencial(
    where: CredencialVisitaWhere,
    evento: string,
  ) {
    const candidatos = await this.prisma.visitantes.findMany({ where });
    if (candidatos.length <= 1) return candidatos[0] ?? null;

    if (evento === 'saida') {
      // Está dentro agora = entrou e não saiu. Entre vários, o de entrada mais recente.
      const dentro = candidatos
        .filter((v) => v.data_entrada && !v.data_saida)
        .sort((a, b) => b.data_entrada!.getTime() - a.data_entrada!.getTime());
      if (dentro.length) return dentro[0];
    } else {
      // Entrada: prefere visita liberada e ainda não usada (sem entrada/saída).
      const prontos = candidatos
        .filter((v) => v.liberado === 1 && !v.data_entrada && !v.data_saida)
        .sort((a, b) => b.id - a.id);
      if (prontos.length) return prontos[0];
    }
    // Fallback: registro mais recente.
    return candidatos.sort((a, b) => b.id - a.id)[0];
  }

  /**
   * Equivalente a `findVisitanteByCredencial`, mas em `Visitas` — usado
   * quando a flag está ligada. `codigo_acesso`/`tag_rfid` moraram para
   * `Visitas` na migração; com a flag ligada esses campos NUNCA mais são
   * escritos em `Visitantes`, então continuar consultando só `Visitantes`
   * (Critical 1, Lote B) faz todo PIN/tag legítimo emitido depois da
   * migração voltar "credencial não encontrada" — negado — no leitor de
   * QR/tag.
   *
   * Mesma disputa de desempate de `findVisitanteByCredencial`: quando a
   * mesma credencial aparece em várias Visitas da mesma pessoa (várias
   * visitas), prioriza quem está DENTRO na saída, e quem está liberado e
   * ainda não usado na entrada.
   */
  private async findVisitaByCredencial(
    where: CredencialVisitaWhere,
    evento: string,
  ) {
    const candidatos = await this.prisma.visitas.findMany({
      where,
      include: { pessoa: true },
    });
    if (candidatos.length <= 1) return candidatos[0] ?? null;

    if (evento === 'saida') {
      const dentro = candidatos
        .filter((v: any) => v.data_entrada && !v.data_saida)
        .sort((a: any, b: any) => b.data_entrada!.getTime() - a.data_entrada!.getTime() || b.id - a.id);
      if (dentro.length) return dentro[0];
    } else {
      // Mesmo critério do rosto (escolherVisita): a visita que libera a
      // entrada agora (janela, dia, prazo da autorização remota), liberada
      // mais recentemente. A tag é gravada em todas as visitas da pessoa: pelo
      // id, a entrada caía na pré-autorização de outra unidade.
      const ctx = contextoVisita(Date.now(), await this.vagasVigentesComPrazoRemoto(candidatos));
      const vigente = vigentesParaEntrada(candidatos, ctx).find((v) => !estaDentroDoCondominio(v, ctx.agora));
      if (vigente) return vigente;
      const prontos = candidatos
        .filter((v: any) => v.liberado === 1 && !v.data_entrada && !v.data_saida)
        .sort((a: any, b: any) => b.id - a.id);
      if (prontos.length) return prontos[0];
    }
    return candidatos.sort((a: any, b: any) => b.id - a.id)[0];
  }

  /**
   * Ponto único de dispatch da credencial (QR/tag) para visitante/prestador
   * — Critical 1 (Lote B). Os dois chamadores (leitor de QR e de tag, em
   * `runWebhook`) usam este helper em vez de decidir a tabela cada um por
   * conta própria, então não há como um dos dois esquecer o branch da flag.
   *
   * Devolve o id de PESSOA (não de Visita) com a flag ligada — é o espaço de
   * id que o restante de `runWebhook` espera dali pra frente (a checagem de
   * `liberado`/janela/`dias_semana` mais adiante resolve `idPessoa` contra
   * `Pessoas`).
   *
   * Também devolve a própria `Visita` escolhida (`visita`, com `pessoa`
   * incluída) quando migrado. Critical 1 (Lote B): `findVisitaByCredencial`
   * já fez o desempate certo entre as várias Visitas que podem compartilhar a
   * mesma credencial (mesmo `tag_rfid` gravado em todas pelo `atualizarPessoa`).
   * Reconsultar `Pessoas` mais adiante e reeleger via `resolverVisitaAtivaPessoa`
   * (outro critério, sem `orderBy`) podia devolver uma Visita DIFERENTE da que
   * a credencial de fato identificou — quem chama este método deve usar
   * `visita` diretamente como `v`, sem reeleger.
   */
  private async resolverVisitantePorCredencial(
    where: CredencialVisitaWhere,
    evento: string,
  ): Promise<{
    idPessoa: number;
    nome: string;
    isPrestador: boolean;
    visita: any | null;
    /** Tabela de `idPessoa`: `Pessoas` com a flag ligada, `Visitantes` no legado. */
    espaco: 'pessoa' | 'visitante_legado';
  } | null> {
    if (pessoasMigrationEnabled(this.prisma)) {
      const visita: any = await this.findVisitaByCredencial(where, evento);
      if (!visita) return null;
      return {
        idPessoa: visita.id_pessoa,
        nome: visita.pessoa?.nome ?? 'Desconhecido',
        isPrestador: visita.is_prestador === 1,
        visita,
        espaco: 'pessoa',
      };
    }
    const visitante = await this.findVisitanteByCredencial(where, evento);
    if (!visitante) return null;
    return {
      idPessoa: visitante.id,
      nome: visitante.nome,
      isPrestador: visitante.is_prestador === 1,
      visita: null,
      espaco: 'visitante_legado',
    };
  }

  /**
   * Decide entrada/saída/negado do evento considerando o SENTIDO configurado
   * no terminal — peça-chave de um controle de acesso profissional:
   *   - negado continua negado (validação de identidade falhou)
   *   - terminal 'entrada' → sempre entrada
   *   - terminal 'saida'   → sempre saída (dá baixa)
   *   - 'auto'             → respeita o que o aparelho informou (direction/event);
   *                          se não informar, cai em entrada
   */
  private resolveEvento(
    sentido: string | undefined,
    payload: WebhookEventDto,
  ): string {
    const base = this.normalizeEvento(payload.event, payload.direction);
    if (base === 'negado') return 'negado';
    if (sentido === 'entrada') return 'entrada';
    if (sentido === 'saida') return 'saida';
    return base;
  }

  /**
   * Terminal em sentido "auto" cujo evento NÃO traz direção (nem `direction`,
   * nem entrada/saída no `event`). É o caso dos faciais Intelbras/Dahua, que só
   * reportam o reconhecimento. Nesse cenário a direção é alternada pelo último
   * acesso da pessoa (ver runWebhook), em vez de assumir sempre "entrada".
   */
  private isAmbiguousAuto(
    sentido: string | undefined,
    payload: WebhookEventDto,
  ): boolean {
    const autoSentido = !sentido || sentido === 'auto';
    const semDirecao =
      !payload.direction &&
      !/entrada|sa[ií]da|exit|\bin\b|\bout\b/i.test(payload.event ?? '');
    return autoSentido && semDirecao;
  }

  private normalizeEvento(event?: string, direction?: string): string {
    const e = (event ?? '').toLowerCase();
    const d = (direction ?? '').toLowerCase();
    if (e.includes('denied') || e.includes('negado')) return 'negado';
    if (d === 'in' || e.includes('granted') || e.includes('entrada'))
      return 'entrada';
    if (d === 'out' || e.includes('saida') || e.includes('exit'))
      return 'saida';
    return 'entrada';
  }

  /**
   * Foto pronta para o terminal: baixa/decodifica e normaliza para o limite
   * dos faciais (JPEG até 600x1200 e ~95 KB). Foto de câmera (ex.: 900x1600,
   * 121 KB) era recusada pelo aparelho com "Bad Request" e ficava pendente.
   */
  private async fetchPhotoAsBase64(foto: string): Promise<string | null> {
    const bruta = await this.fetchPhotoBrutaAsBase64(foto);
    if (!bruta) return bruta;
    // Entrega A: só LÊ a caixa do rosto no cache (nunca avalia nem espera o Rekognition). Os bytes são os
    // mesmos que o avaliar hasheou (data URL decodificada / arquivo baixado, antes de qualquer conversão).
    const rosto = (await this.fotoQualidade?.recorteDoCache(Buffer.from(bruta, 'base64')).catch(() => null)) ?? null;
    return normalizarFotoParaTerminal(bruta, rosto);
  }

  private async fetchPhotoBrutaAsBase64(foto: string): Promise<string | null> {
    if (!foto) return null;
    if (foto.startsWith('data:')) {
      const idx = foto.indexOf(',');
      return idx >= 0 ? foto.substring(idx + 1) : foto;
    }
    if (foto.startsWith('http://') || foto.startsWith('https://')) {
      try {
        if (!(await urlExternaSegura(foto))) {
          this.logger.warn('fetchPhotoBruta: URL de foto bloqueada (host interno/inválido).');
          return null;
        }
        const axios = (await import('axios')).default;
        const res = await axios.get((await this.storage?.assinarUrl(foto)) ?? foto, {
          ...agentesSemRedeInterna(), // o IP checado é o IP conectado (DNS rebinding)
          responseType: 'arraybuffer',
          timeout: 15000,
          maxRedirects: 0,
          maxContentLength: 15 * 1024 * 1024,
        });
        return Buffer.from(res.data).toString('base64');
      } catch (err) {
        this.logger.warn(`Falha baixando foto ${foto}: ${err}`);
        return null;
      }
    }
    // Já é base64 puro
    return foto;
  }

  private async markMoradorSyncStatus(id: number, status: string, errorMsg?: string | null) {
    try {
      await this.prisma.moradores.update({
        where: { id },
        data: {
          face_sync_status: status,
          face_sync_error: errorMsg ? errorMsg.slice(0, 500) : null
        },
      });
    } catch {
      /* noop */
    }
  }

  private async markVisitanteSyncStatus(id: number, status: string, errorMsg?: string | null) {
    try {
      await this.prisma.visitantes.update({
        where: { id },
        data: {
          face_sync_status: status,
          face_sync_error: errorMsg ? errorMsg.slice(0, 500) : null
        },
      });
    } catch {
      /* noop */
    }
  }

  private async markPrestadorSyncStatus(id: number, status: string, errorMsg?: string | null) {
    try {
      await this.prisma.prestadores_servico.update({
        where: { id },
        data: {
          face_sync_status: status,
          face_sync_error: errorMsg ? errorMsg.slice(0, 500) : null
        },
      });
    } catch {
      /* noop */
    }
  }
}
