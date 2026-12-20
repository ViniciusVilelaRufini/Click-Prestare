import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FacialService, TipoFotoFacial } from '../../facial/facial.service';
import { moradorSemUnidade } from '../../facial/morador-sem-unidade.util';
import {
  contextoVisita,
  diaPermitido,
  dentroDoCondominio,
  liberaNoTerminal,
  prazoRemotoEfetivoMs,
  remotaConsumida,
  visitaAtiva,
  visitaBloqueada,
} from '../../facial/escolha-visita.util';
import {
  ConsentimentosService,
  REVOGADO_PELO_OPERADOR,
  lerBiometriaAutorizada,
} from '../../consentimentos/consentimentos.service';
import { AlvoTerceiro, ConsentimentosTerceirosService } from '../../consentimentos/consentimentos-terceiros.service';
import { SuporteService } from '../../suporte/suporte.service';
import { calcularIdade, temTermoResponsavel } from '../../common/idade.util';
import { TOLERANCIA_JANELA_MS } from '../../common/janela-visita';
import { ehFotoSoDeRegistro } from '../../common/foto-registro.util';
import { pessoasMigrationEnabled } from '../../common/pessoas-migration.util';
import { usuarioTemVinculoEmOutroCondominio } from '../../common/vinculos-usuario.util';
import { FotoQualidadeService, TEXTO_MOTIVO_FOTO, VereditoFoto } from '../foto-qualidade.service';
import { MotivoRosto, SEMELHANCA_MIN_MESMA_PESSOA } from '../../interfone/foto-rosto';
import { NotificationsService } from '../../notifications/notifications.service';
import { EnviosService, quandoBrasilia, refFoto } from '../envios.service';
import { comPrazo, Resultado } from '../com-prazo';
import { AchadoValido, CadastroDoAchado, RostosColecaoService, podeTirarFoto } from '../rostos/rostos-colecao.service';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, EstadoVerificacao, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';

/** Prazo de cada consulta da ficha (banco, estado dos aparelhos). Estourou → `nao_verificado`. */
export const PRAZO_CONSULTA_MS = 4_000;
/**
 * Teto da avaliação da foto inteira (ler os bytes + converter + Rekognition). O Rekognition já tem
 * 6 s dentro do avaliador; este teto só impede que a leitura do arquivo segure a ficha.
 */
export const PRAZO_FOTO_MS = 8_000;
const JANELA_TENTATIVAS_MS = 24 * 3600_000;
const JANELA_NAO_IDENTIFICADO_MS = 2 * 3600_000;
/**
 * Entrega A (Task 9): detalhe no fim da verificação `foto` do morador quando a selfie atual foi enviada pelo
 * próprio titular sem prova de vida. Só informa: não muda o estado, não vira achado nem correção.
 */
export const TEXTO_SEM_PROVA_DE_VIDA = 'A foto foi enviada pelo próprio morador sem prova de vida (galeria ou câmera indisponível).';

/** "Não identificado" só sugere regravar se o rosto foi gravado há mais que isto. */
const GRAVADO_HA_MAIS_DE_MS = 10 * 60_000;
const LIMITE_HISTORICO = 100;
/** Reconhecimento facial no app (Task 9): onde o titular muda a resposta da biometria. */
const ONDE_MUDA_BIOMETRIA = 'no app atualizado, em Configurações > Reconhecimento facial (se a opção não aparecer, o app dele ainda não foi atualizado: chame um atendente)';
const TEXTO_LEMBRETE_BIOMETRIA =
  'Abra o app para responder se autoriza o reconhecimento facial na portaria. Você pode aceitar ou recusar; a entrada por PIN e pela portaria continua.';

type SituacaoBiometria = Awaited<ReturnType<ConsentimentosService['situacaoBiometria']>>;

const ROTEIRO = {
  fotoMorador: 'cadastrar-foto-facial-morador',
  fotoVisitante: 'editar-visitante',
  fotoPrestador: 'editar-prestador',
  novaVisitaVisitante: 'nova-visita-visitante',
  novaVisitaPrestador: 'nova-visita-prestador',
  // Prestadores_servico é a tela "Funcionários" (/prestadores/cadastro), não a "Prestadores" (/prestadores, que
  // lista visitas com is_prestador). Essa tela muda foto e dias de acesso, mas não a validade (término).
  fotoFuncionario: 'cadastrar-foto-facial-funcionario',
  editarFuncionario: 'editar-funcionario',
} as const;

/** Frase curta do achado por motivo (a verificação usa TEXTO_MOTIVO_FOTO). */
const ACHADO_FOTO: Record<MotivoRosto, string> = {
  sem_rosto: 'A foto do cadastro não mostra um rosto',
  mais_de_um: 'A foto do cadastro tem mais de uma pessoa',
  rosto_pequeno: 'Na foto do cadastro o rosto está pequeno demais',
  fora_do_centro: 'Na foto do cadastro o rosto está fora do centro ou cortado',
  de_lado: 'A foto está de lado',
  escuro: 'A foto está escura',
  borrado: 'A foto está borrada',
};

/** Por que o rosto do morador saiu dos faciais (`face_sync_error` com `face_sync_status='revoked'`). */
const MOTIVO_RETIRADO: Record<string, string> = {
  [REVOGADO_PELO_OPERADOR]: 'a biometria foi revogada pelo condomínio',
  menor_de_idade: 'é menor de idade sem o termo do responsável',
  sem_unidade: 'o morador ficou sem unidade',
};

/** Prioridade dos achados (menor = causa mais provável). */
const P = {
  cadastro: 0, bloqueado: 1, acesso: 2, consentimento: 3, idade: 4, foto: 5, gravacao: 6, aparelho: 7,
  baixaConfianca: 8, naoIdentificado: 9,
} as const;

export { comPrazo } from '../com-prazo';
export type { Resultado } from '../com-prazo';

export const textoFalha = (r: { motivo: 'prazo' | 'erro' }, oQue: string) =>
  r.motivo === 'prazo' ? `Não consegui ${oQue}: demorou demais.` : `Não consegui ${oQue} agora.`;

export const hora = (d: Date | string) =>
  new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
export const diaHora = (d: Date | string) =>
  `${new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })} às ${hora(d)}`;

export const primeiroNome = (nome: string) => String(nome ?? '').trim().split(/\s+/)[0] || 'a pessoa';
export const unidadeDe = (bloco?: string | null, apto?: string | null) =>
  [bloco, apto].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ms = (d: Date | string | null | undefined): number | null => (d ? new Date(d).getTime() : null);
/** Motivo que o webhook grava entre parênteses no fim do nome do evento ("Ana (Bloqueado por ...)"). */
const motivoDoNome = (nome: unknown): string | null => /\(([^()]+)\)\s*$/.exec(String(nome ?? ''))?.[1]?.trim() || null;

export const verif = (codigo: string, titulo: string, estado: EstadoVerificacao, texto: string): Verificacao =>
  ({ codigo, titulo, estado, texto });

/**
 * Entrega C: "nome — unidade" no morador (bloco-apto, o formato do painel da Saúde) e só o nome nos outros. Nunca
 * leva documento.
 */
export function rotuloDoCadastro(c: Pick<CadastroDoAchado, 'tipo' | 'nome' | 'bloco' | 'apartamento'>): string {
  const nome = String(c?.nome ?? '').trim();
  if (c?.tipo !== 'morador') return nome;
  const b = String(c.bloco ?? '').trim();
  const a = String(c.apartamento ?? '').trim();
  const u = !a && !b ? '' : b ? `${b}-${a}` : a;
  return u ? `${nome} — ${u}` : nome;
}

/**
 * 17/12: onde abrir a ficha no console (nome do menu). A busca da lista (`?search=`) é por nome: o caminho vai no
 * texto da verificação ("em Moradores, busque ..."), que é o que a mensagem de diagnóstico já mostra.
 */
export function menuDoCadastro(c: Pick<CadastroDoAchado, 'tipo' | 'tipoTexto'>): string {
  if (c.tipo === 'morador') return 'Moradores';
  // Prestadores_servico é a tela "Funcionários" (/prestadores/cadastro).
  if (c.tipo === 'prestador') return 'Funcionários';
  return c.tipoTexto === 'prestador' ? 'Prestadores' : 'Visitantes';
}

/** Semelhança do achado em % inteiro, para baixo (89,9 não vira "90%" no trocado). */
const porcento = (x: number): number => Math.floor(Number(x) || 0);

