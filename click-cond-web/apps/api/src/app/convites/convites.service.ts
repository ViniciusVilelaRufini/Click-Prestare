import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { executarComLock } from '../common/lock-distribuido';
import { assertTerminoNoTeto } from '../common/visita-passagem.util';
import { PREFIXOS_FOTO_CONVITE, StorageService } from '../common/storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  VisitantesService,
  parseLocalTimeToUTC,
  parseLocalTimeToUTCNullable,
} from '../visitantes/visitantes.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';

import { rotuloBloco } from '../common/rotulo-bloco.util';
/** Horas de validade do link. Depois disso ele não serve para mais nada. */
export const HORAS_DE_VALIDADE = 24;

/**
 * Teto de convites ativos por morador. Folgado de propósito: existe para o
 * recurso não virar canal de spam, não para limitar o morador de verdade.
 */
export const MAX_CONVITES_ATIVOS = 5;

const CONVITE_BASE_URL_PADRAO = 'https://www.prestarecondominios.com.br';

/**
 * Campos que o MORADOR completa ao confirmar — o visitante não tem como
 * saber o período da visita nem os dias em que um prestador volta.
 *
 * Todos opcionais por compatibilidade: a versão do app já publicada confirma
 * mandando corpo vazio.
 */
export interface ConfirmarExtras {
  data_hora_inicio?: string;
  data_hora_termino?: string;
  /** Só faz sentido para prestador; ignorado em visitante. */
  dias_semana?: string;
}

/**
 * 5 MB em BASE64 (não no arquivo original — base64 cresce ~33%). O cliente
 * redimensiona antes de enviar; este é o teto final.
 */
const MAX_FOTO_BYTES = 5 * 1024 * 1024;

/**
 * Só imagem, e só estes formatos.
 *
 * `StorageService.uploadDataUrl` tira o Content-Type da própria string e o
 * usa no objeto salvo. Sem esta trava, um token válido permite gravar
 * `data:text/html;base64,...` ou um SVG com script e obter uma URL
 * permanente, servida como HTML, no domínio público do storage — XSS
 * armazenado e hospedagem arbitrária em domínio do produto.
 */
const FOTO_MIME_PERMITIDO = /^data:image\/(jpeg|jpg|png|webp);base64,/i;

/**
 * Convite de visita preenchido pelo próprio visitante, por link.
 *
 * Esta é a PRIMEIRA superfície do sistema em que alguém sem conta grava dado
 * — até aqui, as únicas rotas públicas eram autenticação e webhooks de
 * pagamento. Três consequências que explicam as escolhas abaixo:
 *
 *  1. O token é guardado como hash (nunca em texto). Banco vazado não vira
 *     coleção de links utilizáveis.
 *  2. Token inválido, expirado e já usado produzem a MESMA resposta. Respostas
 *     distintas transformariam a rota num oráculo que confirma quais tokens
 *     existem.
 *  3. Nada disso escreve em `Visitantes`. Só a confirmação do morador escreve,
 *     e pelo `VisitantesService.create()`.
 */
/** Dias que um convite morto sobrevive antes do expurgo. */
export const DIAS_RETENCAO_CONVITE = 7;
/** Lote da retenção de convites; a passada laça até esvaziar (com teto de tempo). */
const LOTE_RETENCAO_CONVITES = 500;
/** Teto de tempo de uma passada da retenção de convites. */
const RETENCAO_CONVITES_TETO_MS = 5 * 60 * 1000;

