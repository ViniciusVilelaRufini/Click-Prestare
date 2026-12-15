import { normalizarBloco } from '../common/rotulo-bloco.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { esperadosHojeParaConferir } from './esperados-hoje';
import { FacialService } from '../facial/facial.service';
import { instrucaoPinDoCondominio } from '../facial/instrucao-pin.util';
import { AuditoriaService, type AuditoriaAutorTipo } from '../auditoria/auditoria.service';
import { StorageService } from '../common/storage/storage.service';
import { hojeBrasilia, intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import type { RefsEvento } from '../common/evento-acesso.util';
import { marcaMoradorInterfone, marcaPedidoInterfone, marcaPortariaInterfone } from '../common/origem-acesso.util';
import {
  InterfoneService,
  ehResponsavelDaChamada,
  marcarMoradorRecusou,
  moradorChamadoPelaIa,
  moradorRecusouNaChamada,
  responsavelBloqueadoNaChamada,
  rotuloParaResponsavel,
  resumoComUnidadeLegivel,
  unidadeDaChamada,
  visaoDoApp,
} from './interfone.service';
import { InterfonePushService } from './interfone-push.service';
import { VozControleClient } from './voz-controle.client';
import { DadosEntrada, PapelVoz, assinarTokenVoz, credencialTurn, montarDadosEntrada } from './token-voz';
import { InterfoneCadastroService, VALIDADES_CADASTRO, type ValidadeCadastro, type PessoaCadastradaDaBusca } from './interfone-cadastro.service';
import { limparMotivo } from './fala-escutada';
import { InterfoneFotoService } from './interfone-foto.service';
import type { CadastroPortariaCorpo } from './cadastro-portaria';
import { InterfoneEscutaService, type EstadoEscuta } from './interfone-escuta.service';
import { InterfoneVersaoAtendeuService } from './interfone-versao-atendeu.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EncomendasService } from '../encomendas/encomendas.service';
import { categoriaDaEntrega, type EntregaDoInterfone } from '../common/entrega-interfone';
import { iaAtende } from './ia-portao';
import { porteiroPodeVer } from './porteiros-facial';
import { nomeProprio, nomesBatem, nomesBatemComDocumento } from './nome-falado';
import { textoSimples } from './unidade-falada';
import { ehFotoDeRosto } from './foto-rosto';
import type { StatusRosto } from './cacador-rosto';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela, contarComIntervalo, renovarJanela } from './estado-interfone';
import {
  TIPO_UNIDADE_FACIAL,
  enriquecerChamada,
  nomesParaApp,
  type AcessoHistorico,
  type ExtrasHistorico,
  type PedidoHistorico,
  type VisitaHistorico,
} from './historico-app';

/** Pessoa já cadastrada na lista do cadastro da chamada (console), com a foto assinada. */
export type PessoaParaCadastro = Omit<PessoaCadastradaDaBusca, 'foto'> & { foto_url: string | null };

export { RESERVA_ATENDER_MS } from './interfone.service';
/** Abrir só logo depois de atendida (toque + conversa máxima + folga): chamada órfã não abre. */
export const ABRIR_JANELA_MS = 210_000;
export const ABRIR_MAX_POR_CHAMADA = 3;
export const ABRIR_INTERVALO_MS = 5_000;
/** Trava contra toque duplo em "ligar" (por usuário/porteiro). */
const LIGAR_TRAVA_MS = 5_000;
/** Trava do cadastro na chamada (porteiro ou morador): a do processo que morreu no meio vence nisto. */
const CADASTRO_TRAVA_MS = 120_000;
const DIA_MS = 86_400_000;
const HISTORICO_DIAS = 30;
const HISTORICO_MAX = 50;
const HOJE_MAX = 200;
/** Chamada de origem do app (ligar para a portaria) considerada ativa neste prazo. */
const ORIGEM_ATIVA_MS = 10 * 60_000;

export interface QuemMorador {
  papel: 'morador';
  /** Users.id */
  uid: number;
  nome: string;
}
export interface QuemPortaria {
  papel: 'portaria';
  /** Funcionarios_Portaria.id */
  uid: number;
  nome: string;
  idCondominio: number;
}
export interface QuemCentral {
  papel: 'central';
  /** Central_Operadores.id */
  uid: number;
  nome: string;
}
export type Quem = QuemMorador | QuemPortaria | QuemCentral;

/** Por que o operador da central abriu o portão: obrigatório para ele e gravado na auditoria. */
export const MOTIVOS_ABERTURA = ['visitante_identificado', 'entrega', 'prestador', 'morador_sem_acesso', 'emergencia', 'outro'] as const;
export type MotivoAbertura = (typeof MOTIVOS_ABERTURA)[number];
export interface MotivoAberturaPedido {
  codigo: MotivoAbertura;
  /** Obrigatório quando `codigo === 'outro'`. */
  detalhe?: string;
}
const DETALHE_MOTIVO_MAX = 255;

/** Tipos de chamada que o porteiro do prédio e o operador da central atendem na portaria. */
const TIPOS_NA_PORTARIA: readonly string[] = ['facial_unidade', 'facial_portaria', 'unidade_portaria'];
/** Tipos de chamada com portão (o facial da chamada) para abrir. */
const TIPOS_COM_PORTAO: readonly string[] = ['facial_unidade', 'facial_portaria'];
/**
 * Console liga para o facial (30/11): o porteiro chama o terminal do portão. Tem portão para abrir (o
 * do próprio facial), sem motivo, como nas outras do porteiro. Desde 01/12 tem também o cadastro rápido, a foto,
 * a consulta de CPF e a escuta, como na facial_portaria atendida — só para o porteiro que ligou. Pedido, não.
 */
const TIPO_PORTARIA_FACIAL = 'portaria_facial';
/** Selo de não atendidas (app): quando o morador viu o histórico da unidade (EstadoCompartilhado, sem SQL). */
const chaveVisto = (uid: number, idApartamento: number) => `interfone:visto:${uid}:${idApartamento}`;
/** O "visto" é lembrado bem além da janela do histórico (30 dias). */
const VISTO_TTL_MS = 60 * 86_400_000;
/** Pendentes no topo ao vivo do app (só os não expirados; na prática 1 ou 2). */
const PAINEL_PENDENTES_MAX = 10;

/**
 * Pedido do portão: autorizar só abre com a chamada ativa ou encerrada há até 5 min (conta do
 * `encerrada_em`) e nunca depois de 15 min da criação da chamada, qualquer que seja o estado (chamada
 * que ficou "ativa" porque o serviço perdeu o fim). Chamada encerrada sem horário de fim gravado:
 * fora da janela (falha fechado).
 */
export const PEDIDO_JANELA_MS = 5 * 60_000;
export const PEDIDO_TETO_MS = 15 * 60_000;

/**
 * Instante no segundo cheio (sem milissegundos), como fica numa coluna DATETIME(0). Toda data que
 * é gravada e depois comparada por igualdade (ou contra outra coluna) passa por aqui: o MySQL
 * arredonda o milissegundo e a igualdade com o valor em memória não casaria.
 */
export function segundoCheio(ms: number): Date {
  return new Date(Math.floor(ms / 1000) * 1000);
}
export function chamadaNaJanelaDoPedido(
  c: { estado: string; encerrada_em: Date | null; created_at: Date },
  agoraMs: number,
): boolean {
  if (!c.created_at || agoraMs - c.created_at.getTime() > PEDIDO_TETO_MS) return false;
  if (c.estado !== 'encerrada') return true;
  return !!c.encerrada_em && agoraMs - c.encerrada_em.getTime() <= PEDIDO_JANELA_MS;
}

/**
 * Segurança 11/12 (P4): o portão só ABRE pelo Autorizar com a chamada ativa ou encerrada há até
 * 60 s. Depois disso (e dentro da janela do pedido, 5 min) o Autorizar fica gravado e libera o
 * cadastro da visita, mas não aciona o relé: ninguém está mais na frente da câmera.
 */
export const PEDIDO_JANELA_ABRIR_MS = 60_000;
export function chamadaNaJanelaDeAbrirPorPedido(
  c: { estado: string; encerrada_em: Date | null; created_at: Date },
  agoraMs: number,
): boolean {
  if (!chamadaNaJanelaDoPedido(c, agoraMs)) return false;
  if (c.estado !== 'encerrada') return true;
  return !!c.encerrada_em && agoraMs - c.encerrada_em.getTime() <= PEDIDO_JANELA_ABRIR_MS;
}

/** Resultado físico do abrir: 'incerto' = o relé pode ter disparado sem confirmação (grave 14/12). */
type ResultadoAbertura = 'aberto' | 'nada' | 'incerto';

/**
 * `{ ok, motivo }` do abrir. 'abertura_nao_confirmada' (grave 14/12): o console diz "A central não
 * confirmou a abertura. Confira o portão." em vez de "não foi possível abrir".
 */
function resultadoDaAbertura(a: ResultadoAbertura): { ok: boolean; motivo?: string } {
  if (a === 'aberto') return { ok: true };
  return { ok: false, motivo: a === 'incerto' ? 'abertura_nao_confirmada' : 'falha_ao_abrir' };
}

/** O que vai para o evento da abertura (Acessos_Facial) via FacialService.abrirDispositivoInterno. */
export interface ContextoAbertura {
  origem: 'interfone';
  tipoPessoa: string;
  idPessoa?: number | null;
  nomePessoa: string;
  credencial?: string;
  /** Origem e referências tipadas do evento (colunas de Acessos_Facial); o legado segue em `credencial`. */
  refs?: RefsEvento;
}

const NOME_EVENTO_MAX = 200;

/** Resposta do "Cadastrar" / "Cadastrar e abrir portão" do porteiro que atendeu (console). */
export type RespostaCadastroPortaria =
  | { ok: true; id_visita: number | null; pin: string | null; aberto: boolean | null; motivo_abrir?: string }
  | {
      ok: false;
      motivo: 'pessoa_bloqueada' | 'chamada_nao_atendida' | 'atendida_por_outro' | 'chamada_expirada' | 'sem_portao' | 'unidade_obrigatoria';
    }
  /**
   * Produção 01/12 (chamada 185): o CPF é de outra Pessoa do condomínio, com outro nome. `dica_nome` é o
   * nome dela mascarado ("V******* V. R."); reenviar com `confirmou_mesma_pessoa` usa essa Pessoa.
   */
  | { ok: false; motivo: 'cpf_de_outra_pessoa'; dica_nome: string };

/**
 * Evento da abertura pelo cadastro do porteiro (bancada 30/11, chamada 64: saía "<visitante>
 * (liberado por <porteiro>)" como "portão aberto pelo interfone", sem a entrada do visitante): o nome
 * do visitante (ou da entrega) só, com a marca `interfone:portaria:<idChamada>` para o dashboard
 * mostrar a entrada e o porteiro que liberou.
 */
export function contextoAberturaDaPortaria(
  idChamada: number,
  p: { tipoPessoa: string; idPessoa: number | null; nome: string; idVisita?: number | null },
): ContextoAbertura {
  const padrao = p.tipoPessoa === 'entregador' ? 'Entregador' : 'Visitante';
  return {
    origem: 'interfone',
    tipoPessoa: p.tipoPessoa,
    idPessoa: p.idPessoa,
    nomePessoa: ((p.nome ?? '').trim() || padrao).slice(0, NOME_EVENTO_MAX),
    credencial: marcaPortariaInterfone(idChamada),
    refs: { origem: 'portaria_interfone', id_chamada: idChamada, id_pessoa_ref: p.idPessoa, id_visita: p.idVisita },
  };
}

/**
 * Evento da abertura pelo pedido (bancada 29/11, chamada 43: saía "Interfone Bloco A · Apto 106"
 * sem a pessoa): o visitante do pedido. Com a visita já vinculada, a Pessoa dela (nome, id, tipo);
 * senão o nome dito. Entrega: o entregador e a empresa, sem id_pessoa. `credencial` leva a marca do
 * pedido (`interfone:pedido:<id>`) para o dashboard mostrar o morador que autorizou e o cadastro
 * completar o id_pessoa depois.
 */
export function contextoAberturaDoPedido(
  p: { id: number; nome_falado: string | null; tipo: string | null; empresa?: string | null; id_chamada: number },
  pessoa?: { id: number; nome: string | null; tipo_pessoa: string | null } | null,
  idVisita?: number | null,
): ContextoAbertura {
  const falado = (p.nome_falado ?? '').trim();
  const credencial = marcaPedidoInterfone(p.id);
  if (p.tipo === 'entrega') {
    const empresa = (p.empresa ?? '').trim();
    const nome = [falado || 'Entregador', empresa].filter(Boolean).join(' · ');
    return { origem: 'interfone', tipoPessoa: 'entregador', idPessoa: null, nomePessoa: nome.slice(0, NOME_EVENTO_MAX), credencial, refs: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada } };
  }
  const tipoDaPessoa = pessoa?.tipo_pessoa === 'visitante' || pessoa?.tipo_pessoa === 'prestador' ? pessoa.tipo_pessoa : null;
  return {
    origem: 'interfone',
    tipoPessoa: tipoDaPessoa ?? (p.tipo === 'servico' ? 'prestador' : 'visitante'),
    idPessoa: pessoa?.id ?? null,
    nomePessoa: ((pessoa?.nome ?? '').trim() || falado || 'Visitante').slice(0, NOME_EVENTO_MAX),
    credencial,
    refs: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada, id_pessoa_ref: pessoa?.id, id_visita: idVisita },
  };
}

/** "Deslize para abrir e cadastrar" do morador que atendeu no app (POST interfone/app/chamadas/:id/cadastrar-e-abrir). */
export interface CadastroMoradorCorpo {
  nome: string;
  usar_cpf_ouvido: boolean;
  consentimento_rosto: boolean;
  /** O CPF mascarado que o app mostrou (revisão M3): o ouvido só vale se ainda é esse. Sem o campo, não confere. */
  cpf_mascarado?: string | null;
  /** Melhorias 30/11: "Só hoje" (padrão), "Esta semana", "Sempre que vier". */
  validade?: ValidadeCadastro;
  /** Melhorias 30/11: `entrega` só abre (ninguém é cadastrado); padrão `visita`. */
  tipo?: 'visita' | 'entrega';
  /** Melhorias 30/11: o motivo mostrado ao morador. Sem o campo, o ouvido; null, nenhum. */
  motivo?: string | null;
  /**
   * Refinamentos 30/11: o app mostrou "Visita válida até ..." (cadastro.visita_vigente) — reaproveita
   * essa visita como está (nem visita nem PIN novos, término intacto) e marca a entrada.
   */
  usar_visita_vigente?: boolean;
  /** Produção 01/12 (chamada 185): "é a mesma pessoa" do CPF ouvido, mesmo com outro nome. */
  confirmou_mesma_pessoa?: boolean;
}

export type MotivoCadastroMorador =
  | 'pessoa_bloqueada'
  /** Produção 01/12 (chamada 185): o CPF ouvido é de outra Pessoa do condomínio (o nome não confere). */
  | 'cpf_de_outra_pessoa'
  /** R-cpf3: recusa genérica ao morador (a pessoa está bloqueada, mas o app não diz isso). */
  | 'nao_permitido'
  | 'nome_obrigatorio'
  | 'chamada_nao_atendida'
  | 'atendida_por_outro'
  | 'cadastro_em_andamento'
  | 'cadastro_indisponivel';

export type RespostaCadastroMorador =
  | {
      ok: true;
      aberto: boolean;
      motivo_abrir?: string;
      id_visita: number;
      pin: string | null;
      /** Como o visitante usa o PIN nos terminais do condomínio (null sem PIN). */
      instrucao_pin?: string | null;
      /** Pediu o CPF ouvido, mas ele expirou ou não é mais o que o app mostrou: cadastrado só com o nome. */
      cpf_descartado?: true;
      /**
       * Refinamentos 30/11: `enviado` (consentimento + foto neste cadastro), `cadastrado` (a Pessoa já
       * tinha rosto no facial), `sem_foto` (consentiu, mas a foto do rosto não pôde ser tirada) ou null.
       * O app só oferece o "Enviar PIN" a quem fica sem rosto.
       */
      rosto: 'enviado' | 'cadastrado' | 'sem_foto' | null;
      /** A visita já existia (a aberta vigente ou a do PIN mantido): nada novo foi criado. */
      reaproveitada: boolean;
      /** Fim da validade da visita (ISO); null só se a visita vigente reaproveitada não tem fim. */
      validade_ate: string | null;
    }
  /** Entrega (melhorias 30/11): só abre, sem cadastro. */
  | { ok: true; aberto: boolean; motivo_abrir?: string }
  | { ok: false; aberto: false; motivo: MotivoCadastroMorador; mensagem?: string };

/** R-cpf3: o texto que o app mostra quando a API recusa liberar a pessoa (nunca diz "bloqueado"). */
export const MENSAGEM_NAO_PERMITIDO = 'Não é possível liberar esta pessoa pelo app.';
/**
 * Produção 01/12 (chamada 185): o CPF ouvido já é de outra pessoa cadastrada (o nome não confere). Ao
 * morador não vai nenhuma dica do nome do cadastro (R-cpf3).
 */