/** Por que a visita mais recente não vale agora (mesma ordem do `liberaEntrada`). Usada também pela ficha de PIN. */
export function porQueVisitaNaoVale(v: any, ctx: ReturnType<typeof contextoVisita>): { texto: string; vencida: boolean } {
  if (visitaBloqueada(v)) return { texto: 'A visita está bloqueada; só o síndico desbloqueia.', vencida: false };
  if (v.data_saida) return { texto: 'A última visita já teve a saída registrada.', vencida: true };
  if (v.liberado !== 1) return { texto: 'A última visita não está liberada.', vencida: true };
  if (remotaConsumida(v, ctx)) return { texto: 'A autorização do morador já foi usada na entrada.', vencida: true };
  const inicio = ms(v.data_hora_inicio);
  const termino = ms(v.data_hora_termino);
  if (inicio !== null && ctx.agora < inicio - TOLERANCIA_JANELA_MS) {
    return { texto: `A próxima visita só começa em ${diaHora(v.data_hora_inicio)}.`, vencida: false };
  }
  if (termino === null) return { texto: 'A última visita está sem término, por isso conta como vencida.', vencida: true };
  if (ctx.agora > termino + TOLERANCIA_JANELA_MS) {
    return { texto: `A última visita venceu em ${diaHora(v.data_hora_termino)}.`, vencida: true };
  }
  const prazo = prazoRemotoEfetivoMs(v, ctx);
  if (prazo !== null && ctx.agora > prazo) return { texto: 'A autorização do morador expirou.', vencida: true };
  if (!diaPermitido(v, ctx)) return { texto: 'Hoje não é um dia permitido para essa visita.', vencida: false };
  return { texto: 'A visita não vale agora.', vencida: false };
}

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };

interface EventoAcesso { evento: string; observacao: string | null; timestamp: Date | string }
interface Achado { p: number; t: string }

/** O que a parte de cada tipo entrega ao núcleo comum (foto, gravação, aparelhos, tentativas, correções). */
interface Perfil {
  id: number;
  nome: string;
  rotulo: string;
  verificacoes: Verificacao[];
  achados: Achado[];
  /** Cadastro, bloqueio, acesso, idade e consentimento ok: o rosto pode ir ao facial. */
  podeTerRosto: boolean;
  foto: string | null;
  /** Foto existe mas é só de registro (snapshot do interfone): para o facial vale como sem foto. */
  fotoSoDeRegistro?: boolean;
  /** Só morador: a foto atual é a selfie do titular sem prova de vida (marca com o ref da foto). */
  fotoSemProvaDeVida?: boolean;
  status: string | null;
  syncError: string | null;
  enrolledAt: Date | null;
  textoRetirado: (syncError: string | null) => string;
  roteiroFoto: string;
  /** Correções próprias do tipo (ex.: renovar_visita), antes de foto_no_balcao. */
  extras: CorrecaoOferecida[];
  /** Sync do tipo; null = não dá para regravar por aqui. */
  sincronizar: (() => Promise<any>) | null;
  /** Tipo do alvo para a avaliação da foto antes de regravar (Entrega A: libera o recorte da foto atual). */
  tipoFoto: TipoFotoFacial;
  historico: () => Promise<EventoAcesso[]>;
  /** Morador comum não é gravado nos faciais de área com reserva: ficam fora da conta. */
  excluiAreasComReserva: boolean;
  /** Só morador: a conta do app alcança a pessoa (pedir foto nova, lembrete de biometria). */
  appMorador?: { idUser: number; alcancavel: boolean; maior: boolean; situacao?: SituacaoBiometria };
}

/** Linha de Moradores com só o que a ficha lê (nada de CPF, e-mail ou telefone). */
interface MoradorFicha {
  id: number; id_condominio: number | null; nome: string; bloco: string | null; apartamento: string | null;
  id_user: number; tipo: string | null; data_nascimento: Date | null; extra2: string | null; foto_pessoa: string | null;
  face_sync_status: string | null; face_sync_error: string | null; face_enrolled_at: Date | null;
  foto_sem_prova_vida: string | null;
}

const CAMPOS_ROSTO = { foto_pessoa: true, face_sync_status: true, face_sync_error: true, face_enrolled_at: true } as const;

/**
 * Ficha F1 — pessoa e acesso pelo facial. Só lê; a única correção que age (`regravar_rosto`) usa o
 * sync de sempre do tipo, com o lock e as travas dele. Os critérios de "pode ter rosto no facial" são
 * os do `FacialService` (mesmos helpers; nada copiado).
 */
@Injectable()
export class FichaPessoa implements Ficha {
  readonly id = 'pessoa' as const;
  readonly alvos: TipoAlvo[] = ['morador', 'visitante', 'pessoa', 'prestador'];
  private readonly logger = new Logger(FichaPessoa.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly facial: FacialService,
    private readonly consentimentos: ConsentimentosService,
    private readonly suporte: SuporteService,
    private readonly fotos: FotoQualidadeService,
    private readonly terceiros: ConsentimentosTerceirosService,
    private readonly envios: EnviosService,
    private readonly notifications: NotificationsService,
    /** Entrega C: achados de rosto duplicado ou trocado. Sem ela a ficha fica como antes. */
    @Optional() private readonly colecao?: RostosColecaoService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    if (alvo.id == null || !this.alvos.includes(alvo.tipo)) {
      return {
        rotulo: '',
        verificacoes: [verif('cadastro', 'Cadastro', 'nao_verificado', 'Não sei qual cadastro verificar.')],
        achados: [],
        correcoes: [ESCALAR],
      };
    }
    const idCondominio = ctx.idCondominio;
    // Independentes do cadastro: correm em paralelo desde já.
    const pEstado = comPrazo(() => this.suporte.estado(idCondominio), PRAZO_CONSULTA_MS);
    const pDesconhecidos = comPrazo(() => this.naoIdentificados(idCondominio), PRAZO_CONSULTA_MS);
    // Entrega C: achados da coleção de rostos (com o prazo de sempre; estourou → nao_verificado).
    const rostosDe = (a: Alvo) =>
      this.colecao ? comPrazo(() => this.colecao!.achadosValidos(idCondominio, { tipo: a.tipo, id: a.id as number }), PRAZO_CONSULTA_MS) : null;
    let pRostos = rostosDe(alvo);

    let perfil: Perfil | ResultadoFicha;
    if (alvo.tipo === 'morador') perfil = await this.perfilMorador(ctx, alvo.id);
    else if (alvo.tipo === 'visitante') perfil = await this.perfilVisitante(idCondominio, alvo.id);
    else if (alvo.tipo === 'pessoa') perfil = await this.perfilPessoa(idCondominio, alvo.id);
    else perfil = await this.perfilPrestador(idCondominio, alvo.id);
    let alvoEfetivo: Alvo | undefined;
    if (!('podeTerRosto' in perfil) && (alvo.tipo === 'visitante' || alvo.tipo === 'prestador') && perfil.verificacoes[0]?.estado === 'problema') {
      // O id veio de um candidato `pessoa` com o tipo errado: tenta Pessoas (sempre no condomínio da conversa).
      const alt = await this.perfilPessoa(idCondominio, alvo.id);
      if ('podeTerRosto' in alt) {
        perfil = alt;
        alvoEfetivo = { tipo: 'pessoa', id: alvo.id };
        pRostos = rostosDe(alvoEfetivo);
      }
    }
    if (!('podeTerRosto' in perfil)) return perfil;
    const r = await this.concluir(ctx, perfil, pEstado, pDesconhecidos, pRostos, alvoEfetivo ?? alvo);
    return alvoEfetivo ? { ...r, alvo: alvoEfetivo } : r;
  }

  // ---------------------------------------------------------------- consultas comuns

  private naoIdentificados(idCondominio: number): Promise<Array<{ timestamp: Date }>> {
    return this.prisma.acessos_Facial.findMany({
      where: {
        id_condominio: idCondominio,
        tipo_pessoa: 'desconhecido',
        tipo_dispositivo: 'facial',
        timestamp: { gte: new Date(Date.now() - JANELA_NAO_IDENTIFICADO_MS) },
        // Só rosto: QR/tag/PIN não identificados não dizem nada sobre o rosto da pessoa.
        OR: [{ origem: 'facial' }, { origem: null }],
      },
      select: { timestamp: true },
      orderBy: { timestamp: 'desc' },
      take: 200,
    }) as unknown as Promise<Array<{ timestamp: Date }>>;
  }

  /** Eventos da pessoa pela coluna tipada (sem cair no `id_pessoa` legado: os ids das tabelas se misturam). */
  private async historicoPorColuna(
    idCondominio: number,
    coluna: 'id_visitante' | 'id_pessoa_ref' | 'id_prestador',
    id: number,
  ): Promise<EventoAcesso[]> {
    const rows: any[] = await this.prisma.acessos_Facial.findMany({
      where: { id_condominio: idCondominio, [coluna]: id, timestamp: { gte: new Date(Date.now() - JANELA_TENTATIVAS_MS) } },
      select: { evento: true, nome_pessoa: true, timestamp: true },
      orderBy: { timestamp: 'desc' },
      take: LIMITE_HISTORICO,
    });
    return rows.map((r) => ({ evento: r.evento, observacao: motivoDoNome(r.nome_pessoa), timestamp: r.timestamp }));
  }

