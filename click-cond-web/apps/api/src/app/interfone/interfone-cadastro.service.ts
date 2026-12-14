import { BadRequestException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PREFIXOS_FOTO_VISITANTE, StorageService } from '../common/storage/storage.service';
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FacialService } from '../facial/facial.service';
import { contextoVisita, diaSemanaBrt, vigenteParaEntrada, visitaAtiva } from '../facial/escolha-visita.util';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { gerarPinUnicoVisita } from '../common/visita-passagem.util';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { VisitasService } from '../visitas/visitas.service';
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import { nomeParecidoComBloqueado, nomeProprio, nomesBatem, nomesBatemComDocumento, primeirosNomesBatemComDocumento, semTratamento, sobrenomesBatem } from './nome-falado';
import { textoSimples } from './unidade-falada';
import { documentoParecido, documentoQueIdentifica } from './documento-falado';
import { ComparadorRekognition, SEMELHANCA_MIN_MESMA_PESSOA, ehFotoDeRosto } from './foto-rosto';
import type { ComparadorRostos } from './foto-rosto';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import { marcaPedidoInterfone } from '../common/origem-acesso.util';
import { cpfValido } from '../common/documento.util';
import { temFotoDeRosto } from '../common/foto-registro.util';
import { pessoaHomonimaNaUnidade } from '../pessoas/pessoa-homonima';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { faltaFoto, faltaNoCadastro, podeGanharCpf, type SituacaoDoCadastro } from './cadastro-incompleto';

/** N4 (análise de 10/12): onde há custo de identidade (CPF, foto e rosto), o agnome de um lado só também separa. */
const AGNOME_ESTRITO = { agnome: 'estrito' } as const;

/** C06 (12/12): onde a declaração foi colhida e a prova do sim (ver ConsentimentosTerceirosService.registrar). */
type VinculoDaDeclaracao = { idChamada?: number | null; idPedido?: number | null; prova?: string | null; versao?: string | null };

/**
 * C06 (12/12): o pedido da portaria virtual liga a declaração à chamada e ao pedido, e a prova que a
 * voz conferiu (falas mascaradas) leva a versão das perguntas que o visitante ouviu. Pedido sem prova
 * (voz antiga) ou com prova ilegível: só o vínculo.
 */
function vinculoDoPedido(p: { id: number; id_chamada?: number | null; consentimento_prova?: string | null }): VinculoDaDeclaracao {
  const vinculo: VinculoDaDeclaracao = { idPedido: p.id, idChamada: p.id_chamada ?? null };
  if (!p.consentimento_prova) return vinculo;
  try {
    const prova = JSON.parse(p.consentimento_prova);
    if (typeof prova?.versao === 'string') return { ...vinculo, prova: p.consentimento_prova, versao: prova.versao };
  } catch {
    // Prova ilegível: fica só o vínculo.
  }
  return vinculo;
}

/**
 * O nome que o visitante DISSE (revisão 10/12): nome_ouvido quando o pedido mostra a grafia do cadastro
 * achado pelo CPF, senão nome_falado. Bloqueio, vínculo da Pessoa, rosto e convite conferem este —
 * nunca o nome trocado (quem diz o CPF de outra pessoa não herda a identidade nem escapa do bloqueio).
 */
export function nomeDito(p: { nome_falado: string | null; nome_ouvido?: string | null }): string {
  return (p.nome_ouvido ?? '').trim() || (p.nome_falado ?? '').trim();
}

/** Marca da visita cadastrada pela portaria virtual (Visitas.categorias; o app mostra como etiqueta). */
export const CATEGORIA_PORTARIA_VIRTUAL = 'Portaria virtual';
/** Teto da foto do facial copiada para o cadastro (o snapshot tem poucas centenas de KB). */
const FOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Onde pode estar a foto de rosto de uma Pessoa trocada aqui: visitantes/, convites/ ou o recorte em interfone/rosto/. */
const PREFIXOS_FOTO_PESSOA_TROCADA: readonly string[] = [...PREFIXOS_FOTO_VISITANTE, 'interfone/'];
/** A janela da visita nunca começa a menos disto do fim (autorizar às 23:59:59 ainda vale). */
const JANELA_MIN_MS = 60_000;
/** Visitas abertas da Pessoa na unidade conferidas para reaproveitar. */
const ABERTAS_MAX = 20;
/** Quem declara o consentimento biométrico do cadastro pela portaria virtual: o próprio visitante. */
export const DECLARANTE_PORTARIA_VIRTUAL = 'Portaria virtual (o visitante, por voz)';

/** Marca da visita cadastrada pelo porteiro durante a chamada do interfone (Visitas.categorias). */
export const CATEGORIA_PORTARIA_INTERFONE = 'Portaria (interfone)';
/** Quem declara o consentimento biométrico do cadastro pelo porteiro: o visitante, de viva voz, ao porteiro. */
export const declarantePortaria = (nomePorteiro: string) => `Porteiro ${nomePorteiro} (o visitante, de viva voz)`;

/** Cadastro do visitante pelo porteiro que atendeu a chamada (console). */
export interface EntradaCadastroPortaria {
  idChamada: number;
  idCondominio: number;
  idApartamento: number;
  nome: string;
  cpf: string | null;
  tipo: 'visita' | 'servico';
  consentimentoRosto: boolean;
  porteiro: { uid: number; nome: string };
  /** Campos que vieram da sugestão da IA (escuta) e o porteiro manteve. */
  assistido: { nome: boolean; cpf: boolean };
  /** O porteiro tirou a foto NESTE formulário (revisão I2): só ela escreve na Pessoa reaproveitada. */
  fotoNova?: boolean;
  /** "Conferi: é a mesma pessoa da foto do cadastro" (revisão I1): exigido para trocar uma foto que já existe. */
  confirmouMesmaPessoa?: boolean;
  /** Até quando a visita vale (melhorias 30/11, só o morador escolhe). Sem o campo: hoje até 23:59. */
  validade?: ValidadeCadastro;
  /** O que o visitante veio fazer (já limpo, sem CPF): só vai para a auditoria (Visitas não tem coluna). */
  motivo?: string | null;
  /**
   * Refinamentos 30/11 (só o morador): o app mostrou "Visita válida até ..." — reaproveita a visita
   * que vale agora (a aberta ou a do PIN mantido) sem olhar a validade e sem estender o término.
   */
  usarVisitaVigente?: boolean;
  /**
   * Pedido do dono (02/12, só o porteiro): a Pessoa JÁ cadastrada que ele escolheu na lista do nome. O cadastro usa
   * ESSA Pessoa (mesmo condomínio, senão 403; nome e CPF, se vier, os dela, senão 400) em vez de procurar pelo
   * documento ou pelo nome — o rosto segue as regras de sempre (foto nova + consentimento + "é a mesma pessoa").
   */
  idPessoa?: number;
}

/** Pessoa já cadastrada achada pelo nome para o porteiro escolher no cadastro da chamada (CPF só mascarado). */
export interface PessoaCadastradaDaBusca {
  id: number;
  nome: string;
  tipo: 'visitante' | 'prestador';
  /** Foto da ficha como está no banco (quem responde ao console assina). */
  foto: string | null;
  cpf_mascarado: string | null;
  bloqueado: boolean;
  /** Unidade da visita mais recente dela no condomínio (sugestão; o porteiro pode trocar). */
  ultima_unidade: { id: number; rotulo: string } | null;
}

/** Itens da lista de cadastrados no cadastro da chamada (pedido do dono: até 6). */
export const BUSCA_PESSOAS_MAX = 6;
/** Candidatas lidas do banco por consulta (o filtro fino por palavra é em memória). */
const BUSCA_PESSOAS_CANDIDATAS = 40;
/** Letras mínimas (sem acento e sinais) para buscar. */
const BUSCA_PESSOAS_MIN = 2;

/**
 * O nome casa com o que o porteiro digitou? Cada palavra digitada começa uma palavra do nome, sem acento e sem caixa
 * ("eri vil" → "Érika Vilela"). 2 = o nome começa com o termo inteiro (vem primeiro na lista); 1 = casa; 0 = não.
 */
export function casaNomeComBusca(nome: string, termo: string): 0 | 1 | 2 {
  const busca = textoSimples(termo);
  const alvo = textoSimples(nome);
  if (!busca || !alvo) return 0;
  const palavras = alvo.split(' ');
  const ok = busca.split(' ').every((t) => palavras.some((p) => p.startsWith(t)));
  if (!ok) return 0;
  return alvo.startsWith(busca) ? 2 : 1;
}

/** Marca da visita cadastrada pelo morador que atendeu a chamada do interfone no app (Visitas.categorias). */
export const CATEGORIA_MORADOR_INTERFONE = 'Interfone (morador)';
/** Quem declara o consentimento biométrico do cadastro pelo morador: o visitante, de viva voz, ao morador. */
export const declaranteMorador = (nomeMorador: string) => `Morador ${nomeMorador} (o visitante, de viva voz)`;

/**
 * Cadastro do visitante pelo morador que atendeu a chamada do facial no app (30/11): nome conferido
 * por ele e CPF ouvido pela IA (só a API o conhece). Sempre visita; a foto é a aprovada da chamada.
 */
export interface EntradaCadastroMorador {
  idChamada: number;
  idCondominio: number;
  idApartamento: number;
  nome: string;
  cpf: string | null;
  consentimentoRosto: boolean;
  /** Users.id e nome do morador que atendeu. */
  morador: { uid: number; nome: string };
  /** Campos que vieram da sugestão da IA (escuta). */
  assistido: { nome: boolean; cpf: boolean };
  /** "Só hoje" (padrão), "Esta semana", "Sempre que vier". */
  validade?: ValidadeCadastro;
  /** Motivo da visita (limpo, sem CPF): só para a auditoria. */
  motivo?: string | null;
  /** Reaproveitar a visita que vale agora, como o app mostrou (sem validade nova, sem estender). */
  usarVisitaVigente?: boolean;
  /**
   * Produção 01/12 (chamada 185): o morador confirmou que o visitante é a Pessoa do CPF ouvido mesmo
   * com o nome diferente. Sem ele, o CPF de outra Pessoa é recusado (`cpf_de_outra_pessoa`).
   */
  confirmouMesmaPessoa?: boolean;
}

/**
 * Produção 01/12 (chamada 185): o CPF informado na chamada é de uma Pessoa do condomínio cujo nome não
 * bate (nomesBatem) com o digitado, e ninguém confirmou que é a mesma pessoa. `dicaNome` é o nome do
 * cadastro mascarado (`dicaDoNome`) — nunca o CPF.
 */
export type RecusaCpfDeOutraPessoa = { ok: false; motivo: 'cpf_de_outra_pessoa'; dicaNome: string };

/** Partículas que não viram inicial na dica do nome. */
const PARTICULAS_DICA = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/**
 * Dica do nome do cadastro para quem digitou outro nome com o CPF dele: o primeiro nome só com a
 * inicial e o resto em asteriscos, os demais só as iniciais ("Vinicius Vilela Rufini" → "V******* V. R.").
 */
export function dicaDoNome(nome: string | null | undefined): string {
  const palavras = String(nome ?? '').trim().split(/\s+/).filter((p) => p && !PARTICULAS_DICA.has(p.toLowerCase()));
  if (!palavras.length) return '';
  const [primeiro, ...resto] = palavras.map((p) => Array.from(p));
  const inicial = (letras: string[]) => letras[0].toLocaleUpperCase('pt-BR');
  return [inicial(primeiro) + '*'.repeat(Math.max(primeiro.length - 1, 1)), ...resto.map((l) => `${inicial(l)}.`)].join(' ');
}

/** Quem cadastra durante a chamada: muda autor, categoria, morador da visita, declarante e textos. */
interface PerfilCadastroChamada {
  autorTipo: 'funcionario_portaria' | 'user';
  autor: { uid: number; nome: string };
  /** Visitas.user: null pelo porteiro; o morador que atendeu. */
  user: number | null;
  categoria: string;
  declarante: string;
  /** `detalhes.origem` da auditoria. */
  origem: 'portaria_interfone' | 'morador_interfone';
  /** "pela portaria (interfone)" / "pelo morador (interfone)". */
  pelo: string;
  /**
   * Revisão I1 (30/11, só o morador): a Pessoa reaproveitada SEM foto, com o nome completo batendo e
   * o consentimento, ganha o recorte aprovado da chamada como foto (e o rosto vai ao facial). A que já
   * tem rosto só é trocada com o CompareFaces da mesma pessoa e sem visita em outra unidade (auditoria M1).
   */
  fotoNaReaproveitadaSemFoto?: boolean;
}

export type ResultadoCadastroPortaria =
  | {
      ok: true;
      idVisita: number;
      idPessoa: number;
      nomePessoa: string;
      tipoPessoa: 'visitante' | 'prestador';
      pin: string | null;
      /** Fim da janela da visita (a nova ou a vigente reaproveitada); null se a vigente não tem fim. */
      validadeAte: Date | null;
    }
  | { ok: false; motivo: 'pessoa_bloqueada' }
  | RecusaCpfDeOutraPessoa;

/**
 * O resultado para o morador (refinamentos 30/11): se a visita já existia (`reaproveitada`) e o rosto
 * — `enviado` neste cadastro (consentimento + foto), `cadastrado` (a Pessoa já tinha rosto no
 * facial) ou null. O app só oferece o "Enviar PIN" a quem fica sem rosto.
 */
export type ResultadoCadastroMorador =
  | (Extract<ResultadoCadastroPortaria, { ok: true }> & { reaproveitada: boolean; rosto: 'enviado' | 'cadastrado' | null })
  | { ok: false; motivo: 'pessoa_bloqueada' }
  | RecusaCpfDeOutraPessoa;

/** O interno do cadastro na chamada: o resultado mais o que só o morador recebe. */
type ResultadoCadastroInterno =
  | (Extract<ResultadoCadastroPortaria, { ok: true }> & { reaproveitada: boolean; rostoEnviado: boolean; rostoDaPessoa: boolean })
  | { ok: false; motivo: 'pessoa_bloqueada' }
  | RecusaCpfDeOutraPessoa;

/**
 * Auditoria M1 (01/12): por que a foto nova não entrou no lugar do rosto de uma Pessoa já cadastrada —
 * ela tem visita aberta em outra unidade, o CompareFaces disse outro rosto, ou não deu para comparar.
 */
export type MotivoTrocaRostoRecusada = 'visita_em_outra_unidade' | 'rosto_diferente' | 'sem_comparacao';

const TEXTO_TROCA_RECUSADA: Record<MotivoTrocaRostoRecusada, string> = {
  visita_em_outra_unidade: 'a pessoa tem visita aberta em outra unidade',
  rosto_diferente: 'o rosto da chamada não é o do cadastro',
  sem_comparacao: 'não foi possível comparar o rosto da chamada com o do cadastro',
};