export const MENSAGEM_CPF_DE_OUTRA_PESSOA = 'O CPF ouvido já está cadastrado com outro nome. Confira o nome ou cadastre sem o CPF.';

/** O que vai ao app na tela da chamada (só o morador que atendeu). Nunca o CPF completo. */
export interface SugestaoParaApp {
  nome: string | null;
  cpf_mascarado: string | null;
  tem_cpf: boolean;
  /** `tem_rosto`: a Pessoa já tem foto e rosto sincronizado/enviado ao facial (o app não oferece a caixa do rosto). */
  cadastro:
    | { encontrado: false }
    | {
        /**
         * R-cpf3: só revelado (nome e foto) quando o nome ouvido bate com o do cadastro; bloqueio e visita
         * vigente nunca vão ao morador (a API recusa liberar o bloqueado com motivo genérico).
         */
        encontrado: true;
        nome: string;
        foto_url: string | null;
        tem_rosto: boolean;
      }
    | null;
  /** Melhorias 30/11: o que o visitante disse que veio fazer (≤ 80, sem dígitos de CPF). */
  motivo: string | null;
  tipo: 'visita' | 'entrega';
  /** Só em entrega (iFood...). */
  empresa: string | null;
  /** R-entrega: pedido do módulo Delivery esperado hoje na unidade (só com a entrega ouvida); null sem. */
  entrega_esperada: { estabelecimento: string } | null;
  /**
   * A foto AO VIVO, assinada: SÓ o recorte aprovado da chamada (interfone/rosto/) — nunca o snapshot
   * cru do facial (30/11) nem a foto do cadastro achado (R-cpf3: ela nunca substitui a ao vivo).
   */
  foto_rosto_url: string | null;
  /**
   * Rosto do visitante (30/11): `encontrado` com foto_rosto_url; sem ela, `procurando` enquanto a caça
   * do rosto roda (escuta ligada) e `sem_rosto` depois que ela desistiu (ou sem caça).
   */
  rosto_status: StatusRosto;
}

/** Resposta do "Tirar foto agora" do morador: ok, ou o motivo (os de fotoDoRosto, `aguarde`, `limite`...). */
export type RespostaTirarFotoMorador = { ok: true } | { ok: false; motivo: string };

/**
 * R-cpf3: o que identifica a consulta de CPF do porteiro na auditoria sem guardar o CPF — HMAC-SHA256
 * dos dígitos com um segredo do servidor (o CPF tem poucas combinações: hash puro seria reversível),
 * 32 caracteres hex. O mesmo CPF dá o mesmo valor (dá para cruzar consultas).
 */
export function hashDoCpf(cpf: string): string | null {
  // Sem segredo configurado não há hash: um segredo fixo no código deixaria o CPF reversível.
  const segredo = process.env['AUDITORIA_HASH_SECRET'] || process.env['JWT_SECRET'] || process.env['VOZ_TOKEN_SECRET'];
  if (!segredo) return null;
  return createHmac('sha256', segredo).update(String(cpf ?? '').replace(/[^0-9]/g, '')).digest('hex').slice(0, 32);
}

/** "***.***.**7-25": só os 3 últimos dígitos do CPF; null sem CPF de 11 dígitos. */
export function mascararCpf(cpf: string | null | undefined): string | null {
  const d = String(cpf ?? '').replace(/\D/g, '');
  return d.length === 11 ? `***.***.**${d[8]}-${d.slice(9)}` : null;
}

/** Evento da abertura pelo cadastro do morador no app: o visitante e a marca `interfone:morador:<idChamada>`. */
export function contextoAberturaDoMorador(
  idChamada: number,
  p: { tipoPessoa: string; idPessoa: number | null; nome: string; idVisita?: number | null },
): ContextoAbertura {
  const base = contextoAberturaDaPortaria(idChamada, p);
  return { ...base, credencial: marcaMoradorInterfone(idChamada), refs: { ...base.refs, origem: 'morador_interfone' } };
}

/** A Pessoa achada pelo CPF ouvido (para a tela do morador). */
type PessoaOuvida = { nome: string; foto: string | null; bloqueado: boolean; temRosto: boolean; visitaVigente: { ate: Date | null } | null };

/** Cadastro achado pelo CPF ouvido, lembrado alguns segundos (o app consulta o estado a cada ~3 s). */
const CADASTRO_LEMBRADO_MS = 15_000;

const AUTOR_TIPO: Record<Quem['papel'], AuditoriaAutorTipo> = {
  morador: 'user',
  portaria: 'funcionario_portaria',
  central: 'operador_central',
};
const ROTULO_AUTOR: Record<Quem['papel'], string> = { morador: 'Morador', portaria: 'Portaria', central: 'Central' };

export interface ItemHistorico {
  id: number;
  tipo: string;
  inicio: Date;
  resultado: string | null;
  atendida_por_nome: string | null;
  /** URL do bucket; o ArquivosPrivadosInterceptor assina na saída HTTP. */
  foto_url: string | null;
  porta_aberta: boolean;
}

/** Item do histórico do app (contrato 30/11): os campos antigos + título, origem, estado... Sem nada da IA. */
export type ItemHistoricoApp = ItemHistorico & ExtrasHistorico;

/** Detalhe de uma chamada no app: o item + quem abriu e o facial. */
export type DetalheChamadaApp = ItemHistoricoApp & { porta_aberta_por_nome: string | null; facial_nome: string | null };

/** Topo ao vivo do interfone no app. */
export interface PainelApp {
  faciais: { id: number; nome: string; conectado: boolean }[];
  portaria_online: boolean;
  pendentes: {
    id_pedido: number;
    id_chamada: number;
    nome: string;
    foto_url: string | null;
    tipo: string;
    empresa: string | null;
    /** ISO 8601 UTC. */
    criado_em: string;
  }[];
  nao_atendidas_novas: number;
}

/** Item da lista de chamadas do console (hoje ou um dia anterior). */
export type ItemConsole = ItemHistorico & {
  unidade: string;
  estado: string;
  /** Para ligar de volta; null quando a unidade foi apagada ou a chamada não tem unidade. */
  id_apartamento: number | null;
  porta_aberta_por_nome: string | null;
  /** Resumo da conversa com a portaria virtual (IA); null sem IA ou depois dos 90 dias. Só no console (LGPD: o app não leva). */
  ia_resumo: string | null;
};

function conflito(motivo: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, motivo, message });
}

/** 409 de quando a chamada é disputada entre o porteiro do prédio e a central. */
function atendidaPorOutro(): ConflictException {
  return conflito('atendida_por_outro', 'Outra pessoa atendeu esta chamada.');
}

/** Motivo de abertura da central: código da lista; `outro` exige o detalhe. 400 antes de qualquer consulta. */
export function validarMotivoAbertura(m: unknown): MotivoAberturaPedido {
  const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const codigo = typeof o['codigo'] === 'string' ? o['codigo'].trim() : '';
  const erro = (motivo: string, message: string) => new BadRequestException({ statusCode: 400, motivo, message });
  if (!codigo) throw erro('motivo_obrigatorio', 'Informe o motivo da abertura do portão.');
  if (!(MOTIVOS_ABERTURA as readonly string[]).includes(codigo)) throw erro('motivo_invalido', 'Motivo de abertura inválido.');
  const detalhe = typeof o['detalhe'] === 'string' ? o['detalhe'].trim().slice(0, DETALHE_MOTIVO_MAX) : '';
  if (codigo === 'outro' && !detalhe) throw erro('motivo_obrigatorio', 'Descreva o motivo da abertura do portão.');
  return detalhe ? { codigo: codigo as MotivoAbertura, detalhe } : { codigo: codigo as MotivoAbertura };
}

/** 403 do módulo desligado: o console e o app tratam como "interfone não existe aqui". */
/**
 * Decisão do dono (11/12, prof-3 G3): pelo app o morador só liga para o facial da portaria geral
 * (`interfone_blocos` vazio = atende todos os blocos) ou para o do bloco de uma unidade dele com vínculo
 * atual (`blocos`, já normalizados). Facial de área social nunca. JSON de blocos inválido falha fechado.
 */
export function facialPermitidoAoMorador(
  f: { id_area_social?: number | null; interfone_blocos?: string | null },
  blocos: ReadonlySet<string>,
): boolean {
  if (f.id_area_social != null) return false;
  const bruto = f.interfone_blocos;
  if (bruto == null || bruto.trim() === '') return true;
  let lista: unknown;
  try {
    lista = JSON.parse(bruto);
  } catch {
    return false;
  }
  if (!Array.isArray(lista)) return false;
  if (lista.length === 0) return true;
  return lista.some((b) => typeof b === 'string' && blocos.has(normalizarBloco(b)));
}

function facialForaDoEscopo(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    motivo: 'facial_fora_do_escopo',
    message: 'Pelo app você só pode ligar para a portaria geral e para o facial do seu bloco.',
  });
}

function moduloDesligado(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    motivo: 'modulo_desligado',
    message: 'O interfone não está ligado neste condomínio.',
  });
}

/**
 * Ações do app e do console no interfone: atender, recusar, abrir, ligar,
 * histórico e preferências. O núcleo (InterfoneService) cuida do estado que
 * vem do serviço de voz; aqui ficam as regras de quem pode o quê.
 *
 * Regra de ouro (Global Constraints): ninguém abre fora da chamada — abrir
 * exige chamada `atendida`, quem pede = quem atendeu, e abre o facial DA
 * chamada (o pedido não escolhe portão).
 */
/**
 * Facial atendido pelo morador: direto na unidade, ou chamado pela IA (facial_portaria com ia_iniciada_em). "Ver
 * portão" (unidade_facial, 01/12): o morador que ligou do app para o facial — e só ele (atendeu = quem ligou).
 */
function ehFacialDoMorador(c: {
  tipo: string;
  ia_iniciada_em?: Date | null;
  atendida_por_id?: number | null;
  id_user_origem?: number | null;
}): boolean {
  if (c.tipo === 'unidade_facial') return c.id_user_origem != null && c.id_user_origem === c.atendida_por_id;
  return c.tipo === 'facial_unidade' || (c.tipo === 'facial_portaria' && !!c.ia_iniciada_em);
}