@Injectable()
export class ConvitesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConvitesService.name);
  private retencaoTimer?: NodeJS.Timeout;
  private retencaoInterval?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly visitantes: VisitantesService,
    private readonly consentimentosTerceiros: ConsentimentosTerceirosService,
  ) {}

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    // Mesmo formato da retenção de visitantes: um disparo após o boot
    // assentar, depois tick horário com período mínimo de 24 h — a passada
    // que falhou ou parou no teto de tempo não marca o período e a próxima
    // hora continua.
    const tick = () =>
      void executarComLock(this.prisma, 'convites:retencao', () => this.rodarRetencaoAgendada(), {
        intervaloMinimoMs: 24 * 60 * 60 * 1000,
      });
    this.retencaoTimer = setTimeout(tick, 6 * 60 * 1000);
    this.retencaoInterval = setInterval(tick, 60 * 60 * 1000);
  }

  /** true = esvaziou (marca o período); false = falhou ou ficou pendente (a próxima hora tenta). */
  async rodarRetencaoAgendada(): Promise<boolean> {
    if (!this.prisma.isConnected) return false;
    try {
      return (await this.expurgarConvitesMortos()).completo;
    } catch (err: any) {
      this.logger.error(`Retenção de convites falhou: ${err?.message ?? err}`);
      return false;
    }
  }

  onModuleDestroy() {
    if (this.retencaoTimer) clearTimeout(this.retencaoTimer);
    if (this.retencaoInterval) clearInterval(this.retencaoInterval);
  }

  /**
   * Expurgo dos convites mortos (Art. 15 e 16 da LGPD).
   *
   * Sem isto, um convite preenchido que o morador nunca decidiu guardava
   * nome, CPF e foto PARA SEMPRE — e como `lerPublico` só serve convite com
   * status `aguardando`, ninguém mais olharia para aquela linha. Dado
   * esquecido não deixa de ser dado pessoal.
   *
   * Alvos: convites expirados (nunca preenchidos ou preenchidos e
   * abandonados) e recusados, passados [dias] do fim da validade. Convite
   * confirmado NÃO é apagado: ele virou `Visitantes`, e a linha guarda o
   * vínculo (`id_visitante`) que explica a origem daquele cadastro.
   */
  async tickRetencaoConvites(dias = DIAS_RETENCAO_CONVITE): Promise<number> {
    if (!this.prisma.isConnected) return 0;
    try {
      return (await this.expurgarConvitesMortos(dias)).total;
    } catch (err: any) {
      this.logger.error(`Retenção de convites falhou: ${err?.message ?? err}`);
      return 0;
    }
  }

  /**
   * Corpo da retenção, em lotes de LOTE_RETENCAO_CONVITES até esvaziar ou até
   * o teto de tempo (antes: 500 por dia, e o atraso só crescia). Roda pelo
   * menos um lote. Lança em erro.
   */
  async expurgarConvitesMortos(
    dias = DIAS_RETENCAO_CONVITE,
    tetoMs = RETENCAO_CONVITES_TETO_MS,
  ): Promise<{ total: number; completo: boolean }> {
    if (!this.prisma.isConnected) return { total: 0, completo: true };
    const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    const prazo = Date.now() + tetoMs;
    let total = 0;
    let completo = false;
    do {
      const mortos = await this.prisma.convites_Visita.findMany({
        where: {
          expira_em: { lte: limite },
          status: { in: ['aguardando', 'preenchido', 'recusado'] },
        },
        select: { id: true, foto_url: true },
        take: LOTE_RETENCAO_CONVITES,
      });
      if (mortos.length === 0) {
        completo = true;
        break;
      }

      for (const c of mortos) {
        await this.consentimentosTerceiros.descartarConvite(c.id).catch(() => undefined);
        if (c.foto_url && this.storage.enabled) {
          try {
            await this.storage.deleteUrl(c.foto_url, PREFIXOS_FOTO_CONVITE);
          } catch (err: any) {
            this.logger.warn(`Retenção: falha ao apagar foto do convite ${c.id}: ${err?.message ?? err}`);
          }
        }
      }

      const apagados = await this.prisma.convites_Visita.deleteMany({
        where: { id: { in: mortos.map((c) => c.id) } },
      });
      total += mortos.length;
      if (mortos.length < LOTE_RETENCAO_CONVITES) {
        completo = true;
        break;
      }
      // Lote cheio que não apagou nada: não gira em falso até o teto.
      if (Number(apagados?.count ?? 0) === 0) break;
    } while (Date.now() < prazo);

    if (total > 0) this.logger.log(`Retenção de convites: ${total} expurgado(s).`);
    return { total, completo };
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Só dígitos. "123.456.789-00" e "12345678900" têm de ser a mesma pessoa. */
  static normalizarCpf(valor: string): string {
    return (valor ?? '').replace(/\D/g, '');
  }

  /**
   * Valida CPF pelos dígitos verificadores.
   *
   * Sem isso, um dígito trocado cria uma "pessoa" nova no agrupamento por CPF
   * — o visitante recorrente vira dois cadastros e o terminal facial, dois
   * rostos.
   */
  static cpfValido(valor: string): boolean {
    const cpf = ConvitesService.normalizarCpf(valor);
    if (cpf.length !== 11) return false;
    if (/^(\d)\1{10}$/.test(cpf)) return false; // 111.111.111-11 e afins

    for (const [tamanho, posicao] of [[9, 10], [10, 11]] as const) {
      let soma = 0;
      for (let i = 0; i < tamanho; i++) {
        soma += Number(cpf[i]) * (posicao - i);
      }
      const resto = (soma * 10) % 11;
      const digito = resto === 10 ? 0 : resto;
      if (digito !== Number(cpf[tamanho])) return false;
    }
    return true;
  }

  // ===================== Morador gera =====================

  /**
   * Cria o convite e devolve o token em texto — única vez em que ele existe
   * fora do celular de quem recebe.
   *
   * Condomínio e apartamento saem do vínculo do morador, NUNCA do corpo da
   * requisição: aceitar do cliente permitiria convidar para a unidade alheia.
   * `idApartamento` (opcional) só ESCOLHE entre os vínculos do próprio morador
   * — quem tem duas unidades ou dois condomínios; unidade que não é dele é
   * recusada. Sem ele, a primeira unidade, como no app já publicado.
   */
  async gerar(user: JwtPayload, isPrestador: boolean, idApartamento?: number) {
    const idUsuario = Number(user?.user?.id ?? user?.sub);
    if (!idUsuario) throw new ForbiddenException('Sessão sem usuário.');

    const escolhida = idApartamento != null && Number(idApartamento) > 0 ? Number(idApartamento) : undefined;
    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: idUsuario, ...(escolhida !== undefined && { id_apto: escolhida }) },
      // Ordenado: sem isso, quem tem mais de uma unidade recebia um
      // apartamento escolhido pelo plano de execução do MySQL — e a tela não
      // diz para qual unidade o link foi gerado. Este módulo já teve
      // vazamento entre apartamentos; aqui o destino tem de ser previsível.
      orderBy: { id: 'asc' },
      // `id_apto`, não `id_apartamento` — é o nome real da coluna em
      // Apartamentos_Users. Pedir coluna inexistente faz o Prisma lançar.
      select: { id_apto: true, apartamento: { select: { id_condominio: true } } },
    });
    if (!vinculo?.apartamento) {
      throw new ForbiddenException(
        escolhida !== undefined
          ? 'Você não está vinculado a esta unidade.'
          : 'Só um morador vinculado a uma unidade pode gerar convite de visita.',
      );
    }

    const ativos = await this.prisma.convites_Visita.count({
      where: {
        id_usuario: idUsuario,
        status: { in: ['aguardando', 'preenchido'] },
        expira_em: { gt: new Date() },
      },
    });
    if (ativos >= MAX_CONVITES_ATIVOS) {
      throw new BadRequestException(
        `Você já tem ${MAX_CONVITES_ATIVOS} convites em aberto. ` +
          'Aguarde eles serem usados ou expirarem para gerar outro.',
      );
    }

    // Resolve a base antes de persistir para validar o override configurado.
    this.exigirBaseUrl();

    const token = randomBytes(32).toString('base64url');
    const expira = new Date();
    expira.setHours(expira.getHours() + HORAS_DE_VALIDADE);

    const convite = await this.prisma.convites_Visita.create({
      data: {
        token_hash: this.hash(token),
        id_condominio: vinculo.apartamento.id_condominio,
        id_apartamento: vinculo.id_apto,
        id_usuario: idUsuario,
        is_prestador: isPrestador ? 1 : 0,
        status: 'aguardando',
        expira_em: expira,
      },
    });

    // id_apartamento/id_condominio: para o app dizer para qual unidade o link foi gerado.
    return {
      id: convite.id,
      token,
      url: this.montarUrl(token),
      expira_em: expira,
      id_apartamento: vinculo.id_apto,
      id_condominio: vinculo.apartamento.id_condominio,
    };
  }

  /**
   * Monta o link completo. Quem decide o domínio é o SERVIDOR, não o app.
   *
   * Se o app montasse a URL, trocar de domínio exigiria uma release na loja e
   * conviveria com versões antigas apontando para o lugar errado — os links já
   * enviados por WhatsApp continuariam quebrados. Aqui é uma variável de
   * ambiente.
   */
  private exigirBaseUrl(): string {
    const baseConfigurada = (process.env.CONVITE_BASE_URL ?? '').trim().replace(/\/+$/, '');
    return baseConfigurada || CONVITE_BASE_URL_PADRAO;
  }

  private montarUrl(token: string): string {
    return `${this.exigirBaseUrl()}/?convite=${encodeURIComponent(token)}`;
  }

  // ===================== Visitante preenche (público) =====================

  /**
   * Busca o convite pelo token, recusando token inexistente, expirado ou já
   * usado com a MESMA mensagem — ver o item 2 do cabeçalho da classe.
   */
  private async exigirConviteAberto(token: string) {
    const convite = await this.prisma.convites_Visita.findUnique({
      where: { token_hash: this.hash(token ?? '') },
      include: {
        condominio: { select: { nome: true } },
        apartamento: { select: { apto: true, bloco: true } },
      },
    });

    const aberto =
      convite && convite.status === 'aguardando' && convite.expira_em > new Date();

    if (!aberto) {
      throw new NotFoundException('Este convite não está mais disponível.');
    }
    return convite;
  }

  /** Dados mínimos para desenhar a página. Não revela o morador. */
  async lerPublico(token: string) {
    const convite = await this.exigirConviteAberto(token);
    return {
      condominio: convite.condominio?.nome ?? '',
      unidade: convite.apartamento?.bloco
        ? `Apartamento ${convite.apartamento.apto} · ${rotuloBloco(convite.apartamento.bloco)}`
        : `Apartamento ${convite.apartamento?.apto ?? ''}`,
      is_prestador: convite.is_prestador === 1,
      expira_em: convite.expira_em,
    };
  }

  async responder(
    token: string,
    dados: { nome?: string; cpf?: string; foto?: string; aceite?: boolean; aceite_biometria?: boolean },
  ) {
    const convite = await this.exigirConviteAberto(token);

    const nome = (dados.nome ?? '').trim();
    if (nome.length < 3) {
      throw new BadRequestException('Informe seu nome completo.');
    }

    const cpf = ConvitesService.normalizarCpf(dados.cpf ?? '');
    if (!ConvitesService.cpfValido(cpf)) {
      throw new BadRequestException('CPF inválido.');
    }

    // Sem aceite não há prova de consentimento, e o que está sendo coletado é
    // CPF e foto de quem nem é usuário do sistema.
    if (dados.aceite !== true) {
      throw new BadRequestException('É preciso aceitar o uso dos dados para continuar.');
    }

    const foto = (dados.foto ?? '').trim();
    if (!foto) {
      throw new BadRequestException('Envie uma foto do seu rosto.');
    }
    if (!FOTO_MIME_PERMITIDO.test(foto)) {
      throw new BadRequestException('Envie uma foto em JPEG, PNG ou WebP.');
    }
    if (Buffer.byteLength(foto, 'utf8') > MAX_FOTO_BYTES) {
      throw new BadRequestException('Foto muito grande. Tente novamente com uma foto menor.');
    }

    const url = this.storage.enabled
      ? await this.storage.uploadDataUrl(foto, 'convites')
      : foto;

    const agora = new Date();
    // Preenchido, a validade passa a contar daqui: o morador tem o mesmo prazo
    // para decidir, mesmo quando o visitante preenche perto do fim do link.
    // Sem isto, o convite preenchido às 23 h do link não podia mais ser
    // confirmado e ficava em Pendentes até a retenção.
    const expiraDecisao = new Date(agora);
    expiraDecisao.setHours(expiraDecisao.getHours() + HORAS_DE_VALIDADE);
    // `status: 'aguardando'` no where fecha a corrida: dois envios simultâneos
    // do mesmo link, só um grava.
    const atualizados = await this.prisma.convites_Visita.updateMany({
      where: { id: convite.id, status: 'aguardando' },
      data: {
        nome,
        cpf,
        foto_url: url,
        aceite_em: agora,
        preenchido_em: agora,
        status: 'preenchido',
        expira_em: expiraDecisao,
      },
    });
    if (atualizados.count === 0) {
      throw new NotFoundException('Este convite não está mais disponível.');
    }

    // O texto do aceite cita o reconhecimento facial e a maioridade: é o
    // consentimento específico que a biometria exige (LGPD Art. 11). A página
    // antiga não mandava este campo — o aceite dela não vale para o facial.
    if (dados.aceite_biometria === true) {
      await this.consentimentosTerceiros.registrarConvite({
        idCondominio: convite.id_condominio,
        idConvite: convite.id,
        tipoPessoa: convite.is_prestador === 1 ? 'prestador' : 'visitante',
        doc: cpf,
      });
    }

    await this.avisarMorador(convite.id_usuario, nome, convite.is_prestador === 1, convite.id, convite.id_condominio);

    return { ok: true };
  }

  private async avisarMorador(
    idUsuario: number,
    nome: string,
    ehPrestador: boolean,
    idConvite?: number,
    idCondominio?: number | null,
  ) {
    try {
      // `sendPushNotification` recebe o TOKEN FCM do aparelho, não o id do
      // usuário — é preciso buscar. Mesmo padrão de areas-sociais.service.ts.
      const morador = await this.prisma.users.findUnique({
        where: { id: idUsuario },
        select: { fcm_token: true },
      });
      if (!morador?.fcm_token) {
        // Sem token o morador nunca instalou/abriu o app neste aparelho. O
        // convite continua esperando na tela dele; só não há como avisar.
        this.logger.log(`Convite preenchido, mas o morador ${idUsuario} não tem fcm_token.`);
        return;
      }

      await this.notifications.sendPushNotification(
        morador.fcm_token,
        ehPrestador ? 'Prestador preencheu o convite' : 'Visitante preencheu o convite',
        `${nome} enviou os dados. Confirme para liberar a entrada.`,
        // id e id_condominio: o app abre os convites no condomínio certo pelo push.
        {
          type: 'convite_visita',
          ...(idConvite ? { id: String(idConvite) } : {}),
          ...(idCondominio ? { id_condominio: String(idCondominio) } : {}),
        },
      );
    } catch (err: any) {
      // Push é aviso, não o canal de verdade: o convite continua esperando na
      // tela do morador. Falhar aqui não pode desfazer o preenchimento.
      this.logger.warn(`Convite preenchido mas push falhou: ${err?.message ?? err}`);
    }
  }

  // ===================== Morador decide =====================

  private async exigirConviteDoMorador(id: number, user: JwtPayload) {
    const idUsuario = Number(user?.user?.id ?? user?.sub);
    const convite = await this.prisma.convites_Visita.findUnique({ where: { id: Number(id) } });
    if (!convite || convite.id_usuario !== idUsuario) {
      // Mesma resposta para "não existe" e "é de outro morador".
      throw new NotFoundException('Convite não encontrado.');
    }
    return convite;
  }

  async listarPendentes(user: JwtPayload) {
    const idUsuario = Number(user?.user?.id ?? user?.sub);
    return this.prisma.convites_Visita.findMany({
      // Vencido não pode mais ser confirmado (confirmar recusa): não aparece como pendente.
      where: { id_usuario: idUsuario, status: 'preenchido', expira_em: { gt: new Date() } },
      orderBy: { preenchido_em: 'desc' },
      select: {
        id: true,
        nome: true,
        cpf: true,
        foto_url: true,
        is_prestador: true,
        preenchido_em: true,
      },
    });
  }

  /**
   * Confirma e cria o visitante PELO `create()` existente.
   *
   * Escrever direto em `Visitantes` seria mais curto e estaria errado: o
   * `create()` herda `foto_pessoa`, `foto_documento` e `face_id` quando o CPF
   * já é conhecido no condomínio. Sem ele, o mesmo visitante vira dois rostos
   * no terminal facial — defeito que só apareceria no prédio.
   */
  async confirmar(id: number, user: JwtPayload, extras: ConfirmarExtras = {}) {
    const convite = await this.exigirConviteDoMorador(id, user);
    if (convite.status !== 'preenchido' && !(convite.status === 'confirmado' && !convite.id_visitante)) {
      throw new BadRequestException('Este convite não está aguardando confirmação.');
    }

    // Preenchido há muito tempo e nunca decidido: CPF e foto antigos não
    // viram autorização válida meses depois.
    if (convite.expira_em < new Date()) {
      throw new BadRequestException(
        'Este convite expirou. Peça à pessoa para preencher um link novo.',
      );
    }

    // Saída antes da entrada gera uma autorização que nasce vencida: o
    // visitante chega e o acesso é negado sem ninguém entender por quê.
    const inicio = extras.data_hora_inicio ? parseLocalTimeToUTC(extras.data_hora_inicio) : null;
    const termino = extras.data_hora_termino ? parseLocalTimeToUTCNullable(extras.data_hora_termino) : null;
    if (inicio && termino && termino < inicio) {
      throw new BadRequestException('A saída não pode ser antes da entrada.');
    }
    // Segurança 11/12 (E2): teto de 365 dias, recusado antes de consumir o convite.
    assertTerminoNoTeto(termino);

    // Marca ANTES de criar o visitante para evitar concorrência.
    //
    // A segunda condição destrava convite órfão: se `visitantes.create` falhar
    // E o rollback do catch abaixo também falhar, o convite fica 'confirmado'
    // com id_visitante nulo para sempre, e o morador não consegue mais
    // autorizar. Mas esse é exatamente o estado da JANELA entre marcar e
    // anexar — sem o corte de tempo, duas confirmações simultâneas passavam as
    // duas e geravam DOIS PINs válidos para a mesma visita.
    //
    // Um minuto separa as duas situações com folga: a janela real é de
    // milissegundos, e um convite parado há um minuto não tem ninguém no meio
    // da operação.
    const limiteOrfao = new Date(Date.now() - 60_000);
    const marcado = await this.prisma.convites_Visita.updateMany({
      where: {
        id: convite.id,
        OR: [
          { status: 'preenchido' },
          { status: 'confirmado', id_visitante: null, respondido_em: { lt: limiteOrfao } },
        ],
      },
      data: { status: 'confirmado', respondido_em: new Date() },
    });
    if (marcado.count === 0) {
      throw new BadRequestException('Este convite já foi respondido.');
    }

    // Rosto no terminal só com o consentimento de biometria dado pelo próprio
    // visitante no link. Sem ele (página antiga ou convite anterior), segue
    // só com PIN, como antes.
    const biometriaAutorizada = await this.consentimentosTerceiros.conviteAutorizouBiometria(convite.id);

    let visitante: any;
    try {
      visitante = await this.visitantes.create(
        {
          nome: convite.nome ?? '',
          doc_identificacao: convite.cpf ?? undefined,
          foto_pessoa: convite.foto_url ?? undefined,
          id_apartamento: convite.id_apartamento,
          id_condominio: convite.id_condominio,
          is_visitante: convite.is_prestador === 1 ? 0 : 1,
          is_prestador: convite.is_prestador,
          data_hora_inicio: extras.data_hora_inicio,
          data_hora_termino: extras.data_hora_termino,
          dias_semana: convite.is_prestador === 1 ? extras.dias_semana : undefined,
          sem_facial: !biometriaAutorizada,
        } as any,
        user,
        // A foto é a que este serviço gravou no convite (só aceita data URL),
        // não um valor do cliente: a regra de arquivo do cliente não se aplica.
        { arquivosDoServidor: true },
      );

      // `id_visitante` não tem FK (nunca teve) e serve só de marcador
      // "este convite já virou cadastro" (ver `exigirConviteDoMorador`
      // acima). Com PESSOAS_MIGRATION_ENABLED='true', `visitante.id` é um id
      // de `Visitas`, não de `Visitantes` — o nome da coluna ficou
      // desatualizado, mas nada aqui faz JOIN contra `Visitantes` por ele
      // (só compara com null), então armazenar o id de `Visitas` é coerente
      // com o resto da Task 4: continua identificando "o registro que este
      // convite gerou", só que no espaço de id novo.
      await this.prisma.convites_Visita.update({
        where: { id: convite.id },
        data: { id_visitante: visitante?.id ?? null },
      });

      // O consentimento nasceu marcado com o convite; passa para a Pessoa.
      if (biometriaAutorizada && visitante?.id) {
        const visita = await this.prisma.visitas
          .findUnique({ where: { id: Number(visitante.id) }, select: { id_pessoa: true } })
          .catch(() => null);
        if (visita?.id_pessoa) {
          await this.consentimentosTerceiros.vincularConvite(convite.id, visita.id_pessoa);
        }
      }
    } catch (err) {
      // Se a criação falhar, reverte para 'preenchido' para não orfanar o convite
      await this.prisma.convites_Visita.update({
        where: { id: convite.id },
        data: { status: 'preenchido', respondido_em: null },
      }).catch(() => {});
      throw err;
    }

    return visitante;
  }

  /**
   * Recusa e APAGA A FOTO na hora.
   *
   * Dado de quem não foi autorizado a entrar não fica guardado esperando um
   * job de limpeza rodar.
   */
  async recusar(id: number, user: JwtPayload) {
    const convite = await this.exigirConviteDoMorador(id, user);
    if (convite.status !== 'preenchido') {
      throw new BadRequestException('Este convite não está aguardando confirmação.');
    }

    // Guarda a URL ANTES: o updateMany abaixo zera `foto_url`, e ler o campo
    // depois passa a depender de o objeto em memória não ser o mesmo que o
    // do banco — detalhe do driver, não garantia.
    const fotoParaApagar = convite.foto_url;

    // Ganha a corrida primeiro; só então apaga a foto. Apagar antes deixaria
    // uma confirmação simultânea com um visitante apontando para um objeto
    // que não existe mais.
    const marcado = await this.prisma.convites_Visita.updateMany({
      where: { id: convite.id, status: 'preenchido' },
      data: { status: 'recusado', respondido_em: new Date(), foto_url: null },
    });
    if (marcado.count === 0) {
      throw new BadRequestException('Este convite já foi respondido.');
    }

    // Visita não confirmada: o consentimento de biometria sai junto com a foto.
    await this.consentimentosTerceiros.descartarConvite(convite.id).catch((err: any) =>
      this.logger.warn(`Falha ao apagar consentimento do convite ${convite.id}: ${err?.message ?? err}`),
    );

    if (fotoParaApagar && this.storage.enabled) {
      try {
        await this.storage.deleteUrl(fotoParaApagar, PREFIXOS_FOTO_CONVITE);
      } catch (err: any) {
        this.logger.warn(`Falha ao apagar foto de convite recusado: ${err?.message ?? err}`);
      }
    }

    return { ok: true };
  }
}