/** Foto da chamada a copiar para a ficha (14/12: só o recorte aprovado, com o consentimento). */
type FotoDaFicha = { foto: string; pasta: 'visitantes' };

/** Pessoas bloqueadas do condomínio carregadas para comparar em memória (lista pequena). */
const BLOQUEADOS_MAX = 1000;

/** Semelhança do visitante do pedido com uma pessoa bloqueada (leva 2, B2). */
export interface BloqueioPedido {
  semelhanca: 'exato' | 'parecido';
  por: 'nome' | 'documento';
}

/** O que o morador vê quando o Autorizar esbarra numa pessoa (possivelmente) bloqueada. */
export const AVISO_BLOQUEIO = 'Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico.';

/** Tipo da imagem pelos primeiros bytes (só os que o upload aceita); null para o resto. */
function tipoDaImagem(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** Janela da visita cadastrada ao autorizar: de agora (segundo cheio) até 23:59:59 de hoje em Brasília. */
export function janelaAteOFimDoDia(agoraMs: number): { inicio: Date; fim: Date } {
  const fim = new Date(Math.floor(intervaloHojeBrasilia(new Date(agoraMs)).fim.getTime() / 1000) * 1000);
  const agora = Math.floor(agoraMs / 1000) * 1000;
  return { inicio: new Date(Math.min(agora, fim.getTime() - JANELA_MIN_MS)), fim };
}

/** Validade escolhida pelo morador ao cadastrar o visitante na chamada (melhorias 30/11). */
export type ValidadeCadastro = 'hoje' | 'semana' | 'sempre';
export const VALIDADES_CADASTRO: readonly ValidadeCadastro[] = ['hoje', 'semana', 'sempre'];
/** Todos os dias da semana: sem restrição de dia E a liberação sobrevive à saída (mantemLiberadoNaSaida). */
export const TODOS_OS_DIAS = 'dom,seg,ter,qua,qui,sex,sab';
const DIA_MS = 86_400_000;
const DIAS_DA_VALIDADE: Record<ValidadeCadastro, number> = { hoje: 0, semana: 6, sempre: 365 };

/**
 * Janela da visita pela validade (ruling do controlador, 30/11): `hoje` = agora → 23:59:59 de hoje,
 * só o dia de hoje (como sempre foi); `semana` = até 23:59:59 do 7º dia contando hoje; `sempre` = até
 * 23:59:59 de daqui a 365 dias. Semana e sempre valem todos os dias (`TODOS_OS_DIAS`): "sem
 * dias_semana" no sentido de nenhum dia barrado — com a coluna vazia a visita perderia a liberação na
 * primeira saída e o PIN não serviria na volta. `rotulo` vai para a auditoria.
 */
export function janelaDaValidade(
  agoraMs: number,
  validade: ValidadeCadastro = 'hoje',
): { inicio: Date; fim: Date; diasSemana: string; rotulo: string } {
  if (validade === 'hoje') {
    return { ...janelaAteOFimDoDia(agoraMs), diasSemana: diaSemanaBrt(agoraMs), rotulo: 'até 23:59' };
  }
  const fim = janelaAteOFimDoDia(agoraMs + DIAS_DA_VALIDADE[validade] * DIA_MS).fim;
  const inicio = new Date(Math.floor(agoraMs / 1000) * 1000);
  const ddmm = fim.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  return { inicio, fim, diasSemana: TODOS_OS_DIAS, rotulo: validade === 'sempre' ? 'por 1 ano' : `até ${ddmm}` };
}

/**
 * Cadastro do visitante que a portaria virtual atendeu (decisão do dono de 28/11): quando o morador
 * autoriza um pedido com `cadastrar = 1` (visita ou serviço), a pessoa fica cadastrada na unidade até
 * 23:59 de Brasília. Usa o VisitasService.criarVisita (identidade pelo PessoasService) e o rosto pelo
 * FacialService.syncPessoa de sempre — o sync facial não é reescrito aqui.
 *
 * Identidade (revisão da Task 6): o documento foi DITO à IA, não conferido.
 * - A Pessoa do condomínio com esse documento (CPF com dígito válido ou outro documento) só é usada
 *   se o primeiro nome falado também bater (sem acento, grafia de fala); senão o cadastro é feito
 *   numa Pessoa nova. O sobrenome não é exigido: a IA o ouve errado ("ruffini" × "Rufini").
 * - Bancada 29/11 (tarde): primeiro nome mal ouvido ("nisio" × "Vinicius") com um CPF válido que
 *   acha exatamente uma Pessoa do condomínio e os sobrenomes batendo (sobrenomesBatem) também é
 *   ela — fica no log e na auditoria. O rosto segue a regra da Pessoa existente (nome completo).
 * - Pessoa nova (decisão do dono 11/12, substitui a regra I1 de "nasce sem documento"): grava o CPF
 *   dito quando ele tem 11 dígitos com dígito verificador válido E nenhuma Pessoa do condomínio já o tem,
 *   com o selo `doc_origem = 'ia'` ("CPF informado à IA", não conferido). Outro documento (não CPF) não
 *   é gravado — fica só no pedido. Se o dono verdadeiro do CPF for cadastrado depois com outro nome,
 *   PessoasService.obterOuCriar tira o documento desta Pessoa (auditado). Pessoa existente nunca ganha
 *   nem perde documento por aqui.
 * - Pessoa existente nunca tem nome nem foto reescritos a partir da portaria virtual.
 * - Visita aberta e vigente agora dessa Pessoa na unidade (o pedreiro da semana): é ela — nada novo
 *   é criado e nenhuma outra visita é revogada (nunca há `desativarOutrosCodigos` aqui).
 *
 * Rosto (LGPD, revisão final I4): só com `consentimento_rosto = 1` — o próprio visitante autorizou,
 * por voz, e disse ter 18 anos ou mais — E com a foto aprovada pela conferência do rosto
 * (tirar_foto, foto-rosto.ts; bancada 29/11). Aí a declaração vai para Consentimentos_Terceiros (a mesma
 * que o FacialService.syncPessoa exige de todo visitante) e o rosto sai pelo sync. Sem ela: nenhum
 * rosto, nenhum sync — só o PIN.
 *
 * Foto da FICHA (LGPD, decisão do dono 14/12 — "opção A", revoga a "foto de REGISTRO" de 30/11): sem
 * o consentimento do rosto, a Pessoa (nova ou reaproveitada) fica SEM foto; a foto da chamada fica só
 * na chamada/evento (apagada em 90 dias). Com o consentimento e o recorte aprovado, a ficha ganha a
 * foto como antes. Os snapshots antigos em visitantes/registro/ seguem a retenção de sempre
 * (ver foto-registro.util). O enrolamento continua só pelo syncPessoa, que confere a declaração gravada.
 *
 * Visita nova: janela agora → 23:59:59, liberada, `user` = morador que autorizou, PIN, categoria
 * "Portaria virtual", foto da câmera do facial (copiada para `visitantes/`: a do interfone é apagada
 * em 90 dias). A pessoa já entrou pelo pedido: `data_entrada` = quando o portão abriu (sem abrir,
 * fica nula). `dias_semana` = o dia de hoje. Visita de um dia: na saída perde a liberação e o PIN
 * (decisão do dono 11/12 — `mantemLiberadoNaSaida`/`ehJanelaRecorrente`: janela de até 24 h). `auth_status` fica nulo: `'autorizado'`
 * com a resposta do morador é a autorização remota de 10 min (common/janela-visita.ts).
 * Sem o push "X foi agendado" aos outros moradores (eles já receberam o pedido); auditoria própria.
 *
 * Só com a migração Pessoas/Visitas ligada. Idempotente (pedido `autorizado`, `cadastrar = 1`, sem
 * `id_visita`; trava em memória; `id_visita` gravado condicional). Nunca lança: o id da Visita ou null.
 */
@Injectable()
export class InterfoneCadastroService {
  private readonly logger = new Logger(InterfoneCadastroService.name);
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Pedidos sendo cadastrados agora (memória desta réplica). */
  private readonly emAndamento = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly visitas: VisitasService,
    @Optional() private readonly facial?: FacialService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly consentimentos?: ConsentimentosTerceirosService,
    @Optional() private readonly alertas?: InterfoneIaAlertaService,
  ) {}

  /**
   * Auditoria M1: quem compara o rosto novo com o do cadastro antes de trocar (Rekognition
   * CompareFaces). null = sem comparação: a troca é recusada. Público para os testes.
   */
  comparador: ComparadorRostos | null = new ComparadorRekognition();

  async cadastrarDoPedido(idPedido: number): Promise<number | null> {
    if (!Number.isInteger(idPedido) || idPedido <= 0 || this.emAndamento.has(idPedido)) return null;
    this.emAndamento.add(idPedido);
    try {
      return await this.cadastrar(idPedido);
    } catch (e: any) {
      // Sem o nome do visitante no log.
      this.logger.warn(`Interfone: cadastro da visita do pedido ${idPedido} falhou: ${e?.message ?? e}`);
      return null;
    } finally {
      this.emAndamento.delete(idPedido);
    }
  }

  /**
   * O porteiro que atendeu a chamada cadastra o visitante (console; nome/CPF digitados ou sugeridos
   * pela escuta e conferidos por ele). Mesmas regras da portaria virtual — bloqueio antes de tudo,
   * identidade por `pessoaPeloDocumento`, nome da Pessoa reaproveitada nunca reescrito, visita aberta
   * e vigente reaproveitada — com estas diferenças: a foto aprovada desta chamada, com o consentimento
   * e o nome completo batendo, SUBSTITUI a da Pessoa reaproveitada (pedido do dono, 30/11: o porteiro
   * viu a pessoa) e, sem foto nova, o rosto vai com a foto que ela já tem; a Visita nasce sem morador
   * (`user = null`) e com a categoria "Portaria (interfone)"; a Pessoa nova grava o CPF (válido) quando nenhuma Pessoa do condomínio já o tem; quem declara o
   * consentimento é o porteiro, pelo visitante. Lança 503 `bloqueio_indisponivel` quando não consegue
   * conferir o bloqueio (nada é criado). O CPF nunca vai a log nem à auditoria.
   */
  async cadastrarPelaPortaria(e: EntradaCadastroPortaria): Promise<ResultadoCadastroPortaria> {
    const r = await this.cadastrarNaChamada({ ...e, usarVisitaVigente: false }, {
      autorTipo: 'funcionario_portaria',
      autor: e.porteiro,
      user: null,
      categoria: CATEGORIA_PORTARIA_INTERFONE,
      declarante: declarantePortaria(e.porteiro.nome),
      origem: 'portaria_interfone',
      pelo: 'pela portaria (interfone)',
    });
    if (!r.ok) return r;
    const { reaproveitada: _r, rostoEnviado: _e, rostoDaPessoa: _p, ...resultado } = r;
    return resultado;
  }

  /**
   * O morador que atendeu no app o facial da sua unidade cadastra o visitante que a IA ouviu (30/11).
   * As mesmas regras do cadastro pelo porteiro (bloqueio antes de tudo, identidade por documento +
   * nome, visita vigente reaproveitada), com estas diferenças: a Visita nasce com `user` = o morador e
   * a categoria "Interfone (morador)"; quem declara o consentimento é o morador, pelo visitante; a
   * Pessoa nova e a reaproveitada com o nome completo batendo ganham a foto aprovada da chamada (a que
   * já tem rosto, decisão do dono 30/11, só se o CompareFaces disser que é a mesma pessoa e, em
   * qualquer caso, nunca com visita aberta em outra unidade — auditoria M1). Autor da auditoria: o
   * morador. O CPF nunca vai a log nem à auditoria.
   */
  async cadastrarPeloMorador(e: EntradaCadastroMorador): Promise<ResultadoCadastroMorador> {
    const r = await this.cadastrarNaChamada(
      { ...e, tipo: 'visita', porteiro: e.morador, fotoNova: false, confirmouMesmaPessoa: e.confirmouMesmaPessoa === true },
      {
        autorTipo: 'user',
        autor: e.morador,
        user: e.morador.uid,
        categoria: CATEGORIA_MORADOR_INTERFONE,
        declarante: declaranteMorador(e.morador.nome),
        origem: 'morador_interfone',
        pelo: 'pelo morador (interfone)',
        fotoNaReaproveitadaSemFoto: true,
      },
    );
    if (!r.ok) return r;
    const { rostoEnviado, rostoDaPessoa, ...resultado } = r;
    let rosto: 'enviado' | 'cadastrado' | null = rostoEnviado ? 'enviado' : null;
    if (!rosto && rostoDaPessoa) {
      // "Rosto já cadastrado" (a mesma conta do estado do app, rostoCadastrado). Na dúvida, null.
      const p = await this.prisma.pessoas
        .findFirst({
          where: { id: r.idPessoa, id_condominio: e.idCondominio },
          select: { id: true, foto_pessoa: true, bloqueado: true, face_sync_status: true, face_id: true, tipo_pessoa: true, doc_identificacao: true },
        })
        .catch(() => null);
      if (p && (await this.rostoCadastrado(e.idCondominio, p).catch(() => false))) rosto = 'cadastrado';
    }
    return { ...resultado, rosto };
  }

  /**
   * Pedido do dono (02/12): a Pessoa que o porteiro escolheu na lista do nome. De outro condomínio (ou inexistente):
   * 403. Nome que não bate com o dela (o console derruba a escolha quando o porteiro edita o nome) ou CPF diferente
   * do dela: 400 — nada é criado nem reaproveitado.
   */
  private async pessoaEscolhida(e: EntradaCadastroPortaria, nome: string) {
    const p = await this.prisma.pessoas.findFirst({ where: { id: e.idPessoa, id_condominio: e.idCondominio } });
    if (!p) throw new ForbiddenException({ statusCode: 403, motivo: 'pessoa_de_outro_condominio', message: 'O cadastro escolhido não é deste condomínio.' });
    if (!p.nome || !nomesBatem(p.nome, nome)) {
      throw new BadRequestException({ statusCode: 400, motivo: 'nome_da_pessoa_escolhida', message: 'O nome não é o do cadastro escolhido.' });
    }
    const doc = String(p.doc_identificacao ?? '').replace(/\D/g, '');
    if (e.cpf && e.cpf !== doc) {
      throw new BadRequestException({ statusCode: 400, motivo: 'cpf_da_pessoa_escolhida', message: 'O CPF não é o do cadastro escolhido.' });
    }
    this.logger.log(`Interfone: chamada ${e.idChamada} — o porteiro escolheu a Pessoa ${p.id} na lista de cadastrados.`);
    return p;
  }

  /**
   * Produção 01/12 (chamada 185): as Pessoas do condomínio com o documento informado na chamada. Uma
   * com o nome batendo (nomesBatem) é ela; nenhuma batendo → sem a confirmação ("é a mesma pessoa"),
   * a recusa `cpf_de_outra_pessoa` (auditada, sem CPF); com ela, a Pessoa do documento. Sem documento
   * ou sem Pessoa com ele: null (segue a regra de sempre).
   */
  private async conferirCpfDeOutraPessoa(
    e: EntradaCadastroPortaria,
    perfil: PerfilCadastroChamada,
    nome: string,
  ): Promise<{ recusa: RecusaCpfDeOutraPessoa } | { pessoa: any } | null> {
    const documento = documentoQueIdentifica(e.cpf);
    if (!documento) return null;
    const comDocumento = await this.prisma.pessoas.findMany({ where: { id_condominio: e.idCondominio, doc_identificacao: documento }, orderBy: { id: 'asc' }, take: 2 });
    if (!comDocumento.length) return null;
    // N4 (análise de 10/12): agnome estrito — "José Carlos Pereira" com o CPF do "…Júnior" cai na confirmação.
    // N7 (10/12): com o documento batendo, a grafia variante também é ela (Kaique soletrado × Caique).
    const batendo = comDocumento.find((p) => !!p.nome && nomesBatemComDocumento(p.nome, nome, AGNOME_ESTRITO));
    if (batendo) return { pessoa: batendo };
    const dona = comDocumento[0];
    if (e.confirmouMesmaPessoa === true) {
      this.logger.log(`Interfone: chamada ${e.idChamada} — ${perfil.pelo} confirmou que o visitante é a Pessoa ${dona.id} do documento (nome digitado diferente).`);
      return { pessoa: dona };
    }
    this.logger.warn(`Interfone: chamada ${e.idChamada} sem cadastro ${perfil.pelo} — o documento é da Pessoa ${dona.id}, com outro nome (sem confirmação).`);
    await this.auditoria?.registrar({
      id_condominio: e.idCondominio,
      usuario_nome: perfil.autor.nome,
      autor_id: perfil.autor.uid,
      autor_tipo: perfil.autorTipo,
      acao: 'INTERFONE_CADASTRO_RECUSADO',
      modulo: 'visitantes',
      entidade_id: e.idChamada,
      descricao: `Cadastro ${perfil.pelo} recusado: o CPF informado para "${nome}" é de outra pessoa do condomínio (nome não confere).`,
      detalhes: { origem: perfil.origem, id_chamada: e.idChamada, motivo: 'cpf_de_outra_pessoa', id_pessoa: dona.id },
    });
    return { recusa: { ok: false, motivo: 'cpf_de_outra_pessoa', dicaNome: dicaDoNome(dona.nome) } };
  }

  /** O comum do cadastro durante a chamada (porteiro ou morador que atendeu). */
  private async cadastrarNaChamada(e: EntradaCadastroPortaria, perfil: PerfilCadastroChamada): Promise<ResultadoCadastroInterno> {
    if (!pessoasMigrationEnabled(this.prisma)) throw new ServiceUnavailableException('cadastro_indisponivel');
    const nome = nomeProprio(e.nome);
    if (!nome) throw new BadRequestException('nome_obrigatorio');
    const rotulo = `chamada ${e.idChamada}`;
    const servico = e.tipo === 'servico';
    const agora = this.agora();
    // Pedido do dono (02/12): a Pessoa escolhida na lista do console — do condomínio, com o nome (e o CPF, se veio) dela.
    const escolhida = e.idPessoa ? await this.pessoaEscolhida(e, nome) : null;

    // 1. Bloqueio ANTES da identidade (falha fechada: sem conferir, nada é criado).
    let bloqueio: BloqueioPedido | null;
    try {
      bloqueio =
        escolhida?.bloqueado === 1
          ? { semelhanca: 'exato', por: 'nome' }
          : await this.semelhancaComBloqueado(e.idCondominio, nome, e.cpf ?? escolhida?.doc_identificacao ?? null);
    } catch (err: any) {
      this.logger.warn(`Interfone: bloqueio da ${rotulo} não conferido — cadastro ${perfil.pelo} recusado: ${err?.message ?? err}`);
      throw new ServiceUnavailableException('bloqueio_indisponivel');
    }
    if (bloqueio) {
      this.logger.warn(`Interfone: ${rotulo} sem cadastro ${perfil.pelo} — ${bloqueio.semelhanca} a uma pessoa bloqueada (${bloqueio.por}).`);
      const apto = await this.prisma.apartamentos.findFirst({ where: { id: e.idApartamento, id_condominio: e.idCondominio }, select: { apto: true, bloco: true } });
      await this.auditoria?.registrar({
        id_condominio: e.idCondominio,
        usuario_nome: perfil.autor.nome,
        autor_id: perfil.autor.uid,
        autor_tipo: perfil.autorTipo,
        acao: 'INTERFONE_CADASTRO_RECUSADO',
        modulo: 'visitantes',
        entidade_id: e.idChamada,
        descricao: `Cadastro ${perfil.pelo} recusado: "${nome}" ${bloqueio.semelhanca === 'exato' ? 'está' : 'pode estar'} bloqueado no condomínio (${apto ? rotuloAptoBloco(apto.apto, apto.bloco) : 'unidade'}).`,
        detalhes: { origem: perfil.origem, id_chamada: e.idChamada, motivo: 'pessoa_bloqueada' },
      });
      return { ok: false, motivo: 'pessoa_bloqueada' };
    }

    // 2. Identidade (a mesma regra do pedido) — ou a Pessoa que o porteiro escolheu na lista.
    let pessoa: any = escolhida;
    let homonima: Awaited<ReturnType<InterfoneCadastroService['homonimaDaUnidade']>> = null;
    let porDocumento = false; // N7: a Pessoa veio pelo documento desta chamada
    if (!escolhida) {
      ({ pessoa } = await this.pessoaPeloDocumento(e.idCondominio, e.cpf, nome, rotulo));
      porDocumento = !!pessoa;
      // Produção 01/12 (chamada 185): o porteiro digitou um nome NOVO com o CPF de outra Pessoa (com
      // visita vigente) e o cadastro reaproveitou a visita dela em silêncio — o portão abriu com "<ela>
      // entrou". Na chamada, quem cadastra confere o nome: CPF de uma Pessoa do condomínio cujo nome não
      // bate (nomesBatem, a regra do "nome_bate" da consulta) só segue com a confirmação explícita de que
      // é a mesma pessoa; sem ela, nada é criado nem reaproveitado (e o CPF nunca vai para uma Pessoa nova).
      const recusaCpf = await this.conferirCpfDeOutraPessoa(e, perfil, nome);
      if (recusaCpf && 'recusa' in recusaCpf) return recusaCpf.recusa;
      if (recusaCpf) {
        pessoa = recusaCpf.pessoa;
        porDocumento = true;
      }
      // Produção 02/12 (Erika, pessoas 2000022 e 2000032): a Pessoa nova nasceria SEM documento (sem
      // CPF válido) — antes, a sem documento desta unidade com o mesmo nome é ela (homonimaDaUnidade).
      const docDaChamada = documentoQueIdentifica(e.cpf);
      const cpfDaPessoaNova = !!docDaChamada && /^\d{11}$/.test(docDaChamada) && cpfValido(docDaChamada);
      homonima = !pessoa && !cpfDaPessoaNova ? await this.homonimaDaUnidade(e.idCondominio, e.idApartamento, nome, rotulo) : null;
      if (homonima?.pessoa) pessoa = homonima.pessoa;
    }
    const porHomonimo = !!homonima?.pessoa;

    // 3. Foto: rosto só com o consentimento E a foto da chamada aprovada pela conferência do rosto.
    // LGPD 14/12 ("opção A"): a FICHA também — sem o consentimento, nenhuma foto vai para a Pessoa
    // (a da chamada fica só na chamada, 90 dias). Revoga a foto de registro de 30/11.
    const chamada = await this.prisma.interfone_Chamadas.findFirst({ where: { id: e.idChamada, id_condominio: e.idCondominio }, select: { foto: true } });
    const fotoAprovada = ehFotoDeRosto(chamada?.foto, this.storage) ? (chamada?.foto ?? null) : null;
    const consentiu = e.consentimentoRosto === true;
    const comRosto = consentiu && !!fotoAprovada;
    const fotoDaFicha = this.fotoDaFicha(comRosto, fotoAprovada);
    // Pessoa reaproveitada: foto e rosto só com o nome completo batendo (nomesBatem) — a achada só
    // pelo CPF + sobrenomes, com outro primeiro nome, fica sem foto nova e sem rosto.
    // N4 (análise de 10/12): agnome estrito — o pai não ganha a foto/rosto do Júnior (nem o contrário).
    // N7 (10/12): achada pelo documento, a grafia variante (Kaique × Caique) também conta.
    // Regressões 11/12 (ponto 7): no fluxo do MORADOR o documento é o que a IA ouviu — a Pessoa cujo
    // documento também só foi dito à IA não ganha foto nem rosto por ele (o porteiro confere ao vivo).
    const docSoDaIa = perfil.origem === 'morador_interfone' && porDocumento && pessoa?.doc_origem === 'ia';
    const nomeCompletoBate = !!pessoa && !docSoDaIa && (porDocumento ? nomesBatemComDocumento : nomesBatem)(pessoa.nome, nome, AGNOME_ESTRITO);
    // Pedido do dono (30/11): o porteiro viu a pessoa ao vivo, tirou a foto (aprovada) e ela autorizou
    // o rosto — a foto nova ENTRA NO LUGAR da antiga (diferente da portaria virtual, que nunca reescreve
    // a foto de uma Pessoa existente). Só a foto tirada neste formulário (`fotoNova`, revisão I2: nunca
    // uma foto anterior da chamada, ex. a da IA) e, para trocar uma foto que já existe, só com o
    // "é a mesma pessoa" do porteiro (revisão I1). A chave antiga vai na auditoria e o arquivo antigo
    // sai do bucket se nada mais o referencia (C10, 12/12: antes ficava lá para sempre).
    const confirmou = e.confirmouMesmaPessoa === true;
    let fotoSubstituida = false;
    let fotoAntiga: string | null = null;
    // Revisão I1 (só o morador): a reaproveitada SEM foto ganha o recorte aprovado desta chamada.
    // O snapshot guardado só como registro conta como "sem foto" (o recorte aprovado entra no lugar).
    const fotoDeRostoAntes = temFotoDeRosto(pessoa);
    // Decisão do dono (30/11): no fluxo do MORADOR (que autorizou ao deslizar) a foto nova também
    // SUBSTITUI a do cadastro quando a Pessoa foi achada pelo documento desta chamada com o nome
    // completo batendo (as demais condições são as de `comRosto` e `nomeCompletoBate` abaixo).
    const fotoDoMorador = perfil.fotoNaReaproveitadaSemFoto === true && !!pessoa;
    // Auditoria M1 (01/12): o morador não confere o cadastro antigo — antes de escrever o rosto numa
    // Pessoa existente, nenhuma visita aberta dela em outra unidade e, se ela já tem rosto, o
    // CompareFaces dizendo que é a mesma pessoa. Recusado: a foto antiga fica e nada vai ao facial.
    let rostoRecusado = false;
    // A achada só pelo nome (sem documento) nunca tem o rosto TROCADO: só a sem foto de rosto ganha.
    const trocaVedada = porHomonimo && fotoDeRostoAntes;
    if (!trocaVedada && comRosto && fotoDoMorador && nomeCompletoBate && pessoa && fotoAprovada) {
      const conferencia = await this.conferirTrocaDeRosto(pessoa, fotoAprovada, e.idApartamento, agora, fotoDeRostoAntes);
      if (!conferencia.ok) {
        rostoRecusado = true;
        await this.recusarTrocaDeRosto({
          idCondominio: e.idCondominio,
          idChamada: e.idChamada,
          pessoa,
          autor: { nome: perfil.autor.nome, uid: perfil.autor.uid, tipo: perfil.autorTipo },
          origem: perfil.origem,
          fotoRecusada: fotoAprovada,
          ...conferencia,
        });
      }
    }
    if (!trocaVedada && !rostoRecusado && comRosto && (e.fotoNova === true || fotoDoMorador) && nomeCompletoBate && pessoa && (!fotoDeRostoAntes || confirmou || fotoDoMorador)) {
      const foto = await this.subirFoto(fotoAprovada);
      if (foto) {
        // Escrita condicional: só troca se a foto continua a que lemos (sem correr com outra gravação).
        const w = await this.prisma.pessoas.updateMany({ where: { id: pessoa.id, foto_pessoa: pessoa.foto_pessoa ?? null }, data: { foto_pessoa: foto } });
        if (w.count === 1) {
          fotoAntiga = pessoa.foto_pessoa ?? null;
          fotoSubstituida = !!fotoAntiga;
          pessoa = { ...pessoa, foto_pessoa: foto };
          this.apagarFotoSubstituida(fotoAntiga);
        }
      }
    }
    // A reaproveitada SEM foto e com o nome completo batendo ganha o recorte aprovado como foto da
    // ficha (nunca troca uma foto que já existe) — 14/12: só com o consentimento; ainda sem rosto por
    // isso (o rosto, só pela foto tirada neste formulário, acima).
    let fotoPreenchida = false;
    if (pessoa && !pessoa.foto_pessoa && nomeCompletoBate && fotoDaFicha && !rostoRecusado) {
      const preenchida = await this.preencherFotoDaFicha(pessoa.id, fotoDaFicha);
      if (preenchida) {
        pessoa = { ...pessoa, foto_pessoa: preenchida };
        fotoPreenchida = true;
      }
    }
    // A foto que serve de rosto: a que ela já tinha (não o snapshot antigo de registro) ou o recorte
    // desta chamada gravado pelo formulário — nunca a só preenchida agora na ficha.
    const fotoDeRosto = temFotoDeRosto(pessoa) && !fotoPreenchida && !rostoRecusado;
    const detalhesFoto = { foto_substituida: fotoSubstituida, confirmou_mesma_pessoa: confirmou, ...(fotoAntiga ? { foto_antiga: fotoAntiga } : {}) };
    // Rosto da reaproveitada: com o consentimento, a foto desta chamada ou a que ela já tem.
    const rostoNaReaproveitada = consentiu && nomeCompletoBate && fotoDeRosto;
    const declarante = perfil.declarante;
    const ctxConsentimento = { id: e.idChamada, id_condominio: e.idCondominio };

    // 4. Visita aberta e vigente agora da Pessoa na unidade: é ela (nada novo). Com "Esta semana" ou
    // "Sempre que vier", só a vigente que já vale até lá; senão nasce uma visita nova com a validade
    // pedida (a vigente fica como está: ela pode ser de outra pessoa da unidade).
    const janela = janelaDaValidade(agora, e.validade);
    const motivo = typeof e.motivo === 'string' && e.motivo.trim() ? e.motivo.trim() : null;
    const detalhesMorador = { ...(e.validade ? { validade: e.validade } : {}), ...(motivo ? { motivo } : {}) };
    // Refinamentos 30/11: "Visita válida até ..." no app — a que vale agora, como está (sem validade).
    const soReaproveitar = e.usarVisitaVigente === true;
    const cobreAValidade = (v: { data_hora_termino: Date | null }) =>
      soReaproveitar || !e.validade || e.validade === 'hoje' || !v.data_hora_termino || new Date(v.data_hora_termino).getTime() >= janela.fim.getTime();
    const rostoDaPessoa = !!pessoa && nomeCompletoBate && fotoDeRosto;
    if (pessoa) {
      const achada = await this.visitaQueVale(pessoa.id, e.idApartamento, agora, cobreAValidade);
      const vigente = achada?.aberta ? achada.visita : null;
      if (vigente) {
        let rostoEnviado = false;
        if (rostoNaReaproveitada && pessoa.foto_pessoa) rostoEnviado = await this.consentirESincronizar(ctxConsentimento, pessoa, declarante, rotulo, { idChamada: e.idChamada });
        this.logger.log(`Interfone: ${rotulo} — cadastro ${perfil.pelo} reaproveitou a visita aberta ${vigente.id}.`);
        if (fotoSubstituida || fotoPreenchida) {
          await this.auditoria?.registrar({
            id_condominio: e.idCondominio,
            usuario_nome: perfil.autor.nome,
            autor_id: perfil.autor.uid,
            autor_tipo: perfil.autorTipo,
            acao: 'UPDATE',
            modulo: 'visitantes',
            entidade_id: pessoa.id,
            descricao: fotoSubstituida
              ? `Foto de "${pessoa.nome}" substituída ${perfil.pelo} por ${perfil.autor.nome}`
              : `Foto de "${pessoa.nome}" guardada no cadastro ${perfil.pelo} por ${perfil.autor.nome}`,
            detalhes: { origem: perfil.origem, id_chamada: e.idChamada, id_visita: vigente.id, ...detalhesFoto, ...(fotoPreenchida ? { foto_preenchida: true } : {}) },
          });
        }
        return {
          ok: true,
          idVisita: vigente.id,
          idPessoa: pessoa.id,
          nomePessoa: pessoa.nome,
          tipoPessoa: vigente.is_prestador === 1 ? 'prestador' : 'visitante',
          pin: vigente.codigo_acesso ?? null,
          validadeAte: vigente.data_hora_termino ? new Date(vigente.data_hora_termino) : null,
          reaproveitada: true,
          rostoEnviado,
          rostoDaPessoa,
        };
      }

      // Rodada de correções 30/11: a visita da Pessoa na unidade que já saiu mas guardou o PIN
      // (liberada, término futuro: "Esta semana"/"Sempre que vier") e vale agora é ela — mesma
      // visita, mesmo PIN; o término só cresce (nunca encurta) até a validade pedida. A abertura
      // marca a entrada e limpa a saída (cadastrarEAbrir*), como o leitor do portão.
      // (Com `usarVisitaVigente`, o término fica como está: o app mostrou "válida até" ele.)
      const comPin = achada && !achada.aberta ? achada.visita : null;
      if (comPin) {
        const terminoAntigo = new Date(comPin.data_hora_termino as Date);
        const estende = !soReaproveitar && janela.fim.getTime() > terminoAntigo.getTime();
        if (estende) {
          await this.prisma.visitas.update({
            where: { id: comPin.id },
            data: { data_hora_termino: janela.fim, ...(e.validade && e.validade !== 'hoje' ? { dias_semana: janela.diasSemana } : {}) },
          });
        }
        let rostoEnviado = false;
        if (rostoNaReaproveitada && pessoa.foto_pessoa) rostoEnviado = await this.consentirESincronizar(ctxConsentimento, pessoa, declarante, rotulo, { idChamada: e.idChamada });
        else if (estende && nomeCompletoBate && fotoDeRosto) await this.syncRosto(pessoa.id);
        this.logger.log(`Interfone: ${rotulo} — cadastro ${perfil.pelo} reaproveitou a visita ${comPin.id} (PIN mantido)${estende ? ', término estendido' : ''}.`);
        await this.auditoria?.registrar({
          id_condominio: e.idCondominio,
          usuario_nome: perfil.autor.nome,
          autor_id: perfil.autor.uid,
          autor_tipo: perfil.autorTipo,
          acao: 'UPDATE',
          modulo: 'visitantes',
          entidade_id: comPin.id,
          descricao: `Visita de "${pessoa.nome}" reaproveitada ${perfil.pelo} por ${perfil.autor.nome}${estende ? ` (${janela.rotulo})` : ''}`,
          detalhes: {
            origem: perfil.origem,
            id_chamada: e.idChamada,
            id_pessoa: pessoa.id,
            reaproveitada: true,
            estendida: estende,
            ...detalhesFoto,
            ...(fotoPreenchida ? { foto_preenchida: true } : {}),
            ...detalhesMorador,
          },
        });
        return {
          ok: true,
          idVisita: comPin.id,
          idPessoa: pessoa.id,
          nomePessoa: pessoa.nome,
          tipoPessoa: comPin.is_prestador === 1 ? 'prestador' : 'visitante',
          pin: comPin.codigo_acesso ?? null,
          validadeAte: estende ? janela.fim : terminoAntigo,
          reaproveitada: true,
          rostoEnviado,
          rostoDaPessoa,
        };
      }
    }

    // 5/6. Visita nova; Pessoa nova com o CPF só se nenhuma Pessoa do condomínio já o tem.
    const rostoNaVisita = pessoa ? rostoNaReaproveitada : comRosto;
    const pessoaJaExistia = !!pessoa;
    if (!pessoa) {
      const cpf = await this.cpfParaPessoaNova(e.idCondominio, e.cpf);
      // LGPD 14/12: a Pessoa nova só nasce com foto com o consentimento + o recorte aprovado (comRosto).
      // O porteiro conferiu o CPF com o visitante (sem selo); o morador do app usou o que a IA ouviu ('ia').
      const origem = cpf && perfil.origem === 'morador_interfone' ? 'ia' : null;
      pessoa = await this.pessoaNova(e.idCondominio, nome, servico, fotoDaFicha, cpf, origem);
    }
    const { inicio, fim } = janela;
    const visita: any = await this.visitas.criarVisita(
      {
        id_condominio: e.idCondominio,
        id_apartamento: e.idApartamento,
        user: perfil.user,
        pessoa: { id_pessoa: pessoa.id, nome: pessoa.nome },
        is_visitante: servico ? 0 : 1,
        is_prestador: servico ? 1 : 0,
        data_hora_inicio: inicio,
        data_hora_termino: fim,
        codigo_acesso: await gerarPinUnicoVisita(this.prisma, { idCondominio: e.idCondominio }),
        liberado: 1,
        dias_semana: janela.diasSemana,
        categorias: perfil.categoria,
      } as any,
      undefined,
      { agoraMs: agora },
    );
    const pessoaVisita = visita.pessoa ?? pessoa;

    // 7. Consentimento (declarado pelo porteiro ou pelo morador) antes do sync.
    let rostoEnviado = false;
    if (rostoNaVisita && pessoaVisita?.foto_pessoa) rostoEnviado = await this.consentirESincronizar(ctxConsentimento, pessoaVisita, declarante, rotulo, { idChamada: e.idChamada });
    // Rodada de correções (I1): a Pessoa reaproveitada que já tem rosto ("Rosto já cadastrado" no app,
    // sem a caixa) ganhou uma visita nova — o sync de sempre leva a validade nova ao facial agora, com
    // a declaração que ela já tem (o syncPessoa confere; sem ela, nada vai). Nenhuma foto é trocada.
    // Como todo rosto da reaproveitada, só com o nome completo batendo (nunca a achada só pelo CPF +
    // sobrenomes, com outro primeiro nome).
    else if (pessoaJaExistia && nomeCompletoBate && fotoDeRosto && pessoaVisita?.foto_pessoa) await this.syncRosto(pessoaVisita.id);

    // 8. Auditoria (nunca o CPF).
    const unidade = visita.apartamento ? rotuloAptoBloco(visita.apartamento.apto, visita.apartamento.bloco) : 'a unidade';
    const camposSugeridos = [...(e.assistido?.nome ? ['nome'] : []), ...(e.assistido?.cpf ? ['cpf'] : [])];
    await this.auditoria?.registrar({
      id_condominio: e.idCondominio,
      usuario_nome: perfil.autor.nome,
      autor_id: perfil.autor.uid,
      autor_tipo: perfil.autorTipo,
      acao: 'CREATE',
      modulo: 'visitantes',
      entidade_id: visita.id,
      descricao: `${servico ? 'Prestador' : 'Visitante'} "${pessoaVisita.nome ?? nome}" cadastrado ${perfil.pelo} para ${unidade} ${janela.rotulo} por ${perfil.autor.nome}`,
      detalhes: {
        origem: perfil.origem,
        id_chamada: e.idChamada,
        id_pessoa: visita.id_pessoa,
        consentimento_rosto: rostoNaVisita,
        ...detalhesFoto,
        ...(fotoPreenchida ? { foto_preenchida: true } : {}),
        assistido_pela_ia: camposSugeridos.length > 0,
        campos_sugeridos: camposSugeridos,
        ...detalhesMorador,
        ...this.detalhesHomonima(homonima),
        ...(escolhida ? { pessoa_escolhida: true } : {}),
      },
    });
    return {
      ok: true,
      idVisita: visita.id,
      idPessoa: pessoaVisita.id,
      nomePessoa: pessoaVisita.nome ?? nome,
      tipoPessoa: servico ? 'prestador' : 'visitante',
      pin: visita.codigo_acesso ?? null,
      validadeAte: visita.data_hora_termino ? new Date(visita.data_hora_termino) : fim,
      reaproveitada: false,
      rostoEnviado,
      rostoDaPessoa: pessoaJaExistia && nomeCompletoBate && fotoDeRosto && !!pessoaVisita?.foto_pessoa,
    };
  }

  /**
   * Revisão 14/12 (spec 2026-12-14-ia-convite-pin, crítico 2): o convidado disse o PIN certo do convite — ninguém
   * autorizou além do próprio convite. Só a Visita DO CONVITE que bateu (`idVisita`; nunca uma Visita nova, nem a de
   * outra Pessoa): marca a entrada e vincula ao pedido. A foto da chamada vai para a Pessoa do convite só com o
   * consentimento, a foto aprovada, o nome completo dito batendo (estrito; nunca a tolerância), a Pessoa sem foto de
   * rosto, documento que não veio só da IA e sem visita aberta em outra unidade — e então o rosto vai ao facial.
   * Sem `idVisita` (convite do cadastro antigo): nada. Nunca lança.
   */
  async completarPeloConvite(idPedido: number, idVisita: number | null): Promise<number | null> {
    if (!idVisita) return null;
    try {
      const p = await this.prisma.interfone_Pedidos.findUnique({
        where: { id: idPedido },
        include: { chamada: { select: { foto: true, porta_aberta_em: true } } },
      });
      if (!p || p.estado !== 'autorizado') return null;
      const visita: any = await this.prisma.visitas.findFirst({
        where: { id: idVisita, id_condominio: p.id_condominio, id_apartamento: p.id_apartamento },
        select: { id: true, id_pessoa: true },
      });
      if (!visita?.id_pessoa) return null;
      let pessoa: any = await this.prisma.pessoas.findFirst({ where: { id: visita.id_pessoa, id_condominio: p.id_condominio } });
      if (!pessoa) return null;
      const agora = this.agora();
      const nome = nomeProprio(nomeDito(p));
      const fotoAprovada = ehFotoDeRosto(p.foto, this.storage) ? (p.foto ?? null) : null;
      const comRosto = p.consentimento_rosto === 1 && !!fotoAprovada;
      const nomeCompletoBate = pessoa.doc_origem !== 'ia' && nomesBatem(pessoa.nome, nome, AGNOME_ESTRITO);
      if (comRosto && nomeCompletoBate && !temFotoDeRosto(pessoa) && !(await this.temVisitaAberta(pessoa.id, agora, p.id_apartamento))) {
        const foto = await this.subirFoto(fotoAprovada);
        if (foto) {
          const w = await this.prisma.pessoas.updateMany({ where: { id: pessoa.id, foto_pessoa: pessoa.foto_pessoa ?? null }, data: { foto_pessoa: foto } });
          if (w.count === 1) {
            pessoa = { ...pessoa, foto_pessoa: foto };
            await this.consentirESincronizar(p, pessoa, undefined, undefined, vinculoDoPedido(p));
          }
        }
      }
      const aberta = p.chamada?.porta_aberta_em;
      if (aberta && p.respondido_em && aberta.getTime() >= p.respondido_em.getTime()) {
        await this.prisma.visitas.updateMany({
          where: { id: visita.id, data_saida: null, OR: [{ data_entrada: null }, { data_entrada: { lt: aberta } }] },
          data: { data_entrada: aberta },
        });
      }
      const id = await this.vincular(p.id, visita.id);
      await this.completarEvento(p, pessoa, visita.id);
      return id;
    } catch (e: any) {
      this.logger.warn(`Interfone: cadastro pelo PIN do convite (pedido ${idPedido}) falhou: ${e?.message ?? e}`);
      return null;
    }
  }

  private async cadastrar(idPedido: number): Promise<number | null> {
    const p = await this.prisma.interfone_Pedidos.findUnique({
      where: { id: idPedido },
      include: { chamada: { select: { foto: true, porta_aberta_em: true } } },
    });
    if (!p) return null;
    if (p.id_visita) return p.id_visita;
    if (p.estado !== 'autorizado' || p.cadastrar !== 1 || !p.respondido_por_id) return null;
    if (!pessoasMigrationEnabled(this.prisma)) {
      this.logger.warn(`Interfone: pedido ${p.id} autorizado sem cadastro — migração Pessoas/Visitas desligada.`);
      return null;
    }
    const agora = this.agora();
    // Pedidos gravados antes do nome próprio no pedido (bancada 29/11 tarde) vêm em minúsculas.
    // Revisão 10/12: a identidade (vínculo, rosto, bloqueio) usa o nome OUVIDO — nome_falado pode ser
    // a grafia do cadastro achado pelo CPF, que é só o que o morador vê.
    const nome = nomeProprio(nomeDito(p));
    // Rosto ao facial (bancada 29/11): o consentimento E uma foto aprovada pela conferência do rosto
    // (tirar_foto); o snapshot do começo da chamada nunca vale. Auditoria M2 (01/12): só a foto DO
    // PEDIDO — a que o morador recebeu no push e aprovou; uma foto da chamada tirada depois (outra
    // pessoa na câmera) nunca entra. Sem foto aprovada: cadastro sem foto e sem sync, como sem
    // consentimento. Só a chave do NOSSO bucket na pasta interfone/rosto (outro host não vale).
    const fotoAprovada = ehFotoDeRosto(p.foto, this.storage) ? (p.foto ?? null) : null;
    const comRosto = p.consentimento_rosto === 1 && !!fotoAprovada;
    // LGPD 14/12 ("opção A", revoga a foto de registro de 30/11): sem o consentimento, a FICHA fica sem
    // foto — a do pedido fica só no pedido/chamada (90 dias).
    const fotoDaFicha = this.fotoDaFicha(comRosto, fotoAprovada);
    // Bloqueio ANTES da identidade: pelo documento dito (mesmo com outro nome) ou pelo nome.
    if (await this.recusar(p)) return null;

    const identidade = await this.pessoaDoPedido(p, nome);
    let pessoa = identidade.pessoa;
    const porSobrenomes = identidade.porSobrenomes;
    // Produção 02/12 (Erika, pessoas 2000022 e 2000032): a Pessoa nova da portaria virtual nasce SEMPRE
    // sem documento, então nunca mais era achada — cada visita criava outra. Antes de criar: a sem
    // documento desta unidade com o mesmo nome (homonimaDaUnidade). O rosto dela nunca é trocado.
    // Análise de 10/12: aqui o nome foi OUVIDO pela IA ("Érica" × Pessoa "Erika", "Nícius Vilela"):
    // a busca tolerante do nome falado entra só neste caminho; o digitado (cadastro na chamada, app)
    // continua exato.
    const homonima = pessoa ? null : await this.homonimaDaUnidade(p.id_condominio, p.id_apartamento, nome, `pedido ${p.id}`, 'fala');
    if (homonima?.pessoa) pessoa = homonima.pessoa;
    const porHomonimo = !!homonima?.pessoa;
    // Revisão de 10/12: a Pessoa achada SÓ pela tolerância (nome parecido, não igual) recebe a Visita e
    // o PIN, mas nunca foto nem rosto nesta chamada — nem pelo nomesBatem: "Marcos Silva Sobrinho"
    // ligado ao tio "Marcos Silva" bate pelo N1 e levaria o rosto de um para o outro.
    const porTolerancia = !!homonima?.pessoa && !!homonima.vinculo;
    // Revisão I1: só o primeiro nome batendo vincula a Visita, mas o rosto dela nunca é tocado (nem
    // foto nova, nem sync): quem disse o CPF de outra pessoa não grava o próprio rosto na Pessoa dela.
    // Foto/rosto da Pessoa reaproveitada só com o nome completo batendo (nomesBatem).
    // N4 (análise de 10/12): agnome estrito, como no cadastro na chamada.
    // N7 (10/12): achada pelo documento do pedido, a grafia variante também conta.
    // Regressões 11/12 (ponto 7): a Pessoa cujo documento só foi DITO à IA (`doc_origem = 'ia'`) não é
    // conferida por outro pedido da IA — reaproveita (visita, PIN) sem trocar a foto nem levar o rosto
    // dela ao facial: quem ligou agora pode não ser quem a criou. O selo só sai com gente conferindo.
    const docSoDaIa = pessoa?.doc_origem === 'ia';
    const nomeCompletoBate =
      !!pessoa && !porTolerancia && !docSoDaIa && (identidade.pessoa ? nomesBatemComDocumento : nomesBatem)(pessoa.nome, nome, AGNOME_ESTRITO);
    // Pessoa reaproveitada sem foto ganha a da câmera (a que tem foto nunca é trocada; o snapshot
    // guardado só como registro conta como sem foto) — só se ela não tiver visita aberta em OUTRA
    // unidade: senão o rosto de quem está no portão passaria a valer nas visitas dela lá.
    // Nesse caso cadastra sem foto nova e sem rosto novo. Só com o consentimento e o recorte aprovado
    // (a foto do rosto); sem eles, nenhuma foto (LGPD 14/12 — antes entrava como REGISTRO).
    // 14/12: a régua da foto é a de cadastro-incompleto.ts (a mesma que o esperados_hoje usa para a IA
    // dizer "está sem foto"); a visita aberta só é lida quando o resto já passou (como antes).
    const podeGanharFoto =
      !!pessoa &&
      nomeCompletoBate &&
      !temFotoDeRosto(pessoa) &&
      comRosto &&
      // Bancada 14/12 (chamada 259): a visita aberta DESTA unidade (a de hoje, reaproveitada agora com a
      // autorização do morador) não bloqueia mais a foto; só a de OUTRA unidade (a mesma régua da troca de
      // rosto, auditoria M1) — lá o rosto de quem está no portão passaria a valer sem aquele morador ver.
      faltaFoto({ pessoa, nomeCompletoBate, visitaAberta: await this.temVisitaAberta(pessoa.id, agora, p.id_apartamento) });
    // Decisão do dono (30/11): o morador autorizou e a Pessoa foi achada pelo DOCUMENTO deste pedido com
    // o nome completo batendo (nunca só por sobrenomes): a foto nova (consentimento + recorte aprovado)
    // SUBSTITUI a do cadastro — o rosto é reenviado abaixo. A chave antiga vai na auditoria e o
    // arquivo sai do bucket se nada mais o referencia (C10, 12/12). Auditoria M1 (01/12): o documento foi só DITO — a troca exige que a Pessoa
    // não tenha visita aberta em outra unidade e que o CompareFaces diga que é a mesma pessoa; senão
    // a foto antiga fica, nada vai ao facial (a visita desta unidade sai, só com o PIN), a recusa é
    // auditada e o síndico é alertado.
    let rostoRecusado = false;
    if (pessoa && nomeCompletoBate && !porSobrenomes && !porHomonimo && comRosto && temFotoDeRosto(pessoa) && fotoAprovada) {
      const conferencia = await this.conferirTrocaDeRosto(pessoa, fotoAprovada, p.id_apartamento, agora, true);
      if (!conferencia.ok) {
        rostoRecusado = true;
        await this.recusarTrocaDeRosto({
          idCondominio: p.id_condominio,
          idChamada: p.id_chamada,
          idPedido: p.id,
          pessoa,
          autor: { nome: (p.respondido_por_nome ?? '').trim() || 'Morador', uid: p.respondido_por_id, tipo: 'user' },
          origem: 'portaria_virtual',
          fotoRecusada: fotoAprovada,
          ...conferencia,
        });
      }
    }
    if (!rostoRecusado && pessoa && nomeCompletoBate && !porSobrenomes && !porHomonimo && comRosto && temFotoDeRosto(pessoa)) {
      const foto = await this.subirFoto(fotoAprovada);
      if (foto) {
        const antiga = pessoa.foto_pessoa ?? null;
        const w = await this.prisma.pessoas.updateMany({ where: { id: pessoa.id, foto_pessoa: antiga }, data: { foto_pessoa: foto } });
        if (w.count === 1) {
          pessoa = { ...pessoa, foto_pessoa: foto };
          const morador = (p.respondido_por_nome ?? '').trim() || 'Morador';
          await this.auditoria?.registrar({
            id_condominio: p.id_condominio,
            usuario_nome: morador,
            autor_id: p.respondido_por_id,
            autor_tipo: 'user',
            acao: 'UPDATE',
            modulo: 'visitantes',
            entidade_id: pessoa.id,
            descricao: `Foto de "${pessoa.nome}" substituída pela portaria virtual, autorizada pelo morador ${morador}`,
            detalhes: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada, foto_substituida: true, ...(antiga ? { foto_antiga: antiga } : {}) },
          });
          this.apagarFotoSubstituida(antiga);
        }
      }
    }
    if (podeGanharFoto && pessoa) {
      const foto = await this.subirFoto(fotoAprovada);
      if (foto) {
        const w = await this.prisma.pessoas.updateMany({ where: { id: pessoa.id, foto_pessoa: pessoa.foto_pessoa ?? null }, data: { foto_pessoa: foto } });
        if (w.count === 1) pessoa = { ...pessoa, foto_pessoa: foto };
      }
    }
    // IA completa o cadastro (14/12, desenho item 3): a reaproveitada SEM documento, com o nome completo
    // batendo (nunca a da tolerância nem a dos sobrenomes), ganha o CPF dito com a régua da Pessoa nova.
    // Antes do rosto: o consentimento registrado já leva o documento dela.
    if (pessoa && podeGanharCpf({ pessoa, nomeCompletoBate, porSobrenomes })) pessoa = await this.completarCpf(p, pessoa);
    // O rosto da reaproveitada: consentimento + recorte aprovado + nome completo + uma foto que serve
    // de rosto (nunca o snapshot de registro de antes de 14/12).
    const fotoDeRosto = temFotoDeRosto(pessoa) && !rostoRecusado;
    const rostoNaReaproveitada = comRosto && nomeCompletoBate && fotoDeRosto;

    if (pessoa) {
      const abertas = await this.prisma.visitas.findMany({
        where: { id_pessoa: pessoa.id, id_apartamento: p.id_apartamento, data_saida: null },
        orderBy: { id: 'desc' },
        take: ABERTAS_MAX,
      });
      const ctx = contextoVisita(agora);
      const vigente = abertas.find((v) => vigenteParaEntrada(v, ctx));
      // Rodada 1 (bancada 29/11, chamada 52): o convite de hoje da mesma Pessoa e unidade que ainda
      // não começou também é reaproveitado (mesma Visita, mesmo PIN), sem uma segunda Visita: é o que
      // estaria vigente no próprio início, que tem de cair hoje (Brasília).
      const { fim: fimHoje } = intervaloHojeBrasilia(new Date(agora));
      const doDia = vigente
        ? null
        : abertas.find((v) => {
            const inicio = v.data_hora_inicio ? new Date(v.data_hora_inicio).getTime() : null;
            return inicio !== null && inicio > agora && inicio <= fimHoje.getTime() && !v.data_entrada && vigenteParaEntrada(v, contextoVisita(inicio));
          });
      const reaproveitada = vigente ?? doDia;
      if (reaproveitada) {
        let ressincronizar = false;
        if (doDia) {
          // O início vai para a autorização do morador: com ele no futuro, o facial (ValidFrom =
          // início) e o leitor barrariam a saída de quem entrou agora. Término e PIN ficam.
          const inicioNovo = new Date(Math.floor(Math.min(agora, p.respondido_em?.getTime() ?? agora) / 1000) * 1000);
          const w = await this.prisma.visitas.updateMany({ where: { id: doDia.id, data_hora_inicio: { gt: inicioNovo } }, data: { data_hora_inicio: inicioNovo } });
          ressincronizar = w.count === 1;
          this.logger.log(`Interfone: pedido ${p.id} reaproveitou o convite ${doDia.id} antes do horário (início antecipado).`);
        }
        if (rostoNaReaproveitada && pessoa.foto_pessoa) await this.consentirESincronizar(p, pessoa, undefined, undefined, vinculoDoPedido(p));
        // Rosto que já estava no aparelho com o início antigo: o sync de sempre (confere o consentimento).
        // Ligada só pela tolerância: o rosto dela não é reenviado (quem está no portão pode ser outro).
        else if (ressincronizar && fotoDeRosto && !porTolerancia) await this.syncRosto(pessoa.id);
        // Bancada 29/11 (chamada 43, convite): a visita reaproveitada também fica como "entrou".
        // Regressões 11/12 (ponto 2): também quando já tinha uma entrada antiga sem saída (reentrada
        // autorizada agora) — a entrada passa a ser esta abertura; nenhuma saída é inventada. Só
        // avança no tempo (a mesma abertura gravada duas vezes não volta atrás).
        const aberta = p.chamada?.porta_aberta_em;
        if (aberta && p.respondido_em && aberta.getTime() >= p.respondido_em.getTime()) {
          await this.prisma.visitas.updateMany({
            where: { id: reaproveitada.id, data_saida: null, OR: [{ data_entrada: null }, { data_entrada: { lt: aberta } }] },
            data: { data_entrada: aberta },
          });
        }
        const id = await this.vincular(p.id, reaproveitada.id);
        await this.completarEvento(p, pessoa, reaproveitada.id);
        return id;
      }
    }

    const { inicio, fim } = janelaAteOFimDoDia(agora);
    const servico = p.tipo === 'servico';
    // Pessoa nova: o rosto é o de quem está no portão (com consentimento e foto aprovada).
    const rostoNaVisita = pessoa ? rostoNaReaproveitada : comRosto;
    if (!pessoa) {
      // LGPD 14/12: foto na ficha só com comRosto (antes, a da chamada entrava sempre como registro).
      // CPF dito à IA (válido e de ninguém do condomínio) com o selo 'ia' (decisão do dono 11/12).
      const cpf = await this.cpfParaPessoaNova(p.id_condominio, p.documento);
      pessoa = await this.pessoaNova(p.id_condominio, nome, servico, fotoDaFicha, cpf, cpf ? 'ia' : null);
    }
    const visita: any = await this.visitas.criarVisita(
      {
        id_condominio: p.id_condominio,
        id_apartamento: p.id_apartamento,
        user: p.respondido_por_id,
        // A Pessoa vai pelo id: o obterOuCriar a devolve como está, sem reescrever nada.
        pessoa: { id_pessoa: pessoa.id, nome: pessoa.nome },
        is_visitante: servico ? 0 : 1,
        is_prestador: servico ? 1 : 0,
        data_hora_inicio: inicio,
        data_hora_termino: fim,
        codigo_acesso: await gerarPinUnicoVisita(this.prisma, { idCondominio: p.id_condominio }),
        liberado: 1,
        dias_semana: diaSemanaBrt(agora),
        categorias: CATEGORIA_PORTARIA_VIRTUAL,
      } as any,
      undefined,
      { agoraMs: agora },
    );

    // A pessoa entrou pelo pedido: a entrada é quando o portão abriu depois da autorização.
    const aberta = p.chamada?.porta_aberta_em;
    if (aberta && p.respondido_em && aberta.getTime() >= p.respondido_em.getTime()) {
      await this.prisma.visitas.update({ where: { id: visita.id }, data: { data_entrada: aberta } });
    }
    if (rostoNaVisita && visita.pessoa?.foto_pessoa) await this.consentirESincronizar(p, visita.pessoa, undefined, undefined, vinculoDoPedido(p));
    const morador = (p.respondido_por_nome ?? '').trim() || 'Morador';
    const unidade = visita.apartamento ? rotuloAptoBloco(visita.apartamento.apto, visita.apartamento.bloco) : 'a unidade';
    await this.auditoria?.registrar({
      id_condominio: p.id_condominio,
      usuario_nome: morador,
      autor_id: p.respondido_por_id,
      autor_tipo: 'user',
      acao: 'CREATE',
      modulo: 'visitantes',
      entidade_id: visita.id,
      descricao: `${servico ? 'Prestador' : 'Visitante'} "${visita.pessoa?.nome ?? nome}" cadastrado pela portaria virtual para ${unidade} até 23:59, autorizado pelo morador ${morador}`,
      detalhes: {
        origem: 'portaria_virtual',
        id_pedido: p.id,
        id_chamada: p.id_chamada,
        id_pessoa: visita.id_pessoa,
        consentimento_rosto: rostoNaVisita,
        // Vínculo pelo CPF + sobrenomes com o primeiro nome dito diferente (o CPF não entra aqui).
        ...(porSobrenomes ? { vinculo: 'documento_e_sobrenomes', primeiro_nome_divergente: true, nome_dito: nome } : {}),
        ...this.detalhesHomonima(homonima),
      },
    });
    const id = await this.vincular(p.id, visita.id);
    await this.completarEvento(p, visita.pessoa ?? pessoa, visita.id);
    return id;
  }

  /**
   * O evento da abertura pelo pedido (Acessos_Facial com a marca do pedido) foi gravado antes de a
   * Pessoa existir/ser achada: completa o id da Pessoa, o tipo e o nome do cadastro (bancada 29/11).
   * Entrega fica sem id_pessoa. Nunca lança.
   */
  private async completarEvento(
    p: { id: number; id_condominio: number; nome_falado: string; tipo: string },
    pessoa: { id: number; nome?: string | null; tipo_pessoa?: string | null } | null | undefined,
    idVisita?: number | null,
  ): Promise<void> {
    if (!pessoa?.id || p.tipo === 'entrega') return;
    try {
      const eventos = await this.prisma.acessos_Facial.findMany({
        where: {
          id_condominio: p.id_condominio,
          OR: [{ id_pedido: p.id }, { face_id: marcaPedidoInterfone(p.id) }],
          id_pessoa: null,
        },
        select: { id: true, nome_pessoa: true },
      });
      const falado = p.nome_falado.trim();
      const nome = (pessoa.nome ?? '').trim();
      const tipo = pessoa.tipo_pessoa === 'prestador' || pessoa.tipo_pessoa === 'visitante' ? pessoa.tipo_pessoa : undefined;
      for (const e of eventos) {
        // Troca só o nome dito pelo do cadastro (mantém notas como " (DTMF)").
        const nomeEvento = nome && falado && e.nome_pessoa.startsWith(falado) ? `${nome}${e.nome_pessoa.slice(falado.length)}`.slice(0, 255) : e.nome_pessoa;
        await this.prisma.acessos_Facial.updateMany({
          where: { id: e.id, id_pessoa: null },
          data: { id_pessoa: pessoa.id, id_pessoa_ref: pessoa.id, id_visita: idVisita ?? undefined, nome_pessoa: nomeEvento, ...(tipo ? { tipo_pessoa: tipo } : {}) },
        });
      }
    } catch (e: any) {
      this.logger.warn(`Interfone: evento da abertura do pedido ${p.id} sem a Pessoa: ${e?.message ?? e}`);
    }
  }

  /**
   * Antes de responder ao morador: o visitante do pedido (com cadastro) está bloqueado no condomínio
   * — pelo documento dito, mesmo com outro nome, ou pelo nome? Então nunca é cadastrado: registra na
   * auditoria e devolve o motivo para a resposta do morador. Nunca lança (sem saber, null: o cadastro
   * confere de novo).
   */
  async recusaDoPedido(idPedido: number): Promise<'pessoa_bloqueada' | null> {
    try {
      const p = await this.prisma.interfone_Pedidos.findUnique({ where: { id: idPedido } });
      if (!p || p.cadastrar !== 1) return null;
      return (await this.recusar(p)) ? 'pessoa_bloqueada' : null;
    } catch (e: any) {
      this.logger.warn(`Interfone: bloqueio do pedido ${idPedido} não conferido: ${e?.message ?? e}`);
      return null;
    }
  }

  /** Bloqueado? Registra (log e auditoria) e devolve true. */
  private async recusar(p: {
    id: number;
    id_chamada: number;
    id_condominio: number;
    id_apartamento: number;
    nome_falado: string;
    nome_ouvido?: string | null;
    documento: string | null;
    respondido_por_id: number | null;
    respondido_por_nome: string | null;
  }): Promise<boolean> {
    const nome = nomeProprio(nomeDito(p));
    if (!(await this.semelhancaComBloqueado(p.id_condominio, nome, p.documento))) return false;
    this.logger.warn(`Interfone: pedido ${p.id} autorizado sem cadastro — visitante bloqueado no condomínio.`);
    const apto = await this.prisma.apartamentos.findUnique({ where: { id: p.id_apartamento }, select: { apto: true, bloco: true } });
    await this.auditoria?.registrar({
      id_condominio: p.id_condominio,
      usuario_nome: (p.respondido_por_nome ?? '').trim() || 'Morador',
      autor_id: p.respondido_por_id,
      autor_tipo: 'user',
      acao: 'INTERFONE_CADASTRO_RECUSADO',
      modulo: 'visitantes',
      entidade_id: p.id,
      descricao: `Cadastro pela portaria virtual recusado: "${nome}" está bloqueado no condomínio (${apto ? rotuloAptoBloco(apto.apto, apto.bloco) : 'unidade'}).`,
      detalhes: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada, motivo: 'pessoa_bloqueada' },
    });
    return true;
  }

  /**
   * Produção 02/12 (Erika, pessoas 2000022 e 2000032): a Pessoa sem documento com visita nesta
   * unidade e o mesmo nome normalizado (pessoaHomonimaNaUnidade). Uma → `pessoa`; mais de uma →
   * `varias` (não funde: a Pessoa nova é criada como antes e o aviso vai ao log e à auditoria).
   * Nunca lança (na falha, null: cria como antes). Sem nome nem documento no log. `tolerancia: 'fala'`
   * só no caminho da IA (análise de 10/12); o nome digitado fica exato.
   */
  private async homonimaDaUnidade(
    idCondominio: number,
    idApartamento: number,
    nome: string,
    rotulo: string,
    tolerancia: 'exata' | 'fala' = 'exata',
  ): Promise<{ pessoa: any; vinculo?: string } | { pessoa?: undefined; varias: number[]; vinculo?: string } | null> {
    try {
      const achada = await pessoaHomonimaNaUnidade(this.prisma, idCondominio, idApartamento, nome, { tolerancia });
      if (!achada) return null;
      if ('varias' in achada) {
        // Revisão de 10/12: pela busca tolerante são nomes PARECIDOS, não iguais — o log diz qual.
        const como = achada.vinculo ? `com nome parecido (${achada.vinculo})` : 'com o mesmo nome';
        this.logger.warn(`Interfone: ${rotulo} — ${achada.varias.length} Pessoas sem documento ${como} na unidade (${achada.varias.join(', ')}): Pessoa nova, sem fundir.`);
        return achada.vinculo ? { varias: achada.varias, vinculo: achada.vinculo } : { varias: achada.varias };
      }
      if (achada.vinculo) {
        this.logger.log(`Interfone: ${rotulo} vinculado à Pessoa ${achada.pessoa.id} (sem documento, ${achada.vinculo}, visita na unidade).`);
        return { pessoa: achada.pessoa, vinculo: achada.vinculo };
      }
      this.logger.log(`Interfone: ${rotulo} vinculado à Pessoa ${achada.pessoa.id} (sem documento, mesmo nome, visita na unidade).`);
      return { pessoa: achada.pessoa };
    } catch (err: any) {
      this.logger.warn(`Interfone: ${rotulo} — homônima na unidade não conferida: ${err?.message ?? err}`);
      return null;
    }
  }

  /** O vínculo pelo nome (ou o aviso das homônimas) no `detalhes` da auditoria do cadastro. */
  private detalhesHomonima(h: { pessoa?: any; vinculo?: string; varias?: number[] } | null): Record<string, unknown> {
    // Análise de 10/12: pela busca tolerante, 'nome_tolerante:<regra>' (a regra, nunca o nome).
    if (h?.pessoa) return { vinculo: h.vinculo ?? 'nome_na_unidade' };
    // Revisão de 10/12: várias só PARECIDAS (tolerante) não são homônimas: outro campo, com a regra.
    if (h?.varias?.length && h.vinculo) return { parecidos_na_unidade: h.varias, regra: h.vinculo };
    if (h?.varias?.length) return { homonimos_na_unidade: h.varias };
    return {};
  }

  /**
   * O CPF dito que a Pessoa NOVA pode receber: 11 dígitos com dígito verificador válido e de nenhuma
   * Pessoa do condomínio. Outro documento (RG, passaporte) ou CPF inválido/já de alguém: null.
   */
  private async cpfParaPessoaNova(idCondominio: number, dito: string | null | undefined): Promise<string | null> {
    const doc = documentoQueIdentifica(dito ?? null);
    const cpf = doc && /^\d{11}$/.test(doc) && cpfValido(doc) ? doc : null;
    if (!cpf) return null;
    const jaTem = await this.prisma.pessoas.findFirst({ where: { id_condominio: idCondominio, doc_identificacao: cpf }, select: { id: true } });
    return jaTem ? null : cpf;
  }

  /**
   * IA completa o cadastro (14/12, desenho item 3): grava na Pessoa reaproveitada sem documento o CPF dito
   * no pedido, com a régua da Pessoa nova (cpfParaPessoaNova: 11 dígitos válidos e de ninguém do
   * condomínio) e o selo `doc_origem = 'ia'`. Escrita condicional (só se continua sem documento: sem
   * correr com outra gravação); o CPF já de alguém (corrida com a unique) não lança — fica sem. RG e outros
   * documentos não entram (igual à Pessoa nova). Auditoria sem o CPF. Devolve a Pessoa (com o CPF, se gravou).
   */
  private async completarCpf(
    p: { id: number; id_chamada: number; id_condominio: number; documento: string | null; respondido_por_id: number | null; respondido_por_nome: string | null },
    pessoa: any,
  ): Promise<any> {
    try {
      const cpf = await this.cpfParaPessoaNova(p.id_condominio, p.documento);
      if (!cpf) return pessoa;
      const w = await this.prisma.pessoas.updateMany({
        where: { id: pessoa.id, id_condominio: p.id_condominio, OR: [{ doc_identificacao: null }, { doc_identificacao: '' }] },
        data: { doc_identificacao: cpf, doc_origem: 'ia' },
      });
      if (w.count !== 1) return pessoa;
      const morador = (p.respondido_por_nome ?? '').trim() || 'Morador';
      await this.auditoria?.registrar({
        id_condominio: p.id_condominio,
        usuario_nome: morador,
        autor_id: p.respondido_por_id,
        autor_tipo: 'user',
        acao: 'UPDATE',
        modulo: 'visitantes',
        entidade_id: pessoa.id,
        descricao: `CPF de "${pessoa.nome}" completado pela portaria virtual (dito pelo visitante), autorizado pelo morador ${morador}`,
        detalhes: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada, documento_completado: true, doc_origem: 'ia' },
      });
      // Sem nome nem documento no log.
      this.logger.log(`Interfone: pedido ${p.id} completou o CPF da Pessoa ${pessoa.id} (selo ia).`);
      return { ...pessoa, doc_identificacao: cpf, doc_origem: 'ia' };
    } catch (e: any) {
      // Unique (o CPF ficou de outra Pessoa no meio) ou banco: segue sem o CPF, nunca derruba o cadastro.
      this.logger.warn(`Interfone: pedido ${p.id} — CPF da Pessoa ${pessoa?.id} não completado: ${e?.message ?? e}`);
      return pessoa;
    }
  }

  /**
   * IA completa o cadastro (14/12): o que falta no cadastro do visitante que a IA está atendendo, para o
   * esperados_hoje (desenho itens 1 e 2). A MESMA resolução do `cadastrar` (bloqueio, documento + primeiro
   * nome ou CPF + sobrenomes, homônima sem documento da unidade com a busca do nome falado) e a régua de
   * cadastro-incompleto.ts — a IA só diz que falta o que o servidor vai completar quando o morador
   * autorizar. null: bloqueado (exato ou parecido), não achou, achou mais de uma, achou só pela tolerância
   * do nome, migração desligada ou erro. Nada é gravado; nunca lança.
   */
  async situacaoDoCadastro(
    idCondominio: number,
    idApartamento: number,
    nomeDito: string,
    documentoDito: string | null | undefined,
  ): Promise<SituacaoDoCadastro | null> {
    try {
      if (!pessoasMigrationEnabled(this.prisma)) return null;
      const nome = nomeProprio(String(nomeDito ?? ''));
      if (!nome || !idApartamento) return null;
      const documento = typeof documentoDito === 'string' && documentoDito.trim() ? documentoDito.trim() : null;
      const rotulo = 'consulta do cadastro pela IA';
      if (await this.semelhancaComBloqueado(idCondominio, nome, documento)) return null;
      const identidade = await this.pessoaPeloDocumento(idCondominio, documento, nome, rotulo);
      const homonima = identidade.pessoa ? null : await this.homonimaDaUnidade(idCondominio, idApartamento, nome, rotulo, 'fala');
      // Várias (sem fundir) ou só pela tolerância (nome parecido, não igual): a IA não fala do cadastro.
      if (homonima?.vinculo) return null;
      const pessoa: any = identidade.pessoa ?? homonima?.pessoa ?? null;
      if (!pessoa || Number(pessoa.bloqueado ?? 0) === 1) return null;
      const docSoDaIa = pessoa.doc_origem === 'ia';
      const nomeCompletoBate = !docSoDaIa && (identidade.pessoa ? nomesBatemComDocumento : nomesBatem)(pessoa.nome, nome, AGNOME_ESTRITO);
      // A visita aberta só pesa na foto: só lê quando a foto ainda poderia faltar.
      const visitaAberta = nomeCompletoBate && !temFotoDeRosto(pessoa) ? await this.temVisitaAberta(pessoa.id, this.agora(), idApartamento) : false;
      return { achado: true, falta: faltaNoCadastro({ pessoa, nomeCompletoBate, visitaAberta, documentoDito: !!documento }) };
    } catch (e: any) {
      this.logger.warn(`Interfone: cadastro do visitante não conferido para a IA: ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Pessoa nova da portaria virtual. Decisão do dono (11/12, substitui a regra I1 "sempre sem
   * documento"): o CPF dito à IA entra com `doc_origem = 'ia'` (cpfParaPessoaNova decide se pode). O
   * próximo cadastro desse CPF por gente (PessoasService.obterOuCriar) com o mesmo nome confirma o
   * documento (zera o selo); com outro nome, o dono verdadeiro ganha e esta Pessoa perde o documento —
   * o rosto de quem estava no portão nunca vai para o dono do CPF.
   */
  private async pessoaNova(
    idCondominio: number,
    nome: string,
    servico: boolean,
    fotoChamada: FotoDaFicha | null,
    documento: string | null = null,
    docOrigem: 'ia' | null = null,
  ) {
    const foto = fotoChamada ? await this.subirFoto(fotoChamada.foto, fotoChamada.pasta) : null;
    return this.prisma.pessoas.create({
      data: {
        id_condominio: idCondominio,
        nome,
        // Porteiro: CPF conferido com o visitante (sem selo). Portaria virtual/morador: dito à IA ('ia').
        doc_identificacao: documento,
        doc_origem: documento ? docOrigem : null,
        foto_pessoa: foto,
        tipo_pessoa: servico ? 'prestador' : 'visitante',
      },
    });
  }

  /**
   * O visitante autorizou o rosto por voz (e disse ter 18 anos ou mais): registra a declaração como a
   * de todo terceiro (Consentimentos_Terceiros, pelo documento da Pessoa quando ela tem) e só então
   * manda o rosto pelo sync de sempre — que confere essa declaração. Sem gravar, sem rosto.
   */
  private async consentirESincronizar(
    p: { id: number; id_condominio: number },
    pessoa: { id: number; doc_identificacao?: string | null; tipo_pessoa?: string | null },
    declarante: string = DECLARANTE_PORTARIA_VIRTUAL,
    rotulo = `pedido ${p.id}`,
    vinculo: VinculoDaDeclaracao = {},
  ): Promise<boolean> {
    if (!this.consentimentos) {
      this.logger.warn(`Interfone: ${rotulo} sem o serviço de consentimentos — rosto não enviado ao facial.`);
      return false;
    }
    try {
      await this.consentimentos.registrar({
        idCondominio: p.id_condominio,
        tipoPessoa: pessoa.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
        idPessoa: pessoa.id,
        doc: pessoa.doc_identificacao ?? null,
        biometria: true,
        maiorIdade: true,
        declaradoPorId: null,
        declaradoPorNome: declarante,
        ...vinculo,
      });
    } catch (e: any) {
      this.logger.warn(`Interfone: consentimento (${rotulo}) não gravado — rosto não enviado ao facial: ${e?.message ?? e}`);
      return false;
    }
    await this.syncRosto(pessoa.id);
    return true;
  }

  /**
   * A visita da Pessoa na unidade que vale para entrar agora — a regra do cadastro na chamada para
   * reaproveitar: primeiro a aberta (sem saída) vigente que passa em `cobre`; senão a que já saiu mas
   * guardou o PIN (liberada, término no futuro, vigente agora). Também é o "Visita válida até" do app.
   */
  private async visitaQueVale(
    idPessoa: number,
    idApartamento: number,
    agora: number,
    cobre: (v: { data_hora_termino: Date | null }) => boolean = () => true,
  ): Promise<{ visita: any; aberta: boolean } | null> {
    const ctx = contextoVisita(agora);
    const abertas = await this.prisma.visitas.findMany({
      where: { id_pessoa: idPessoa, id_apartamento: idApartamento, data_saida: null },
      orderBy: { id: 'desc' },
      take: ABERTAS_MAX,
    });
    const vigente = abertas.find((v) => vigenteParaEntrada(v, ctx) && cobre(v));
    if (vigente) return { visita: vigente, aberta: true };
    const jaSaiu = await this.prisma.visitas.findMany({
      where: { id_pessoa: idPessoa, id_apartamento: idApartamento, data_saida: { not: null }, liberado: 1, data_hora_termino: { gt: new Date(agora) } },
      orderBy: { id: 'desc' },
      take: ABERTAS_MAX,
    });
    const comPin = jaSaiu.find((v) => !!v.codigo_acesso && vigenteParaEntrada(v, ctx));
    return comPin ? { visita: comPin, aberta: false } : null;
  }

  /**
   * A Pessoa do condomínio que o documento dito identifica. Documento falado (válido, 5+ caracteres):
   * só identifica quando o primeiro nome também bate com o do cadastro (o sobrenome a IA costuma
   * ouvir errado — bancada 29/11). Sem documento, ninguém: o nome sozinho não identifica.
   */
  private async pessoaDoPedido(p: { id: number; id_condominio: number; documento: string | null }, nome: string) {
    return this.pessoaPeloDocumento(p.id_condominio, p.documento, nome, `pedido ${p.id}`);
  }

  /**
   * A regra de `pessoaDoPedido` para qualquer origem (pedido da IA ou chamada atendida pelo porteiro):
   * documento + primeiro nome, ou CPF válido de uma única Pessoa + sobrenomes. `rotulo` só vai ao log
   * (`pedido 7` / `chamada 9`).
   */
  /**
   * Pedido do dono (02/12): Pessoas do condomínio cujo nome casa com o termo (casaNomeComBusca) para o porteiro
   * escolher no cadastro da chamada — até BUSCA_PESSOAS_MAX, quem começa com o termo primeiro, depois as mais novas.
   * Menos de 2 letras: nada (sem consulta). O banco filtra pela palavra mais longa (a collation do MySQL ignora
   * acento e caixa); o resto é em memória. O CPF só sai mascarado; nada vai a log.
   */
  async buscarPessoasParaCadastro(idCondominio: number, termo: string): Promise<PessoaCadastradaDaBusca[]> {
    if (!pessoasMigrationEnabled(this.prisma)) return [];
    const texto = String(termo ?? '').slice(0, 60);
    if (textoSimples(texto).replace(/ /g, '').length < BUSCA_PESSOAS_MIN) return [];
    const palavras = texto
      .split(/\s+/)
      .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter((w) => textoSimples(w));
    if (!palavras.length) return [];
    const chave = palavras.reduce((a, b) => (textoSimples(b).length > textoSimples(a).length ? b : a));
    const candidatas = await this.prisma.pessoas.findMany({
      where: { id_condominio: idCondominio, nome: { contains: chave } },
      select: { id: true, nome: true, doc_identificacao: true, tipo_pessoa: true, foto_pessoa: true, bloqueado: true },
      orderBy: { id: 'desc' },
      take: BUSCA_PESSOAS_CANDIDATAS,
    });
    const escolhidas = candidatas
      .map((p, i) => ({ p, i, nota: casaNomeComBusca(p.nome ?? '', texto) }))
      .filter((x) => x.nota > 0)
      .sort((a, b) => b.nota - a.nota || a.i - b.i)
      .slice(0, BUSCA_PESSOAS_MAX)
      .map((x) => x.p);
    return Promise.all(
      escolhidas.map(async (p) => {
        const ultima = await this.prisma.visitas.findFirst({
          where: { id_pessoa: p.id, id_condominio: idCondominio },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          select: { id_apartamento: true, apartamento: { select: { apto: true, bloco: true } } },
        });
        const doc = String(p.doc_identificacao ?? '').trim();
        return {
          id: p.id,
          nome: (p.nome ?? '').trim(),
          tipo: p.tipo_pessoa === 'prestador' ? ('prestador' as const) : ('visitante' as const),
          foto: p.foto_pessoa ?? null,
          cpf_mascarado: doc ? mascararDocumento(doc) : null,
          bloqueado: p.bloqueado === 1,
          ultima_unidade:
            ultima?.id_apartamento && ultima.apartamento
              ? { id: ultima.id_apartamento, rotulo: rotuloAptoBloco(ultima.apartamento.apto, ultima.apartamento.bloco) }
              : null,
        };
      }),
    );
  }

  /**
   * Console (pedido do dono, 30/11: "se o visitante já possui uma imagem cadastrada, já tem que
   * puxar pelo CPF"): a Pessoa do condomínio com esse CPF (dígito válido, exatamente uma). Só lê;
   * o CPF nunca vai a log. null quando não acha (ou a migração Pessoas/Visitas está desligada).
   */
  async pessoaPeloCpf(
    idCondominio: number,
    cpfDito: string,
    nomeDigitado: string,
    idApartamento?: number | null,
  ): Promise<{ nome: string; foto: string | null; bloqueado: boolean; nomeBate: boolean; temRosto: boolean; visitaVigente?: { ate: Date | null } | null } | null> {
    if (!pessoasMigrationEnabled(this.prisma)) return null;
    const cpf = String(cpfDito ?? '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(cpf) || !cpfValido(cpf)) return null;
    const achadas = await this.prisma.pessoas.findMany({
      where: { id_condominio: idCondominio, doc_identificacao: cpf },
      select: { id: true, nome: true, foto_pessoa: true, bloqueado: true, face_sync_status: true, face_id: true, tipo_pessoa: true, doc_identificacao: true },
      take: 2,
    });
    if (achadas.length !== 1) return null;
    const p = achadas[0];
    // Revisão I3: com este nome o cadastro usaria o rosto da Pessoa? (a mesma regra: nomesBatem).
    const digitado = nomeProprio(nomeDigitado ?? '');
    const nomeBate = !!digitado && !!p.nome && nomesBatemComDocumento(p.nome, digitado, AGNOME_ESTRITO);
    const temRosto = await this.rostoCadastrado(idCondominio, p);
    const base = { nome: (p.nome ?? '').trim(), foto: p.foto_pessoa ?? null, bloqueado: p.bloqueado === 1, nomeBate, temRosto };
    if (!idApartamento) return base;
    // Refinamentos 30/11: a visita dela nesta unidade que vale agora (a que o cadastro reaproveitaria).
    const achada = await this.visitaQueVale(p.id, idApartamento, this.agora());
    const fim = achada?.visita?.data_hora_termino;
    return { ...base, visitaVigente: achada ? { ate: fim ? new Date(fim) : null } : null };
  }

  /**
   * Melhorias 30/11 (rodada de correções): "Rosto já cadastrado" = foto e rosto sincronizado
   * ('synced') ou ENTRANDO no facial ('pending' de envio). O 'pending' também marca a remoção que não
   * chegou ao aparelho (syncPessoa: sem consentimento, bloqueada ou sem visita ativa, com o face_id
   * mantido) — esse não conta. 'pending' de envio: com o consentimento gravado, não bloqueada e, já
   * com face_id, com uma visita ativa no terminal (o reenvio); sem face_id, é o 1º envio.
   */
  private async rostoCadastrado(
    idCondominio: number,
    p: { id: number; foto_pessoa: string | null; bloqueado: number | null; face_sync_status: string | null; face_id: string | null; tipo_pessoa: string | null; doc_identificacao: string | null },
  ): Promise<boolean> {
    if (!p.foto_pessoa) return false;
    const status = String(p.face_sync_status ?? '');
    if (status === 'synced') return true;
    if (status !== 'pending' || p.bloqueado === 1 || !this.consentimentos) return false;
    const consentiu = await this.consentimentos.autorizouBiometria({
      idCondominio,
      tipoPessoa: p.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
      idPessoa: p.id,
      doc: p.doc_identificacao,
    });
    if (!consentiu) return false;
    if (!p.face_id) return true;
    // As que ainda podem valer no terminal (a mesma conta do syncPessoa): sem fim, fim no futuro ou
    // ainda dentro (sem saída).
    const agora = this.agora();
    const visitas = await this.prisma.visitas.findMany({
      where: { id_pessoa: p.id, OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: new Date(agora) } }, { data_saida: null }] },
      orderBy: { id: 'desc' },
      take: ABERTAS_MAX,
    });
    const ctx = contextoVisita(agora);
    return visitas.some((v) => visitaAtiva(v, ctx));
  }

  private async pessoaPeloDocumento(idCondominio: number, documentoDito: string | null, nome: string, rotulo: string) {
    const documento = documentoQueIdentifica(documentoDito);
    const comDocumento = documento
      ? await this.prisma.pessoas.findMany({ where: { id_condominio: idCondominio, doc_identificacao: documento }, take: 2 })
      : [];
    let pessoa: (typeof comDocumento)[number] | null = comDocumento[0] ?? null;
    // Bancada 29/11 (tarde, pedido 7): o CPF certo e os sobrenomes certos, mas o primeiro nome mal
    // ouvido ("nisio" × "Vinicius") criava uma Pessoa duplicada. Com um CPF válido que acha
    // exatamente uma Pessoa do condomínio e os sobrenomes batendo, é ela.
    let porSobrenomes = false;
    // N7 (10/12): o documento já bate; o primeiro nome confere com a chave de variante também (a
    // soletração grava "Kaique" e a Pessoa é "Caique": sem isso nascia uma Pessoa duplicada).
    if (pessoa && !primeirosNomesBatemComDocumento(pessoa.nome, nome)) {
      porSobrenomes = comDocumento.length === 1 && /^\d{11}$/.test(documento ?? '') && cpfValido(documento ?? '') && sobrenomesBatem(nome, pessoa.nome);
      if (!porSobrenomes) pessoa = null;
    }
    if (porSobrenomes && pessoa) {
      // Sem nome nem documento no log.
      this.logger.log(`Interfone: ${rotulo} vinculado à Pessoa ${pessoa.id} pelo documento e pelos sobrenomes; o primeiro nome dito era outro.`);
    }
    return { pessoa, porSobrenomes };
  }

  /**
   * Rodada 2 (revisão I1): o convidado entrou pelo PIN ou pelo rosto do convite enquanto o pedido
   * esperava a resposta do morador? A Visita da Pessoa do pedido (a mesma identificação do cadastro)
   * na unidade do pedido ganhou `data_entrada` depois da criação do pedido. Aí o Autorizar não abre o
   * portão (ninguém para entrar: carona). Só pedido da portaria virtual. Nunca lança (sem saber,
   * false: o portão abre como antes).
   */
  async jaEntrouPeloConvite(idPedido: number): Promise<boolean> {
    try {
      const p = await this.prisma.interfone_Pedidos.findUnique({ where: { id: idPedido } });
      if (!p || p.origem !== 'ia' || p.tipo === 'entrega') return false;
      const { pessoa } = await this.pessoaDoPedido(p, nomeProprio(nomeDito(p)));
      if (!pessoa) return false;
      const desde = new Date(Math.floor(new Date(p.created_at).getTime() / 1000) * 1000);
      const v = await this.prisma.visitas.findFirst({
        where: { id_pessoa: pessoa.id, id_apartamento: p.id_apartamento, data_entrada: { gte: desde } },
        select: { id: true },
      });
      return !!v;
    } catch (e: any) {
      this.logger.warn(`Interfone: entrada pelo convite do pedido ${idPedido} não conferida: ${e?.message ?? e}`);
      return false;
    }
  }

  /** Rosto no facial pelo sync de sempre. */
  private async syncRosto(idPessoa: number): Promise<void> {
    await this.facial
      ?.syncPessoa(idPessoa)
      .catch((e: any) => this.logger.warn(`Interfone: sync facial da pessoa ${idPessoa} falhou: ${e?.message ?? e}`));
  }

  private async vincular(idPedido: number, idVisita: number): Promise<number> {
    const r = await this.prisma.interfone_Pedidos.updateMany({ where: { id: idPedido, id_visita: null }, data: { id_visita: idVisita } });
    if (r.count !== 1) this.logger.warn(`Interfone: pedido ${idPedido} já tinha visita quando o cadastro ${idVisita} terminou.`);
    return idVisita;
  }

  /**
   * Antes de abrir o portão (leva 2, B1): o visitante de um pedido da portaria virtual — de QUALQUER
   * tipo, com ou sem cadastro — se parece com uma pessoa bloqueada no condomínio? Só confere; quem
   * nega o pedido é o InterfonePedidosService (e grava com registrarBloqueio). Falha fechada
   * (revisão final I1): sem conseguir conferir, lança 503 `bloqueio_indisponivel` ANTES da troca de
   * estado — o portão não abre, o pedido fica pendente e o app mostra "Tente de novo".
   */
  async bloqueioDoPedido(idPedido: number): Promise<BloqueioPedido | null> {
    try {
      const p = await this.prisma.interfone_Pedidos.findUnique({ where: { id: idPedido } });
      if (!p || p.origem !== 'ia') return null;
      return await this.semelhancaComBloqueado(p.id_condominio, nomeDito(p), p.documento);
    } catch (e: any) {
      this.logger.warn(`Interfone: bloqueio do pedido ${idPedido} não conferido — portão não abre, pedido segue pendente: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('bloqueio_indisponivel');
    }
  }

  /**
   * Achado C01 (12/12): o nome (e o documento) que a IA confirmou no chamar_responsavel, sem pedido na
   * chamada, se parece com uma pessoa bloqueada? A mesma régua do pedido. Filtro de boa-fé: quem mente o
   * nome passa (só o rosto fecharia). Lança na falha — quem chama decide (falha fechada).
   */
  async bloqueioDoNome(idCondominio: number, nome: string, documento: string | null): Promise<BloqueioPedido | null> {
    return this.semelhancaComBloqueado(idCondominio, nome, documento);
  }

  /** Auditoria do pedido negado por bloqueio (exato ou parecido, pelo nome ou pelo documento). Nunca lança. */
  async registrarBloqueio(idPedido: number, b: BloqueioPedido): Promise<void> {
    try {
      const p = await this.prisma.interfone_Pedidos.findUnique({ where: { id: idPedido } });
      if (!p) return;
      // Sem o nome do visitante no log.
      this.logger.warn(`Interfone: pedido ${p.id} negado antes de abrir — ${b.semelhanca} a uma pessoa bloqueada (${b.por}).`);
      const apto = await this.prisma.apartamentos.findUnique({ where: { id: p.id_apartamento }, select: { apto: true, bloco: true } });
      await this.auditoria?.registrar({
        id_condominio: p.id_condominio,
        usuario_nome: (p.respondido_por_nome ?? '').trim() || 'Morador',
        autor_id: p.respondido_por_id,
        autor_tipo: 'user',
        acao: 'INTERFONE_PEDIDO_BLOQUEADO',
        modulo: 'visitantes',
        entidade_id: p.id,
        descricao: `Pedido da portaria virtual negado sem abrir o portão: "${nomeDito(p)}" ${b.semelhanca === 'exato' ? 'está' : 'pode estar'} bloqueado no condomínio (${b.semelhanca === 'exato' ? 'mesmo' : 'parecido pelo'} ${b.por}; ${apto ? rotuloAptoBloco(apto.apto, apto.bloco) : 'unidade'}).`,
        detalhes: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: p.id_chamada, motivo: 'pessoa_bloqueada', semelhanca: b.semelhanca, por: b.por },
      });
    } catch (e: any) {
      this.logger.warn(`Interfone: auditoria do bloqueio do pedido ${idPedido} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * Bloqueio tolerante (leva 2, B2): as pessoas bloqueadas do condomínio comparadas em memória.
   * `exato`: documento normalizado igual (CPF fora do padrão e pontuação do legado inclusive) ou o
   * nome inteiro igual (sem acento e maiúsculas). `parecido`: documento a 1 dígito (7+ dígitos) ou
   * nome parecido (nomeParecidoComBloqueado: a tolerância da liberação mais k/c no primeiro nome —
   * revisão final I7). O documento continua mais tolerante que na liberação (1 dígito).
   *
   * Revisão 12/12: o nome dito chega sem o tratamento ("Seu", "Dona", "Dr.", "meu nome é" — semTratamento), mas o
   * cadastro do bloqueado pode ter (inclusive os que a IA gravou antes): os dois lados são comparados também sem
   * ele, senão "Seu João Batista Lima" bloqueado que diz o próprio nome não era nem exato nem parecido e o
   * Autorizar abria o portão. Só amplia: o que já batia com os nomes como vieram continua.
   */
  private async semelhancaComBloqueado(idCondominio: number, nome: string, documento: string | null): Promise<BloqueioPedido | null> {
    const lista = await this.prisma.pessoas.findMany({
      where: { id_condominio: idCondominio, bloqueado: 1 },
      select: { id: true, nome: true, doc_identificacao: true },
      take: BLOQUEADOS_MAX,
    });
    const limpo = semTratamento(nome);
    const chave = textoSimples(limpo);
    let parecido: BloqueioPedido | null = null;
    for (const b of lista) {
      const doc = documento ? documentoParecido(documento, b.doc_identificacao) : null;
      if (doc === 'exato') return { semelhanca: 'exato', por: 'documento' };
      const bloqueado = b.nome ?? '';
      if (chave && chave === textoSimples(semTratamento(bloqueado))) return { semelhanca: 'exato', por: 'nome' };
      if (!parecido && doc === 'parecido') parecido = { semelhanca: 'parecido', por: 'documento' };
      if (!parecido && (nomeParecidoComBloqueado(nome, bloqueado) || nomeParecidoComBloqueado(limpo, semTratamento(bloqueado)))) {
        parecido = { semelhanca: 'parecido', por: 'nome' };
      }
    }
    return parecido;
  }

  /**
   * Auditoria M1 (01/12): o rosto novo pode ser escrito numa Pessoa que já existe? Nunca com visita
   * aberta dela em OUTRA unidade (o rosto passaria a abrir visitas de outra casa); e, se ela já tem
   * rosto (`compararComAntiga`), só com o CompareFaces da foto antiga com a nova a partir de
   * SEMELHANCA_MIN_MESMA_PESSOA. Sem comparador, sem bytes ou com erro: recusa (na dúvida, não troca).
   */
  private async conferirTrocaDeRosto(
    pessoa: { id: number; foto_pessoa?: string | null },
    fotoNova: string,
    idApartamento: number,
    agoraMs: number,
    compararComAntiga: boolean,
  ): Promise<{ ok: true } | { ok: false; motivo: MotivoTrocaRostoRecusada; semelhanca?: number }> {
    if (await this.temVisitaAberta(pessoa.id, agoraMs, idApartamento)) return { ok: false, motivo: 'visita_em_outra_unidade' };
    if (!compararComAntiga) return { ok: true };
    const comparador = this.comparador;
    if (!comparador || !this.storage || !pessoa.foto_pessoa) return { ok: false, motivo: 'sem_comparacao' };
    try {
      const [antiga, nova] = await Promise.all([
        this.storage.lerArquivoBytes(pessoa.foto_pessoa, FOTO_MAX_BYTES),
        this.storage.lerArquivoBytes(fotoNova, FOTO_MAX_BYTES),
      ]);
      if (!antiga?.length || !nova?.length) return { ok: false, motivo: 'sem_comparacao' };
      const semelhanca = await comparador.semelhanca(antiga, nova);
      if (typeof semelhanca !== 'number' || !Number.isFinite(semelhanca)) return { ok: false, motivo: 'sem_comparacao' };
      return semelhanca >= SEMELHANCA_MIN_MESMA_PESSOA ? { ok: true } : { ok: false, motivo: 'rosto_diferente', semelhanca: Math.round(semelhanca) };
    } catch (err: any) {
      // Só o nome do erro (ex.: InvalidParameterException): nunca a imagem.
      this.logger.warn(`Interfone: rosto da pessoa ${pessoa.id} não comparado: ${err?.name ?? 'Error'}`);
      return { ok: false, motivo: 'sem_comparacao' };
    }
  }

  /**
   * A troca recusada: a foto antiga fica e a nova só fica na chamada/pedido (retenção de sempre).
   * Auditoria (sem CPF) e alerta ao síndico (`ia_suspeita`, sem nomes). Nunca lança.
   */
  private async recusarTrocaDeRosto(r: {
    idCondominio: number;
    idChamada: number;
    idPedido?: number;
    pessoa: { id: number; nome: string };
    autor: { nome: string; uid: number | null; tipo: 'user' | 'funcionario_portaria' };
    origem: string;
    fotoRecusada: string;
    motivo: MotivoTrocaRostoRecusada;
    semelhanca?: number;
  }): Promise<void> {
    const texto = TEXTO_TROCA_RECUSADA[r.motivo];
    this.logger.warn(`Interfone: chamada ${r.idChamada} — rosto da pessoa ${r.pessoa.id} não substituído (${r.motivo}).`);
    try {
      await this.auditoria?.registrar({
        id_condominio: r.idCondominio,
        usuario_nome: r.autor.nome,
        autor_id: r.autor.uid,
        autor_tipo: r.autor.tipo,
        acao: 'INTERFONE_FOTO_RECUSADA',
        modulo: 'visitantes',
        entidade_id: r.pessoa.id,
        descricao: `Foto de "${r.pessoa.nome}" não substituída pela foto da chamada: ${texto}. A foto do cadastro foi mantida e o rosto não foi enviado ao facial.`,
        detalhes: {
          origem: r.origem,
          id_chamada: r.idChamada,
          ...(r.idPedido ? { id_pedido: r.idPedido } : {}),
          motivo: r.motivo,
          foto_recusada: r.fotoRecusada,
          ...(r.semelhanca !== undefined ? { semelhanca: r.semelhanca } : {}),
        },
      });
    } catch (err: any) {
      this.logger.warn(`Interfone: recusa da troca de rosto da chamada ${r.idChamada} não auditada: ${err?.message ?? err}`);
    }
    const alertas = this.alertas;
    if (!alertas) return;
    try {
      const c = await this.prisma.interfone_Chamadas.findFirst({
        where: { id: r.idChamada, id_condominio: r.idCondominio },
        include: {
          condominio: { select: { nome: true, central_contratada: true } },
          apartamento: { select: { apto: true, bloco: true } },
          facial: { select: { nome: true } },
        },
      });
      if (c) {
        await alertas.alertar(c as any, {
          motivo: `documento dito no portão é de uma pessoa já cadastrada, mas a foto não foi trocada (${texto}); confira o cadastro`,
          tipo: 'ia_suspeita',
        });
      }
    } catch (err: any) {
      this.logger.warn(`Interfone: alerta da troca de rosto recusada da chamada ${r.idChamada} falhou: ${err?.message ?? err}`);
    }
  }

  /**
   * A Pessoa tem visita aberta (sem saída) que ainda não acabou — vigente agora ou futura,
   * recorrente inclusive — em qualquer unidade (ou, com `foraDaUnidade`, em outra unidade que não
   * essa)? Falha do banco conta como sim (na dúvida, sem foto).
   */
  private async temVisitaAberta(idPessoa: number, agoraMs: number, foraDaUnidade?: number): Promise<boolean> {
    try {
      const v = await this.prisma.visitas.findFirst({
        where: {
          id_pessoa: idPessoa,
          ...(foraDaUnidade !== undefined ? { id_apartamento: { not: foraDaUnidade } } : {}),
          data_saida: null,
          OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: new Date(agoraMs) } }],
        },
        select: { id: true },
      });
      return !!v;
    } catch (e: any) {
      this.logger.warn(`Interfone: visitas abertas da pessoa ${idPessoa} não conferidas: ${e?.message ?? e}`);
      return true;
    }
  }

  /**
   * A foto da chamada para a FICHA da Pessoa. LGPD 14/12 ("opção A"): só com o consentimento do rosto
   * E o recorte aprovado pela conferência (pasta `visitantes/`); sem eles, nenhuma — o snapshot do
   * facial não vai mais para `visitantes/registro/` (a decisão de 30/11 foi revogada).
   */
  private fotoDaFicha(comRosto: boolean, fotoAprovada: string | null): FotoDaFicha | null {
    return comRosto && fotoAprovada ? { foto: fotoAprovada, pasta: 'visitantes' } : null;
  }

  /**
   * Preenche a foto VAZIA da Pessoa com a foto da ficha. Nunca troca uma foto que já existe
   * (escrita condicional: `foto_pessoa` nulo). A nova chave, ou null.
   */
  private async preencherFotoDaFicha(idPessoa: number, ficha: FotoDaFicha): Promise<string | null> {
    const foto = await this.subirFoto(ficha.foto, ficha.pasta);
    if (!foto) return null;
    const w = await this.prisma.pessoas.updateMany({ where: { id: idPessoa, foto_pessoa: null }, data: { foto_pessoa: foto } });
    return w.count === 1 ? foto : null;
  }

  /**
   * C10 (12/12): a foto trocada ficava no bucket para sempre ("limpeza futura" que não existia). Em
   * segundo plano (nunca lança, não atrasa a resposta): só apaga se nenhuma linha ainda a referencia —
   * a mesma URL pode seguir numa visita legada, num convite ou num pedido anterior.
   */
  private apagarFotoSubstituida(url: string | null | undefined): void {
    if (!url) return;
    void apagarFotosSemReferencia(this.prisma, this.storage, [url], PREFIXOS_FOTO_PESSOA_TROCADA, this.logger);
  }

  /** A foto do facial (no bucket) copiada para a pasta dos visitantes; null sem foto ou se falhar. */
  private async subirFoto(foto: string | null, pasta: FotoDaFicha['pasta'] = 'visitantes'): Promise<string | null> {
    if (!foto || !this.storage) return null;
    try {
      const bytes = await this.storage.lerArquivoBytes(foto, FOTO_MAX_BYTES);
      const tipo = bytes?.length ? tipoDaImagem(bytes) : null;
      if (!bytes || !tipo) return null;
      return (await this.storage.uploadDataUrl(`data:${tipo};base64,${bytes.toString('base64')}`, pasta)) ?? null;
    } catch (e: any) {
      this.logger.warn(`Interfone: foto do pedido não copiada para o cadastro: ${e?.message ?? e}`);
      return null;
    }
  }
}