@Injectable()
export class InterfoneAcoesService {
  private readonly logger = new Logger(InterfoneAcoesService.name);
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /**
   * Aberturas por chamada (limite e intervalo), "ligar" em andamento por quem liga e cadastro em
   * andamento por chamada (clique duplo não cria duas Visitas): entre as instâncias, no
   * EstadoCompartilhado (estado-interfone.ts). Banco com erro → lança (nega), nunca libera em dobro.
   */
  private _estadoComp?: EstadoCompartilhado;
  private get estadoComp(): EstadoCompartilhado {
    return (this._estadoComp ??= new EstadoCompartilhado(this.prisma as any));
  }
  /** Cadastro achado pelo CPF ouvido, por chamada (memória desta réplica; o CPF fica só na chave). */
  private readonly cadastroOuvido = new Map<number, { cpf: string; em: number; p: PessoaOuvida | null }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly nucleo: InterfoneService,
    private readonly push: InterfonePushService,
    private readonly voz: VozControleClient,
    @Optional() private readonly facial?: FacialService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly cadastro?: InterfoneCadastroService,
    @Optional() private readonly fotos?: InterfoneFotoService,
    @Optional() private readonly escuta?: InterfoneEscutaService,
    @Optional() private readonly versoes?: InterfoneVersaoAtendeuService,
    /** Bancada 01/12: a entrega liberada na chamada aparece na tela Delivery. */
    @Optional() private readonly delivery?: DeliveryService,
    /** Dono 01/12: o pacote (Mercado Livre, Correios... e empresa desconhecida) vai para Encomendas. */
    @Optional() private readonly encomendas?: EncomendasService,
    /** Seg-pessoas (11/12): o responsável tocado pela IA só atende/abre com o vínculo vigente. */
    @Optional() private readonly responsaveis?: ResponsaveisService,
  ) {}

  /**
   * Como o visitante usa o PIN nos terminais do condomínio (uma consulta por resposta).
   * Sem passe no texto do app: o "Enviar PIN" manda só o código. Pela visita: o portão onde o PIN
   * dela está em conflito volta ao texto padrão.
   */
  private instrucaoDoPin(idCondominio: number, pin: string | null, idVisita?: number | null): Promise<string | null> {
    return instrucaoPinDoCondominio(this.prisma as any, idCondominio, pin, false, idVisita);
  }

  /**
   * Entrega liberada na chamada — pedido autorizado pelo morador (portaria virtual/central), o morador
   * na chamada ou o porteiro no cadastro rápido. Decisão do dono (01/12): comida (iFood, Rappi... ou
   * "lanche"/"pizza" sem app) vai para a tela Delivery (DeliveryService.registrarEntregaDoInterfone);
   * todo o resto — Mercado Livre, Amazon, Correios, transportadoras e empresa desconhecida — vai para
   * Encomendas (EncomendasService.registrarEntregaDoInterfone). Os dois são idempotentes pela chamada.
   * Só depois do portão aberto, em segundo plano: não atrasa nem desfaz a abertura.
   */
  registrarEntregaLiberada(d: EntregaDoInterfone): void {
    const vaiParaDelivery = d.destino ? d.destino === 'delivery' : categoriaDaEntrega(d) === 'comida';
    if (vaiParaDelivery) {
      const delivery = this.delivery;
      if (!delivery) return;
      this.nucleo.emSegundoPlano(`entrega da chamada ${d.idChamada} no Delivery`, () => delivery.registrarEntregaDoInterfone(d));
      return;
    }
    const encomendas = this.encomendas;
    if (!encomendas) return;
    this.nucleo.emSegundoPlano(`pacote da chamada ${d.idChamada} nas Encomendas`, () => encomendas.registrarEntregaDoInterfone(d));
  }

  // ─────────────────────────────────────────── atender / recusar / abrir

  /**
   * Central (`QuemCentral`): só em condomínio com `central_contratada = 1`, chamada na portaria
   * (`facial_unidade`, `facial_portaria` ou `unidade_portaria`). Porteiro do prédio e operador
   * disputam a mesma reserva: o primeiro vence e o outro recebe 409 `atendida_por_outro`.
   */
  async atender(id: number, quem: Quem, versaoApp?: unknown): Promise<DadosEntrada> {
    if (quem.papel === 'portaria') await this.assertModulo(quem.idCondominio);
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    const { responsavel } = await this.assertPodeVer(c, quem, { responsavel: true });
    if (quem.papel !== 'portaria') await this.assertModulo(c.id_condominio);
    if (c.estado === 'encerrada') throw conflito('encerrada', 'A chamada já terminou.');
    if (c.estado === 'atendida') {
      // O mesmo operador que já entrou (reconexão do console): mesmos dados de entrada, token novo.
      if (quem.papel === 'central' && c.atendida_por_tipo === 'central' && c.atendida_por_id === quem.uid) {
        return this.dadosEntrada(c.id, quem.papel, quem.uid, quem.nome, this.segredos(), this.agora());
      }
      if (quem.papel === 'central' || c.atendida_por_tipo === 'central') throw atendidaPorOutro();
      throw conflito('ja_atendida', 'A chamada já foi atendida.');
    }

    // Morador: a chamada tocando na unidade, ou a portaria virtual chamando o morador (dentro do
    // toque). Na `ia` porteiro e central não entram: a central é só da IA.
    // O responsável de plantão só atende o toque da IA (nunca o toque da unidade).
    const pode =
      quem.papel === 'morador'
        ? responsavel
          ? moradorChamadoPelaIa(c, this.agora())
          : (c.estado === 'chamando' && (c.tipo === 'facial_unidade' || c.tipo === 'portaria_unidade')) ||
            moradorChamadoPelaIa(c, this.agora())
        : c.estado === 'portaria' && TIPOS_NA_PORTARIA.includes(c.tipo);
    if (!pode) throw conflito('ja_atendida', 'A chamada não está disponível para você.');

    const segredos = this.segredos();
    const agora = this.agora();
    // Reserva vale só no estado atual: se a chamada for para a portaria, o
    // pedido do morador não segura o porteiro.
    if (!(await this.nucleo.reservar(c.id, `${quem.papel}:${quem.uid}`, c.estado, agora))) {
      const dono = (await this.nucleo.donoDaReserva(c.id, c.estado, agora)) ?? '';
      if (quem.papel === 'central' || dono.startsWith('central:')) throw atendidaPorOutro();
      throw conflito('ja_atendida', 'Já atendida em outro aparelho.');
    }
    // R-versao: a versão do aparelho do morador que atendeu decide se a escuta liga para ele.
    // O responsável não grava: sem versão, a escuta fica fora do escopo (ele não vê escuta).
    if (quem.papel === 'morador' && !responsavel) await this.versoes?.gravar(c.id, quem.uid, versaoApp);
    if (quem.papel === 'central') {
      // Operador que pegou a chamada. Condicional: quem já entrou na mídia não é sobrescrito; se
      // outro papel entrar depois (a reserva venceu), o "atendida" do núcleo limpa o campo.
      await this.prisma.interfone_Chamadas.updateMany({
        where: { id: c.id, estado: 'portaria', atendida_em: null },
        data: { id_operador_central: quem.uid },
      });
    }

    return this.dadosEntrada(c.id, quem.papel, quem.uid, quem.nome, segredos, agora);
  }

  async recusar(id: number, idUser: number): Promise<{ ok: true }> {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    // null = responsável de plantão chamado pela IA (sem vínculo com a unidade).
    const vinculo = await this.vinculoOuResponsavel(c, idUser, true);
    // Quem reservou e desistiu (ex.: "Conectando…" e recusou) libera a chamada.
    await this.nucleo.liberarReserva(c.id, `morador:${idUser}`);
    const tocando = c.estado === 'chamando' && (c.tipo === 'facial_unidade' || c.tipo === 'portaria_unidade');
    // Portaria virtual chamando o morador: a recusa conta para avisar a IA (não encerra a chamada).
    const chamadoPelaIa = c.estado === 'ia' && !!c.ia_chamando_em && TIPOS_COM_PORTAO.includes(c.tipo);
    if (!tocando && !chamadoPelaIa) return { ok: true };
    // C00 (revisão 12/12): a recusa explícita de UM morador já vale para o responsável de plantão — com dois
    // moradores, um recusa e o outro deixa esgotar, e "todos recusaram" nunca acontecia. Só o toque do
    // morador (no facial da unidade, ou o do chamar_morador da IA; não a rodada de responsáveis).
    const toqueDoMorador = (tocando && c.tipo === 'facial_unidade') || (chamadoPelaIa && !c.ia_responsavel_motivo);
    if (vinculo !== null && toqueDoMorador) {
      await marcarMoradorRecusou(this.nucleo.estadoComp, c.id).catch((e) =>
        this.logger.warn(`Interfone: marca de recusa do morador não gravou na chamada ${c.id}: ${(e as Error)?.message ?? e}`),
      );
    }

    if (!(await this.acrescentarRecusa(c.id, idUser))) return { ok: true };
    // Todos em que o toque SAIU recusaram? (regra no núcleo, também chamada
    // depois de o toque gravar quem tocou)
    await this.nucleo.avaliarRecusas(c.id);
    return { ok: true };
  }

  /**
   * Algum pedido desta chamada foi negado pelo morador (Ruling 11/12, I1; o mesmo do moradorNegou da IA)?
   * Erro na leitura: true (falha fechada — o responsável não abre sem saber; a emergência abre igual).
   */
  private async pedidoNegadoNaChamada(idChamada: number): Promise<boolean> {
    try {
      return !!(await this.prisma.interfone_Pedidos.findFirst({ where: { id_chamada: idChamada, estado: 'negado' }, select: { id: true } }));
    } catch (e) {
      this.logger.warn(`Interfone: pedido negado da chamada ${idChamada} não conferido: ${(e as Error)?.message ?? e}`);
      return true;
    }
  }

  /**
   * Acrescenta a recusa sem perder outra que chegue junto: grava só se
   * `recusas` ainda é o que foi lido (tenta de novo se mudou).
   */
  private async acrescentarRecusa(id: number, idUser: number): Promise<Set<number> | null> {
    for (let i = 0; i < 8; i++) {
      const linha = await this.prisma.interfone_Chamadas.findUnique({ where: { id }, select: { recusas: true } });
      if (!linha) return null;
      const lista = new Set<number>(this.lerRecusas(linha.recusas));
      if (lista.has(idUser)) return lista;
      lista.add(idUser);
      const r = await this.prisma.interfone_Chamadas.updateMany({
        where: { id, recusas: linha.recusas ?? null },
        data: { recusas: JSON.stringify([...lista]) },
      });
      if (r.count === 1) return lista;
    }
    this.logger.warn(`Interfone: recusa do usuário ${idUser} na chamada ${id} não gravou (concorrência).`);
    return null;
  }

  /**
   * `motivo`: obrigatório para a central (400 `motivo_obrigatorio` / `motivo_invalido`, antes de
   * qualquer consulta) e gravado na auditoria; morador e porteiro não mandam (nem na portaria_facial).
   */
  /**
   * `ctx`: o evento de acesso usa ele (o porteiro abrindo pelo cadastro: o visitante, com a marca da
   * portaria); sem ele, a pessoa do cadastro feito nesta chamada (`cadastroDaChamada`, produção 01/12) e,
   * sem cadastro, o nome da unidade. `unidade`: a unidade do cadastro (facial_portaria não tem unidade na
   * chamada) para a auditoria.
   */
  async abrir(
    id: number,
    quem: Quem,
    motivo?: MotivoAberturaPedido | null,
    ctx?: ContextoAbertura,
    unidadeDoCadastro?: string,
    extra?: { motivo?: string | null; detalhes?: Record<string, unknown> },
  ): Promise<{ ok: boolean; motivo?: string }> {
    const motivoCentral = quem.papel === 'central' ? validarMotivoAbertura(motivo) : null;
    // O módulo é reconferido a cada abertura, antes de acionar o portão: desligado
    // (ou condomínio desativado) no meio da conversa não abre, nem dentro dos 210 s.
    // A recusa vem antes do contador de aberturas e não gasta nenhuma das 3.
    if (quem.papel === 'portaria') await this.assertModulo(quem.idCondominio);
    const c = await this.nucleo.carregar(id);
    if (!c) return { ok: false, motivo: 'chamada_nao_encontrada' };
    const { responsavel } = await this.assertPodeVer(c, quem, { responsavel: true });
    if (quem.papel !== 'portaria') await this.assertModulo(c.id_condominio);
    // Ligação do console para o facial: abre o portão do próprio facial, como nas outras do porteiro (sem motivo).
    // Morador ligando para o facial (unidade_facial): o mesmo, e só ele (quem atendeu = quem ligou).
    const ligacaoParaFacial = c.tipo === TIPO_PORTARIA_FACIAL || c.tipo === TIPO_UNIDADE_FACIAL;
    if (c.estado !== 'atendida') return { ok: false, motivo: 'chamada_nao_atendida' };
    if (c.atendida_por_tipo !== quem.papel || c.atendida_por_id !== quem.uid) {
      return { ok: false, motivo: 'atendida_por_outro' };
    }
    // Revisão I3: quem atendeu vai abrir — a caça do rosto para antes de o portão entrar na fila.
    this.pararCacaDoRosto(c.id);
    if (!temPortao(c) && !(ligacaoParaFacial && temFacial(c))) return { ok: false, motivo: 'sem_portao' };
    if (!this.facial) return { ok: false, motivo: 'indisponivel' };
    const agoraMs = this.agora();
    // Chamada que ficou "atendida" porque o serviço perdeu o encerrada não abre.
    if (!c.atendida_em || agoraMs - c.atendida_em.getTime() > ABRIR_JANELA_MS) return { ok: false, motivo: 'chamada_expirada' };
    // C17 (revisão 12/12): com o aviso de "ainda não respondeu", o plantão toca com o pedido ainda pendente;
    // o morador que nega DEPOIS do toque também vale (Ruling I1: o plantão não vira o caminho para entrar
    // contra a vontade dele). Fora da emergência o responsável não abre; antes de gastar uma abertura.
    const moradorNegou = responsavel && (await this.pedidoNegadoNaChamada(c.id));
    if (moradorNegou && c.ia_responsavel_motivo !== 'emergencia') {
      this.logger.warn(`Interfone: responsável não abriu a chamada ${c.id} — o morador negou o pedido nesta chamada.`);
      return { ok: false, motivo: 'nao_permitido' };
    }
    const ab = await contarComIntervalo(this.estadoComp, `interfone:aberturas:${c.id}`, agoraMs, {
      max: ABRIR_MAX_POR_CHAMADA,
      intervaloMs: ABRIR_INTERVALO_MS,
      ttlMs: ABRIR_JANELA_MS + 60_000,
    });
    if (ab !== 'ok') return { ok: false, motivo: 'aguarde' };

    // Produção 01/12 (chamada 182): sem contexto (o "Abrir portão" à parte), mas com um cadastro feito NESTA
    // chamada — a pessoa dele no evento, a unidade da visita (a facial_portaria não tem) e a entrada marcada.
    const doCadastro = ctx ? null : await this.cadastroDaChamada(c, quem.papel);
    const unidade = unidadeDoCadastro || unidadeDaChamada(c) || doCadastro?.unidade || '';
    const nomeResponsavel = responsavel ? c.atendida_por_nome || quem.nome || 'responsável' : '';
    // Revisão final F8: sem cadastro, o evento de acesso diz que foi o plantão e quem abriu (no
    // histórico, não vira "Interfone portaria" igual ao porteiro). O visitante não vê o evento.
    const contexto =
      ctx ??
      doCadastro?.ctx ??
      (responsavel
        ? {
            origem: 'interfone' as const,
            tipoPessoa: 'visitante',
            nomePessoa: `Interfone ${unidade || 'portaria'} — plantão: ${nomeResponsavel}`.slice(0, NOME_EVENTO_MAX),
            refs: { origem: 'interfone_direto' as const, id_operador_user: quem.uid },
          }
        : undefined);
    // Revisão final F3: a emergência tocou o responsável com a pessoa bloqueada — fica na auditoria.
    const bloqueado = responsavel && (await responsavelBloqueadoNaChamada(this.estadoComp, c.id));
    // C00 (12/12): o morador recusou o toque (ou negou o pedido, na emergência) nesta chamada — fica na
    // auditoria do abrir do responsável.
    const moradorRecusou = responsavel && (moradorNegou || (await moradorRecusouNaChamada(this.nucleo.estadoComp, c)));
    // Pelo cadastro do porteiro: quem entrou e para qual unidade (bancada 30/11, chamada 64).
    // Motivo da visita dito pelo visitante (melhorias 30/11): na descrição e nos detalhes, nunca no evento.
    const motivoVisita = extra?.motivo ? extra.motivo : null;
    // Responsável de plantão: quem abriu e por que a IA o chamou (sem unidade, o rótulo do plantão).
    const motivoResponsavel = responsavel ? (c.ia_responsavel_motivo ?? '') : '';
    const descricao = responsavel
      ? `Portão "${c.facial.nome}" aberto por ${nomeResponsavel} (responsável de plantão, motivo ${motivoResponsavel}${bloqueado ? ', pessoa bloqueada' : ''}${moradorRecusou ? ', morador recusou' : ''})`
      : c.tipo === TIPO_UNIDADE_FACIAL
      ? `Portão "${c.facial.nome}" aberto pelo morador na ligação do app para o facial${contexto ? ` — ${contexto.nomePessoa}` : ''} (${unidade || 'sem unidade'})${motivoVisita ? ` · motivo: ${motivoVisita}` : ''}`
      : ligacaoParaFacial
      ? `Portão "${c.facial.nome}" aberto pela portaria na ligação do console para o facial${contexto ? ` — ${contexto.nomePessoa} (${unidade || 'sem unidade'})` : ''}`
      : contexto
      ? `Portão "${c.facial.nome}" aberto pelo interfone ${quem.papel === 'morador' ? 'pelo morador' : 'pela portaria'} — ${contexto.nomePessoa} (${unidade || 'sem unidade'})${motivoVisita ? ` · motivo: ${motivoVisita}` : ''}`
      : `Portão "${c.facial.nome}" aberto pelo interfone${quem.papel === 'central' ? ' pela central' : ''} (${unidade || 'sem unidade'})`;
    const abertura = await this.abrirPortaoDaChamada(c, unidade, quem, {
      descricao,
      detalhes: {
        ...(motivoCentral ? { motivo: motivoCentral } : {}),
        ...(responsavel ? { responsavel_motivo: motivoResponsavel } : {}),
        ...(bloqueado ? { bloqueado: true } : {}),
        ...(moradorRecusou ? { morador_recusou: true } : {}),
        ...(moradorNegou ? { morador_negou: true } : {}),
        ...(extra?.detalhes ?? {}),
        ...(motivoVisita ? { motivo_visita: motivoVisita } : {}),
        ...(doCadastro ? { id_visita: doCadastro.idVisita } : {}),
      },
    }, contexto);
    if (abertura === 'aberto' && doCadastro) {
      await this.marcarEntradaDaVisita(doCadastro.idVisita, `abertura à parte na chamada ${c.id}`);
      await this.consumirCadastroDaChamada(c.id, doCadastro.idVisita);
    }
    return resultadoDaAbertura(abertura);
  }

  /**
   * Produção 01/12 (Boa Vista, chamada 182): o porteiro clicou "Cadastrar" (sem abrir) e, 4 s depois,
   * "Abrir portão" à parte — o evento saiu "Interfone portaria" (interfone_direto, sem pessoa nem visita)
   * e a auditoria "sem unidade". O cadastro feito na chamada (porteiro, morador no app, "Ver portão" e a
   * ligação do console para o facial) fica gravado nela (`id_visita_cadastro`, o mais recente vence) e o
   * `abrir` sem contexto usa a Pessoa dessa visita: a marca da portaria (porteiro e central) ou a do
   * morador, como no "Cadastrar e abrir". Só a visita do condomínio da chamada. Nunca lança: sem saber,
   * null (a abertura segue genérica, como sempre).
   */
  private async cadastroDaChamada(
    c: ChamadaCarregada,
    papel: Quem['papel'],
  ): Promise<{ ctx: ContextoAbertura; idVisita: number; unidade: string } | null> {
    const idVisita = c.id_visita_cadastro;
    if (!idVisita) return null;
    try {
      const v = await this.prisma.visitas.findFirst({
        where: { id: idVisita, id_condominio: c.id_condominio },
        select: {
          id: true,
          is_prestador: true,
          pessoa: { select: { id: true, nome: true } },
          apartamento: { select: { apto: true, bloco: true } },
        },
      });
      if (!v?.pessoa) return null;
      const pessoa = { tipoPessoa: v.is_prestador === 1 ? 'prestador' : 'visitante', idPessoa: v.pessoa.id, nome: v.pessoa.nome ?? '', idVisita: v.id };
      return {
        ctx: papel === 'morador' ? contextoAberturaDoMorador(c.id, pessoa) : contextoAberturaDaPortaria(c.id, pessoa),
        idVisita: v.id,
        unidade: v.apartamento ? rotuloAptoBloco(v.apartamento.apto, v.apartamento.bloco) : '',
      };
    } catch (e: any) {
      this.logger.warn(`Interfone: cadastro da chamada ${c.id} (visita ${idVisita}) não lido para a abertura: ${e?.message ?? e}`);
      return null;
    }
  }

  /** Grava na chamada a visita do cadastro feito nela (o mais recente vence). Nunca lança: o cadastro já valeu. */
  private async lembrarCadastroNaChamada(idChamada: number, idVisita: number): Promise<void> {
    await this.prisma.interfone_Chamadas
      .updateMany({ where: { id: idChamada }, data: { id_visita_cadastro: idVisita } })
      .catch((e: any) => this.logger.warn(`Interfone: cadastro (visita ${idVisita}) não gravado na chamada ${idChamada}: ${e?.message ?? e}`));
  }

  /**
   * Produção 01/12 (chamada 185): o cadastro da chamada vale para UMA abertura. Depois que o portão abriu
   * atribuído àquela visita (no "Cadastrar e abrir" ou no "Abrir portão" à parte), o campo é limpo — as
   * aberturas seguintes na mesma chamada saem genéricas (sem repetir "<visitante> entrou" nem remarcar a
   * entrada). Um cadastro novo na chamada volta a preencher. Condicional: não apaga um cadastro mais
   * novo gravado nesse meio tempo. Nunca lança.
   */
  private async consumirCadastroDaChamada(idChamada: number, idVisita: number): Promise<void> {
    await this.prisma.interfone_Chamadas
      .updateMany({ where: { id: idChamada, id_visita_cadastro: idVisita }, data: { id_visita_cadastro: null } })
      .catch((e: any) => this.logger.warn(`Interfone: cadastro (visita ${idVisita}) da chamada ${idChamada} não consumido: ${e?.message ?? e}`));
  }

  /**
   * A visita aparece como "entrou" depois que o portão abriu: sem entrada, ou a que já tinha saído e foi
   * reaproveitada (PIN mantido) — a entrada é agora. Falhar aqui não desfaz a abertura.
   */
  private async marcarEntradaDaVisita(idVisita: number, rotulo: string): Promise<void> {
    await this.prisma.visitas
      .updateMany({
        where: { id: idVisita, OR: [{ data_entrada: null }, { data_saida: { not: null } }] },
        data: { data_entrada: segundoCheio(this.agora()), data_saida: null },
      })
      .catch((e: any) => this.logger.warn(`Interfone: entrada da visita ${idVisita} (${rotulo}) não gravada: ${e?.message ?? e}`));
  }

  // ─────────────────────────────────────────── cadastro pelo porteiro (console)

  /**
   * "Cadastrar" / "Cadastrar e abrir portão": o porteiro que atendeu a chamada do facial cadastra o
   * visitante. Com `abrir`, só com a chamada ainda atendida (`chamada_nao_atendida`); sem `abrir`,
   * também depois que o visitante desligou, até 5 min do fim (`chamadaNaJanelaDoPedido`). Visita e
   * Pessoa pelo InterfoneCadastroService (bloqueio antes de tudo; 503 propaga); entrega não cria
   * cadastro, só abre. Clique duplo: o segundo pedido da mesma chamada em andamento → 409
   * `cadastro_em_andamento`. No fim (sucesso), a escuta da IA é desligada em segundo plano.
   */
  async cadastrarNaChamada(id: number, quem: QuemPortaria, corpo: CadastroPortariaCorpo): Promise<RespostaCadastroPortaria> {
    await this.assertModulo(quem.idCondominio);
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException({ statusCode: 404, motivo: 'chamada_nao_encontrada', message: 'Chamada não encontrada.' });
    await this.assertPodeVer(c, quem);
    // Ligação do console para o facial (01/12): o portão é o do próprio facial chamado.
    if (!temPortao(c) && !(c.tipo === TIPO_PORTARIA_FACIAL && temFacial(c))) return { ok: false, motivo: 'sem_portao' };
    if (!atendeuNaPortaria(c, quem.uid)) return { ok: false, motivo: 'atendida_por_outro' };
    if (corpo.abrir) {
      if (c.estado !== 'atendida') return { ok: false, motivo: 'chamada_nao_atendida' };
    } else if (!chamadaNaJanelaDoPedido(c, this.agora())) {
      return { ok: false, motivo: 'chamada_expirada' };
    }

    let idApartamento: number | null;
    let unidade = unidadeDaChamada(c);
    if (c.tipo === 'facial_unidade') idApartamento = c.id_apartamento ?? null;
    else {
      const apto = corpo.id_apartamento
        ? await this.prisma.apartamentos.findFirst({
            where: { id: corpo.id_apartamento, id_condominio: c.id_condominio },
            select: { id: true, apto: true, bloco: true },
          })
        : null;
      idApartamento = apto?.id ?? null;
      if (apto) unidade = rotuloAptoBloco(apto.apto, apto.bloco);
    }
    if (!idApartamento) return { ok: false, motivo: 'unidade_obrigatoria' };

    // Dois cliques ao mesmo tempo (mesmo em instâncias diferentes): só um segue.
    if (!(await this.travarCadastro(c.id))) throw conflito('cadastro_em_andamento', 'O cadastro desta chamada já está em andamento.');
    try {
      const r = await this.cadastrarNaChamadaComTrava(c, idApartamento, unidade, quem, corpo);
      if (r.ok) this.nucleo.emSegundoPlano(`parar a escuta da chamada ${c.id}`, () => this.voz.pararEscuta(c.id));
      return r;
    } finally {
      await this.destravarCadastro(c.id);
    }
  }

  /** Trava do cadastro da chamada entre as instâncias (vence em CADASTRO_TRAVA_MS). */
  private travarCadastro(id: number): Promise<boolean> {
    return adquirirJanela(this.estadoComp, `interfone:cadastrando:${id}`, this.agora(), CADASTRO_TRAVA_MS);
  }

  private async destravarCadastro(id: number): Promise<void> {
    await this.estadoComp
      .remover(`interfone:cadastrando:${id}`)
      .catch((e: any) => this.logger.warn(`Interfone: trava do cadastro da chamada ${id} não removida (vence em 2 min): ${e?.message ?? e}`));
  }

  private async cadastrarNaChamadaComTrava(
    c: ChamadaComPortao,
    idApartamento: number,
    unidade: string,
    quem: QuemPortaria,
    corpo: CadastroPortariaCorpo,
  ): Promise<RespostaCadastroPortaria> {
    if (corpo.tipo === 'entrega') {
      if (!corpo.abrir) return { ok: true, id_visita: null, pin: null, aberto: null };
      const ab = await this.abrir(
        c.id,
        quem,
        null,
        contextoAberturaDaPortaria(c.id, { tipoPessoa: 'entregador', idPessoa: null, nome: corpo.nome }),
        unidade,
      );
      if (ab.ok) {
        // A empresa sai do nome digitado ("João iFood"); sem ela, Encomendas.
        this.registrarEntregaLiberada({
          idChamada: c.id,
          idCondominio: c.id_condominio,
          idApartamento,
          empresa: null,
          nomeEntregador: corpo.nome,
          canal: 'chamada_portaria',
          liberadoPor: { tipo: 'portaria', nome: quem.nome },
          ...(corpo.destino_entrega ? { destino: corpo.destino_entrega } : {}),
        });
      }
      return ab.ok
        ? { ok: true, id_visita: null, pin: null, aberto: true }
        : { ok: true, id_visita: null, pin: null, aberto: false, motivo_abrir: ab.motivo ?? 'falha_ao_abrir' };
    }

    if (!this.cadastro) throw new ServiceUnavailableException('cadastro_indisponivel');
    const r = await this.cadastro.cadastrarPelaPortaria({
      idChamada: c.id,
      idCondominio: c.id_condominio,
      idApartamento,
      nome: corpo.nome,
      cpf: corpo.cpf,
      tipo: corpo.tipo,
      consentimentoRosto: corpo.consentimento_rosto,
      porteiro: { uid: quem.uid, nome: quem.nome },
      assistido: corpo.assistido,
      fotoNova: corpo.foto_nova === true,
      confirmouMesmaPessoa: corpo.confirmou_mesma_pessoa === true,
      // Pedido do dono (02/12): a Pessoa escolhida na lista (validada no serviço: mesmo condomínio, nome e CPF dela).
      ...(corpo.id_pessoa ? { idPessoa: corpo.id_pessoa } : {}),
    });
    if (!r.ok) return r.motivo === 'cpf_de_outra_pessoa' ? { ok: false, motivo: r.motivo, dica_nome: r.dicaNome } : { ok: false, motivo: r.motivo };
    // O "Abrir portão" à parte depois (sem abrir aqui, ou o portão que não abriu) sai com esta pessoa.
    await this.lembrarCadastroNaChamada(c.id, r.idVisita);
    if (!corpo.abrir) return { ok: true, id_visita: r.idVisita, pin: r.pin, aberto: null };

    const ab = await this.abrir(
      c.id,
      quem,
      null,
      contextoAberturaDaPortaria(c.id, { tipoPessoa: r.tipoPessoa, idPessoa: r.idPessoa, nome: r.nomePessoa, idVisita: r.idVisita }),
      unidade,
    );
    if (!ab.ok) return { ok: true, id_visita: r.idVisita, pin: r.pin, aberto: false, motivo_abrir: ab.motivo ?? 'falha_ao_abrir' };
    await this.marcarEntradaDaVisita(r.idVisita, `cadastro na chamada ${c.id}`);
    await this.consumirCadastroDaChamada(c.id, r.idVisita);
    return { ok: true, id_visita: r.idVisita, pin: r.pin, aberto: true };
  }

  // ─────────────────────────────────────────── cadastro pelo morador (app)

  /**
   * "Deslize para abrir e cadastrar" (30/11): o morador que atendeu no app o facial da sua unidade
   * cadastra o visitante que a IA ouviu (nome conferido por ele; CPF ouvido, que só a API conhece) e
   * abre o portão pelo caminho do `abrir` (mesma janela e limites). Só no escopo da escuta do morador
   * (facial_unidade, IA liberada, sem IA na chamada). Bloqueio conferido ANTES: bloqueado não abre.
   * Vínculo com a unidade: 403. Dois deslizes ao mesmo tempo: o segundo recebe
   * `cadastro_em_andamento`. No fim (sucesso), a escuta é desligada em segundo plano. Sem CPF em log.
   */
  async cadastrarEAbrirPeloMorador(id: number, quem: QuemMorador, corpo: CadastroMoradorCorpo): Promise<RespostaCadastroMorador> {
    const falha = (motivo: MotivoCadastroMorador): RespostaCadastroMorador => ({ ok: false, aberto: false, motivo });
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException({ statusCode: 404, motivo: 'chamada_nao_encontrada', message: 'Chamada não encontrada.' });
    await this.assertPodeVer(c, quem);
    await this.assertModulo(c.id_condominio);
    if (c.estado !== 'atendida') return falha('chamada_nao_atendida');
    if (c.atendida_por_tipo !== 'morador' || c.atendida_por_id !== quem.uid) return falha('atendida_por_outro');
    // Revisão I3: o morador deslizou — a caça do rosto para antes do cadastro e da abertura (a foto que
    // ainda faltar é tirada uma vez abaixo, sem disputar a câmera com a caça).
    this.pararCacaDoRosto(c.id);
    const entrega = corpo.tipo === 'entrega';
    if (!ehFacialDoMorador(c) || !iaAtende(c) || !temPortaoDoMorador(c) || (!entrega && !this.cadastro) || !c.id_apartamento) {
      return falha('cadastro_indisponivel');
    }
    const nome = nomeProprio(typeof corpo.nome === 'string' ? corpo.nome : '');
    if (!entrega && !nome) return falha('nome_obrigatorio');

    // A mesma trava do cadastro do porteiro, por chamada (entre as instâncias).
    if (!(await this.travarCadastro(c.id))) return falha('cadastro_em_andamento');
    try {
      const ouvido = (await this.escuta?.escutaDoMorador(c.id, quem.uid)) ?? null;
      // Melhorias 30/11: o motivo que o app mostrou (sem o campo, o ouvido; null, nenhum), sem CPF.
      const motivo = corpo.motivo === undefined ? (ouvido?.motivo ?? null) : limparMotivo(corpo.motivo);
      if (entrega) return await this.abrirEntregaDoMorador(c, quem, ouvido?.empresa ?? null, motivo, nome || ouvido?.nome || null);
      const cadastro = this.cadastro;
      if (!cadastro) return falha('cadastro_indisponivel');
      // Revisões M3/M6: o CPF ouvido só entra se ainda existe e é o que o app mostrou ao morador.
      const pediuCpf = corpo.usar_cpf_ouvido === true;
      const conferido = typeof corpo.cpf_mascarado !== 'string' || mascararCpf(ouvido?.cpf) === corpo.cpf_mascarado;
      const cpf = pediuCpf && conferido ? (ouvido?.cpf ?? null) : null;
      const cpfDescartado = pediuCpf && !cpf;
      // Sugerido pela IA: o nome ouvido ou o do cadastro achado pelo CPF ouvido (o app preenche com ele).
      const cadastroOuvido = ouvido?.cpf ? await this.pessoaDoCpfOuvido(c.id, c.id_condominio, ouvido.cpf, c.id_apartamento) : null;
      const nomeSugerido =
        (!!ouvido?.nome && textoSimples(ouvido.nome) === textoSimples(nome)) || (!!cadastroOuvido?.nome && textoSimples(cadastroOuvido.nome) === textoSimples(nome));
      // Revisão I2: com o consentimento, o rosto precisa da foto conferida (interfone/rosto/). Se a da
      // chamada é só o snapshot do começo, tira a do rosto agora; sem ela, cadastra sem rosto.
      // Revisão I2 (2ª rodada): o cadastro achado pelo CPF ouvido (usado) que JÁ tem foto, com o nome
      // completo batendo, consente com a foto que tem (a que o app mostrou) — sem recorte novo.
      // N7 (10/12): o cadastro foi achado pelo CPF ouvido; a grafia variante também conta (como no cadastro).
      const fotoDoCadastro = !!cpf && !!cadastroOuvido?.foto && nomesBatemComDocumento(cadastroOuvido.nome, nome);
      let consentimentoRosto = corpo.consentimento_rosto === true;
      let semFoto = false;
      if (consentimentoRosto && !fotoDoCadastro && !ehFotoDeRosto(c.foto, this.storage)) {
        const foto = this.fotos ? await this.fotos.fotoDoRosto(c.id) : null;
        if (!foto?.ok) {
          consentimentoRosto = false;
          semFoto = true;
        }
      }
      const extras = cpfDescartado ? { cpf_descartado: true as const } : {};
      const validade: ValidadeCadastro = VALIDADES_CADASTRO.includes(corpo.validade as ValidadeCadastro) ? (corpo.validade as ValidadeCadastro) : 'hoje';
      let r: Awaited<ReturnType<InterfoneCadastroService['cadastrarPeloMorador']>>;
      try {
        r = await cadastro.cadastrarPeloMorador({
          idChamada: c.id,
          idCondominio: c.id_condominio,
          idApartamento: c.id_apartamento,
          nome,
          cpf,
          consentimentoRosto,
          morador: { uid: quem.uid, nome: quem.nome || c.atendida_por_nome || 'Morador' },
          assistido: { nome: nomeSugerido, cpf: !!cpf },
          validade,
          motivo,
          usarVisitaVigente: corpo.usar_visita_vigente === true,
          confirmouMesmaPessoa: corpo.confirmou_mesma_pessoa === true,
        });
      } catch (e: any) {
        if (e instanceof BadRequestException) return falha('nome_obrigatorio');
        if (e instanceof ServiceUnavailableException) return falha('cadastro_indisponivel');
        throw e;
      }
      // R-cpf3: o morador não fica sabendo que a pessoa está bloqueada.
      if (!r.ok && r.motivo === 'cpf_de_outra_pessoa') return { ok: false, aberto: false, motivo: 'cpf_de_outra_pessoa', mensagem: MENSAGEM_CPF_DE_OUTRA_PESSOA };
      if (!r.ok) return { ok: false, aberto: false, motivo: 'nao_permitido', mensagem: MENSAGEM_NAO_PERMITIDO };
      const rosto = r.rosto ?? (semFoto ? ('sem_foto' as const) : null);
      const doCadastro = { reaproveitada: r.reaproveitada, rosto, ...extras };
      // O "Abrir" à parte depois (o portão que não abriu aqui) sai com esta pessoa.
      await this.lembrarCadastroNaChamada(c.id, r.idVisita);

      const unidade = unidadeDaChamada(c);
      const ab = await this.abrir(
        c.id,
        { ...quem, nome: quem.nome || c.atendida_por_nome || 'Morador' },
        null,
        contextoAberturaDoMorador(c.id, { tipoPessoa: r.tipoPessoa, idPessoa: r.idPessoa, nome: r.nomePessoa, idVisita: r.idVisita }),
        unidade,
        { motivo },
      );
      this.nucleo.emSegundoPlano(`parar a escuta da chamada ${c.id}`, () => this.voz.pararEscuta(c.id));
      const validadeAte = r.validadeAte ? r.validadeAte.toISOString() : null;
      const instrucao_pin = await this.instrucaoDoPin(c.id_condominio, r.pin, r.idVisita);
      if (!ab.ok) {
        return { ok: true, aberto: false, motivo_abrir: ab.motivo ?? 'falha_ao_abrir', id_visita: r.idVisita, pin: r.pin, instrucao_pin, validade_ate: validadeAte, ...doCadastro };
      }
      await this.marcarEntradaDaVisita(r.idVisita, `cadastro do morador na chamada ${c.id}`);
      await this.consumirCadastroDaChamada(c.id, r.idVisita);
      return { ok: true, aberto: true, id_visita: r.idVisita, pin: r.pin, instrucao_pin, validade_ate: validadeAte, ...doCadastro };
    } finally {
      await this.destravarCadastro(c.id);
    }
  }

  /**
   * "Deslize para abrir para a entrega" (melhorias 30/11): ninguém é cadastrado; abre pelo `abrir`
   * (mesma janela e limites) com o evento "Entrega · <empresa>" (ou "Entrega · entregador"), tipo
   * `entregador` e a marca do morador. Motivo e empresa vão para a auditoria. Desliga a escuta.
   * Aberto: a entrega vai para a tela Delivery (bancada 01/12).
   */
  private async abrirEntregaDoMorador(
    c: ChamadaCarregada,
    quem: QuemMorador,
    empresa: string | null,
    motivo: string | null,
    /** O nome do entregador (o que o app mandou ou o ouvido pela IA); só vai para o Delivery. */
    nomeEntregador: string | null = null,
  ): Promise<RespostaCadastroMorador> {
    const ctx: ContextoAbertura = {
      origem: 'interfone',
      tipoPessoa: 'entregador',
      idPessoa: null,
      nomePessoa: `Entrega · ${empresa || 'entregador'}`.slice(0, NOME_EVENTO_MAX),
      credencial: marcaMoradorInterfone(c.id),
      refs: { origem: 'morador_interfone', id_chamada: c.id },
    };
    const ab = await this.abrir(c.id, { ...quem, nome: quem.nome || c.atendida_por_nome || 'Morador' }, null, ctx, unidadeDaChamada(c), {
      motivo,
      detalhes: { tipo: 'entrega', empresa },
    });
    this.nucleo.emSegundoPlano(`parar a escuta da chamada ${c.id}`, () => this.voz.pararEscuta(c.id));
    if (ab.ok && c.id_apartamento) {
      this.registrarEntregaLiberada({
        idChamada: c.id,
        idCondominio: c.id_condominio,
        idApartamento: c.id_apartamento,
        empresa,
        nomeEntregador,
        motivo,
        canal: 'chamada_morador',
        liberadoPor: { tipo: 'morador', idUser: quem.uid, nome: quem.nome || c.atendida_por_nome || 'Morador' },
      });
    }
    return ab.ok ? { ok: true, aberto: true } : { ok: true, aberto: false, motivo_abrir: ab.motivo ?? 'falha_ao_abrir' };
  }

  /** Para a caça do rosto da chamada (revisão I3). Nunca lança. */
  private pararCacaDoRosto(id: number): void {
    try {
      this.fotos?.pararCacaDoRosto(id);
    } catch {
      /* a caça é só um extra */
    }
  }

  /**
   * "Tirar foto agora" (30/11): o morador que atendeu pede a foto do rosto já (InterfoneFotoService
   * .tirarFotoAgora: espera curta entre toques, teto por chamada, nunca sobrepõe a caça). Mesmo escopo
   * e vínculo do cadastrar-e-abrir (403 sem vínculo). Devolve só ok ou o motivo — nunca imagem.
   */
  async tirarFotoPeloMorador(id: number, quem: QuemMorador): Promise<RespostaTirarFotoMorador> {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException({ statusCode: 404, motivo: 'chamada_nao_encontrada', message: 'Chamada não encontrada.' });
    await this.assertPodeVer(c, quem);
    await this.assertModulo(c.id_condominio);
    if (c.estado !== 'atendida') return { ok: false, motivo: 'chamada_nao_atendida' };
    if (c.atendida_por_tipo !== 'morador' || c.atendida_por_id !== quem.uid) return { ok: false, motivo: 'atendida_por_outro' };
    if (!ehFacialDoMorador(c) || !iaAtende(c) || !temPortaoDoMorador(c) || !this.fotos) return { ok: false, motivo: 'indisponivel' };
    const r = await this.fotos.tirarFotoAgora(c.id);
    return r.ok ? { ok: true } : { ok: false, motivo: r.motivo };
  }

  /**
   * Escuta e sugestão da chamada para o estado do app — só o morador que atendeu; os demais recebem
   * null. Cadastro achado pelo CPF ouvido como na rota pessoa-pelo-cpf (foto assinada). Nunca o CPF.
   */
  private async escutaParaApp(
    c: ChamadaCarregada,
    idUser: number,
  ): Promise<{ escuta: EstadoEscuta | null; sugestao: SugestaoParaApp | null }> {
    if (c.atendida_por_tipo !== 'morador' || c.atendida_por_id !== idUser || !this.escuta) return { escuta: null, sugestao: null };
    const e = await this.escuta.escutaDoMorador(c.id, idUser);
    if (!e) return { escuta: null, sugestao: null };
    // Melhorias 30/11: a entrega vira sugestão mesmo sem nome; só o motivo, ainda não.
    if (!e.nome && !e.cpf && !e.entrega) return { escuta: e.escuta, sugestao: null };
    let cadastro: SugestaoParaApp['cadastro'] = null;
    // Foto centrada no rosto (30/11): só a aprovada; o snapshot cru (muitas vezes sem ninguém) não vai.
    // R-cpf3: é sempre a AO VIVO — a do cadastro achado nunca a substitui (e não para a caça).
    const fotoRosto = ehFotoDeRosto(c.foto, this.storage) ? c.foto : null;
    if (e.cpf) {
      const p = await this.pessoaDoCpfOuvido(c.id, c.id_condominio, e.cpf, c.id_apartamento);
      // R-cpf3: o cadastro achado pelo CPF ouvido só é revelado com o nome ouvido batendo (o CPF pode
      // ser de outra pessoa). Bloqueio e visita vigente nunca vão ao morador.
      const revela = !!p && !!e.nome && nomesBatem(p.nome, e.nome);
      cadastro = revela && p
        ? { encontrado: true, nome: p.nome, foto_url: await this.assinar(p.foto), tem_rosto: p.temRosto }
        : { encontrado: false };
    }
    const fotoRostoUrl = await this.assinar(fotoRosto);
    const rostoStatus: StatusRosto = fotoRostoUrl ? 'encontrado' : (await this.fotos?.statusDoRosto(c.id)) === 'procurando' ? 'procurando' : 'sem_rosto';
    return {
      escuta: e.escuta,
      sugestao: {
        nome: e.nome,
        cpf_mascarado: mascararCpf(e.cpf),
        tem_cpf: !!e.cpf,
        cadastro,
        motivo: e.motivo,
        tipo: e.entrega ? 'entrega' : 'visita',
        empresa: e.entrega ? e.empresa : null,
        entrega_esperada: e.entrega ? await this.entregaEsperada(c.id_apartamento) : null,
        foto_rosto_url: fotoRostoUrl,
        rosto_status: rostoStatus,
      },
    };
  }

  /** R-entrega: o primeiro pedido do módulo Delivery esperado hoje na unidade (nunca lança). */
  private async entregaEsperada(idApartamento: number | null): Promise<{ estabelecimento: string } | null> {
    if (!idApartamento) return null;
    try {
      const e = (await esperadosHojeParaConferir(this.prisma, idApartamento, this.agora())).find((x) => x.tipo === 'entrega');
      return e?.nome ? { estabelecimento: e.nome } : null;
    } catch (err: any) {
      this.logger.warn(`Interfone: entregas esperadas da unidade ${idApartamento} não lidas: ${err?.message ?? err}`);
      return null;
    }
  }

  private async pessoaDoCpfOuvido(idChamada: number, idCondominio: number, cpf: string, idApartamento: number | null) {
    const agora = this.agora();
    const lembrado = this.cadastroOuvido.get(idChamada);
    if (lembrado && lembrado.cpf === cpf && agora - lembrado.em < CADASTRO_LEMBRADO_MS) return lembrado.p;
    let p: PessoaOuvida | null = null;
    try {
      const achada = this.cadastro ? await this.cadastro.pessoaPeloCpf(idCondominio, cpf, '', idApartamento) : null;
      p = achada
        ? { nome: achada.nome, foto: achada.foto, bloqueado: achada.bloqueado, temRosto: achada.temRosto === true, visitaVigente: achada.visitaVigente ?? null }
        : null;
    } catch (e: any) {
      this.logger.warn(`Interfone: cadastro pelo CPF ouvido (chamada ${idChamada}) não consultado: ${e?.message ?? e}`);
      return null;
    }
    for (const [k, v] of this.cadastroOuvido) if (agora - v.em >= CADASTRO_LEMBRADO_MS) this.cadastroOuvido.delete(k);
    this.cadastroOuvido.set(idChamada, { cpf, em: agora, p });
    return p;
  }

  /** "Foto": só o porteiro que atendeu, com a chamada atendida. Tira a foto do rosto e devolve a da chamada. */
  async fotoNaChamada(id: number, quem: QuemPortaria): Promise<{ ok: true; foto_url: string | null } | { ok: false; motivo: string }> {
    const c = await this.chamadaDoPorteiro(id, quem);
    if (!atendeuNaPortaria(c, quem.uid)) return { ok: false, motivo: 'atendida_por_outro' };
    if (c.estado !== 'atendida') return { ok: false, motivo: 'chamada_nao_atendida' };
    if (!this.fotos) return { ok: false, motivo: 'indisponivel' };
    const r = await this.fotos.fotoDoRosto(c.id);
    if (!r.ok) return { ok: false, motivo: r.motivo };
    const linha = await this.prisma.interfone_Chamadas.findFirst({ where: { id: c.id }, select: { foto: true } });
    return { ok: true, foto_url: await this.assinar(linha?.foto ?? null) };
  }

  /**
   * "Cadastro encontrado" (pedido do dono, 30/11): o porteiro que atendeu digita (ou a escuta sugere)
   * o CPF e o console mostra o nome e a foto que a Pessoa já tem — sem precisar tirar foto. Só o
   * porteiro que atendeu (403), com a chamada atendida ou até 5 min do fim (a janela do "Cadastrar").
   * O CPF nunca vai a log nem à auditoria (a rota é @SkipAudit).
   */
  async pessoaPeloCpf(
    id: number,
    quem: QuemPortaria,
    cpf: string,
    nome: string,
  ): Promise<{ encontrada: false } | { encontrada: true; nome: string; foto_url: string | null; bloqueado: boolean; nome_bate: boolean }> {
    const c = await this.chamadaDoPorteiro(id, quem);
    if (!atendeuNaPortaria(c, quem.uid)) throw new ForbiddenException('Outra pessoa atendeu esta chamada.');
    if (!chamadaNaJanelaDoPedido(c, this.agora())) return { encontrada: false };
    const p = this.cadastro ? await this.cadastro.pessoaPeloCpf(c.id_condominio, cpf, nome) : null;
    // R-cpf3: toda consulta fica na auditoria, com um hash do CPF (nunca o CPF; sem segredo, só a ação).
    const hashConsulta = hashDoCpf(cpf);
    await this.auditoria?.registrar({
      id_condominio: c.id_condominio,
      usuario_nome: quem.nome || ROTULO_AUTOR[quem.papel],
      autor_id: quem.uid,
      autor_tipo: AUTOR_TIPO[quem.papel],
      acao: 'INTERFONE_CPF_CONSULTA',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: 'Porteiro consultou um CPF na chamada do interfone',
      detalhes: { ...(hashConsulta ? { hash_consulta: hashConsulta } : {}), encontrada: !!p, ...(p ? { nome_bate: p.nomeBate } : {}) },
    });
    if (!p) return { encontrada: false };
    // Ruling I4: o porteiro já tem acesso aos cadastros e a consulta fica auditada — vê nome e foto
    // mesmo sem nome informado/batendo. (O morador, no app, segue a R-cpf3: só com o nome batendo.)
    return { encontrada: true, nome: p.nome, foto_url: await this.assinar(p.foto), bloqueado: p.bloqueado, nome_bate: p.nomeBate };
  }

  /**
   * Pedido do dono (02/12): ao digitar o nome no cadastro da chamada, as Pessoas JÁ cadastradas no condomínio da
   * chamada (visitantes e prestadores, até 6) para o porteiro escolher em vez de criar outra. Só o porteiro que
   * atendeu (403), na janela do "Cadastrar" (fora dela: lista vazia). CPF só mascarado; foto assinada.
   */
  async pessoasParaCadastro(id: number, quem: QuemPortaria, termo: string): Promise<PessoaParaCadastro[]> {
    const c = await this.chamadaDoPorteiro(id, quem);
    if (!atendeuNaPortaria(c, quem.uid)) throw new ForbiddenException('Outra pessoa atendeu esta chamada.');
    if (!chamadaNaJanelaDoPedido(c, this.agora()) || !this.cadastro) return [];
    const lista = await this.cadastro.buscarPessoasParaCadastro(c.id_condominio, termo);
    return Promise.all(lista.map(async ({ foto, ...p }) => ({ ...p, foto_url: await this.assinar(foto) })));
  }

  /** "Parar escuta": só o porteiro que atendeu; repassa ao serviço de voz. */
  async pararEscuta(id: number, quem: QuemPortaria): Promise<{ ok: boolean }> {
    const c = await this.chamadaDoPorteiro(id, quem);
    if (!atendeuNaPortaria(c, quem.uid)) return { ok: false };
    return { ok: await this.voz.pararEscuta(c.id) };
  }

  /** Módulo ligado, chamada existe (404) e é do condomínio do porteiro (403). */
  private async chamadaDoPorteiro(id: number, quem: QuemPortaria): Promise<ChamadaCarregada> {
    await this.assertModulo(quem.idCondominio);
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    await this.assertPodeVer(c, quem);
    return c;
  }

  /**
   * Auditoria 12/12 (C13): chamada da portaria sem unidade (`facial_portaria`) em que o morador
   * AUTORIZOU o pedido da central ganha a unidade — o histórico, o detalhe e o selo do app filtram
   * pela unidade da CHAMADA, e sem isso o morador não via a entrada que ele liberou. Condicional
   * (`id_apartamento: null`): nunca troca a unidade de uma chamada que já tem. Falha aqui não segura
   * a abertura (só o registro fica sem unidade). O cadastro do porteiro não passa por aqui: lá ele
   * pode cadastrar para mais de uma unidade na mesma chamada, e a unidade fixada mudaria o nome e a
   * auditoria das aberturas seguintes; a visita já aparece na lista da unidade.
   */
  async unidadeNaChamadaDaPortaria(idChamada: number, idApartamento: number): Promise<void> {
    try {
      await this.prisma.interfone_Chamadas.updateMany({
        where: { id: idChamada, tipo: 'facial_portaria', id_apartamento: null },
        data: { id_apartamento: idApartamento },
      });
    } catch (e: any) {
      this.logger.warn(`Interfone: unidade ${idApartamento} não gravada na chamada ${idChamada}: ${e?.message ?? e}`);
    }
  }

  /**
   * Pedido do portão: o morador autorizou pelo app. Mesmo caminho físico do `abrir` (agente → relé,
   * DTMF de reserva), sem exigir que o morador tenha atendido a chamada, só no portão do facial da
   * chamada e só na janela do pedido (chamada ativa ou encerrada há até 5 min, teto de 15 min da
   * criação). Não passa pelo limite de aberturas de quem atendeu. "Uma vez", em duas travas no banco:
   * o InterfonePedidosService troca o pedido pendente → autorizado (condicional) antes de chamar
   * aqui, e aqui a chamada aceita UMA abertura por pedido (`pedido_aberto_em`, marcado de forma
   * condicional antes de acionar o portão; liberado só se nada abriu). O vínculo do morador com a
   * unidade do pedido é conferido pelo InterfonePedidosService. Nenhuma rota chama isto direto.
   */
  async abrirPorPedido(
    idChamada: number,
    morador: { uid: number; nome: string },
    extra: { idPedido?: number; unidade?: string; porConvite?: boolean } = {},
  ): Promise<{ ok: boolean; motivo?: string }> {
    const c = await this.nucleo.carregar(idChamada);
    if (!c) return { ok: false, motivo: 'chamada_nao_encontrada' };
    try {
      await this.assertModulo(c.id_condominio);
    } catch {
      return { ok: false, motivo: 'modulo_desligado' };
    }
    if (!chamadaNaJanelaDeAbrirPorPedido(c, this.agora())) return { ok: false, motivo: 'chamada_expirada' };
    if (!temPortao(c)) return { ok: false, motivo: 'sem_portao' };
    if (!this.facial) return { ok: false, motivo: 'indisponivel' };
    // Uma abertura por pedido por chamada: marca antes de acionar (só quem marcou segue).
    // Segundo cheio: o mesmo valor que fica na coluna DATETIME(0) (a liberação abaixo compara por igualdade).
    const marca = segundoCheio(this.agora());
    const marcou = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, pedido_aberto_em: null },
      data: { pedido_aberto_em: marca },
    });
    if (marcou.count !== 1) return { ok: false, motivo: 'ja_aberto_por_pedido' };
    // facial_portaria não tem unidade na chamada: vale a que a central escolheu no pedido.
    const unidade = extra.unidade || unidadeDaChamada(c);
    const nome = (morador.nome || '').trim() || 'Morador';
    // O visitante do pedido no evento da abertura (e a visita já vinculada, para marcar a entrada).
    const doPedido = extra.idPedido ? await this.visitanteDoPedido(extra.idPedido, c) : null;
    // Se lançar depois de acionar (gravação/auditoria), a marca fica: falha fechado.
    const abertura = await this.abrirPortaoDaChamada(
      c,
      unidade,
      { papel: 'morador', uid: morador.uid, nome },
      {
        // 14/12 (spec 2026-12-14-ia-convite-pin): o convidado disse o PIN certo do convite à portaria virtual.
        descricao: extra.porConvite
          ? `Portão "${c.facial.nome}" aberto pelo PIN do convite (portaria virtual) — ${unidade || 'sem unidade'}`
          : `Portão "${c.facial.nome}" aberto por autorização do morador ${nome} (pedido do interfone) — ${unidade || 'sem unidade'}`,
        detalhes: { pedido: true, ...(extra.idPedido ? { id_pedido: extra.idPedido } : {}), ...(extra.porConvite ? { por_convite: true } : {}) },
      },
      doPedido?.ctx,
    );
    if (abertura === 'aberto' && doPedido?.idVisita) {
      // A visita aparece como "entrou" (só se ainda sem entrada). Falhar aqui não desfaz a abertura.
      await this.prisma.visitas
        .updateMany({ where: { id: doPedido.idVisita, data_entrada: null }, data: { data_entrada: segundoCheio(this.agora()) } })
        .catch((e: any) => this.logger.warn(`Interfone: entrada da visita do pedido ${extra.idPedido} não gravada: ${e?.message ?? e}`));
    }
    if (abertura === 'nada') {
      // Nada abriu (agente fora, sem DTMF): o próximo pedido da chamada ainda pode tentar.
      // Grave 14/12: abertura incerta (o relé pode ter disparado) NÃO solta a marca — o próximo
      // pedido seria um segundo pulso. Quem atendeu ainda abre pelo botão, se o portão não abriu.
      await this.prisma.interfone_Chamadas
        .updateMany({ where: { id: c.id, pedido_aberto_em: marca }, data: { pedido_aberto_em: null } })
        .catch(() => undefined);
    }
    return resultadoDaAbertura(abertura);
  }

  /**
   * O pedido (desta chamada) e, se já vinculado, a visita com a Pessoa: o contexto do evento da
   * abertura. Nunca lança (sem saber, null: o evento sai com o nome da unidade, como antes).
   */
  private async visitanteDoPedido(idPedido: number, c: ChamadaComPortao): Promise<{ ctx: ContextoAbertura; idVisita: number | null } | null> {
    try {
      const p = await this.prisma.interfone_Pedidos.findFirst({
        where: { id: idPedido, id_chamada: c.id },
        select: { id: true, nome_falado: true, tipo: true, empresa: true, id_visita: true, id_chamada: true },
      });
      if (!p) return null;
      const visita = p.id_visita
        ? await this.prisma.visitas.findFirst({
            where: { id: p.id_visita, id_condominio: c.id_condominio },
            select: { id: true, pessoa: { select: { id: true, nome: true, tipo_pessoa: true } } },
          })
        : null;
      return { ctx: contextoAberturaDoPedido(p, p.tipo === 'entrega' ? null : (visita?.pessoa ?? null), p.tipo === 'entrega' ? null : visita?.id), idVisita: visita?.id ?? null };
    } catch (e: any) {
      this.logger.warn(`Interfone: pedido ${idPedido} sem o visitante no evento da abertura: ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Parte física de abrir o portão do facial da chamada, comum ao `abrir` e ao `abrirPorPedido`:
   * agente local (relé) e, se falhar e o facial tiver DTMF, o DTMF pela ligação; grava a abertura
   * na chamada (`porta_aberta_*`) e a auditoria INTERFONE_ABRIR. Quem chama já conferiu quem pode,
   * o portão e a janela. 'nada' se nada abriu; 'incerto' se o relé pode ter disparado sem
   * confirmação (grave 14/12: sem DTMF). Nos dois, nada é gravado na chamada nem na auditoria.
   */
  private async abrirPortaoDaChamada(
    c: ChamadaComPortao,
    unidade: string,
    autor: { papel: Quem['papel']; uid: number; nome: string },
    registro: { descricao: string; detalhes: Record<string, unknown> },
    ctxPedido?: ContextoAbertura,
  ): Promise<ResultadoAbertura> {
    if (!this.facial) return 'nada';
    // Sem pedido nem cadastro na chamada (porteiro/central abrindo direto): o nome da unidade.
    // facial_portaria não tem unidade: o visitante discou a portaria.
    const ctx: ContextoAbertura = ctxPedido
      ? { ...ctxPedido, refs: { ...ctxPedido.refs, id_chamada: ctxPedido.refs?.id_chamada ?? c.id } }
      : { origem: 'interfone', tipoPessoa: 'visitante', nomePessoa: `Interfone ${unidade || 'portaria'}`.trim(), refs: { origem: 'interfone_direto', id_chamada: c.id } };
    let como: 'agente' | 'dtmf' | null = null;
    const r = await this.facial.abrirDispositivoInterno(c.id_facial, ctx);
    if (r.ok) como = 'agente';
    else if (r.incerto !== false) {
      // Grave 14/12: o agente pode ter aberto o relé e a resposta se perdido (rede lenta). O DTMF seria
      // um segundo pulso — em motor de botão único ele para ou inverte o portão. Sem classificação
      // (incerto ausente) também não arrisca.
      this.logger.warn(`Interfone: abertura da chamada ${c.id} sem confirmação do agente (${r.erro ?? 'sem erro'}) — DTMF não enviado.`);
      return 'incerto';
    } else if (c.facial.interfone_dtmf && (await this.voz.dtmf(c.id, c.facial.interfone_dtmf))) {
      como = 'dtmf';
      // O histórico de acessos já tem a falha do agente; registra a abertura que deu certo.
      await this.facial.registrarAberturaExterna(c.id_facial, { ...ctx, nota: 'DTMF' });
    }
    if (!como) return 'nada';

    // Segundo cheio (DATETIME(0)): o pedido compara porta_aberta_em >= respondido_em.
    const agora = segundoCheio(this.agora());
    await this.prisma.interfone_Chamadas.update({
      where: { id: c.id },
      data: { porta_aberta_em: agora, porta_aberta_por_nome: (autor.nome || '').slice(0, 120) || null, porta_aberta_como: como },
    });
    await this.auditoria?.registrar({
      id_condominio: c.id_condominio,
      usuario_nome: autor.nome || ROTULO_AUTOR[autor.papel],
      autor_id: autor.uid,
      autor_tipo: AUTOR_TIPO[autor.papel],
      acao: 'INTERFONE_ABRIR',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: registro.descricao,
      detalhes: { como, papel: autor.papel, id_facial: c.id_facial, ...registro.detalhes },
    });
    return 'aberto';
  }

  /**
   * Console (porteiro do seu condomínio) ou central (condomínio com a central contratada): encerra
   * só a chamada que está na portaria, a que ele atendeu ou a que ele originou (não derruba a
   * conversa do morador nem a chamada que ainda toca no apartamento).
   */
  async encerrarPortaria(id: number, quem: QuemPortaria | QuemCentral): Promise<{ ok: boolean }> {
    if (quem.papel === 'portaria') await this.assertModulo(quem.idCondominio);
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    await this.assertPodeVer(c, quem);
    if (quem.papel === 'central') await this.assertModulo(c.id_condominio);
    if (c.estado === 'encerrada') return { ok: true };
    const originou =
      quem.papel === 'portaria'
        ? c.id_porteiro_origem === quem.uid
        : c.tipo === 'portaria_unidade' && c.id_operador_central === quem.uid;
    // Na portaria: qualquer um, menos quando outro console ou a central já reservou (está conectando).
    const reserva = c.estado === 'portaria' ? await this.nucleo.donoDaReserva(c.id, c.estado, this.agora()) : null;
    const dele =
      (c.estado === 'portaria' && (!reserva || reserva === `${quem.papel}:${quem.uid}`)) ||
      (c.atendida_por_tipo === quem.papel && c.atendida_por_id === quem.uid) ||
      originou;
    if (!dele) throw new ForbiddenException('Esta chamada não está com a portaria.');
    return { ok: await this.voz.encerrar(c.id) };
  }

  // ─────────────────────────────────────────── ligar

  /** App: o morador liga para a portaria do condomínio da unidade. */
  async ligarPortaria(quem: QuemMorador, idApartamento: number): Promise<DadosEntrada> {
    return this.comTrava(`morador:${quem.uid}`, () => this.ligarPortariaSemTrava(quem, idApartamento));
  }

  private async ligarPortariaSemTrava(quem: QuemMorador, idApartamento: number): Promise<DadosEntrada> {
    await this.assertVinculo(quem.uid, idApartamento);
    const apto = await this.aptoComModulo(idApartamento);
    if (!apto) throw moduloDesligado();
    const segredos = this.segredos();
    if (!(await this.nucleo.porteirosOnline(apto.id_condominio))) {
      throw conflito('portaria_indisponivel', 'Não há porteiro no console agora.');
    }
    const agora = this.agora();
    const ativa = await this.prisma.interfone_Chamadas.count({
      where: {
        tipo: 'unidade_portaria',
        id_user_origem: quem.uid,
        estado: { not: 'encerrada' },
        created_at: { gte: new Date(agora - ORIGEM_ATIVA_MS) },
      },
    });
    if (ativa > 0) throw conflito('em_andamento', 'Você já tem uma ligação para a portaria em andamento.');

    const c = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: apto.id_condominio,
        tipo: 'unidade_portaria',
        estado: 'portaria',
        // Ligação do app para a portaria: sempre o console do prédio (exige porteiro online).
        destino: 'local',
        id_apartamento: apto.id,
        id_user_origem: quem.uid,
        created_at: segundoCheio(agora), // DATETIME(0): o MySQL arredondaria 23:59:59.6 para o dia seguinte
      },
    });
    this.nucleo.emitirParaPortaria(apto.id_condominio, {
      id: c.id,
      tipo: 'unidade_portaria',
      unidade: rotuloAptoBloco(apto.apto, apto.bloco),
      motivo: null,
      morador_nome: quem.nome || null,
      foto_url: null,
    });
    return this.dadosEntrada(c.id, 'origem', quem.uid, quem.nome, segredos, agora);
  }

  /** Console: o porteiro liga para uma unidade do seu condomínio. Central: unidade de condomínio com a central. */
  async ligarUnidade(quem: QuemPortaria | QuemCentral, idApartamento: number): Promise<DadosEntrada> {
    return this.comTrava(`${quem.papel}:${quem.uid}`, () => this.ligarUnidadeSemTrava(quem, idApartamento));
  }

  private async ligarUnidadeSemTrava(quem: QuemPortaria | QuemCentral, idApartamento: number): Promise<DadosEntrada> {
    if (quem.papel === 'portaria') await this.assertModulo(quem.idCondominio);
    const existe = await this.prisma.apartamentos.findFirst({
      where: { id: idApartamento },
      select: { id_condominio: true, condominio: { select: { central_contratada: true } } },
    });
    if (!existe) throw new NotFoundException('Unidade não encontrada.');
    if (quem.papel === 'portaria') this.assertMesmoCondominio(existe.id_condominio, quem);
    else this.assertCentral(existe);
    const apto = await this.aptoComModulo(idApartamento);
    if (!apto) throw moduloDesligado();
    const segredos = this.segredos();
    const agora = this.agora();

    const c = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: apto.id_condominio,
        tipo: 'portaria_unidade',
        estado: 'chamando',
        id_apartamento: apto.id,
        ...(quem.papel === 'portaria'
          ? { id_porteiro_origem: quem.uid, destino: 'local' }
          : { id_operador_central: quem.uid, destino: 'central' }),
        created_at: segundoCheio(agora), // DATETIME(0): o MySQL arredondaria 23:59:59.6 para o dia seguinte
      },
    });
    const moradores = await this.nucleo.moradoresDaUnidade(apto.id);
    // "Sem app" pelos aparelhos (não pelo APNs, que pode levar segundos).
    const [alcancaveis, monitores] = await Promise.all([
      this.push.podemTocar(moradores),
      this.prisma.interfone_Monitores.count({ where: { id_apartamento: apto.id, ativo: 1 } }),
    ]);
    if (alcancaveis.length === 0 && monitores === 0) {
      await this.prisma.interfone_Chamadas.update({
        where: { id: c.id },
        data: { estado: 'encerrada', resultado: 'falha', encerrada_em: new Date(agora), duracao_s: 0 },
      });
      throw conflito('sem_app', 'Nenhum morador da unidade atende pelo app.');
    }
    this.nucleo.emSegundoPlano(`toque da ligação ${c.id}`, async () => {
      const r = await this.push.tocar(c.id, moradores, {
        tipo: 'portaria_unidade',
        unidade: rotuloAptoBloco(apto.apto, apto.bloco),
        portao: 'Portaria',
        condominio: apto.condominio.nome,
      });
      await this.nucleo.gravarTocou(c.id, r.ids);
      await this.nucleo.avaliarRecusas(c.id);
    });
    return this.dadosEntrada(c.id, 'origem', quem.uid, quem.nome, segredos, agora);
  }

  /**
   * Console: faciais do condomínio do porteiro que ele pode chamar (ativos, interfone habilitado e conta
   * SIP com senha), por nome. `registrado`: a conta está na central agora (o serviço de voz informa a
   * cada 60 s); fora dela o console desabilita o LIGAR.
   */
  async faciaisParaLigar(quem: QuemPortaria): Promise<{ id: number; nome: string; registrado: boolean }[]> {
    await this.assertModulo(quem.idCondominio);
    const lista = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: quem.idCondominio, ...FACIAL_COM_SIP },
      select: { id: true, nome: true, interfone_registrado: true },
      orderBy: { nome: 'asc' },
    });
    return lista.map((f) => ({ id: f.id, nome: f.nome, registrado: f.interfone_registrado === 1 }));
  }

  /**
   * Console: o porteiro liga para um facial do seu condomínio (portaria_facial). O serviço de voz
   * origina PJSIP/fac<id> quando o console entra como origem; o facial que atende fala com o porteiro
   * (vídeo do facial) e o `abrir` do porteiro abre o portão dele. Recusas: 404 (não existe),
   * 403 (outro condomínio), 409 `facial_sem_interfone` (desativado, interfone desligado ou sem conta
   * SIP) e 409 `facial_offline` (conta fora da central agora).
   */
  async ligarFacial(quem: QuemPortaria, idFacial: number): Promise<DadosEntrada> {
    return this.comTrava(`${quem.papel}:${quem.uid}`, () => this.ligarFacialSemTrava(quem, idFacial));
  }

  private async ligarFacialSemTrava(quem: QuemPortaria, idFacial: number): Promise<DadosEntrada> {
    await this.assertModulo(quem.idCondominio);
    const f = await this.prisma.facial_Devices.findFirst({
      where: { id: idFacial },
      select: { id: true, id_condominio: true, nome: true, ativo: true, interfone_habilitado: true, interfone_senha: true, interfone_registrado: true },
    });
    if (!f) throw new NotFoundException('Facial não encontrado.');
    this.assertMesmoCondominio(f.id_condominio, quem);
    if (f.ativo !== 1 || f.interfone_habilitado !== 1 || !f.interfone_senha) {
      throw conflito('facial_sem_interfone', 'Este facial não está configurado no interfone.');
    }
    if (f.interfone_registrado !== 1) throw conflito('facial_offline', 'O facial não está conectado à central agora.');
    const segredos = this.segredos();
    const agora = this.agora();
    const c = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: f.id_condominio,
        tipo: TIPO_PORTARIA_FACIAL,
        estado: 'chamando',
        id_facial: f.id,
        id_porteiro_origem: quem.uid,
        destino: 'local',
        created_at: segundoCheio(agora), // DATETIME(0): o MySQL arredondaria 23:59:59.6 para o dia seguinte
      },
    });
    await this.auditoria?.registrar({
      id_condominio: f.id_condominio,
      usuario_nome: quem.nome || ROTULO_AUTOR.portaria,
      autor_id: quem.uid,
      autor_tipo: AUTOR_TIPO.portaria,
      acao: 'INTERFONE_LIGAR_FACIAL',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: `Portaria ligou para o facial "${f.nome}"`,
      detalhes: { id_facial: f.id },
    });
    return this.dadosEntrada(c.id, 'origem', quem.uid, quem.nome, segredos, agora);
  }

  /**
   * App (contrato 30/11, item 5): o morador liga para um facial do condomínio da unidade
   * (unidade_facial) para ver e falar com quem está no portão. Mesma trava e limite do ligar-portaria
   * (um "ligar" por vez; uma ligação ao portão aberta por vez). O serviço de voz origina PJSIP/fac<id>
   * como na portaria_facial; quem atende para a API é o próprio morador, então só ele abre o portão
   * (o `abrir` de sempre: janela, limites e auditoria do morador). Recusas: 403 (vínculo, módulo),
   * 404 (facial inexistente ou de outro condomínio), 409 `facial_sem_interfone`, `facial_offline`
   * e `em_andamento`.
   */
  async ligarPortao(quem: QuemMorador, idApartamento: number, idFacial: number, versaoApp?: unknown): Promise<DadosEntrada> {
    return this.comTrava(`morador:${quem.uid}`, () => this.ligarPortaoSemTrava(quem, idApartamento, idFacial, versaoApp));
  }

  private async ligarPortaoSemTrava(quem: QuemMorador, idApartamento: number, idFacial: number, versaoApp?: unknown): Promise<DadosEntrada> {
    await this.assertVinculo(quem.uid, idApartamento);
    const apto = await this.aptoComModulo(idApartamento);
    if (!apto) throw moduloDesligado();
    const f = await this.prisma.facial_Devices.findFirst({
      where: { id: idFacial },
      select: {
        id: true, id_condominio: true, nome: true, ativo: true, interfone_habilitado: true, interfone_senha: true,
        interfone_registrado: true, interfone_blocos: true, id_area_social: true,
      },
    });
    // Facial de outro condomínio: o mesmo 404 do inexistente (não confirma que existe).
    if (!f || f.id_condominio !== apto.id_condominio) throw new NotFoundException('Facial não encontrado.');
    // G3 (dono 11/12): só portaria geral e o bloco do morador, com vínculo atual; nunca área social.
    const escopo = await this.escopoDoMorador(quem.uid, apto.id_condominio);
    if (!escopo.aptos.has(apto.id) || !facialPermitidoAoMorador(f, escopo.blocos)) throw facialForaDoEscopo();
    if (f.ativo !== 1 || f.interfone_habilitado !== 1 || !f.interfone_senha) {
      throw conflito('facial_sem_interfone', 'Este facial não está configurado no interfone.');
    }
    if (f.interfone_registrado !== 1) throw conflito('facial_offline', 'O facial não está conectado à central agora.');
    const segredos = this.segredos();
    const agora = this.agora();
    const ativa = await this.prisma.interfone_Chamadas.count({
      where: {
        tipo: TIPO_UNIDADE_FACIAL,
        id_user_origem: quem.uid,
        estado: { not: 'encerrada' },
        created_at: { gte: new Date(agora - ORIGEM_ATIVA_MS) },
      },
    });
    if (ativa > 0) throw conflito('em_andamento', 'Você já tem uma ligação para o portão em andamento.');

    const c = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: apto.id_condominio,
        tipo: TIPO_UNIDADE_FACIAL,
        estado: 'chamando',
        id_facial: f.id,
        id_apartamento: apto.id,
        id_user_origem: quem.uid,
        created_at: segundoCheio(agora), // DATETIME(0): o MySQL arredondaria 23:59:59.6 para o dia seguinte
      },
    });
    // R-versao ("Ver portão", 01/12): quem atende é quem ligou, então a versão do aparelho vem aqui (não há
    // "atender"); a escuta da IA (e o cadastro rápido) só liga para o app que a mostra.
    await this.versoes?.gravar(c.id, quem.uid, versaoApp);
    const unidade = rotuloAptoBloco(apto.apto, apto.bloco);
    await this.auditoria?.registrar({
      id_condominio: apto.id_condominio,
      usuario_nome: quem.nome || ROTULO_AUTOR.morador,
      autor_id: quem.uid,
      autor_tipo: AUTOR_TIPO.morador,
      acao: 'INTERFONE_LIGAR_FACIAL',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: `Morador ligou pelo app para o facial "${f.nome}" (${unidade})`,
      detalhes: { id_facial: f.id, id_apartamento: apto.id },
    });
    return this.dadosEntrada(c.id, 'origem', quem.uid, quem.nome, segredos, agora);
  }

  /**
   * Unidades do morador no condomínio (vínculo = existir a linha em Apartamentos_Users; o vencimento é só
   * exibição, nunca filtra acesso) e os blocos delas, normalizados ("Bloco A" = "A"). Base do G3: a que
   * faciais o app deixa ligar.
   */
  private async escopoDoMorador(uid: number, idCondominio: number): Promise<{ aptos: Set<number>; blocos: Set<string> }> {
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: uid },
      select: { id_apto: true },
    });
    const ids = vinculos.map((v) => v.id_apto);
    if (ids.length === 0) return { aptos: new Set(), blocos: new Set() };
    const aptos = await this.prisma.apartamentos.findMany({
      where: { id: { in: ids }, id_condominio: idCondominio },
      select: { id: true, bloco: true },
    });
    return {
      aptos: new Set(aptos.map((a) => a.id)),
      blocos: new Set(aptos.map((a) => normalizarBloco(a.bloco)).filter(Boolean)),
    };
  }

  /** Um "ligar" por vez por quem liga (toque duplo não cria duas chamadas). */
  private async comTrava<T>(chave: string, fn: () => Promise<T>): Promise<T> {
    const k = `interfone:ligando:${chave}`;
    if (!(await adquirirJanela(this.estadoComp, k, this.agora(), LIGAR_TRAVA_MS))) {
      throw conflito('em_andamento', 'Já existe uma ligação em andamento.');
    }
    try {
      const r = await fn();
      // Segura mais 5 s depois da resposta (o segundo toque chega depois do primeiro terminar).
      await renovarJanela(this.estadoComp, k, this.agora(), LIGAR_TRAVA_MS).catch(() => undefined);
      return r;
    } catch (e) {
      // Pedido recusado (sem porteiro, sem app…) não trava a nova tentativa.
      await this.estadoComp.remover(k).catch(() => undefined);
      throw e;
    }
  }

  // ─────────────────────────────────────────── consultas

  async historico(idUser: number, idApartamento: number): Promise<ItemHistoricoApp[]> {
    const vinculo = await this.assertVinculo(idUser, idApartamento);
    if (!(await this.aptoComModulo(idApartamento))) throw moduloDesligado();
    const lista = await this.prisma.interfone_Chamadas.findMany({
      where: { id_apartamento: idApartamento, created_at: { gte: new Date(this.desdeDoVinculo(vinculo)) } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: HISTORICO_MAX,
    });
    return this.itensDoApp(lista, idUser, idApartamento);
  }

  /** 30 dias, mas nunca de antes de o morador entrar na unidade (created_at ou, se o vínculo mudou de unidade, updated_at). */
  private desdeDoVinculo(vinculo: { created_at: Date | null; updated_at: Date | null }): number {
    return Math.max(this.agora() - HISTORICO_DIAS * DIA_MS, inicioDoVinculo(vinculo));
  }

  /**
   * Auditoria 01/12 (M5): o GET por id do app (chamada ou pedido) também não mostra o que é de antes
   * de o morador entrar na unidade — o morador novo não lê nome, documento e foto do anterior. 404,
   * como no detalhe do histórico. O vencimento do vínculo não conta (é só exibição).
   */
  assertDesdeDoVinculo(vinculo: { created_at: Date | null; updated_at: Date | null }, criadoEm: Date | null | undefined, mensagem: string): void {
    if (criadoEm instanceof Date && criadoEm.getTime() < inicioDoVinculo(vinculo)) throw new NotFoundException(mensagem);
  }

  /**
   * Itens do histórico do app com os campos do contrato 30/11: junta o último pedido do portão da
   * chamada (da unidade), as aberturas gravadas com ela (Acessos_Facial.id_chamada) e a visita DA
   * UNIDADE ligada a uma delas. Se essa junção falhar, os itens saem com o que a chamada tem.
   */
  private async itensDoApp(lista: ChamadaDoHistorico[], idUser: number, idApartamento: number): Promise<ItemHistoricoApp[]> {
    const ctx = await this.contextoDoHistorico(lista.map((c) => c.id), idApartamento).catch((e: any): ContextoHistorico => {
      this.logger.warn(`Interfone: contexto do histórico da unidade ${idApartamento} falhou: ${e?.message ?? e}`);
      return { pedidos: new Map(), acessos: new Map(), visitas: new Map() };
    });
    return Promise.all(
      lista.map(async (c) => {
        const pedido = ctx.pedidos.get(c.id) ?? null;
        const acessos = ctx.acessos.get(c.id) ?? [];
        const idVisita = [pedido?.id_visita, ...acessos.map((a) => a.id_visita)].find((v): v is number => v != null && ctx.visitas.has(v));
        const v = idVisita != null ? ctx.visitas.get(idVisita) : undefined;
        const visita: VisitaHistorico | null = v
          ? {
              id: v.id,
              nome: v.nome,
              // Autorizado com o convidado já dentro pelo PIN/rosto do convite (entrada depois do pedido).
              entrou_pelo_convite:
                !!pedido && pedido.id_visita === v.id && !!v.data_entrada && v.data_entrada.getTime() >= pedido.created_at.getTime(),
            }
          : null;
        // C15 (12/12): o app leva só o primeiro nome de porteiro/central/plantão (o item() do console fica inteiro).
        const { atendida_por_nome } = nomesParaApp(c, idUser, pedido);
        return { ...(await this.item(c)), atendida_por_nome, ...enriquecerChamada(c, idUser, { pedido, acessos, visita }) };
      }),
    );
  }

  private async contextoDoHistorico(ids: number[], idApartamento: number): Promise<ContextoHistorico> {
    const ctx: ContextoHistorico = { pedidos: new Map(), acessos: new Map(), visitas: new Map() };
    if (!ids.length) return ctx;
    const [pedidos, acessos] = await Promise.all([
      this.prisma.interfone_Pedidos.findMany({
        where: { id_chamada: { in: ids }, id_apartamento: idApartamento },
        select: {
          id: true,
          id_chamada: true,
          nome_falado: true,
          motivo: true,
          tipo: true,
          empresa: true,
          estado: true,
          respondido_por_id: true,
          respondido_por_nome: true,
          id_visita: true,
          esperado_hoje: true,
          created_at: true,
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.acessos_Facial.findMany({
        where: { id_chamada: { in: ids } },
        select: { id_chamada: true, tipo_pessoa: true, id_visita: true },
      }),
    ]);
    // O último pedido da chamada vale.
    for (const p of pedidos) ctx.pedidos.set(p.id_chamada, p);
    for (const a of acessos) {
      if (a.id_chamada == null) continue;
      const l = ctx.acessos.get(a.id_chamada) ?? [];
      l.push({ tipo_pessoa: a.tipo_pessoa ?? null, id_visita: a.id_visita ?? null });
      ctx.acessos.set(a.id_chamada, l);
    }
    const idsVisita = [...new Set([...pedidos.map((p) => p.id_visita), ...acessos.map((a) => a.id_visita)].filter((v): v is number => v != null))];
    if (idsVisita.length) {
      const visitas = await this.prisma.visitas.findMany({
        // Só visita da unidade: "Ver cadastro" nunca abre cadastro de outra unidade.
        where: { id: { in: idsVisita }, id_apartamento: idApartamento },
        select: { id: true, data_entrada: true, pessoa: { select: { nome: true } } },
      });
      for (const v of visitas) ctx.visitas.set(v.id, { id: v.id, nome: v.pessoa?.nome ?? null, data_entrada: v.data_entrada ?? null });
    }
    return ctx;
  }

  /**
   * App (contrato 30/11, item 2): uma chamada da unidade com o item do histórico, a foto, quem
   * atendeu, quem abriu e o facial. Mesmo escopo do histórico (vínculo, módulo, 30 dias e nunca de
   * antes do vínculo); 404 fora disso. Nada da IA (resumo/transcrição) sai daqui.
   */
  async detalheParaApp(id: number, idUser: number, idApartamento: number): Promise<DetalheChamadaApp> {
    const vinculo = await this.assertVinculo(idUser, idApartamento);
    if (!(await this.aptoComModulo(idApartamento))) throw moduloDesligado();
    const c = await this.prisma.interfone_Chamadas.findFirst({
      where: { id, id_apartamento: idApartamento },
      include: { facial: { select: { nome: true } } },
    });
    if (!c || c.created_at.getTime() < this.desdeDoVinculo(vinculo)) throw new NotFoundException('Chamada não encontrada.');
    const [item] = await this.itensDoApp([c], idUser, idApartamento);
    // C15 (12/12): quem abriu, minimizado como quem atendeu (o pedido é o da unidade, se houver).
    const pedido = await this.prisma.interfone_Pedidos
      .findFirst({
        where: { id_chamada: c.id, id_apartamento: idApartamento },
        select: { estado: true, respondido_por_id: true, respondido_por_nome: true },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      })
      .catch(() => null);
    const { porta_aberta_por_nome } = nomesParaApp(c, idUser, pedido);
    return { ...item, porta_aberta_por_nome, facial_nome: c.facial?.nome ?? null };
  }

  /**
   * App (contrato 30/11, item 3): topo ao vivo do interfone. Faciais do condomínio com interfone (e
   * se a conta está na central agora), portaria online (o mesmo critério do ligar-portaria: porteiro
   * com o console aberto), pedidos do portão pendentes da unidade dentro da janela e quantas não
   * atendidas chegaram desde o último "visto" deste morador nesta unidade.
   */
  async painel(idUser: number, idApartamento: number): Promise<PainelApp> {
    const vinculo = await this.assertVinculo(idUser, idApartamento);
    const apto = await this.aptoComModulo(idApartamento);
    if (!apto) throw moduloDesligado();
    const agora = this.agora();
    const [faciais, portariaOnline, pedidos, naoAtendidas] = await Promise.all([
      this.prisma.facial_Devices.findMany({
        where: { id_condominio: apto.id_condominio, ...FACIAL_COM_SIP },
        select: { id: true, nome: true, interfone_registrado: true, interfone_blocos: true, id_area_social: true },
        orderBy: { nome: 'asc' },
      }),
      this.nucleo.porteirosOnline(apto.id_condominio),
      this.prisma.interfone_Pedidos.findMany({
        where: { id_apartamento: idApartamento, estado: 'pendente', created_at: { gte: new Date(agora - PEDIDO_TETO_MS) } },
        include: { chamada: { select: { estado: true, encerrada_em: true, created_at: true, foto: true } } },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: PAINEL_PENDENTES_MAX,
      }),
      this.naoAtendidasNovas(idUser, idApartamento, this.desdeDoVinculo(vinculo)),
    ]);
    const pendentes = await Promise.all(
      pedidos
        .filter((p) => !!p.chamada && chamadaNaJanelaDoPedido(p.chamada, agora))
        .map(async (p) => ({
          id_pedido: p.id,
          id_chamada: p.id_chamada,
          nome: nomeProprio(p.nome_falado ?? '') || (p.tipo === 'entrega' ? 'Entregador' : 'Visitante'),
          foto_url: await this.assinar(p.foto || p.chamada?.foto),
          tipo: p.tipo,
          empresa: p.empresa ?? null,
          criado_em: p.created_at.toISOString(),
        })),
    );
    // G3 (dono 11/12): o app só oferece os faciais que o ligar-portao aceita.
    const escopo = await this.escopoDoMorador(idUser, apto.id_condominio);
    const permitidos = escopo.aptos.has(apto.id) ? faciais.filter((f) => facialPermitidoAoMorador(f, escopo.blocos)) : [];
    return {
      faciais: permitidos.map((f) => ({ id: f.id, nome: f.nome, conectado: f.interfone_registrado === 1 })),
      portaria_online: portariaOnline,
      pendentes,
      nao_atendidas_novas: naoAtendidas,
    };
  }

  /** App (contrato 30/11, item 4): o morador viu o histórico da unidade — o selo de não atendidas zera. */
  async marcarVisto(idUser: number, idApartamento: number): Promise<{ ok: true; visto_em: string }> {
    await this.assertVinculo(idUser, idApartamento);
    if (!(await this.aptoComModulo(idApartamento))) throw moduloDesligado();
    const agora = this.agora();
    await this.estadoComp.definir(chaveVisto(idUser, idApartamento), agora, VISTO_TTL_MS);
    return { ok: true, visto_em: new Date(agora).toISOString() };
  }

  /** Não atendidas (regra do histórico) criadas depois do último "visto" (sem visto: a janela do histórico). */
  private async naoAtendidasNovas(idUser: number, idApartamento: number, desdeVinculo: number): Promise<number> {
    const visto = (await this.estadoComp.obter<number>(chaveVisto(idUser, idApartamento)).catch(() => null))?.valor;
    const desde = typeof visto === 'number' && visto > desdeVinculo ? visto : desdeVinculo;
    // Só as candidatas: encerradas sem portão aberto e sem atender (o resto nunca é "não atendida").
    const lista = await this.prisma.interfone_Chamadas.findMany({
      where: {
        id_apartamento: idApartamento,
        created_at: { gte: new Date(desde) },
        estado: 'encerrada',
        porta_aberta_em: null,
        resultado: { in: ['nao_atendida', 'atendida_ia'] },
        tipo: { in: ['facial_unidade', 'facial_portaria', 'portaria_unidade'] },
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: HISTORICO_MAX,
    });
    // Visto no mesmo segundo da chamada: já vista.
    const novas = lista.filter((c) => !(typeof visto === 'number' && c.created_at.getTime() <= visto));
    const itens = await this.itensDoApp(novas, idUser, idApartamento);
    return itens.filter((i) => i.nao_atendida).length;
  }

  /**
   * Console: chamadas de hoje (Brasília) do condomínio. `idPorteiro` (o porteiro do console): a chamada do facial
   * direcionada a outros porteiros fica fora enquanto não terminou — a lista põe no toque o que está na portaria
   * (F5, socket que reconectou). Terminada, entra no histórico do dia de todos.
   */
  async hoje(idCondominio: number, idPorteiro?: number): Promise<ItemConsole[]> {
    await this.assertModulo(idCondominio);
    return this.chamadasDoDia(idCondominio, new Date(this.agora()), idPorteiro);
  }

  /**
   * Console: chamadas de um dia (AAAA-MM-DD, calendário de Brasília) de hoje até HISTORICO_DIAS atrás — o mesmo
   * limite do histórico do app do morador. Só leitura: a lista de hoje (que reconcilia o toque) não muda.
   * `idPorteiro` (auditoria 12/12, C14): a data de hoje é aceita, então o mesmo filtro do `hoje` vale aqui — a
   * chamada em andamento direcionada a outros porteiros fica fora; encerrada, entra para todos (dias anteriores
   * não mudam).
   */
  async dia(idCondominio: number, data: string, idPorteiro?: number): Promise<ItemConsole[]> {
    await this.assertModulo(idCondominio);
    return this.chamadasDoDia(idCondominio, this.instanteDoDia(data), idPorteiro);
  }

  /**
   * Um instante dentro do dia pedido (AAAA-MM-DD, calendário de Brasília), de hoje até
   * HISTORICO_DIAS atrás; 400 fora disso. Também usado pelo histórico da central.
   */
  instanteDoDia(data: string): Date {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data ?? ''));
    const pedido = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
    const valido = m && new Date(pedido).toISOString().slice(0, 10) === data;
    // Formato ou dia que não existe (2026-13-45): mensagem de formato; a de intervalo é só para data válida.
    if (!valido) throw new BadRequestException('Data inválida. Use AAAA-MM-DD.');
    const hoje = hojeBrasilia(new Date(this.agora())).getTime();
    if ( pedido > hoje || pedido < hoje - HISTORICO_DIAS * DIA_MS) {
      throw new BadRequestException(`Escolha uma data de hoje até ${HISTORICO_DIAS} dias atrás.`);
    }
    // Meio-dia UTC do dia pedido = 09h em Brasília: cai sempre dentro do dia civil pedido.
    return new Date(pedido + 12 * 3_600_000);
  }

  private async chamadasDoDia(idCondominio: number, instante: Date, idPorteiro?: number): Promise<ItemConsole[]> {
    const { inicio, fim } = intervaloHojeBrasilia(instante);
    const lista = await this.prisma.interfone_Chamadas.findMany({
      where: { id_condominio: idCondominio, created_at: { gte: inicio, lte: fim } },
      include: { apartamento: { select: { apto: true, bloco: true } }, facial: { select: { nome: true } } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: HOJE_MAX,
    });
    const visiveis =
      idPorteiro === undefined ? lista : lista.filter((c) => c.estado === 'encerrada' || porteiroPodeVer(c, idPorteiro));
    return Promise.all(
      visiveis.map(async (c) => ({
        ...(await this.item(c)),
        estado: c.estado,
        // Ligação do console para o facial: sem unidade; a linha mostra o facial chamado.
        unidade: c.tipo === TIPO_PORTARIA_FACIAL ? (c.facial?.nome ?? 'Facial') : unidadeDaChamada(c),
        id_apartamento: c.id_apartamento ?? null,
        porta_aberta_por_nome: c.porta_aberta_por_nome ?? null,
        ia_resumo: resumoComUnidadeLegivel(c.ia_resumo, unidadeDaChamada(c)),
      })),
    );
  }

  /**
   * Estado para o app do morador. Visão do app atual (sem versão nova): a `facial_portaria` com a
   * unidade identificada pela IA aparece `facial_unidade` e a `ia` com o morador chamado aparece
   * `chamando` (visaoDoApp).
   */
  async estadoParaApp(id: number, idUser: number) {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    // null = responsável de plantão chamado pela IA (sem vínculo com a unidade).
    const vinculo = await this.vinculoOuResponsavel(c, idUser, true);
    const responsavel = vinculo === null;
    if (vinculo) this.assertDesdeDoVinculo(vinculo, c.created_at, 'Chamada não encontrada.');
    // Revisão final F5/F16: o responsável só lê a chamada viva — encerrada, a foto do visitante e o
    // resultado deixam de ser dele (não há vínculo com a unidade para limitar no tempo).
    if (responsavel && c.estado === 'encerrada') throw new NotFoundException('Chamada não encontrada.');
    const bloqueado = responsavel && (await responsavelBloqueadoNaChamada(this.estadoComp, c.id));
    // C17 (revisão 12/12): o pedido negado depois do toque também aparece ao responsável (o abrir recusa).
    const moradorRecusou =
      responsavel && ((await moradorRecusouNaChamada(this.nucleo.estadoComp, c)) || (await this.pedidoNegadoNaChamada(c.id)));
    const visao = visaoDoApp(c, this.agora(), { responsavel });
    return {
      id: c.id,
      tipo: visao.tipo,
      estado: visao.estado,
      resultado: c.resultado ?? null,
      unidade: responsavel ? rotuloParaResponsavel(c, { bloqueado, moradorRecusou }) : unidadeDaChamada(c),
      // Rodada de correções 30/11: o app escreve o "Enviar PIN" com o condomínio DA CHAMADA (o
      // morador pode ter unidade em mais de um).
      condominio: c.condominio?.nome ?? null,
      portao: c.facial?.nome ?? 'Portaria',
      foto_url: await this.assinar(c.foto),
      atendida_por_mim: c.atendida_por_tipo === 'morador' && c.atendida_por_id === idUser,
      // Escuta da IA (30/11): só para o morador que atendeu; o responsável nunca vê escuta.
      ...(responsavel ? { escuta: null, sugestao: null } : await this.escutaParaApp(c, idUser)),
    };
  }

  async preferencia(idUser: number): Promise<{ receber: boolean }> {
    const u = await this.prisma.users.findUnique({ where: { id: idUser }, select: { interfone_receber: true } });
    if (!u) throw new NotFoundException('Usuário não encontrado.');
    return { receber: u.interfone_receber !== 0 };
  }

  async definirPreferencia(idUser: number, receber: boolean): Promise<{ receber: boolean }> {
    await this.prisma.users.update({ where: { id: idUser }, data: { interfone_receber: receber ? 1 : 0 } });
    return { receber };
  }

  /**
   * O app mostra o interfone? Vínculo com a unidade (existir a linha em Apartamentos_Users; o vencimento é só
   * exibição no resto do sistema) em condomínio com o módulo contratado e ligado.
   */
  /**
   * Interfone ligado para o usuário. `unidades` (30/11): as unidades dele com o módulo ligado — o síndico que também
   * mora no condomínio usa a dele no atalho INTERFONE da tela inicial (a tela do síndico lista condomínios, não aptos).
   */
  async disponivel(
    idUser: number,
  ): Promise<{ ativo: boolean; unidades: { id_apartamento: number; id_condominio: number; bloco: string; apto: string }[] }> {
    const vs = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: idUser,
        apartamento: { condominio: { ativo: 1, interfone_contratado: 1, interfone_ativo: 1 } },
      },
      select: { apartamento: { select: { id: true, id_condominio: true, bloco: true, apto: true } } },
      take: 20,
    });
    const unidades = vs
      .map((v) => v.apartamento)
      .filter((a): a is NonNullable<typeof a> => !!a)
      .map((a) => ({ id_apartamento: a.id, id_condominio: a.id_condominio, bloco: String(a.bloco ?? ''), apto: String(a.apto ?? '') }));
    return { ativo: unidades.length > 0, unidades };
  }

  // ─────────────────────────────────────────── apoio

  private async item(c: {
    id: number;
    tipo: string;
    created_at: Date;
    resultado: string | null;
    atendida_por_nome: string | null;
    foto: string | null;
    porta_aberta_em: Date | null;
  }): Promise<ItemHistorico> {
    return {
      id: c.id,
      tipo: c.tipo,
      inicio: c.created_at,
      resultado: c.resultado ?? null,
      atendida_por_nome: c.atendida_por_nome ?? null,
      foto_url: await this.assinar(c.foto),
      porta_aberta: !!c.porta_aberta_em,
    };
  }

  /** Link assinado da foto (bucket privado); null sem foto ou se assinar falhar. */
  private async assinar(foto: string | null | undefined): Promise<string | null> {
    if (!foto) return null;
    try {
      return this.storage ? await this.storage.assinarUrl(foto) : foto;
    } catch {
      return null;
    }
  }

  /**
   * 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): entrada do morador que assiste à portaria virtual
   * (mudo; a voz só o põe na ponte depois do aviso gravado ao visitante). Quem chama já conferiu o vínculo
   * com a unidade do pedido. Fica na auditoria.
   */
  async entradaObservador(c: { id: number; id_condominio: number }, uid: number, nome: string, idPedido: number): Promise<DadosEntrada> {
    const dados = this.dadosEntrada(c.id, 'morador', uid, nome, this.segredos(), this.agora(), 'observar');
    await this.auditoria?.registrar({
      id_condominio: c.id_condominio,
      usuario_nome: nome || ROTULO_AUTOR.morador,
      autor_id: uid,
      autor_tipo: AUTOR_TIPO.morador,
      acao: 'INTERFONE_OBSERVAR',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: 'Morador passou a acompanhar a portaria virtual pela câmera',
      detalhes: { id_pedido: idPedido },
    });
    return dados;
  }

  /** 14/12: o morador assumiu a conversa da portaria virtual (fica na auditoria). */
  async auditarAssumir(c: { id: number; id_condominio: number }, uid: number, nome: string, idPedido: number): Promise<void> {
    await this.auditoria?.registrar({
      id_condominio: c.id_condominio,
      usuario_nome: nome || ROTULO_AUTOR.morador,
      autor_id: uid,
      autor_tipo: AUTOR_TIPO.morador,
      acao: 'INTERFONE_ASSUMIR',
      modulo: 'interfone',
      entidade_id: c.id,
      descricao: 'Morador assumiu a conversa da portaria virtual',
      detalhes: { id_pedido: idPedido },
    });
  }

  private segredos(): { token: string; turn: string } {
    const token = process.env['VOZ_TOKEN_SECRET'];
    const turn = process.env['VOZ_TURN_SECRET'];
    if (!token || !turn) {
      this.logger.warn('Interfone: VOZ_TOKEN_SECRET/VOZ_TURN_SECRET ausentes; atender e ligar recusados.');
      throw new ServiceUnavailableException('Interfone indisponível no momento.');
    }
    return { token, turn };
  }

  private dadosEntrada(
    id: number,
    papel: PapelVoz,
    uid: number,
    nome: string,
    segredos: { token: string; turn: string },
    agora: number,
    modo?: 'observar',
  ): DadosEntrada {
    const seg = Math.floor(agora / 1000);
    const token = assinarTokenVoz({ cid: id, papel, uid, nome: (nome || '').slice(0, 120), ...(modo ? { modo } : {}) }, segredos.token, seg);
    return montarDadosEntrada(id, token, credencialTurn(uid, segredos.turn, seg));
  }

  /**
   * Morador: vínculo com a unidade da chamada. Porteiro: mesmo condomínio e, na chamada do facial direcionada a
   * porteiros escolhidos (`porteiros_ids`), ser um deles — vale para atender, abrir, encerrar, cadastro, foto,
   * CPF e escuta. Central: condomínio com a central.
   */
  private async assertPodeVer(c: ChamadaParaVer, quem: Quem, opcoes?: { responsavel?: boolean }): Promise<{ responsavel: boolean }> {
    if (quem.papel === 'portaria') {
      this.assertMesmoCondominio(c.id_condominio, quem);
      if (!porteiroPodeVer(c, quem.uid)) throw new ForbiddenException('Esta chamada foi direcionada a outro porteiro.');
    } else if (quem.papel === 'central') this.assertChamadaDaCentral(c, quem.uid);
    else return { responsavel: (await this.vinculoOuResponsavel(c, quem.uid, !!opcoes?.responsavel)) === null };
    return { responsavel: false };
  }

  /**
   * Vínculo do usuário com a unidade da chamada. Sem vínculo, e só nas rotas que aceitam
   * (`aceitaResponsavel`: atender, recusar, abrir e estado), o responsável de plantão que a IA tocou
   * nesta chamada passa: devolve null. Cadastro, foto, escuta e detalhe seguem exigindo o vínculo
   * (o responsável só atende e abre). Quem tem vínculo segue como morador, mesmo estando na lista.
   */
  private async vinculoOuResponsavel(
    c: ChamadaParaVer,
    uid: number,
    aceitaResponsavel: boolean,
  ): Promise<{ id: number; created_at: Date | null; updated_at: Date | null } | null> {
    try {
      return await this.assertVinculo(uid, c.id_apartamento);
    } catch (e) {
      if (aceitaResponsavel && e instanceof ForbiddenException && ehResponsavelDaChamada(c, uid)) {
        // Seg-pessoas (11/12): o toque não é passe — perdeu o vínculo depois (removido da equipe,
        // desativado, saiu do condomínio), não atende nem abre. Erro na conferência: recusa.
        if (!this.responsaveis) return null;
        const vigente = await this.responsaveis.temVinculo(c.id_condominio, uid).catch(() => false);
        if (vigente) return null;
      }
      throw e;
    }
  }

  /**
   * Central: só chamada de condomínio com a central contratada E encaminhada para a central
   * (`destino = 'central'`) — ou a do próprio operador (ele ligou ou atendeu). Chamada que a agenda
   * mandou para o porteiro do prédio não é da central.
   */
  assertChamadaDaCentral(c: ChamadaParaVer, uid: number): void {
    this.assertCentral(c);
    if (c.destino !== 'central' && c.id_operador_central !== uid) {
      throw new ForbiddenException('Acesso negado: esta chamada não foi encaminhada para a central.');
    }
  }

  /** O operador só vê condomínio que contratou a central (o módulo ligado é conferido à parte). */
  assertCentral(c: { condominio?: { central_contratada?: number | null } | null }): void {
    if (c.condominio?.central_contratada !== 1) {
      throw new ForbiddenException('Acesso negado: este condomínio não contratou a central.');
    }
  }

  private assertMesmoCondominio(idCondominio: number, porteiro: QuemPortaria) {
    if (!porteiro.idCondominio || porteiro.idCondominio !== idCondominio) {
      throw new ForbiddenException('Acesso negado: chamada de outro condomínio.');
    }
  }

  /** Vínculo = existir a linha em Apartamentos_Users; o vencimento não conta (todo vínculo do app nasce com +45 dias). */
  async assertVinculo(idUser: number, idApartamento: number | null | undefined): Promise<{ id: number; created_at: Date | null; updated_at: Date | null }> {
    if (!idApartamento || !Number.isInteger(idUser) || idUser <= 0) throw new ForbiddenException('Acesso negado à unidade.');
    const v = await this.prisma.apartamentos_Users.findFirst({
      where: {
        id_apto: idApartamento,
        id_user: idUser,
      },
      select: { id: true, created_at: true, updated_at: true },
    });
    if (!v) throw new ForbiddenException('Acesso negado à unidade.');
    return v;
  }

  /**
   * 403 `modulo_desligado` se o condomínio não está ativo com o interfone
   * contratado e ligado. Toda rota da portaria e do app (menos `disponivel`,
   * que responde `ativo: false`) passa por aqui.
   */
  async assertModulo(idCondominio: number | null | undefined): Promise<void> {
    if (!idCondominio || !Number.isInteger(idCondominio)) throw moduloDesligado();
    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { ativo: true, interfone_contratado: true, interfone_ativo: true },
    });
    if (!moduloLigado(cond)) throw moduloDesligado();
  }

  /** Unidade com o condomínio, se o módulo está contratado, ligado e o condomínio ativo. */
  private async aptoComModulo(idApartamento: number) {
    const apto = await this.prisma.apartamentos.findFirst({
      where: { id: idApartamento },
      select: {
        id: true,
        apto: true,
        bloco: true,
        id_condominio: true,
        condominio: { select: { nome: true, ativo: true, interfone_contratado: true, interfone_ativo: true } },
      },
    });
    const cond = apto?.condominio;
    if (!apto || !cond || !moduloLigado(cond)) return null;
    return { ...apto, condominio: cond };
  }

  private lerRecusas(json: string | null | undefined): number[] {
    if (!json) return [];
    try {
      const v = JSON.parse(json);
      return Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : [];
    } catch {
      return [];
    }
  }
}

type ChamadaCarregada = NonNullable<Awaited<ReturnType<InterfoneService['carregar']>>>;

/** Colunas da chamada que o histórico do app lê. */
type ChamadaDoHistorico = Parameters<typeof enriquecerChamada>[0] & {
  foto: string | null;
  atendida_por_nome: string | null;
  porta_aberta_em: Date | null;
};
interface ContextoHistorico {
  pedidos: Map<number, PedidoHistorico & { created_at: Date }>;
  acessos: Map<number, AcessoHistorico[]>;
  visitas: Map<number, { id: number; nome: string | null; data_entrada: Date | null }>;
}
/** Chamada de facial (facial_unidade, facial_portaria) com o facial ainda cadastrado: tem portão para abrir. */
type ChamadaComPortao = ChamadaCarregada & { id_facial: number; facial: NonNullable<ChamadaCarregada['facial']> };
function temPortao(c: ChamadaCarregada): c is ChamadaComPortao {
  return TIPOS_COM_PORTAO.includes(c.tipo) && temFacial(c);
}
/**
 * O porteiro `uid` atendeu esta chamada (cadastro, foto, CPF e escuta do console). Na ligação do console para
 * o facial (portaria_facial) quem "atendeu" é quem ligou: além do atendida_por, o porteiro da origem.
 */
function atendeuNaPortaria(
  c: { tipo: string; atendida_por_tipo: string | null; atendida_por_id: number | null; id_porteiro_origem?: number | null },
  uid: number,
): boolean {
  if (c.atendida_por_tipo !== 'portaria' || c.atendida_por_id !== uid) return false;
  return c.tipo !== TIPO_PORTARIA_FACIAL || c.id_porteiro_origem === uid;
}
/**
 * Portão do cadastro/foto do morador: o da chamada do facial, ou, no "Ver portão" (unidade_facial, 01/12), o do
 * próprio facial que o morador chamou (o mesmo que o `abrir` dessa ligação aciona).
 */
function temPortaoDoMorador(c: ChamadaCarregada): c is ChamadaComPortao {
  return temPortao(c) || (c.tipo === TIPO_UNIDADE_FACIAL && temFacial(c));
}
/** O facial da chamada ainda está cadastrado (o portão que o `abrir` aciona). */
function temFacial(c: ChamadaCarregada): c is ChamadaComPortao {
  return !!c.id_facial && !!c.facial;
}

/** Facial que o console pode chamar: ativo, com o interfone habilitado e a conta SIP com senha. */
const FACIAL_COM_SIP = { ativo: 1, interfone_habilitado: 1, interfone_senha: { not: null } } as const;

/** O que as conferências de acesso leem da chamada. */
type ChamadaParaVer = {
  id_condominio: number;
  id_apartamento: number | null;
  /** Porteiros escolhidos do facial (JSON); null = todos. */
  porteiros_ids?: string | null;
  destino?: string | null;
  id_operador_central?: number | null;
  condominio?: { central_contratada?: number | null } | null;
  /** Responsável de plantão (chamar_responsavel): opcionais porque a central confere sem eles. */
  tipo?: string;
  estado?: string;
  ia_responsavel_motivo?: string | null;
  ia_responsaveis_tocados?: string | null;
};

function moduloLigado(
  c: { ativo: number | null; interfone_contratado: number | null; interfone_ativo: number | null } | null | undefined,
): boolean {
  return !!c && c.ativo === 1 && c.interfone_contratado === 1 && c.interfone_ativo === 1;
}

/** Quando o morador entrou na unidade: o mais recente entre created_at e updated_at do vínculo (0 sem data). */
function inicioDoVinculo(vinculo: { created_at: Date | null; updated_at: Date | null }): number {
  let desde = 0;
  for (const d of [vinculo.created_at, vinculo.updated_at]) if (d instanceof Date) desde = Math.max(desde, d.getTime());
  return desde;
}