  private semCadastro(rCad: Resultado<unknown>, texto: string): ResultadoFicha {
    return {
      rotulo: '',
      verificacoes: [
        rCad.ok
          ? verif('cadastro', 'Cadastro', 'problema', texto)
          : verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rCad, 'ler o cadastro')),
      ],
      achados: rCad.ok ? [texto] : [],
      correcoes: [ESCALAR],
    };
  }

  /** Consentimento de terceiro (declaração aceita + maior de idade), a regra do sync. */
  private async consentimentoTerceiro(alvo: AlvoTerceiro, nome: string, achados: Achado[]): Promise<{ v: Verificacao; ok: boolean }> {
    const r = await comPrazo(() => this.terceiros.autorizouBiometria(alvo), PRAZO_CONSULTA_MS);
    if (!r.ok) return { ok: false, v: verif('consentimento', 'Biometria', 'nao_verificado', textoFalha(r, 'conferir a declaração da biometria')) };
    if (r.valor) return { ok: true, v: verif('consentimento', 'Biometria', 'ok', 'A declaração da biometria (autorização e maioridade) está no cadastro.') };
    // Só para a frase.
    const c = await comPrazo(() => this.terceiros.consultar(alvo), PRAZO_CONSULTA_MS);
    const resto = ' A entrada por PIN, interfone ou portaria continua.';
    let texto = 'Falta a declaração de consentimento da biometria no cadastro.';
    let achado = `Falta a declaração de consentimento da biometria no cadastro de ${nome}, por isso o rosto não vai ao facial.`;
    if (c.ok && c.valor.declarado && !c.valor.biometria) {
      texto = 'A declaração no cadastro diz que a biometria não foi autorizada.';
      achado = `A declaração no cadastro de ${nome} diz que a biometria não foi autorizada, por isso o rosto não vai ao facial.`;
    } else if (c.ok && c.valor.declarado && !c.valor.maiorIdade) {
      texto = 'A declaração no cadastro não confirma que é maior de idade.';
      achado = `A declaração no cadastro de ${nome} não confirma que é maior de idade, por isso o rosto não vai ao facial.`;
    }
    achados.push({ p: P.consentimento, t: achado + resto });
    return { ok: false, v: verif('consentimento', 'Biometria', 'problema', texto) };
  }

  private bloqueio(bloqueado: boolean, nome: string, achados: Achado[]): Verificacao {
    if (!bloqueado) return verif('bloqueado', 'Bloqueio', 'ok', 'Não está bloqueado.');
    achados.push({ p: P.bloqueado, t: `${nome} está bloqueado no condomínio; só o síndico desbloqueia.` });
    return verif('bloqueado', 'Bloqueio', 'problema', 'Está bloqueado no condomínio; só o síndico desbloqueia.');
  }

  private renovar(roteiroId: string): CorrecaoOferecida {
    return { codigo: 'renovar_visita', titulo: 'Fazer uma nova visita (passo a passo)', autonomia: 'guia', roteiroId };
  }

  // ---------------------------------------------------------------- morador

  private async perfilMorador(ctx: ContextoFicha, idMorador: number): Promise<Perfil | ResultadoFicha> {
    const idCondominio = ctx.idCondominio;
    const rCad = await comPrazo(
      () =>
        this.prisma.moradores.findFirst({
          where: { id: idMorador, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, bloco: true, apartamento: true, id_user: true, tipo: true,
            data_nascimento: true, extra2: true, foto_sem_prova_vida: true, ...CAMPOS_ROSTO,
          },
        }) as unknown as Promise<MoradorFicha | null>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei esse morador neste condomínio.');
    const m = rCad.valor;
    const nome = primeiroNome(m.nome);
    const unidade = unidadeDe(m.bloco, m.apartamento);
    const achados: Achado[] = [];
    const verificacoes: Verificacao[] = [];
    const extras: CorrecaoOferecida[] = [];
    // Alcance do app (celular registrado): sem ele, pedir foto ou lembrar a biometria não chega a ninguém.
    const pApp = comPrazo(async () => {
      const [n, u] = await Promise.all([
        this.prisma.users_Devices.count({ where: { id_user: m.id_user } }),
        this.prisma.users.findUnique({ where: { id: m.id_user }, select: { fcm_token: true } }),
      ]);
      return n > 0 || !!String(u?.fcm_token ?? '').trim();
    }, PRAZO_CONSULTA_MS);
    const maior = !!m.data_nascimento && calcularIdade(m.data_nascimento) >= 18;
    let situacao: SituacaoBiometria | undefined;

    // 1. cadastro
    const rSemUnidade = await comPrazo(() => moradorSemUnidade(this.prisma as any, m), PRAZO_CONSULTA_MS);
    let cadastroOk = false;
    if (!rSemUnidade.ok) {
      verificacoes.push(verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rSemUnidade, 'conferir a unidade')));
    } else if (rSemUnidade.valor) {
      verificacoes.push(verif('cadastro', 'Cadastro', 'problema', 'O morador está sem unidade, por isso o rosto não vai ao facial.'));
      achados.push({ p: P.cadastro, t: `${nome} está sem unidade no cadastro, por isso o rosto não vai ao facial.` });
    } else {
      cadastroOk = true;
      verificacoes.push(verif('cadastro', 'Cadastro', 'ok', `Morador cadastrado${unidade ? ` na unidade ${unidade}` : ''}.`));
    }

    // 2. idade (mesma regra do syncMoradorComLock)
    let idadeOk = false;
    if (!m.data_nascimento) {
      verificacoes.push(verif('idade', 'Idade', 'problema', 'Sem data de nascimento, o rosto não vai ao facial.'));
      achados.push({ p: P.idade, t: `${nome} está sem data de nascimento no cadastro, por isso o rosto não vai ao facial.` });
    } else if (calcularIdade(m.data_nascimento) < 18) {
      if (temTermoResponsavel(m.extra2)) {
        idadeOk = true;
        verificacoes.push(verif('idade', 'Idade', 'ok', 'Menor de idade, com o termo do responsável aceito.'));
      } else {
        verificacoes.push(verif('idade', 'Idade', 'problema', 'É menor de idade e o responsável ainda não aceitou o termo da biometria no app.'));
        achados.push({ p: P.idade, t: `${nome} é menor de idade e o responsável ainda não aceitou o termo da biometria no app.` });
      }
    } else {
      idadeOk = true;
      verificacoes.push(verif('idade', 'Idade', 'ok', 'Maior de idade.'));
    }

    // 3. consentimento (marca do operador primeiro, como no sync)
    let consentimentoOk = false;
    if (m.face_sync_error === REVOGADO_PELO_OPERADOR) {
      verificacoes.push(verif('consentimento', 'Biometria', 'problema',
        'A biometria foi revogada pelo condomínio; só volta quando o morador aceitar de novo no app.'));
      achados.push({ p: P.consentimento, t: `A biometria de ${nome} foi revogada pelo condomínio. Só ${nome} pode mudar isso, ${ONDE_MUDA_BIOMETRIA}.` });
    } else {
      const rAut = await comPrazo(() => this.consentimentos.autorizouBiometria(m.id_user), PRAZO_CONSULTA_MS);
      if (!rAut.ok) {
        verificacoes.push(verif('consentimento', 'Biometria', 'nao_verificado', textoFalha(rAut, 'conferir o aceite da biometria')));
      } else if (rAut.valor) {
        consentimentoOk = true;
        verificacoes.push(verif('consentimento', 'Biometria', 'ok', 'O morador aceitou a biometria no app.'));
      } else {
        // Só para a frase: recusou (último registro "não") ou nunca respondeu.
        const rUlt = await comPrazo(() => lerBiometriaAutorizada(this.prisma, [m.id_user]), PRAZO_CONSULTA_MS);
        if (rUlt.ok && rUlt.valor.get(m.id_user) === false) {
          verificacoes.push(verif('consentimento', 'Biometria', 'problema',
            `O morador recusou a biometria no app; só ele pode mudar isso, ${ONDE_MUDA_BIOMETRIA}.`));
          achados.push({ p: P.consentimento, t: `${nome} recusou a biometria no app. Só ${nome} pode mudar isso, ${ONDE_MUDA_BIOMETRIA}.` });
        } else {
          const vPendente = verif('consentimento', 'Biometria', 'problema', 'Aguardando o morador aceitar a biometria no app.');
          verificacoes.push(vPendente);
          const [rSit, rApp] = await Promise.all([
            comPrazo(() => this.consentimentos.situacaoBiometria(m.id_user), PRAZO_CONSULTA_MS),
            pApp,
          ]);
          situacao = rSit.ok ? rSit.valor : undefined;
          if (rApp.ok && !rApp.valor) {
            // Nunca entrou no app (sem celular): a ficha app cobre o acesso.
            achados.push({ p: P.consentimento, t: `${nome} ainda não entrou no app; sem isso não responde sobre a biometria.` });
          } else {
            achados.push({ p: P.consentimento, t: `${nome} ainda não aceitou a biometria no app, por isso o rosto não vai ao facial.` });
          }
          // R6: só quando o app vai perguntar, a maior de idade com celular, nunca a quem recusou ou foi revogado.
          const r6 = !!situacao && situacao.precisaAceitar && !situacao.revogadaPeloOperador && !situacao.respondida &&
            maior && rApp.ok && rApp.valor && Number(m.id_user) > 0 &&
            // Só com a consulta "recusou × aguardando" respondida: sem ela não dá para descartar uma recusa.
            rUlt.ok;
          if (r6) {
            const rTeto = await comPrazo(
              () => this.envios.liberadoEm('lembrete_biometria', { tipo: 'morador', id: m.id }, idCondominio),
              PRAZO_CONSULTA_MS,
            );
            if (rTeto.ok && !rTeto.valor) {
              extras.push({
                codigo: 'lembrar_biometria',
                titulo: `Lembrar ${nome} de responder sobre a biometria no app`,
                autonomia: 'confirmar',
                executar: (quem: QuemAge) => this.lembrarBiometria(ctx, quem, m.id, Number(m.id_user), nome),
              });
            } else if (rTeto.ok && rTeto.valor) {
              vPendente.texto += ` O lembrete já foi enviado; dá para mandar de novo ${quandoBrasilia(rTeto.valor)}.`;
            }
          }
        }
      }
    }

    return {
      id: m.id,
      nome,
      rotulo: unidade ? `${m.nome} — ${unidade}` : m.nome,
      verificacoes,
      achados,
      podeTerRosto: cadastroOk && idadeOk && consentimentoOk,
      foto: m.foto_pessoa,
      fotoSemProvaDeVida: !!m.foto_pessoa && !!m.foto_sem_prova_vida && m.foto_sem_prova_vida === refFoto(m.foto_pessoa),
      status: m.face_sync_status ?? null,
      syncError: m.face_sync_error ?? null,
      enrolledAt: m.face_enrolled_at ?? null,
      textoRetirado: (e) => {
        const motivo = MOTIVO_RETIRADO[e ?? ''];
        return `O rosto foi retirado dos faciais${motivo ? ` porque ${motivo}` : ''}.`;
      },
      roteiroFoto: ROTEIRO.fotoMorador,
      extras,
      sincronizar: () => this.facial.syncMorador(m.id),
      tipoFoto: 'morador',
      historico: async () => {
        const lista: any[] = await this.facial.listAcessosPessoa('morador', m.id, LIMITE_HISTORICO);
        return lista.filter((a) => a.id_condominio === idCondominio);
      },
      // Mesma regra do syncMoradorComLock: só o morador-funcionário é gravado nos faciais de área com reserva.
      excluiAreasComReserva: String(m.tipo ?? '').toLowerCase() !== 'funcionario',
      appMorador: await (async () => {
        const rApp = await pApp;
        return { idUser: Number(m.id_user) || 0, alcancavel: rApp.ok && rApp.valor, maior, situacao };
      })(),
    };
  }

  // ---------------------------------------------------------------- visitante (tabela Visitantes, legado)

  private async perfilVisitante(idCondominio: number, id: number): Promise<Perfil | ResultadoFicha> {
    const rCad = await comPrazo(
      () =>
        this.prisma.visitantes.findFirst({
          where: { id, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, doc_identificacao: true, is_prestador: true,
            data_hora_inicio: true, data_hora_termino: true, data_entrada: true, data_saida: true,
            liberado: true, bloqueado: true, dias_semana: true, ...CAMPOS_ROSTO,
            apartamento: { select: { bloco: true, apto: true } },
          },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei esse visitante neste condomínio.');
    const v = rCad.valor;
    const nome = primeiroNome(v.nome);
    const ehPrestador = v.is_prestador === 1;
    const unidade = unidadeDe(v.apartamento?.bloco, v.apartamento?.apto);
    const achados: Achado[] = [];
    const verificacoes: Verificacao[] = [
      verif('cadastro', 'Cadastro', 'ok', `${ehPrestador ? 'Prestador' : 'Visitante'} cadastrado${unidade ? ` para a unidade ${unidade}` : ''}.`),
    ];
    const bloqueado = v.bloqueado === 1;
    verificacoes.push(this.bloqueio(bloqueado, nome, achados));

    // Janela, dia e "está dentro": a regra do syncVisitante (autorizacaoVisitanteAgora).
    const roteiroNovaVisita = ehPrestador ? ROTEIRO.novaVisitaPrestador : ROTEIRO.novaVisitaVisitante;
    const extras: CorrecaoOferecida[] = [];
    let acessoOk = false;
    if (bloqueado) {
      verificacoes.push(verif('visita', 'Visita', 'nao_se_aplica', 'Bloqueado: a visita não vale enquanto estiver bloqueado.'));
    } else {
      let a: ReturnType<FacialService['autorizacaoVisitanteAgora']> | null = null;
      try {
        a = this.facial.autorizacaoVisitanteAgora(v);
      } catch {
        a = null;
      }
      const agora = Date.now();
      if (!a) {
        verificacoes.push(verif('visita', 'Visita', 'nao_verificado', 'Não consegui conferir a visita agora.'));
      } else if (a.autorizado) {
        acessoOk = true;
        verificacoes.push(verif('visita', 'Visita', 'ok', a.dentroDoCondominio && !(v.liberado === 1 && a.dentroJanela && a.diaAutorizado)
          ? 'Está dentro do condomínio; o rosto vale para sair.'
          : `Visita valendo agora${v.data_hora_termino ? ` até ${diaHora(v.data_hora_termino)}` : ''}.`));
      } else if (v.liberado !== 1 || v.data_saida) {
        const t = v.data_saida ? 'A visita já teve a saída registrada.' : 'A visita não está liberada.';
        verificacoes.push(verif('visita', 'Visita', 'problema', t));
        achados.push({ p: P.acesso, t: `${t} Para ${nome} entrar de novo, faça uma nova visita.` });
        extras.push(this.renovar(roteiroNovaVisita));
      } else if (!a.dentroJanela && v.data_hora_inicio && agora < new Date(v.data_hora_inicio).getTime()) {
        const t = `A visita só começa em ${diaHora(v.data_hora_inicio)}.`;
        verificacoes.push(verif('visita', 'Visita', 'problema', t));
        achados.push({ p: P.acesso, t });
      } else if (!a.dentroJanela) {
        const t = `A visita venceu em ${diaHora(v.data_hora_termino)}.`;
        verificacoes.push(verif('visita', 'Visita', 'problema', t));
        achados.push({ p: P.acesso, t: `A visita de ${nome} venceu em ${diaHora(v.data_hora_termino)}.` });
        extras.push(this.renovar(roteiroNovaVisita));
      } else {
        const t = 'Hoje não é um dia permitido para essa visita.';
        verificacoes.push(verif('visita', 'Visita', 'problema', t));
        achados.push({ p: P.acesso, t: `Hoje não é um dia permitido para a visita de ${nome}.` });
      }
    }

    const cons = await this.consentimentoTerceiro(
      { idCondominio, tipoPessoa: ehPrestador ? 'prestador' : 'visitante', idPessoa: v.id, doc: v.doc_identificacao },
      nome,
      achados,
    );
    verificacoes.push(cons.v);

    return {
      id: v.id,
      nome,
      rotulo: unidade ? `${v.nome} — ${unidade}` : v.nome,
      verificacoes,
      achados,
      podeTerRosto: !bloqueado && acessoOk && cons.ok,
      foto: v.foto_pessoa,
      status: v.face_sync_status ?? null,
      syncError: v.face_sync_error ?? null,
      enrolledAt: v.face_enrolled_at ?? null,
      textoRetirado: () => 'O rosto foi retirado dos faciais.',
      roteiroFoto: ehPrestador ? ROTEIRO.fotoPrestador : ROTEIRO.fotoVisitante,
      extras,
      // Com a migração de Pessoas ligada, syncVisitante lê o id como Visitas.id: outra pessoa. Não regravar.
      sincronizar: pessoasMigrationEnabled(this.prisma) ? null : () => this.facial.syncVisitante(v.id),
      tipoFoto: 'visitante',
      historico: () => this.historicoPorColuna(idCondominio, 'id_visitante', v.id),
      excluiAreasComReserva: false,
    };
  }

  // ---------------------------------------------------------------- pessoa (Pessoas + Visitas)

  private async perfilPessoa(idCondominio: number, id: number): Promise<Perfil | ResultadoFicha> {
    const rCad = await comPrazo(
      () =>
        this.prisma.pessoas.findFirst({
          where: { id, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, doc_identificacao: true, tipo_pessoa: true, bloqueado: true,
            ...CAMPOS_ROSTO,
            visitas: {
              where: { id_condominio: idCondominio },
              select: {
                id: true, liberado: true, bloqueado: true, data_hora_inicio: true, data_hora_termino: true,
                data_entrada: true, data_saida: true, dias_semana: true, auth_status: true, auth_solicitado_em: true,
                auth_respondido_em: true, auth_respondido_por: true, created_at: true, updated_at: true, is_prestador: true,
                apartamento: { select: { bloco: true, apto: true } },
              },
              orderBy: { id: 'desc' },
              take: 50,
            },
          },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei essa pessoa neste condomínio.');
    const p = rCad.valor;
    const nome = primeiroNome(p.nome);
    const visitas: any[] = (p.visitas ?? []).map((x: any) => ({ ...x, pessoa: { bloqueado: p.bloqueado } }));
    const ehPrestador = p.tipo_pessoa === 'prestador';
    const roteiroNovaVisita = ehPrestador ? ROTEIRO.novaVisitaPrestador : ROTEIRO.novaVisitaVisitante;
    const achados: Achado[] = [];
    const vagas = await comPrazo(() => this.facial.vagasVigentesComPrazoRemoto(visitas), PRAZO_CONSULTA_MS);
    const vctx = contextoVisita(Date.now(), vagas.ok ? vagas.valor : undefined);
    const ativa = visitas.find((v) => visitaAtiva(v, vctx)) ?? null;
    const referencia = ativa ?? visitas[0] ?? null;
    const unidade = unidadeDe(referencia?.apartamento?.bloco, referencia?.apartamento?.apto);

    const verificacoes: Verificacao[] = [
      verif('cadastro', 'Cadastro', 'ok', `${ehPrestador ? 'Prestador' : 'Visitante'} cadastrado${unidade ? ` (unidade ${unidade})` : ''}.`),
    ];
    const bloqueado = p.bloqueado === 1;
    verificacoes.push(this.bloqueio(bloqueado, nome, achados));

    const extras: CorrecaoOferecida[] = [];
    let acessoOk = false;
    if (bloqueado) {
      verificacoes.push(verif('visita', 'Visita', 'nao_se_aplica', 'Bloqueado: nenhuma visita vale enquanto estiver bloqueado.'));
    } else if (ativa) {
      acessoOk = true;
      verificacoes.push(verif('visita', 'Visita', 'ok', dentroDoCondominio(ativa, vctx.agora) && !liberaNoTerminal(ativa, vctx)
        ? 'Está dentro do condomínio; o rosto vale para sair.'
        : `Visita valendo agora${ativa.data_hora_termino ? ` até ${diaHora(ativa.data_hora_termino)}` : ''}.`));
    } else if (!referencia) {
      verificacoes.push(verif('visita', 'Visita', 'problema', 'Não tem visita cadastrada.'));
      achados.push({ p: P.acesso, t: `${nome} não tem visita cadastrada. Para entrar, faça uma nova visita.` });
      extras.push(this.renovar(roteiroNovaVisita));
    } else {
      const r = porQueVisitaNaoVale(referencia, vctx);
      verificacoes.push(verif('visita', 'Visita', 'problema', r.texto));
      achados.push({ p: P.acesso, t: r.vencida ? `${r.texto} Para ${nome} entrar, faça uma nova visita.` : r.texto });
      if (r.vencida) extras.push(this.renovar(roteiroNovaVisita));
    }

    const cons = await this.consentimentoTerceiro(
      { idCondominio, tipoPessoa: ehPrestador ? 'prestador' : 'visitante', idPessoa: p.id, doc: p.doc_identificacao },
      nome,
      achados,
    );
    verificacoes.push(cons.v);

    return {
      id: p.id,
      nome,
      rotulo: unidade ? `${p.nome} — ${unidade}` : p.nome,
      verificacoes,
      achados,
      podeTerRosto: !bloqueado && acessoOk && cons.ok,
      // Foto só de registro (snapshot do interfone) nunca vai ao facial: vale como sem foto.
      foto: p.foto_pessoa,
      fotoSoDeRegistro: ehFotoSoDeRegistro(p.foto_pessoa),
      status: p.face_sync_status ?? null,
      syncError: p.face_sync_error ?? null,
      enrolledAt: p.face_enrolled_at ?? null,
      textoRetirado: () => 'O rosto foi retirado dos faciais.',
      roteiroFoto: ehPrestador ? ROTEIRO.fotoPrestador : ROTEIRO.fotoVisitante,
      extras,
      sincronizar: () => this.facial.syncPessoa(p.id),
      tipoFoto: 'pessoa',
      historico: () => this.historicoPorColuna(idCondominio, 'id_pessoa_ref', p.id),
      excluiAreasComReserva: false,
    };
  }

  // ---------------------------------------------------------------- prestador (Prestadores_servico)

  private async perfilPrestador(idCondominio: number, id: number): Promise<Perfil | ResultadoFicha> {
    const rCad = await comPrazo(
      () =>
        this.prisma.prestadores_servico.findFirst({
          where: { id, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, dias_semana: true, data_hora_termino: true, bloqueado: true,
            ...CAMPOS_ROSTO,
            apartamento: { select: { bloco: true, apto: true } },
          },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei esse funcionário neste condomínio.');
    const s = rCad.valor;
    const nome = primeiroNome(s.nome);
    const unidade = unidadeDe(s.apartamento?.bloco, s.apartamento?.apto);
    const achados: Achado[] = [];
    const verificacoes: Verificacao[] = [
      verif('cadastro', 'Cadastro', 'ok', `Funcionário cadastrado${unidade ? ` para a unidade ${unidade}` : ''}.`),
    ];
    const bloqueado = Number(s.bloqueado ?? 0) === 1;
    verificacoes.push(this.bloqueio(bloqueado, nome, achados));

    // Dias e término: a regra do syncPrestadorServico (prestadorNoDiaAutorizado).
    const extras: CorrecaoOferecida[] = [];
    let acessoOk = false;
    const termino = ms(s.data_hora_termino);
    const dias = String(s.dias_semana ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
    let noDia: boolean | null;
    try {
      noDia = this.facial.prestadorNoDiaAutorizado(s);
    } catch {
      noDia = null;
    }
    const ajustarDias: CorrecaoOferecida = {
      codigo: 'ajustar_dias', titulo: 'Mudar os dias de acesso (passo a passo)', autonomia: 'guia', roteiroId: ROTEIRO.editarFuncionario,
    };
    if (bloqueado) {
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'nao_se_aplica', 'Bloqueado: os dias não valem enquanto estiver bloqueado.'));
    } else if (termino !== null && termino <= Date.now()) {
      // A tela de Funcionários não muda a validade: só achado (o escalar vem por último, como sempre).
      const t = `O acesso do funcionário venceu em ${diaHora(s.data_hora_termino)}.`;
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'problema', t));
      achados.push({
        p: P.acesso,
        t: `O acesso de ${nome} venceu em ${diaHora(s.data_hora_termino)}; a validade não muda pela tela Funcionários, chame um atendente.`,
      });
    } else if (noDia === null) {
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'nao_verificado', 'Não consegui conferir os dias de acesso agora.'));
    } else if (noDia) {
      acessoOk = true;
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'ok',
        `Hoje é dia permitido (${dias.join(', ')})${termino !== null ? `; vale até ${diaHora(s.data_hora_termino)}` : ''}.`));
    } else if (!dias.length) {
      const t = 'O funcionário está sem nenhum dia de acesso marcado.';
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'problema', t));
      achados.push({ p: P.acesso, t: `${nome} está sem nenhum dia de acesso marcado no cadastro.` });
      extras.push(ajustarDias);
    } else {
      const t = `Hoje não é dia de acesso do funcionário (dias permitidos: ${dias.join(', ')}).`;
      verificacoes.push(verif('prestador_dias', 'Dias de acesso', 'problema', t));
      achados.push({ p: P.acesso, t: `Hoje não é dia de acesso de ${nome} (dias permitidos: ${dias.join(', ')}).` });
      extras.push(ajustarDias);
    }

    const cons = await this.consentimentoTerceiro(
      { idCondominio, tipoPessoa: 'prestador', idPessoa: s.id, doc: null },
      nome,
      achados,
    );
    verificacoes.push(cons.v);

    return {
      id: s.id,
      nome,
      rotulo: unidade ? `${s.nome} — ${unidade}` : s.nome,
      verificacoes,
      achados,
      podeTerRosto: !bloqueado && acessoOk && cons.ok,
      foto: s.foto_pessoa,
      status: s.face_sync_status ?? null,
      syncError: s.face_sync_error ?? null,
      enrolledAt: s.face_enrolled_at ?? null,
      textoRetirado: () => 'O rosto foi retirado dos faciais.',
      roteiroFoto: ROTEIRO.fotoFuncionario,
      extras,
      sincronizar: () => this.facial.syncPrestadorServico(s.id),
      tipoFoto: 'prestador',
      historico: () => this.historicoPorColuna(idCondominio, 'id_prestador', s.id),
      excluiAreasComReserva: false,
    };
  }

  // ---------------------------------------------------------------- núcleo comum

  private async concluir(
    ctx: ContextoFicha,
    pf: Perfil,
    pEstado: Promise<Resultado<Awaited<ReturnType<SuporteService['estado']>>>>,
    pDesconhecidos: Promise<Resultado<Array<{ timestamp: Date }>>>,
    pRostos: Promise<Resultado<AchadoValido[]>> | null,
    alvo: Alvo,
  ): Promise<ResultadoFicha> {
    const idCondominio = ctx.idCondominio;
    const { nome, podeTerRosto, achados } = pf;
    const verificacoes = [...pf.verificacoes];
    const achar = (p: number, t: string) => achados.push({ p, t });

    // foto — só com tudo acima ok (sem isso a foto nem vai ao Rekognition)
    let foto: VereditoFoto | null = null;
    if (!podeTerRosto) {
      verificacoes.push(verif('foto', 'Foto', 'nao_se_aplica', 'Não conferi a foto: sem o que falta acima, o rosto não vai ao facial.'));
    } else if (pf.fotoSoDeRegistro) {
      foto = { estado: 'sem_foto' };
      verificacoes.push(verif('foto', 'Foto', 'problema', 'A foto do cadastro é só de registro (do interfone) e não vale para o facial.'));
      achar(P.foto, `${nome} só tem foto de registro do interfone, que não vale para o facial. Precisa tirar uma foto de frente.`);
    } else {
      const rFoto = await comPrazo(() => this.fotos.avaliar(pf.foto), PRAZO_FOTO_MS);
      foto = rFoto.ok ? rFoto.valor : { estado: 'nao_verificado', motivo: rFoto.motivo === 'prazo' ? 'demorou demais' : 'deu erro' };
      if (foto.estado === 'boa') {
        verificacoes.push(verif('foto', 'Foto', 'ok', 'A foto do cadastro está boa para o facial.'));
      } else if (foto.estado === 'sem_foto') {
        verificacoes.push(verif('foto', 'Foto', 'problema', 'Está sem foto no cadastro.'));
        achar(P.foto, `${nome} está sem foto no cadastro. Precisa tirar uma foto de frente.`);
      } else if (foto.estado === 'ruim') {
        verificacoes.push(verif('foto', 'Foto', 'problema', `A foto não serve: ${TEXTO_MOTIVO_FOTO[foto.motivo]}.`));
        achar(P.foto, `${ACHADO_FOTO[foto.motivo]}, por isso o facial pode não reconhecer. Precisa de uma foto nova, de frente.`);
      } else {
        verificacoes.push(verif('foto', 'Foto', 'nao_verificado', `Não consegui conferir a foto: ${foto.motivo}.`));
      }
    }
    if (pf.fotoSemProvaDeVida) {
      const vFoto = verificacoes.find((x) => x.codigo === 'foto');
      if (vFoto) vFoto.texto = `${vFoto.texto} ${TEXTO_SEM_PROVA_DE_VIDA}`;
    }

    // Foto nova pelo app (R7): foto ruim, sem foto ou só de registro, rosto permitido, maior e com celular.
    const fotoRuim = !!foto && (foto.estado === 'ruim' || foto.estado === 'sem_foto');
    let pedirFoto: CorrecaoOferecida | null = null;
    const app = pf.appMorador;
    if (fotoRuim && podeTerRosto && app?.maior && app.alcancavel && app.idUser > 0) {
      const motivo = pf.fotoSoDeRegistro ? 'so_registro' : foto!.estado === 'ruim' ? (foto as any).motivo as string : 'sem_foto';
      const textoMotivo = motivo === 'sem_foto' ? 'o cadastro está sem foto'
        : motivo === 'so_registro' ? 'a foto do cadastro não serve para o facial'
          : TEXTO_MOTIVO_FOTO[motivo as MotivoRosto] ?? 'a foto do cadastro não serve para o facial';
      const [rPedida, rTeto] = await Promise.all([
        comPrazo(() => this.envios.fotoPedida(pf.id, idCondominio, pf.foto), PRAZO_CONSULTA_MS),
        comPrazo(() => this.envios.liberadoEm('foto_nova', { tipo: 'morador', id: pf.id }, idCondominio), PRAZO_CONSULTA_MS),
      ]);
      if (rPedida.ok && rPedida.valor) {
        verificacoes.push(verif('foto_pedida', 'Foto nova pelo app', 'alerta',
          `Foto nova pedida pelo app em ${diaHora(rPedida.valor.pedidaEm)}; ainda não chegou.`));
        achar(P.foto, `Já pedimos uma foto nova a ${nome} pelo app; a foto ainda não foi trocada.`);
      }
      if (rPedida.ok && rTeto.ok && !rTeto.valor) {
        const fotoDoPedido = pf.foto;
        pedirFoto = {
          codigo: 'pedir_foto_app',
          titulo: rPedida.valor ? `Pedir de novo a foto nova a ${nome}` : `Pedir foto nova a ${nome} pelo app`,
          autonomia: 'confirmar',
          executar: (quem: QuemAge) => this.pedirFotoNova(ctx, quem, pf.id, nome, fotoDoPedido, motivo, textoMotivo),
        };
      }
    }

    // gravação no facial
    const status = pf.status;
    const G = 'Gravação no facial';
    if (status === 'synced') {
      verificacoes.push(verif('gravacao', G, 'ok', 'O rosto está gravado nos faciais.'));
    } else if (status === 'pending') {
      verificacoes.push(verif('gravacao', G, 'problema', 'O rosto ainda não chegou ao facial (gravação pendente).'));
      if (podeTerRosto) achar(P.gravacao, `O rosto de ${nome} ainda não chegou ao facial.`);
    } else if (status === 'error') {
      verificacoes.push(verif('gravacao', G, 'problema', 'O facial recusou a foto na gravação.'));
      if (podeTerRosto) achar(P.gravacao, `O facial recusou a foto de ${nome} na gravação.`);
    } else if (status === 'revoked') {
      verificacoes.push(verif('gravacao', G, 'problema', pf.textoRetirado(pf.syncError)));
      // Motivo já resolvido (ex.: ganhou unidade) e o rosto não voltou.
      if (podeTerRosto) achar(P.gravacao, `O rosto de ${nome} foi retirado dos faciais e ainda não voltou.`);
    } else if (!pf.foto) {
      verificacoes.push(verif('gravacao', G, 'nao_se_aplica', 'Sem foto, não há rosto para gravar.'));
    } else {
      verificacoes.push(verif('gravacao', G, 'problema', 'O rosto ainda não foi gravado nos faciais.'));
      if (podeTerRosto) achar(P.gravacao, `O rosto de ${nome} ainda não foi gravado nos faciais.`);
    }

    // aparelhos e agente
    const rEstado = await pEstado;
    let agenteOffline = false;
    let semFacialNoAr = false;
    if (!rEstado.ok) {
      verificacoes.push(verif('aparelhos', 'Faciais e agente', 'nao_verificado', textoFalha(rEstado, 'ver os aparelhos')));
    } else {
      const est = rEstado.valor;
      // Morador comum não é gravado nos faciais de área com reserva (o motor de reservas cuida): fora da conta.
      let deArea = new Set<number>();
      if (pf.excluiAreasComReserva) {
        const r = await comPrazo(() => this.facial.gatedAreaDeviceIds(idCondominio), PRAZO_CONSULTA_MS);
        if (r.ok) deArea = r.valor;
      }
      agenteOffline = est.agente?.online === false;
      const faciais = (est.aparelhos ?? []).filter((a) => a.tipo === 'facial' && a.ativo && !deArea.has(a.id));
      const fora = faciais.filter((a) => a.online === false);
      semFacialNoAr = faciais.length === 0 || fora.length === faciais.length;
      const problemas: string[] = [];
      if (agenteOffline) problemas.push('o agente da portaria (programa no computador) está fora do ar');
      if (fora.length) problemas.push(`fora do ar: ${fora.map((a) => a.nome).join(', ')}`);
      if (!faciais.length) {
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'alerta', 'O condomínio não tem facial ativo cadastrado.'));
      } else if (problemas.length) {
        const t = problemas.join('; ');
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'problema', t.charAt(0).toUpperCase() + t.slice(1) + '.'));
      } else {
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'ok', 'Os faciais e o agente estão no ar.'));
      }
      if (agenteOffline) achar(P.aparelho, 'O agente da portaria (programa no computador) está fora do ar; sem ele o facial não recebe o rosto.');
      for (const a of fora) achar(P.aparelho, `O facial ${a.nome} está fora do ar.`);
    }

    // tentativas (só contagem e horário)
    const desde24h = Date.now() - JANELA_TENTATIVAS_MS;
    const [rHist, rDesc] = await Promise.all([comPrazo(pf.historico, PRAZO_CONSULTA_MS), pDesconhecidos]);
    let naoIdentificados = 0;
    let liberadas24h: number | null = null;
    const partes: string[] = [];
    let alerta = false;
    if (rHist.ok) {
      const ev = rHist.valor.filter((a) => new Date(a.timestamp).getTime() >= desde24h);
      const liberadas = ev.filter((a) => a.evento !== 'negado');
      const negadas = ev.filter((a) => a.evento === 'negado');
      const baixa = negadas.filter((a) => /baixa confian/i.test(String(a.observacao ?? '')));
      liberadas24h = liberadas.length;
      if (!ev.length) {
        partes.push(`Nenhuma tentativa de ${nome} no facial nas últimas 24 h.`);
      } else {
        const lib = liberadas.length
          ? `${plural(liberadas.length, 'liberada', 'liberadas')} (última às ${hora(liberadas[0].timestamp)})`
          : 'nenhuma liberada';
        let neg = 'nenhuma negada';
        if (negadas.length) {
          const motivo = String(negadas[0].observacao ?? '').trim();
          neg = `${plural(negadas.length, 'negada', 'negadas')} (última às ${hora(negadas[0].timestamp)}${motivo ? `: ${motivo}` : ''})`;
          alerta = true;
        }
        partes.push(`Nas últimas 24 h: ${lib} e ${neg}.`);
      }
      if (baixa.length) {
        achar(P.baixaConfianca, `O facial negou ${nome} por baixa confiança ${plural(baixa.length, 'vez', 'vezes')} nas últimas 24 h.`);
      }
    } else {
      partes.push(textoFalha(rHist, 'ler o histórico de acessos'));
    }
    if (rDesc.ok) {
      naoIdentificados = rDesc.valor.length;
      if (naoIdentificados) {
        alerta = true;
        partes.push(
          `Nas últimas 2 h, os faciais registraram ${plural(naoIdentificados, 'rosto não identificado', 'rostos não identificados')} ` +
            `(último às ${hora(rDesc.valor[0].timestamp)}); pode ser ${nome} ou outra pessoa.`,
        );
      }
    } else {
      partes.push('Não consegui contar os rostos não identificados.');
    }
    verificacoes.push(verif('tentativas', 'Tentativas', !rHist.ok ? 'nao_verificado' : alerta ? 'alerta' : 'ok', partes.join(' ')));

    // rosto duplicado ou trocado (Entrega C): só aparece quando há achado válido (ou a leitura falhou)
    const descartes = await this.rostosNaColecao(pRostos, alvo, idCondominio, verificacoes);

    // correções
    const correcoes: CorrecaoOferecida[] = [];
    const fotoServe = !!foto && foto.estado !== 'ruim' && foto.estado !== 'sem_foto';
    // Já gravado: o "não identificado" (que pode ser de outra pessoa) só pesa se a pessoa não entrou pelo
    // facial nas últimas 24 h e o rosto foi gravado há mais de 10 min.
    const gravadoHaTempo = !!pf.enrolledAt && Date.now() - new Date(pf.enrolledAt).getTime() > GRAVADO_HA_MAIS_DE_MS;
    const suspeitaNaoIdentificado = status === 'synced' && naoIdentificados > 0 && liberadas24h === 0 && gravadoHaTempo;
    const precisaRegravar = status !== 'synced' || suspeitaNaoIdentificado;
    const aparelhoPermite = !agenteOffline && !semFacialNoAr;
    if (pf.sincronizar && podeTerRosto && fotoServe && precisaRegravar && aparelhoPermite) {
      if (status === 'synced') {
        achar(P.naoIdentificado,
          `O rosto de ${nome} está gravado, mas ${nome} não entrou pelo facial nas últimas 24 h e o facial registrou ` +
            'rosto não identificado nas últimas 2 h (pode ser de outra pessoa); regravar pode ajudar.');
      }
      const sincronizar = pf.sincronizar;
      correcoes.push({
        codigo: 'regravar_rosto',
        titulo: 'Regravar o rosto no facial',
        autonomia: 'sozinha',
        executar: (quem: QuemAge) => this.regravar(pf.tipoFoto, pf.id, nome, sincronizar, quem),
      });
    }
    correcoes.push(...pf.extras);
    if (pedirFoto) correcoes.push(pedirFoto);
    if (foto && (foto.estado === 'ruim' || foto.estado === 'sem_foto')) {
      correcoes.push({ codigo: 'foto_no_balcao', titulo: 'Tirar a foto agora (passo a passo)', autonomia: 'guia', roteiroId: pf.roteiroFoto });
    }
    correcoes.push(...descartes);
    correcoes.push(ESCALAR);

    return {
      rotulo: pf.rotulo,
      verificacoes,
      achados: achados.sort((a, b) => a.p - b.p).map((a) => a.t),
      correcoes,
    };
  }

  /**
   * Entrega C: uma verificação `alerta` e uma correção "tirar o aviso" (`confirmar`) por achado válido do alvo. O
   * código da correção leva o id do achado (`descartar_duplicado:<id>`): com dois achados os botões não se confundem,
   * e a correção reconstruída depois só age no mesmo achado. Nunca bloqueia nem junta nada.
   * 17/12: no duplicado, também "Tirar a foto de <nome>" (`tirar_foto:<achado>:<tipo>:<id>`, `confirmar`) para cada
   * um dos dois cadastros (quando é a mesma pessoa, o porteiro escolhe o errado) e, no texto, onde abrir as duas
   * fichas no console. O visitante da tabela antiga com a migração de Pessoas ligada fica sem o botão (podeTirarFoto).
   */
  private async rostosNaColecao(
    pRostos: Promise<Resultado<AchadoValido[]>> | null,
    alvo: Alvo,
    idCondominio: number,
    verificacoes: Verificacao[],
  ): Promise<CorrecaoOferecida[]> {
    const colecao = this.colecao;
    if (!pRostos || !colecao) return [];
    const r = await pRostos;
    if (!r.ok) {
      // T6 Minor 1: só avisa que não deu para conferir onde a coleção está em uso (varredura ligada).
      if (await this.varreduraLigada(idCondominio)) {
        verificacoes.push(verif('rosto_duplicado', 'Possível cadastro duplicado', 'nao_verificado',
          textoFalha(r, 'conferir se o rosto aparece em outro cadastro')));
      }
      return [];
    }
    const eOAlvo = (c: CadastroDoAchado | null) => !!c && c.tipo === alvo.tipo && c.id === alvo.id;
    const duplicados = r.valor
      .filter((x) => x.tipo === 'duplicado' && x.b && (eOAlvo(x.a) || eOAlvo(x.b)))
      .map((x) => ({ x, outro: (eOAlvo(x.a) ? x.b : x.a) as CadastroDoAchado }));
    const trocados = r.valor.filter((x) => x.tipo === 'trocado' && eOAlvo(x.a));
    const correcoes: CorrecaoOferecida[] = [];
    // 17/12: "Tirar a foto" uma vez por cadastro (o do alvo pode estar em mais de um achado) e sem dois botões iguais.
    const fotoOferecida = new Set<string>();
    const titulos = new Set<string>();
    // M3: morador cuja conta também é de outro condomínio (ou sem como conferir): a foto do perfil da conta fica e
    // pode voltar pelo app, então a confirmação não promete "a foto não volta".
    const contaFora = new Set<number>();
    const contas = [...new Set(duplicados.flatMap(({ x }) => [x.a, x.b])
      .filter((c): c is CadastroDoAchado => !!c && c.tipo === 'morador' && Number(c.idUser) > 0)
      .map((c) => Number(c.idUser)))];
    await Promise.all(contas.map(async (idUser) => {
      const r = await comPrazo(() => usuarioTemVinculoEmOutroCondominio(this.prisma as any, idUser, idCondominio), PRAZO_CONSULTA_MS);
      if (!r.ok || r.valor) contaFora.add(idUser);
    }));
    const tirarFoto = (idAchado: number, c: CadastroDoAchado) => {
      const chave = `${c.tipo}:${c.id}`;
      if (fotoOferecida.has(chave) || !podeTirarFoto(c.tipo, this.prisma)) return;
      fotoOferecida.add(chave);
      let titulo = `Tirar a foto de ${rotuloDoCadastro(c)}`;
      if (titulos.has(titulo)) titulo = `${titulo} (${c.tipoTexto})`;
      titulos.add(titulo);
      const nome = String(c.nome ?? '').trim() || 'a pessoa';
      const fim = c.tipo === 'morador' && contaFora.has(Number(c.idUser)) ? 'A foto sai deste condomínio.' : 'A foto não volta.';
      correcoes.push({
        codigo: `tirar_foto:${idAchado}:${c.tipo}:${c.id}`,
        titulo,
        autonomia: 'confirmar',
        // M5: sem rosto, nem a saída pelo facial (quem está dentro sai pela portaria).
        confirmacao: `A foto de ${nome} sai do cadastro e o rosto sai dos faciais. O cadastro continua, mas sem entrar pelo ` +
          `rosto (nem para sair, se já estiver dentro). ${fim}`,
        executar: (q: QuemAge) => colecao.tirarFotoDoAchado(idCondominio, idAchado, { tipo: c.tipo, id: c.id }, q),
      });
    };
    for (const { x, outro } of duplicados) {
      const quem = rotuloDoCadastro(outro);
      const este = (eOAlvo(x.a) ? x.a : x.b) as CadastroDoAchado;
      const busca = (c: CadastroDoAchado) => `em ${menuDoCadastro(c)}, busque "${String(c.nome ?? '').trim()}"`;
      verificacoes.push(verif('rosto_duplicado', 'Possível cadastro duplicado', 'alerta',
        `O rosto deste cadastro é ${porcento(x.semelhanca)}% parecido com o de ${quem} (${outro.tipoTexto}). ` +
          'Pode ser a mesma pessoa com dois cadastros ou a foto errada num deles. Compare as duas fichas antes de ' +
          `mudar qualquer coisa; nada foi bloqueado nem juntado. Para comparar: ${busca(este)}; ${busca(outro)}.`));
      correcoes.push({
        codigo: `descartar_duplicado:${x.id}`,
        titulo: duplicados.length > 1 ? `Não é a mesma pessoa que ${quem} (tirar o aviso)` : 'Não é a mesma pessoa (tirar o aviso)',
        autonomia: 'confirmar',
        executar: () => colecao.descartarAchado(idCondominio, x.id),
      });
      // É a mesma pessoa: o porteiro escolhe qual cadastro está com a foto errada.
      tirarFoto(x.id, este);
      tirarFoto(x.id, outro);
    }
    for (const x of trocados) {
      // m2: abaixo do limiar a Amazon não devolve par (a semelhança vira 0): sem percentual, nunca "0% parecida".
      const comparacao = Number(x.semelhanca) < SEMELHANCA_MIN_MESMA_PESSOA
        ? 'A foto do cadastro não parece ser da mesma pessoa da foto aprovada no interfone.'
        : `A foto do cadastro não bate com a foto aprovada no interfone (${porcento(x.semelhanca)}% parecida).`;
      verificacoes.push(verif('rosto_trocado', 'Foto de outra pessoa', 'alerta',
        `${comparacao} Pode ser a foto de outra pessoa no cadastro.`));
      correcoes.push({
        codigo: `descartar_trocado:${x.id}`,
        titulo: 'A foto está certa (tirar o aviso)',
        autonomia: 'confirmar',
        executar: () => colecao.descartarAchado(idCondominio, x.id),
      });
    }
    return correcoes;
  }

  /** A conferência noturna (e com ela a coleção de rostos) está ligada no condomínio? Erro ou prazo → false. */
  private async varreduraLigada(idCondominio: number): Promise<boolean> {
    const r = await comPrazo(
      () => this.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { saude_varredura: true } }),
      PRAZO_CONSULTA_MS,
    );
    return r.ok && Number((r.valor as { saude_varredura?: unknown } | null)?.saude_varredura ?? 1) === 1;
  }

  /** Nome do condomínio para o título do push ("<Condomínio>: …"). */
  private async nomeCondominio(idCondominio: number): Promise<string> {
    const c = await this.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { nome: true } });
    return String(c?.nome ?? '').trim() || 'Condomínio';
  }

  /** R7: pede ao morador, pelo app, uma foto nova. Conta relida no condomínio; foto trocada no meio → não pede. */
  private pedirFotoNova(
    ctx: ContextoFicha, quem: QuemAge, idMorador: number, nome: string, fotoDoPedido: string | null, motivo: string, textoMotivo: string,
  ): Promise<{ ok: boolean; texto: string }> {
    const ref = refFoto(fotoDoPedido);
    return this.envios.enviar('foto_nova', { tipo: 'morador', id: idMorador }, { ...ctx, quem }, async () => {
      const m: any = await this.prisma.moradores.findFirst({
        where: { id: idMorador, id_condominio: ctx.idCondominio },
        select: { id_user: true, foto_pessoa: true },
      });
      if (!m?.id_user) return { resultado: 'falhou', texto: 'Não achei esse morador neste condomínio.' };
      if (refFoto(m.foto_pessoa) !== ref) return { resultado: 'falhou', texto: 'A foto do cadastro mudou depois da verificação; confira de novo.' };
      const cond = await this.nomeCondominio(ctx.idCondominio);
      const r = await this.notifications.enviarParaUsuario(
        m.id_user,
        `${cond}: foto nova para o reconhecimento facial`,
        `A portaria pediu uma foto nova: ${textoMotivo}. Abra o app > Perfil > Editar e troque a foto, de frente e com boa luz.`,
        { type: 'foto_refazer' },
      );
      const base = { idUser: m.id_user, ref, motivo };
      if (!r.aparelhos) return { ...base, resultado: 'sem_aparelho', texto: `${nome} não tem celular registrado no app; tire a foto no balcão.` };
      if (!r.entregues) return { ...base, resultado: 'falhou', texto: 'O pedido não chegou a nenhum celular; tente de novo em instantes ou tire a foto no balcão.' };
      return { ...base, resultado: 'enviado', texto: `Pedido enviado ao celular de ${nome}. Quando ${nome} trocar a foto no app, o rosto vai ao facial sozinho.` };
    }, ref);
  }

  /** R6: lembra o morador de responder sobre a biometria. Confere de novo a situação antes de enviar. */
  private lembrarBiometria(
    ctx: ContextoFicha, quem: QuemAge, idMorador: number, idUser: number, nome: string,
  ): Promise<{ ok: boolean; texto: string }> {
    return this.envios.enviar('lembrete_biometria', { tipo: 'morador', id: idMorador }, { ...ctx, quem }, async () => {
      const m: any = await this.prisma.moradores.findFirst({
        where: { id: idMorador, id_condominio: ctx.idCondominio },
        select: { id_user: true },
      });
      if (!m?.id_user || Number(m.id_user) !== idUser) return { resultado: 'falhou', texto: 'Não achei esse morador neste condomínio.' };
      const [s, ultimos] = await Promise.all([
        this.consentimentos.situacaoBiometria(idUser),
        lerBiometriaAutorizada(this.prisma, [idUser]),
      ]);
      // Recusa (mesmo em versão antiga da política) nunca recebe lembrete (R6).
      if (ultimos.get(idUser) === false) return { resultado: 'falhou', texto: `${nome} recusou a biometria no app; não mando lembrete.`, idUser };
      if (!s.precisaAceitar || s.revogadaPeloOperador || s.respondida) {
        return { resultado: 'falhou', texto: 'A situação da biometria mudou; confira de novo.', idUser };
      }
      const cond = await this.nomeCondominio(ctx.idCondominio);
      const r = await this.notifications.enviarParaUsuario(idUser, `${cond}: reconhecimento facial`, TEXTO_LEMBRETE_BIOMETRIA, { type: 'biometria_lembrete' });
      if (!r.aparelhos) return { resultado: 'sem_aparelho', texto: `${nome} não tem celular registrado no app.`, idUser };
      if (!r.entregues) return { resultado: 'falhou', texto: 'O lembrete não chegou a nenhum celular; tente de novo em instantes.', idUser };
      return { resultado: 'enviado', texto: `Lembrete enviado ao celular de ${nome}. A resposta aparece aqui quando ${nome} responder no app.`, idUser };
    });
  }

  private async regravar(
    tipo: TipoFotoFacial,
    id: number,
    nome: string,
    sincronizar: () => Promise<any>,
    quem: QuemAge,
  ): Promise<{ ok: boolean; texto: string }> {
    this.logger.log(`Regravando rosto (${id}) a pedido de ${quem.tipo}`);
    // Entrega A: avalia a foto atual antes (origem `salvar`, grava a caixa do rosto e `recortar = 1` no cache),
    // para o rosto regravado ir recortado. Nunca lança; sem base, falha ou além de PRAZO_FOTO_MS, regrava como
    // antes (a avaliação segue em segundo plano e o próximo sync já vai recortado).
    await comPrazo(() => this.facial.avaliarFotoAoSalvar(tipo, id), PRAZO_FOTO_MS);
    const r: any = await sincronizar();
    // Concluído pelas regras do sync: a pessoa não deve ter rosto agora e ele saiu (ou não havia).
    if (r?.ok && (r?.removed || r?.syncState === 'revoked')) {
      return { ok: true, texto: `Pelas regras do cadastro, ${nome} não deve ter rosto no facial agora; o rosto foi retirado dos faciais.` };
    }
    if (r?.ok && r?.syncState === 'inactive') {
      return { ok: false, texto: `Não regravei: ${nome} não tem visita valendo agora, então o rosto não vai ao facial.` };
    }
    if (r?.ok && r?.status === 'synced') {
      return { ok: true, texto: `Regravei o rosto de ${nome} nos faciais. Peça para tentar de novo em 1 minuto.` };
    }
    if (r?.reason === 'photo_unreachable') {
      return { ok: false, texto: 'Não consegui ler a foto do cadastro; tire uma foto nova.' };
    }
    if (r?.reason === 'remocao_pendente') {
      return {
        ok: false,
        texto: `Pelas regras do cadastro, ${nome} não deve ter rosto no facial agora, mas algum facial não respondeu para retirar; o sistema tenta de novo sozinho.`,
      };
    }
    if (r?.skipped) {
      if (r.reason === 'no_facial_devices') return { ok: false, texto: 'Não regravei: o condomínio não tem facial ativo.' };
      if (r.reason === 'integration_disabled' || r.reason === 'no_db') {
        return { ok: false, texto: 'Não regravei: a gravação no facial está indisponível agora.' };
      }
      return { ok: false, texto: `Não regravei: o cadastro de ${nome} mudou e o rosto não pode ir ao facial agora.` };
    }
    if (r?.status === 'error') {
      return { ok: false, texto: `O facial recusou a foto de ${nome}. Precisa de uma foto nova, de frente.` };
    }
    return { ok: false, texto: 'Não consegui gravar agora: algum facial não respondeu. O sistema tenta de novo sozinho.' };
  }
}
