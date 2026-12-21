import { carimbarVersaoSessao } from './sessao-versao.util';
import { comRostoOuCredencial, pessoasDasVisitasComCredencial } from '../facial/credenciais-facial.repo';
import { apagarAparelhosDaConta } from './aparelhos-da-conta.util';
import { RevogarAcessosDoMoradorService } from '../moradores/revogar-acessos-do-morador.service';
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { mascararLogin } from './mascarar-login.util';
import { JwtService } from '@nestjs/jwt';
import { hojeBrasilia, intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { chaveUnidade, normalizarBloco, rotuloBloco } from '../common/rotulo-bloco.util';
import { contaVeComunicado } from '../comunicados/visibilidade';
import type { Unidade } from '../comunicados/destinatarios.util';
import { PrismaService } from '../prisma/prisma.service';
import { SuperlogicaWriteService } from '../superlogica/superlogica-write.service';
import { MailService } from '../common/mail/mail.service';
import { validarPlaca } from '../common/placa.util';
import { validarCodigoTag } from '../common/tag-codigo.util';
import { assertTagNaoEmUso } from '../common/tag-em-uso.util';
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { JwtPayload } from './jwt-payload.interface';
import { type Gravados, StorageService } from '../common/storage/storage.service';
import { PREFIXOS_FOTO_CONTA, apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FacialService } from '../facial/facial.service';
import { refFoto } from '../diagnostico/envios.service';
import { TenantAccessService, ehFuncionarioDoApp, type PermissaoFuncionario } from './tenant-access.service';
import { MSG_CONTA_DE_OUTRO_CONDOMINIO, ehVinculoUnidadeRepetido, usuarioTemVinculoEmOutroCondominio, usuarioTemVinculoNoCondominio, usuariosComVinculoEmOutroCondominio } from '../common/vinculos-usuario.util';
import { contaSoDaEquipeDoCondominio } from './conta-so-de-equipe.util';
import { MSG_SENHA_FRACA, senhaFraca } from './senha-fraca.util';
import { contaDoLoginNaEquipe, tirarContaDaEquipe } from './revogacao-conta-equipe.util';
import { MSG_FUNCIONARIO_DESATIVADO, limparCacheLoginPortariaDesativado, loginPortariaDesativadoNoCondominio } from './login-portaria-desativado.util';
import { ehLoginDoPrestador, nomeNormalizado } from '../prestadores/login-do-prestador.util';
import { AuditoriaService, type RegistrarAuditoriaDto } from '../auditoria/auditoria.service';
import { lerPermissoesSalvas } from '../prestadores/permissoes-salvas.util';
import { idUsuarioDoToken } from './usuario-do-token.util';
import { MSG_CONTA_SO_POR_CPF, contaCasaComEmail, contaOrfaAutocriada, contaTemVinculoEmOutroCondominioValido, invalidarPosseDaConta } from '../common/adocao-conta.util';
import { momentoTrocaSenha } from './senha-alterada.util';
import { assertEmailNaoReservado } from '../common/email-reservado.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CardAoVivoService } from '../card-ao-vivo/card-ao-vivo.service';
import { WalletService } from '../wallet/wallet.service';
import { revogarCredenciaisDaConta } from '../credenciais/credencial-morador-vigencia.util';
import { GuaritaOperacoesService } from '../guarita/guarita-operacoes.service';
import {
  ESTADOS_TAG_COM_OPERACAO_PENDENTE,
  ESTADO_TAG,
  MSG_TAG_AUSENTE_DO_GUARITA,
  MSG_TAG_COM_OPERACAO_PENDENTE,
} from '../guarita/guarita.constantes';
import { temaValido } from '../card-ao-vivo/conteudo';
import { camposDoAlarme } from './alarme-aparelho.util';
import { assertStaff, assertSindico, assertSindicoEstrito, assertOperador, isOperador, isSindicoEstrito } from './tenant.util';
import { ApartamentosService } from '../apartamentos/apartamentos.service';
import { calcularIdade, temTermoResponsavel, validarBiometria, validarMaioridade } from '../common/idade.util';
import { POLITICA_VERSAO, REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { MfaService, MSG_CONFIRME_EMAIL, emailNaoConfirmado } from './mfa/mfa.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { wherePessoaDoEvento } from '../common/evento-acesso.util';
import { gerarPinUnicoVisita, visitaParaNovaPassagem } from '../common/visita-passagem.util';
import { parseLocalTimeToUTC } from '../visitantes/visitantes.service';
import { assertPrazoVagaVisitante, vagaVencida, whereOutraVagaVigenteDoVisitante, whereVagaVigente } from '../vagas/vaga-vigente.util';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { subirAnexosOcorrencia } from '../ocorrencias/anexos-ocorrencia.util';
import { autorOcorrencia } from '../ocorrencias/autor-ocorrencia.util';
import { STATUS_SOLUCIONADO } from '../common/status-ocorrencia.util';
import { normalizarTipoVinculo } from '../common/tipo-vinculo.util';
import { fotoDoEvento } from '../dashboard/evento-facial.util';
import { fotosDaEntradaPeloInterfone, metodoDaCategoriaInterfone, rotuloMetodoInterfone, type MetodoInterfone } from '../common/entrada-interfone.util';
import { AUTORIZACAO_EXPIRACAO_MS } from '../common/autorizacao-expiracao';
import { promoverAparelhoMaisRecente } from '../notifications/aparelho-principal.util';

/** Senha atual errada na troca de e-mail do perfil: 10 falhas em 10 min travam a conta por 10 min. */
const MAX_FALHAS_SENHA_PERFIL = 10;
const JANELA_FALHAS_SENHA_PERFIL_MS = 10 * 60_000;

/**
 * "Meus eventos" do morador: visita sem saída e sem término agendado não fica aberta até agora. A janela
 * dela termina 24 h depois da entrada (ou do início, sem entrada): cobre a visita/serviço de um dia, inclusive
 * o pernoite, e a saída esquecida pela portaria. Serviço de vários dias tem término agendado, que vale antes
 * do teto. Passagens da mesma Pessoa depois disso são de outra visita (possivelmente a outra unidade).
 */
const TETO_JANELA_VISITA_SEM_FIM_MS = 24 * 60 * 60 * 1000;
/** Eventos faciais de visitantes no feed do morador, e a margem buscada antes do filtro da janela. */
const MAX_EVENTOS_VISITANTES_FEED = 40;
const BUSCA_EVENTOS_VISITANTES_FEED = 200;

/**
 * Foto do signup público de síndico (pentest P-09). Só data URL de imagem
 * jpeg/png/webp de até 5 MB em base64 (o mesmo teto do convite público).
 * Qualquer outro tipo que o StorageService aceitaria (PDF, planilha, texto)
 * ou acima do teto é recusado com 400; URL comum é ignorada (não vira avatar
 * apontando para servidor de terceiros). Devolve a foto a subir, ou null.
 */
const MAX_FOTO_SIGNUP_BYTES = 5 * 1024 * 1024;
const FOTO_SIGNUP_MIME = /^data:image\/(jpeg|jpg|png|webp);base64,/i;

/**
 * Foto para listas do app (ex.: "Meus eventos"): só quando é um link. Registros
 * antigos guardam a imagem inteira em base64, pesada demais para ir em cada
 * item do feed.
 */

/**
 * Método do evento sintético do feed (entrada/saída gravada na visita, sem evento do facial). A
 * entrada da visita da portaria virtual é a abertura pelo pedido (bancada 29/11 tarde: aparecia
 * "PIN / Manual"): 'portaria_virtual', que o app mostra como "Portaria" (valor fora da lista). A
 * saída e o resto continuam 'pin'.
 */
function metodoDaEntradaManual(evento: 'entrada' | 'saida', metodoInterfone: MetodoInterfone | null): string {
  return evento === 'entrada' && metodoInterfone ? metodoInterfone : 'pin';
}

/**
 * Rótulo do método para o app (onda DADOS item 5): a entrada pelo interfone diz "Portaria virtual",
 * "Portaria" ou "Morador". Null nos demais (o app usa o próprio mapa de `tipo_dispositivo`).
 */
function rotuloDoMetodoNoFeed(tipoDispositivo: string | null | undefined): string | null {
  return tipoDispositivo === 'portaria_virtual' || tipoDispositivo === 'portaria_interfone' || tipoDispositivo === 'morador_interfone'
    ? rotuloMetodoInterfone(tipoDispositivo)
    : null;
}

/**
 * `id_visita` de cada item do feed: a visita que o app abre em GET /visitantes/:id. Só visitas
 * DENTRO do escopo de quem consulta (`noEscopo`). Chave pelos dois espaços de id que o facial
 * grava: o id da visita (ela mesma) e o id da Pessoa (a visita mais recente dela no escopo).
 */
function mapaVisitaDoFeed<V extends { id: number; id_pessoa_alt?: number }>(
  visitors: V[],
  noEscopo: (v: V) => boolean,
): Map<number, number> {
  const porPessoa = new Map<number, number>();
  const porVisita = new Map<number, number>();
  for (const v of visitors) {
    if (!noEscopo(v)) continue;
    porVisita.set(v.id, v.id);
    if (v.id_pessoa_alt != null) {
      const atual = porPessoa.get(v.id_pessoa_alt);
      if (atual == null || v.id > atual) porPessoa.set(v.id_pessoa_alt, v.id);
    }
  }
  // O id da própria visita vale mais que o palpite pela Pessoa.
  return new Map([...porPessoa, ...porVisita]);
}

type PessoaDoEventoNoFeed = {
  id_pessoa?: number | null; id_visita?: number | null; id_pessoa_ref?: number | null; id_visitante?: number | null; id_morador?: number | null;
};

/** O id do morador do evento: coluna tipada; sem ela, o legado (`tipo_pessoa='morador'` + `id_pessoa`). */
function idMoradorDoEvento(e: PessoaDoEventoNoFeed & { tipo_pessoa?: string | null }): number | null {
  if (e.id_morador != null) return e.id_morador;
  return e.tipo_pessoa === 'morador' && e.id_pessoa != null ? e.id_pessoa : null;
}

/** Id que acha a visita/Pessoa do evento nos mapas do feed: coluna tipada primeiro, legado quando NULL. */
function idVisitanteDoEvento(e: PessoaDoEventoNoFeed): number | undefined {
  return e.id_visita ?? e.id_pessoa_ref ?? e.id_visitante ?? e.id_pessoa ?? undefined;
}

/** Ids do evento para o dedup com a entrada manual: os tipados; só sem nenhum, o `id_pessoa` legado. */
function idsDoEventoParaDedup(e: PessoaDoEventoNoFeed): number[] {
  const tipados = [e.id_visita, e.id_pessoa_ref, e.id_visitante].filter((n): n is number => n != null);
  if (tipados.length) return tipados;
  return e.id_pessoa != null ? [e.id_pessoa] : [];
}

export function linkDaFoto(...fotos: (string | null | undefined)[]): string | null {
  for (const f of fotos) {
    const v = typeof f === 'string' ? f.trim() : '';
    if (/^https?:\/\//i.test(v)) return v;
  }
  return null;
}

export function fotoDoSignup(photo: unknown, ehDataUrl: (v: string) => boolean): string | null {
  if (typeof photo !== 'string' || photo === '') return null;
  if (!ehDataUrl(photo)) return null;
  if (!FOTO_SIGNUP_MIME.test(photo)) {
    throw new BadRequestException('A foto precisa ser uma imagem JPEG, PNG ou WebP.');
  }
  if (Buffer.byteLength(photo, 'utf8') > MAX_FOTO_SIGNUP_BYTES) {
    throw new BadRequestException('A foto é grande demais. Envie uma imagem de até 5 MB.');
  }
  return photo;
}

// Mensagem única do signup público: não revela se foi o CPF ou o e-mail que já existe.
// Toda falha de validarCodigoRedefinicao responde igual (ticket falso, expirado, código errado, esgotado).
const MSG_CODIGO_INVALIDO = 'Código incorreto ou expirado. Confira o código ou solicite um novo.';
const MSG_SIGNUP_GENERICA =
  'Não foi possível concluir o cadastro com esses dados. Se você já tem conta, entre ou recupere a senha.';

/**
 * Estado da tag no Guarita como o app o vê (campos opcionais; app 1.2.49
 * ignora). `conflito` sai como `falhou` com explicação; `ausente` e
 * `a_vincular` (coisas do console) não são enviados; tag sem Guarita, nada.
 */
export function camposGuaritaParaApp(tag: any): Record<string, string | boolean | null> {
  if (!tag || tag.id_device == null || !tag.guarita_estado) return {};
  const estado: string = tag.guarita_estado;
  // Coisas só do console: o app não as conhece.
  if (estado === 'ausente' || estado === 'a_vincular' || estado === 'remocao_falhou') return {};
  if (estado === 'conflito') {
    return {
      guarita_estado: 'falhou',
      guarita_erro: 'Este código já está em uso em outra unidade. Procure a portaria.',
      guarita_vale_no_portao: false,
    };
  }
  // Sem confirmação do Guarita: para o morador, ainda está a caminho.
  if (estado === 'incerto') return { guarita_estado: 'pendente', guarita_erro: null, guarita_vale_no_portao: false };
  return {
    guarita_estado: estado,
    guarita_erro: tag.guarita_erro ?? null,
    // "gravado" ainda não vale no portão (falta o 29): só "ativo" vale.
    guarita_vale_no_portao: estado === 'ativo',
  };
}

/**
 * Auditoria das rotas do app: o token do app não traz id_condominio, então o AuditInterceptor não grava
 * nada nelas. O service grava em cada condomínio do vínculo da pessoa, até este teto (uma conta com
 * vínculo em muitos prédios não vira uma rajada de INSERTs por login).
 */
const MAX_CONDOMINIOS_AUDITORIA_APP = 10;
/**
 * 14/12: teto de aparelhos por usuário (celular, tablet, iPhone e Android,
 * emulador). Acima disso sai o que não abre o app há mais tempo.
 */
const MAX_APARELHOS_POR_USUARIO = 5;

export { mascararLogin };

/** Descrição fixa do `LOGIN_FALHA` do app em audit_logs (a ficha `app` da IA de diagnóstico conta por ela). */
export const DESCRICAO_LOGIN_FALHA_APP = 'Tentativa de login com senha incorreta no app';
/** Início da descrição do `LOGIN` do app em audit_logs ("Login no app (morador)"). */
export const PREFIXO_LOGIN_APP = 'Login no app';

@Injectable()
export class MobileAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly storage: StorageService,
    private readonly facial: FacialService,
    private readonly tenant: TenantAccessService,
    private readonly financeiro: FinanceiroService,
    private readonly apartamentos: ApartamentosService,
    private readonly notifications: NotificationsService,
    private readonly superlogicaWrite: SuperlogicaWriteService,
    @Optional() private readonly mfa?: MfaService,
    // Card ao vivo da portaria remota: logout encerra os cards abertos.
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
    // Passe da carteira: excluir o morador ou a conta revoga os passes.
    @Optional() private readonly wallet?: WalletService,
    // Registro das mudanças na equipe da portaria (ativar/desativar, turno) feitas pelo console.
    @Optional() private readonly auditoria?: AuditoriaService,
    // Módulo Guarita: tag vinculada no app fica aguardando aprovação; veículo/morador/conta
    // excluídos tiram os dispositivos do Guarita. Sem Guarita no condomínio, nada muda.
    @Optional() private readonly guarita?: GuaritaOperacoesService,
    // Saída da unidade / conta excluída: revoga visitas, vagas e convites que o morador cadastrou nela.
    @Optional() private readonly revogador?: RevogarAcessosDoMoradorService,
  ) {}

  /** Estado entre instâncias (trava da senha do perfil); criado sob demanda. */
  private estadoCompartilhado?: EstadoCompartilhado;
  private get estado(): EstadoCompartilhado {
    return (this.estadoCompartilhado ??= new EstadoCompartilhado(this.prisma));
  }

  private readonly logger = new Logger(MobileAuthService.name);

  /**
   * Uma linha de auditoria por condomínio (sem repetir, sem id inválido — audit_logs.id_condominio é
   * NOT NULL e 0 não é condomínio —, no máximo MAX_CONDOMINIOS_AUDITORIA_APP). Nunca lança: o registrar já
   * engole erro de banco e o que escapar vira warn. O IP vem do contexto da requisição (registrar).
   */
  private async auditarNoApp(
    condominios: Iterable<number | null | undefined>,
    dados: Omit<RegistrarAuditoriaDto, 'id_condominio'>,
  ): Promise<void> {
    if (!this.auditoria) return;
    const ids = [...new Set([...condominios].map((c) => Number(c)).filter((c) => Number.isInteger(c) && c > 0))].slice(
      0,
      MAX_CONDOMINIOS_AUDITORIA_APP,
    );
    await Promise.all(
      ids.map(async (id) => {
        try {
          await this.auditoria!.registrar({ ...dados, id_condominio: id });
        } catch (e: any) {
          this.logger.warn(`Auditoria do app não gravada (${dados.acao} ${dados.modulo}, condomínio ${id}): ${e?.message ?? e}`);
        }
      }),
    );
  }

  /**
   * Login e senha errada do app. Sem await de propósito (mesmo motivo do auditarLogin do console): a resposta de
   * "senha errada" não pode demorar mais que a de "conta inexistente" por causa de um INSERT, nem o login falhar
   * porque o log falhou. Nunca recebe a senha: só o login digitado na falha, mascarado (quem digita a senha no
   * campo de login não a deixa no log).
   */
  private auditarLoginApp(
    acao: 'LOGIN' | 'LOGIN_FALHA',
    papel: 'síndico' | 'morador' | 'funcionário',
    condominios: Iterable<number | null | undefined>,
    conta: { id: number | null; nome?: string | null; email?: string | null; tipo?: 'user' | 'funcionario_portaria' },
    login: string,
  ): void {
    void this.auditarNoApp(condominios, {
      usuario_nome: conta.nome?.trim() || 'Usuário do app',
      usuario_email: conta.email?.trim() || undefined,
      // Rota pública: não há req.user para o registrar tirar o autor.
      autor_id: conta.id,
      autor_tipo: conta.tipo ?? 'user',
      acao,
      modulo: 'auth',
      entidade_id: conta.id ?? undefined,
      descricao: acao === 'LOGIN' ? `${PREFIXO_LOGIN_APP} (${papel})` : DESCRICAO_LOGIN_FALHA_APP,
      detalhes: acao === 'LOGIN' ? { metodo: 'senha', app: true } : { metodo: 'senha', app: true, login: mascararLogin(login) },
    }).catch(() => undefined);
  }

  /** Conta inexistente não tem condomínio para gravar em audit_logs: fica no log do servidor, login mascarado. */
  private avisarLoginContaInexistente(papel: string, login: string): void {
    this.logger.warn(`LOGIN_FALHA_CONTA_INEXISTENTE app=${papel} login=${mascararLogin(login)}`);
  }

  /** Condomínios de todos os vínculos da conta (síndico, morador, unidade, equipe). Leitura com erro conta como vazia. */
  private async condominiosDaConta(idUser: number): Promise<number[]> {
    const ler = async (f: () => Promise<any[]>): Promise<any[]> => {
      try {
        return (await f()) ?? [];
      } catch {
        return [];
      }
    };
    const [s, m, a, f] = await Promise.all([
      ler(() => this.prisma.sindicos_Condominios.findMany({ where: { id_user: idUser }, select: { id_condominio: true } })),
      ler(() => this.prisma.moradores.findMany({ where: { id_user: idUser }, select: { id_condominio: true } })),
      ler(() =>
        this.prisma.apartamentos_Users.findMany({
          where: { id_user: idUser },
          select: { apartamento: { select: { id_condominio: true } } },
        }),
      ),
      ler(() => this.prisma.funcionarios.findMany({ where: { id_user: idUser }, select: { id_condominio: true } })),
    ]);
    const ids = [...s, ...m, ...f].map((v) => v?.id_condominio).concat(a.map((v) => v?.apartamento?.id_condominio));
    return [...new Set(ids.map(Number).filter((c) => Number.isInteger(c) && c > 0))];
  }

  /** Nome de quem fez a ação, pelo token do app. */
  private nomeDoToken(user: JwtPayload | undefined, padrao: string): string {
    const u: any = user;
    return String(u?.nome || u?.user?.nome || u?.user?.name || padrao);
  }

  /**
   * Normaliza o vínculo (tipo) do morador para o vocabulário canônico:
   * 'proprietario' | 'inquilino' | 'membro'. Trata dados legados/sujos:
   * 'Proprietário'/'morador'/null/'' → 'proprietario'; 'dependente' → 'membro'.
   * Usado para comparar tipos de forma robusta a acento/caixa.
   */
  private normalizeTipo(raw: string | null | undefined): 'proprietario' | 'inquilino' | 'membro' {
    return normalizarTipoVinculo(raw);
  }

  private parseDate(dateStr: string | Date | null | undefined): Date | null {
    if (!dateStr) return null;
    if (dateStr instanceof Date) return dateStr;
    const s = String(dateStr).trim();
    if (!s || s === 'null' || s === 'undefined') return null;

    if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) {
      const parts = s.split(' ')[0].split('/');
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const year = parseInt(parts[2], 10);
      const parsed = new Date(year, month, day);
      if (!isNaN(parsed.getTime())) {
        return parsed;
      }
    }

    const parsed = new Date(s);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  /**
   * @param idRegistro id da linha dona do hash: Users.id, ou Funcionarios_Portaria.id quando `tabela`
   *   é 'funcionarios_Portaria'. A migração MD5→bcrypt grava NA tabela de onde o hash veio — gravar em
   *   Users com o id de um porteiro trocava a senha de outra pessoa (outra numeração).
   */
  private async verifyPassword(
    senhaRaw: string,
    stored: string | null | undefined,
    idRegistro: number,
    tabela: 'users' | 'funcionarios_Portaria' = 'users',
  ): Promise<boolean> {
    if (!stored) return false;

    if (stored.startsWith('$2')) {
      return bcrypt.compare(senhaRaw, stored);
    }

    const md5Password = createHash('md5').update(senhaRaw).digest('hex');
    const isMatch = stored === md5Password;

    if (isMatch) {
      try {
        const newHash = await bcrypt.hash(senhaRaw, 10);
        if (tabela === 'funcionarios_Portaria') {
          await this.prisma.funcionarios_Portaria.update({
            where: { id: idRegistro },
            data: { password: newHash },
          });
        } else {
          await this.prisma.users.update({
            where: { id: idRegistro },
            data: { password: newHash },
          });
        }
      } catch (e) {
        // Falha na migração não deve bloquear o login
      }
    }

    return isMatch;
  }

  /**
   * Condomínio fora do ar não oferece acesso pelo app (a web já corta no login). Recebe os vínculos do
   * usuário já com `condominio.ativo` e `condominio.aprovado_em`: se há vínculos e TODOS são de condomínio
   * inativo, recusa. Com ao menos um ativo entra — os inativos nem aparecem nas listas (list-condominios) e
   * assertCondominio os nega. Sem vínculo algum, mantém o comportamento anterior.
   * Inativo sem `aprovado_em` é autocadastro aguardando aprovação ("em análise"); com `aprovado_em` foi
   * desativado depois no CRM ("suspenso"). Qualquer suspenso na lista prevalece sobre o "em análise".
   */
  private recusarSeSoCondominiosInativos(vinculos: Array<{ condominio?: { ativo: number; aprovado_em?: Date | null } | null } | null | undefined> | undefined) {
    const lista = (vinculos ?? []).filter((v): v is { condominio?: { ativo: number; aprovado_em?: Date | null } | null } => !!v);
    if (lista.length === 0) return;
    if (lista.every((v) => v.condominio != null && Number(v.condominio.ativo) !== 1)) {
      if (lista.every((v) => v.condominio!.aprovado_em === null)) {
        throw new UnauthorizedException('Seu condomínio está em análise. Avisaremos quando o acesso for liberado.');
      }
      throw new UnauthorizedException('O acesso deste condomínio está suspenso. Fale com a administração.');
    }
  }

  // ==========================================
  // SÍNDICO
  // ==========================================
  async loginSindico(login: string, senhaRaw: string, deviceToken?: string) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível. Tente novamente em instantes.');
    }

    // Corpo da rota sem DTO: objeto em `login` viraria filtro do Prisma.
    if (typeof login !== 'string' || typeof senhaRaw !== 'string' || !login.trim()) {
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    const user = await this.prisma.users.findFirst({
      where: { login },
      include: {
        sindicos: true,
        sindicosCondominios: { select: { id_condominio: true, condominio: { select: { ativo: true, aprovado_em: true } } } },
      },
    });

    if (!user || !user.sindicos || user.sindicos.length === 0) {
      this.avisarLoginContaInexistente('sindico', login);
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    const isMatch = await this.verifyPassword(senhaRaw, user.password, user.id);
    const condominiosDoSindico = (user.sindicosCondominios ?? []).map((v) => v?.id_condominio);
    const contaSindico = { id: user.id, nome: user.sindicos[0]?.name, email: user.email };

    if (!isMatch) {
      this.auditarLoginApp('LOGIN_FALHA', 'síndico', condominiosDoSindico, contaSindico, login);
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    this.recusarSeSoCondominiosInativos(user.sindicosCondominios);

    // Conta do signup público que ainda não confirmou o e-mail: nunca token; só um código novo
    // (decisão do dono 11/12). Aparelho "confiável" não pula: a confirmação é da conta, não do aparelho.
    if (emailNaoConfirmado(user)) {
      const emailConta = this.emailDoSindico(user);
      if (!this.mfa || !emailConta) throw new UnauthorizedException(MSG_CONFIRME_EMAIL);
      return this.mfa.desafioConfirmacaoEmail({ id: user.id, email: emailConta, name: user.sindicos[0]?.name || 'Síndico' });
    }

    // Se o serviço de MFA estiver ativo, valida se o aparelho é confiável
    if (this.mfa) {
      const isTrusted = await this.mfa.isDeviceTrusted(user.id, deviceToken);
      if (!isTrusted) {
        const sindico = user.sindicos[0];
        const email = (sindico?.email?.trim() && sindico.email.includes('@'))
          ? sindico.email.trim()
          : (user.email?.trim() && user.email.includes('@'))
            ? user.email.trim()
            : (user.login?.trim() && user.login.includes('@'))
              ? user.login.trim()
              : '';

        if (!email) {
          throw new BadRequestException(
            'Não há um e-mail válido vinculado a este cadastro de Síndico para envio do código de segurança de 2 etapas. Atualize o e-mail no painel.',
          );
        }

        return this.mfa.createChallenge({
          id: user.id,
          email,
          name: sindico.name || 'Síndico',
        });
      }
    }

    const sindico = user.sindicos[0];
    const userObj = { id: user.id, name: sindico.name, photo: user.photo ?? '' };
    const payload = { sub: user.id, nome: sindico.name, typeAccess: 'Sindico', user: userObj };

    const token = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
    // Só com a sessão emitida. Aparelho não confiável cai no desafio de MFA acima: o LOGIN dele seria na
    // conferência do código: o MfaController (POST /auth/mfa/verify) grava LOGIN/LOGIN_FALHA.
    this.auditarLoginApp('LOGIN', 'síndico', condominiosDoSindico, contaSindico, login);
    return { token, user: userObj };
  }

  /**
   * Converte a foto recebida do app em algo que caiba na coluna.
   *
   * `Users.photo` é VarChar(500) e guarda URL — o app manda a imagem como
   * data URL base64, que tem dezenas de milhares de caracteres. Gravar direto
   * estourava o banco e a tela "Editar Dados" mostrava o erro cru do Prisma
   * ("value too long for the column's type. Column: photo"), sem salvar nada.
   *
   * Devolve `undefined` quando não há nada a alterar, para o chamador manter a
   * foto atual em vez de apagá-la.
   *
   * URL do bucket só passa se for a foto já gravada (`gravados`): a saída da
   * API assina qualquer URL do bucket, e aceitar uma qualquer daria link novo
   * para o arquivo de outra pessoa (StorageService.exigirArquivoDoRegistro).
   */
  private async normalizarFoto(
    photo: string | undefined,
    prefix: string,
    gravados: Gravados,
  ): Promise<string | undefined> {
    if (photo === undefined) return undefined;
    if (photo === null || photo === '') return '';
    if (!this.storage.isDataUrl(photo)) {
      await this.storage.exigirArquivoDoRegistro(photo, gravados);
      return photo; // já é URL
    }

    const url = await this.storage.uploadDataUrl(photo, prefix, 'profile');

    // Storage desligado devolve o próprio data URL. Preferimos manter a foto
    // anterior a derrubar o salvamento inteiro do perfil por causa da imagem.
    if (!url || this.storage.isDataUrl(url)) {
      console.warn('[perfil] foto não enviada ao storage; mantendo a anterior.');
      return undefined;
    }
    return url;
  }

  /** E-mail para o código do síndico: o do perfil, senão o da conta, senão o login (mesma ordem do MFA). */
  private emailDoSindico(user: { email?: string | null; login?: string | null; sindicos?: Array<{ email?: string | null }> }): string {
    const sindico = user.sindicos?.[0];
    if (sindico?.email?.trim() && sindico.email.includes('@')) return sindico.email.trim();
    if (user.email?.trim() && user.email.includes('@')) return user.email.trim();
    if (user.login?.trim() && user.login.includes('@')) return user.login.trim();
    return '';
  }

  async signupSindico(body: {
    nome: string;
    email: string;
    password?: string;
    senha?: string;
    date_birth?: string;
    phone?: string;
    doc_identification?: string;
    photo?: string;
  }) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível. Tente novamente em instantes.');
    }

    // Rota pública (pentest P-09): a foto é validada antes de qualquer gravação
    // e só sobe para o storage depois que a conta existe (ver abaixo).
    const fotoSignup = fotoDoSignup(body.photo, (v) => this.storage.isDataUrl(v));
    // Domínio das lápides da revogação de portaria: ocupar a lápide de uma conta travava a revogação dela.
    assertEmailNaoReservado(body.email);

    const emailNormalized = body.email.toLowerCase().trim();

    // Verificar se login já existe
    const existing = await this.prisma.users.findFirst({
      where: { login: emailNormalized }
    });

    if (existing) {
      throw new BadRequestException(MSG_SIGNUP_GENERICA);
    }
    // Login de portaria com o mesmo texto: o loginFuncionario trataria a conta nova como a do porteiro.
    // Mesma mensagem do e-mail indisponível (não revela que é login de portaria).
    await this.assertEmailLivreNaPortaria(emailNormalized, MSG_SIGNUP_GENERICA);

    const pwdRaw = body.password ?? body.senha ?? '';
    if (!pwdRaw) {
      throw new BadRequestException('A senha é obrigatória.');
    }
    const hashedPassword = await bcrypt.hash(pwdRaw, 10);

    // Evitar conflitos em campos @unique com valores vazios/nulos
    const docId = body.doc_identification?.trim() || null;
    const phone = body.phone?.trim() || null;

    if (docId) {
      const existingCpf = await this.prisma.users.findFirst({
        where: { cpf: docId }
      });
      if (existingCpf) {
        throw new BadRequestException(MSG_SIGNUP_GENERICA);
      }
    }

    let parsedBirth: Date | null = null;
    if (body.date_birth) {
      try {
        const parts = body.date_birth.split('/');
        if (parts.length === 3) {
          parsedBirth = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
        } else {
          parsedBirth = new Date(body.date_birth);
        }
      } catch (e) {}
    }

    // A conta nasce inativa e só vira sessão com o código do e-mail (decisão do dono 11/12, prof-4 A10).
    // Sem o serviço de código não há como confirmar: recusa antes de gravar qualquer coisa.
    const mfa = this.mfa;
    if (!mfa) {
      throw new ServiceUnavailableException('Cadastro indisponível no momento. Tente novamente em instantes.');
    }

    // 1. Criar Usuário (sem foto: ela só sobe depois que a conta existe)
    const user = await this.prisma.users.create({
      data: {
        login: emailNormalized,
        email: emailNormalized,
        password: hashedPassword,
        is_sindico: 1,
        name: body.nome,
        phone: phone,
        photo: null,
        cpf: docId,
        // Inativa até o código do e-mail (MfaService.verifyChallenge grava a data).
        email_confirmado_em: null,
      }
    });

    // 2. Criar Perfil de Síndico
    const sindico = await this.prisma.sindicos.create({
      data: {
        id_user: user.id,
        name: body.nome,
        email: emailNormalized,
        phone: phone,
        doc_identification: docId,
        date_birth: parsedBirth,
      }
    });

    // 3. Foto: só agora, com a conta criada. Pedido recusado acima (e-mail ou
    // CPF repetido, sem senha) não grava nada no storage. Falha no upload não
    // derruba o cadastro: a conta fica sem foto e o síndico troca no perfil.
    if (fotoSignup) {
      // fotoDoSignup só deixa passar data URL; conta nova não tem foto gravada.
      const fotoUrl = await this.normalizarFoto(fotoSignup, 'sindicos', []);
      if (fotoUrl) {
        await this.prisma.users.update({ where: { id: user.id }, data: { photo: fotoUrl } });
      }
    }

    // Sem token: o app abre a tela do código (mesmo desafio do MFA); o POST /auth/mfa/verify confirma o
    // e-mail e só então emite a sessão. Falha no envio não desfaz a conta: o login manda um código novo.
    try {
      return await mfa.desafioConfirmacaoEmail({ id: user.id, email: emailNormalized, name: sindico.name || 'Síndico' });
    } catch (err: any) {
      this.logger.warn(`Código de confirmação do signup não enviado (conta ${user.id}): ${err?.message ?? err}`);
      return {
        mfa_required: false,
        email_nao_confirmado: true,
        message:
          'Conta criada, mas não conseguimos enviar o código agora. Entre com seu e-mail e senha para receber um novo código.',
      };
    }
  }

  async getSindicoByIdUser(idUser: number) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      include: { sindicos: true },
    });
    if (!user || !user.sindicos || user.sindicos.length === 0) {
      throw new NotFoundException('Perfil de síndico não encontrado.');
    }
    const s = user.sindicos[0];
    
    // Formatar data_birth para DD/MM/YYYY
    let dobString = '';
    if (s.date_birth) {
      const d = new Date(s.date_birth);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      dobString = `${day}/${month}/${year}`;
    }

    return {
      id: s.id,
      name: s.name ?? '',
      email: s.email ?? '',
      date_birth: dobString,
      phone: s.phone ?? '',
      doc_identification: s.doc_identification ?? '',
      photo: user.photo ?? '',
    };
  }

  /**
   * Trocar o e-mail/login da PRÓPRIA conta exige a senha atual: o JWT dura 365
   * dias e, sem esta prova, um celular destravado bastaria para redirecionar o
   * "esqueci a senha" para outro e-mail e tomar a conta.
   */
  private async exigirSenhaAtualParaTrocaDeEmail(idUser: number, senhaAtual?: string) {
    // Trava POR CONTA (o moradores/update não tem limite por IP): com um token
    // roubado, a senha atual não pode ser adivinhada sem fim.
    const chave = `perfil-senha:${Number(idUser)}`;
    try {
      if (await this.estado.obter(`${chave}:trava`)) {
        throw new HttpException('Muitas tentativas. Tente novamente em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
      }
    } catch (e) {
      if (e instanceof HttpException) throw e;
      // Banco instável: não trava ninguém por isso.
      this.logger.warn(`Trava da senha do perfil: falha ao consultar: ${(e as any)?.message ?? e}`);
    }
    const conta = await this.prisma.users.findUnique({ where: { id: idUser } });
    const confere =
      !!senhaAtual && !!conta && (await this.verifyPassword(String(senhaAtual), conta.password, idUser));
    if (!confere) {
      // Sem senha enviada não é palpite: não conta.
      if (senhaAtual) await this.registrarFalhaSenhaPerfil(chave);
      throw new BadRequestException('Para trocar o e-mail de acesso, informe sua senha atual.');
    }
    // Mesmo padrão do lockout do login: acertou, zera as falhas.
    try {
      await this.estado.removerPorPrefixo(`${chave}:falha:`);
    } catch (e: any) {
      this.logger.warn(`Trava da senha do perfil: falha ao limpar: ${e?.message ?? e}`);
    }
  }

  private async registrarFalhaSenhaPerfil(chave: string) {
    try {
      await this.estado.definir(`${chave}:falha:${randomUUID()}`, 1, JANELA_FALHAS_SENHA_PERFIL_MS);
      const falhas = await this.estado.listarPorPrefixo(`${chave}:falha:`);
      if (falhas.length >= MAX_FALHAS_SENHA_PERFIL) {
        await this.estado.definir(`${chave}:trava`, 1, JANELA_FALHAS_SENHA_PERFIL_MS);
        this.logger.warn(`Senha atual do perfil travada (${chave}) após ${falhas.length} falhas`);
      }
    } catch (e: any) {
      this.logger.warn(`Trava da senha do perfil: falha ao registrar: ${e?.message ?? e}`);
    }
  }

  /**
   * O app reenvia sempre o e-mail do perfil (de `Funcionarios`/`Sindicos`/
   * `Moradores`, às vezes com outra caixa). Só é troca do e-mail de acesso
   * quando o novo, normalizado, não é nem o `email` nem o `login` da conta.
   */
  private ehTrocaDoEmailDaConta(novo: unknown, conta?: { email?: string | null; login?: string | null } | null): boolean {
    const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
    const daConta = [conta?.email, conta?.login].map(norm).filter(Boolean);
    return !daConta.includes(norm(novo));
  }

  /**
   * Users.login/email e Funcionarios_Portaria.login são ligados só por texto (cada tabela garante a
   * unicidade dentro de si). Uma conta que passasse a ter como e-mail/login o login (ou e-mail) de uma linha
   * de portaria era tratada como o porteiro pelo loginFuncionario. `mensagem`: a mesma do conflito em Users
   * de quem chama — a resposta não revela de que tabela é o e-mail.
   */
  private async assertEmailLivreNaPortaria(email: string, mensagem: string) {
    const login = email.trim();
    if (!login) return;
    const linha = await this.prisma.funcionarios_Portaria.findFirst({
      where: { OR: [{ login }, { email: login }] },
      select: { id: true },
    });
    if (linha) throw new BadRequestException(mensagem);
  }

  /**
   * E-mail novo de prestador de um condomínio onde a conta é equipe: como o login de portaria da conta vai
   * junto na troca (levarLoginDePortariaJunto), o PrestadoresService passaria a tratá-lo como o DO prestador
   * (mesmo motivo do saveFuncionario). O prestador da própria conta tem como e-mail um dos logins antigos,
   * que a troca nunca repete (ehTrocaDoEmailDaConta), e é levado junto.
   */
  private async assertEmailLivreDePrestadorDaEquipe(idUser: number, email: string, mensagem: string) {
    const doPrestador = await this.prisma.prestadores_servico.findFirst({
      where: { email, condominio: { funcionarios: { some: { id_user: idUser } } } },
      select: { id: true },
    });
    if (doPrestador) throw new BadRequestException(mensagem);
  }

  /**
   * Na troca do e-mail/login da PRÓPRIA conta, o login de portaria dela (ligado por texto ao login/e-mail
   * antigo) muda junto, só nos condomínios em que ela é da equipe. Antes ficava um login de portaria sem dono,
   * que outra conta adotava ao trocar o próprio e-mail para ele. O prestador dessa conta também: o login de
   * portaria dele é achado pelo e-mail gravado no prestador (loginPortariaDoPrestador).
   */
  private async levarLoginDePortariaJunto(
    tx: any,
    idUser: number,
    contaAntiga: { login?: string | null; email?: string | null } | null | undefined,
    novo: string,
  ) {
    const loginsAntigos = [...new Set([contaAntiga?.login, contaAntiga?.email].filter((v): v is string => !!v))];
    if (!novo || loginsAntigos.length === 0) return;
    const daEquipe = { funcionarios: { some: { id_user: idUser } } };
    await tx.funcionarios_Portaria.updateMany({
      where: { login: { in: loginsAntigos }, condominio: daEquipe },
      data: { login: novo, email: novo },
    });
    await tx.prestadores_servico.updateMany({
      where: { email: { in: loginsAntigos }, condominio: daEquipe },
      data: { email: novo },
    });
  }

  async updateSindico(idUser: number, body: {
    nome?: string;
    email?: string;
    senha_atual?: string;
    date_birth?: string;
    phone?: string;
    doc_identification?: string;
    photo?: string;
  }) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }

    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      include: { sindicos: true },
    });
    if (!user || !user.sindicos || user.sindicos.length === 0) {
      throw new NotFoundException('Síndico não encontrado.');
    }
    const s = user.sindicos[0];

    // Domínio das lápides da revogação de portaria (common/email-reservado.util).
    assertEmailNaoReservado(body.email);
    const emailNormalized = body.email?.toLowerCase().trim();
    // Também não é troca reenviar o Sindicos.email desta conta: se ela trocou o
    // e-mail por outro papel, Users mudou e Sindicos não — e a tela não tem
    // campo de senha.
    const trocaEmail =
      !!emailNormalized &&
      this.ehTrocaDoEmailDaConta(emailNormalized, user) &&
      this.ehTrocaDoEmailDaConta(emailNormalized, { email: s.email });
    if (trocaEmail) {
      // Senha antes do conflito: sem ela, e-mail em uso e e-mail livre recebem
      // a mesma resposta (não vira oráculo de contas).
      await this.exigirSenhaAtualParaTrocaDeEmail(idUser, body.senha_atual);
      const existing = await this.prisma.users.findFirst({
        where: {
          OR: [{ email: emailNormalized }, { login: emailNormalized }],
          NOT: { id: idUser },
        }
      });
      if (existing) {
        throw new BadRequestException('Este e-mail já está sendo utilizado por outro usuário.');
      }
      await this.assertEmailLivreNaPortaria(emailNormalized!, 'Este e-mail já está sendo utilizado por outro usuário.');
      await this.assertEmailLivreDePrestadorDaEquipe(idUser, emailNormalized!, 'Este e-mail já está sendo utilizado por outro usuário.');
    }

    let parsedBirth: Date | null = s.date_birth;
    if (body.date_birth) {
      try {
        const parts = body.date_birth.split('/');
        if (parts.length === 3) {
          parsedBirth = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
        } else {
          parsedBirth = new Date(body.date_birth);
        }
      } catch (e) {}
    }

    // Só grava o que veio: campo ausente não pode apagar o dado já cadastrado.
    const docId = body.doc_identification !== undefined ? body.doc_identification?.trim() || null : undefined;
    const phone = body.phone !== undefined ? body.phone?.trim() || null : undefined;
    const nomeAtualizado = body.nome || user.name || '';

    // Fora da transação: o upload é rede, e segurá-lo dentro prenderia a
    // transação do banco pelo tempo da subida da imagem.
    const fotoUrl = await this.normalizarFoto(body.photo, 'sindicos', [user.photo, user.profile_image]);
    const fotoAtualizada = fotoUrl !== undefined ? fotoUrl : (user.photo ?? '');

    await this.prisma.$transaction(async (tx) => {
      // 1. Atualizar tabela users
      await tx.users.update({
        where: { id: idUser },
        data: {
          name: nomeAtualizado,
          email: trocaEmail ? emailNormalized : user.email,
          login: trocaEmail ? emailNormalized : user.login,
          ...(phone !== undefined && { phone }),
          ...(docId !== undefined && { cpf: docId }),
          photo: fotoUrl !== undefined ? fotoUrl : user.photo,
          // F17 (11/12): e-mail novo sem prova de posse. Volta a "não confirmado"; o próximo
          // login (loginSindico → emailNaoConfirmado) só sai com o código mandado a ele.
          ...(trocaEmail && { email_confirmado_em: null }),
        }
      });
      // Síndico com login de portaria próprio: ele muda junto (senão fica órfão).
      if (trocaEmail) await this.levarLoginDePortariaJunto(tx, idUser, user, emailNormalized!);

      // 2. Atualizar tabela sindicos
      await tx.sindicos.update({
        where: { id: s.id },
        data: {
          name: nomeAtualizado,
          email: emailNormalized || s.email,
          ...(phone !== undefined && { phone }),
          ...(docId !== undefined && { doc_identification: docId }),
          date_birth: parsedBirth,
        }
      });
    });

    // Mesmo formato de `loginSindico` (token + user): o app chama
    // storageLogin() na resposta deste endpoint para atualizar nome/foto em
    // cache, e storageLogin() lê parsed.user.id/.name — devolver só
    // {success:true} (formato antigo) fazia o app quebrar com
    // "NoSuchMethodError: [] called on null" ao tentar ler parsed.user.
    const userObj = { id: idUser, name: nomeAtualizado, photo: fotoAtualizada };
    const payload = { sub: idUser, nome: nomeAtualizado, typeAccess: 'Sindico', user: userObj };
    const resposta = { token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }), user: userObj };
    if (!trocaEmail) return resposta;
    // F17: código de confirmação para o e-mail NOVO. Falha no envio não desfaz a troca: o próximo
    // login manda um código novo (mesmo critério do signup).
    let confirmacao: Record<string, unknown> | null = null;
    try {
      if (this.mfa) {
        confirmacao = (await this.mfa.desafioConfirmacaoEmail({ id: idUser, email: emailNormalized!, name: nomeAtualizado || 'Síndico' })) as any;
      }
    } catch (err: any) {
      this.logger.warn(`Código de confirmação do e-mail novo não enviado (conta ${idUser}): ${err?.message ?? err}`);
    }
    return { ...resposta, email_nao_confirmado: true, ...(confirmacao && { confirmacao_email: confirmacao }) };
  }


  /**
   * Blocos reais por condomínio: distintos entre os apartamentos (trim + minúsculas,
   * ignorando vazio). Uma única consulta para a lista toda. Condomínio sem nenhum
   * bloco preenchido fica fora do mapa (o chamador cai na coluna num_blocos).
   */
  private async contarBlocosReais(ids: number[]): Promise<Map<number, number>> {
    const porCond = new Map<number, Set<string>>();
    if (ids.length === 0) return new Map<number, number>();
    try {
      const grupos = await this.prisma.apartamentos.groupBy({
        by: ['id_condominio', 'bloco'],
        where: { id_condominio: { in: ids } },
      });
      for (const g of grupos as Array<{ id_condominio: number; bloco: string | null }>) {
        const b = normalizarBloco(g.bloco);
        if (!b) continue;
        if (!porCond.has(g.id_condominio)) porCond.set(g.id_condominio, new Set());
        porCond.get(g.id_condominio)!.add(b);
      }
    } catch (e) {
      console.error('[contarBlocosReais] falha, usando a coluna num_blocos:', e);
    }
    const out = new Map<number, number>();
    for (const [id, set] of porCond) out.set(id, set.size);
    return out;
  }

  async listCondominiosSindico(idUser: number) {
    if (!this.prisma.isConnected) {
      return [{
        id: 1, nome: 'Condomínio Premium', num_blocos: 2, num_aptos: 40, moeda: 'R$',
        updatedAt: '14/05/2026 às 12:00', photo: '', saldo: '15.500,00',
        data_financeiro: '14/05/2026', vencimento_condominio: '30/12/2026',
        dias_restantes_condominio: 200,
        apto_id: null, apto: '', apto_bloco: '', apto_tipo: null,
        vencimento_morador: '', dias_restantes_morador: 0,
      }];
    }

    try {
      const rels = await this.prisma.sindicos_Condominios.findMany({
        where: { id_user: idUser },
        include: {
          condominio: {
            include: {
              financeiro: { where: { pago: 1 }, select: { valor: true, created_at: true } },
              // Conta os apartamentos sem carregar todas as linhas (antes: apartamentos:true
              // trazia os 200+ aptos só para contar/num_aptos).
              _count: { select: { apartamentos: true } },
            },
          },
        },
      });

      // Vínculos de morador do síndico (caso ele também more em algum condomínio).
      // Mapeia por id_condominio → vínculo mais recente, para devolver os campos de
      // apartamento e ligar as funções de morador no app daquele condomínio.
      const aptoLinks = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: idUser },
        include: { apartamento: { select: { id: true, apto: true, bloco: true, id_condominio: true } } },
        orderBy: { created_at: 'desc' },
      });
      const linkByCond = new Map<number, typeof aptoLinks[number]>();
      for (const l of aptoLinks) {
        const cid = l.apartamento?.id_condominio;
        if (cid != null && !linkByCond.has(cid)) linkByCond.set(cid, l);
      }

      const blocosReais = await this.contarBlocosReais(
        rels.map(r => r.condominio?.id).filter((x): x is number => x != null),
      );

      const resultList = rels.map(r => {
        const c = r.condominio;
        if (!c || c.ativo === 0) return null;

        // Garante que financeiro seja tratado como array mesmo se vier nulo/indefinido
        const financeiro = c.financeiro ?? [];
        const totalAptos = (c as any)._count?.apartamentos ?? 0;

        const saldoNum = financeiro.reduce((acc, f) => acc + (Number(f.valor) || 0), 0);
        const saldoStr = saldoNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        const link = linkByCond.get(c.id);

        return {
          id: c.id,
          nome: c.nome,
          num_blocos: blocosReais.get(c.id) ?? c.num_blocos ?? 1,
          num_aptos: totalAptos > 0 ? totalAptos : (c.num_aptos ?? 0),
          moeda: c.moeda ?? 'R$',
          updatedAt: c.updated_at ? c.updated_at.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '',
          photo: c.photo ?? '',
          saldo: saldoStr,
          data_financeiro: financeiro.length > 0 ? financeiro[financeiro.length - 1].created_at.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '-',
          vencimento_condominio: c.vencimento ? c.vencimento.toLocaleDateString('pt-BR') : '',
          dias_restantes_condominio: c.vencimento ? Math.ceil((c.vencimento.getTime() - Date.now()) / 86400000) : 100,
          // Campos de morador (quando o síndico está vinculado a um apto deste condomínio).
          apto_id: link?.apartamento?.id ?? null,
          apto: link?.apartamento?.apto ?? '',
          apto_bloco: link?.apartamento?.bloco ?? '',
          apto_tipo: link?.tipo ?? null,
          vencimento_morador: link?.vencimento ? link.vencimento.toLocaleDateString('pt-BR') : '',
          dias_restantes_morador: link?.vencimento ? Math.ceil((link.vencimento.getTime() - Date.now()) / 86400000) : 0,
        };
      }).filter(Boolean);

      if (resultList.length > 0) return resultList;
    } catch (e) {
      console.error('[listCondominiosSindico] Erro ao buscar condomínios do síndico:', e);
    }

    return [];
  }

  /**
   * Vincula um usuário JÁ EXISTENTE (ex.: o próprio síndico) a um apartamento como
   * morador, sem criar conta nova: cria Apartamentos_Users + Moradores e marca
   * is_morador=1. Idempotente (bloqueia vínculo duplicado no mesmo apto).
   */
  async linkUserAsMorador(idUser: number, idApto: number, tipoRaw?: string, payload?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível. Tente novamente em instantes.');
    }
    if (!idApto) throw new BadRequestException('Apartamento não informado.');

    const tipo = String(tipoRaw || 'proprietario')
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .trim() || 'proprietario';

    const apto = await this.prisma.apartamentos.findUnique({ where: { id: Number(idApto) } });
    if (!apto) throw new NotFoundException('Apartamento não encontrado.');
    // Auto-vínculo é do SÍNDICO deste condomínio: sem isto, qualquer conta (inclusive um
    // signup anônimo) virava morador de um apartamento de outro condomínio.
    assertSindicoEstrito(payload, 'vincular-se a um apartamento');
    await this.tenant.assertCondominio(apto.id_condominio, payload);

    const user = await this.prisma.users.findUnique({ where: { id: Number(idUser) } });
    if (!user) throw new NotFoundException('Usuário não encontrado.');

    // Idempotência: já vinculado a este apto?
    const already = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: Number(idUser), id_apto: Number(idApto) },
    });
    if (already) throw new BadRequestException('Você já está vinculado a este apartamento.');

    const venc = new Date();
    venc.setDate(venc.getDate() + 45);

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.apartamentos_Users.create({
          data: { id_apto: apto.id, id_user: Number(idUser), tipo, vencimento: venc },
        });
        await tx.moradores.create({
          data: {
            nome: user.name ?? 'Síndico',
            documento: user.cpf ?? null,
            email: user.email ?? null,
            telefone: user.phone ?? null,
            tipo,
            id_user: Number(idUser),
            id_condominio: apto.id_condominio,
            bloco: apto.bloco || null,
            apartamento: apto.apto || null,
          },
        });
        await tx.users.update({ where: { id: Number(idUser) }, data: { is_morador: 1 } });
      });
    } catch (err: any) {
      // Dois toques ao mesmo tempo passam pela conferência acima; a chave única barra o segundo.
      if (ehVinculoUnidadeRepetido(err)) throw new BadRequestException('Você já está vinculado a este apartamento.');
      throw err;
    }

    return {
      success: true,
      id_condominio: apto.id_condominio,
      apto_id: apto.id,
      apto: apto.apto ?? '',
      apto_bloco: apto.bloco ?? '',
      apto_tipo: tipo,
    };
  }

  /** Lista os síndicos de um condomínio (para o web escolher quem vincular). */
  async listSindicosCondominio(idCond: number) {
    if (!this.prisma.isConnected) return [];
    const rels = await this.prisma.sindicos_Condominios.findMany({
      where: { id_condominio: Number(idCond) },
      include: { user: { include: { sindicos: true } } },
    });
    return rels.map((r) => ({
      id_user: r.id_user,
      nome: r.user?.sindicos?.[0]?.name ?? r.user?.name ?? '',
      email: r.user?.email ?? null,
    }));
  }

  // ==========================================
  // MORADOR
  // ==========================================
  async loginMorador(login: string, senhaRaw: string) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível. Tente novamente em instantes.');
    }

    // Corpo da rota sem DTO: objeto em `login` viraria filtro do Prisma.
    if (typeof login !== 'string' || typeof senhaRaw !== 'string' || !login.trim()) {
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    const user = await this.prisma.users.findFirst({
      where: { OR: [{ login }, { email: login }] },
      include: {
        moradores: { include: { condominio: { select: { ativo: true, aprovado_em: true } } } },
        apartamentosUsers: { select: { apartamento: { select: { id_condominio: true, condominio: { select: { ativo: true, aprovado_em: true } } } } } },
      },
    });

    if (!user || !user.moradores || user.moradores.length === 0) {
      this.avisarLoginContaInexistente('morador', login);
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    const isMatch = await this.verifyPassword(senhaRaw, user.password, user.id);
    const condominiosDoMorador = [
      ...user.moradores.map((m) => m?.id_condominio),
      ...(user.apartamentosUsers ?? []).map((a) => a?.apartamento?.id_condominio),
    ];
    const contaMorador = { id: user.id, nome: user.moradores[0]?.nome, email: user.email };

    if (!isMatch) {
      this.auditarLoginApp('LOGIN_FALHA', 'morador', condominiosDoMorador, contaMorador, login);
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    this.recusarSeSoCondominiosInativos([
      ...user.moradores,
      ...(user.apartamentosUsers ?? []).map((a) => a.apartamento),
    ]);

    const morador = user.moradores[0];
    const userObj = { id: user.id, nome: morador.nome, photo: user.photo ?? '' };
    const payload = { sub: user.id, nome: morador.nome, typeAccess: 'Morador', user: userObj };

    const token = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
    this.auditarLoginApp('LOGIN', 'morador', condominiosDoMorador, contaMorador, login);
    return { token, user: userObj };
  }

  async listCondominiosMorador(idUser: number) {
    if (!this.prisma.isConnected) {
      return [{
        id: 1, nome: 'Condomínio Premium', num_blocos: 2, num_aptos: 40, moeda: 'R$',
        updatedAt: '14/05/2026 às 12:00', photo: '', saldo: '15.500,00',
        data_financeiro: '14/05/2026', vencimento_condominio: '30/12/2026',
        dias_restantes_condominio: 200, apto_id: 1, apto: '101', apto_bloco: 'A',
        vencimento_morador: '30/12/2026', dias_restantes_morador: 200
      }];
    }

    try {
      const rels = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: idUser },
        include: {
          apartamento: {
            include: {
              condominio: {
                include: { financeiro: { where: { pago: 1 }, select: { valor: true, created_at: true } } },
              },
            },
          },
        },
      });

      const blocosReais = await this.contarBlocosReais(
        rels.map(r => r.apartamento?.condominio?.id).filter((x): x is number => x != null),
      );

      const resultList = rels.map(r => {
        const apto = r.apartamento;
        if (!apto) return null;
        const c = apto.condominio;
        if (!c || c.ativo === 0) return null;
        const saldoNum = c.financeiro?.reduce((acc, f) => acc + (Number(f.valor) || 0), 0) ?? 0;
        const saldoStr = saldoNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return {
          id: c.id,
          nome: c.nome,
          num_blocos: blocosReais.get(c.id) ?? c.num_blocos,
          num_aptos: c.num_aptos,
          moeda: c.moeda ?? 'R$',
          updatedAt: c.updated_at ? c.updated_at.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '',
          photo: c.photo ?? '',
          saldo: saldoStr,
          data_financeiro: c.financeiro && c.financeiro.length > 0 ? c.financeiro[c.financeiro.length - 1].created_at.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '-',
          vencimento_condominio: c.vencimento ? c.vencimento.toLocaleDateString('pt-BR') : '',
          dias_restantes_condominio: c.vencimento ? Math.ceil((c.vencimento.getTime() - Date.now()) / 86400000) : 100,
          apto_id: apto.id,
          apto: apto.apto,
          apto_bloco: apto.bloco ?? '',
          apto_tipo: r.tipo ?? null,
          vencimento_morador: r.vencimento ? r.vencimento.toLocaleDateString('pt-BR') : '',
          dias_restantes_morador: r.vencimento ? Math.ceil((r.vencimento.getTime() - Date.now()) / 86400000) : 100,
        };
      }).filter(Boolean);

      // Remove duplicados de relacionamento com o mesmo apartamento
      const uniqueResult = [];
      const seenAptoIds = new Set();
      for (const item of resultList) {
        if (item && !seenAptoIds.has(item.apto_id)) {
          seenAptoIds.add(item.apto_id);
          uniqueResult.push(item);
        }
      }

      if (uniqueResult.length > 0) return uniqueResult;
    } catch (e) {
      // Ignora falhas e retorna mock
    }

    return [];
  }

  // ==========================================
  // FUNCIONÁRIO
  // ==========================================
  async loginFuncionario(login: string, senhaRaw: string) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível. Tente novamente em instantes.');
    }

    // Corpo da rota sem DTO: objeto em `login` viraria filtro do Prisma (e o
    // trim() num objeto derrubava a rota com 500).
    if (typeof login !== 'string' || typeof senhaRaw !== 'string' || !login.trim()) {
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    const cleanLogin = login.trim();
    let user = await this.prisma.users.findFirst({
      where: {
        OR: [
          { login: cleanLogin },
          { email: cleanLogin },
        ],
      },
      include: { funcionarios: { include: { condominio: { select: { ativo: true, aprovado_em: true } } } } },
    });

    // Se o usuário não existe em Users ou não tem o vínculo na tabela Funcionarios,
    // busca na tabela Funcionarios_Portaria (criada pelo painel Web).
    if (!user || !user.funcionarios || user.funcionarios.length === 0) {
      // Só login de portaria ATIVO: o desativado na aba "Equipe da portaria" não recria conta nem vínculo.
      const portaria = await this.prisma.funcionarios_Portaria.findFirst({
        where: {
          OR: [
            { login: cleanLogin },
            { email: cleanLogin },
          ],
          ativo: 1,
        },
        include: { condominio: { select: { ativo: true, aprovado_em: true } } },
      });

      if (!portaria) {
        this.avisarLoginContaInexistente('funcionario', login);
        throw new UnauthorizedException('Login ou Senha incorretos');
      }

      // Conta Users que já tem senha própria só entra com ELA. A senha do porteiro é escolhida por quem
      // o cadastrou: aceitá-la aqui entregava a conta de outra pessoa (mesmo e-mail) a quem a cadastrou.
      const isMatch = user?.password
        ? await this.verifyPassword(senhaRaw, user.password, user.id)
        : await this.verifyPassword(senhaRaw, portaria.password, portaria.id, 'funcionarios_Portaria');
      if (!isMatch) {
        this.auditarLoginApp(
          'LOGIN_FALHA',
          'funcionário',
          [portaria.id_condominio],
          user
            ? { id: user.id, nome: portaria.nome, email: user.email }
            : { id: portaria.id, nome: portaria.nome, email: portaria.email || portaria.login, tipo: 'funcionario_portaria' },
          login,
        );
        throw new UnauthorizedException('Login ou Senha incorretos');
      }

      // A senha da PRÓPRIA conta só prova quem é o dono da conta, não quem é o porteiro: o e-mail de
      // Users não é verificado (o /sindico/signup é público). Sem isto, quem criava uma conta com o
      // e-mail de um porteiro já cadastrado entrava aqui com a senha que ele mesmo escolheu e virava
      // funcionário (com todas as permissões) do condomínio do porteiro. Conta que não é síndico deste
      // condomínio só adota o cadastro da portaria se também souber a senha da portaria.
      // Só o vínculo de ADMINISTRAÇÃO (síndico) deste condomínio dispensa a senha da portaria — este ramo só
      // roda para conta sem nenhuma linha Funcionarios. Vínculo de morador não prova ser o porteiro: antes, a
      // conta de morador cujo login coincidia com um login de portaria virava funcionário com todas as flags.
      if (
        user?.password &&
        portaria.id_condominio != null &&
        !(await this.prisma.sindicos_Condominios.findFirst({
          where: { id_user: user.id, id_condominio: portaria.id_condominio },
          select: { id: true },
        })) &&
        !(await this.verifyPassword(senhaRaw, portaria.password, portaria.id, 'funcionarios_Portaria'))
      ) {
        throw new UnauthorizedException('Login ou Senha incorretos');
      }

      this.recusarSeSoCondominiosInativos([portaria]);

      const senhaHash = portaria.password.startsWith('$2')
        ? portaria.password
        : await bcrypt.hash(senhaRaw, 10);

      // A senha da portaria só vale como credencial de uma conta Users que já é da equipe/vínculo deste
      // condomínio (ou que não tem vínculo nenhum). Sem isto, quem cadastrava um porteiro com o e-mail de
      // outra pessoa entrava na conta dela com a senha que ele mesmo escolheu.
      if (
        user &&
        portaria.id_condominio != null &&
        (await usuarioTemVinculoEmOutroCondominio(this.prisma as any, user.id, portaria.id_condominio)) &&
        !(await usuarioTemVinculoNoCondominio(this.prisma as any, user.id, portaria.id_condominio))
      ) {
        throw new UnauthorizedException('Login ou Senha incorretos');
      }

      // Conta Users SEM senha: a senha do porteiro vira a senha da conta logo abaixo. Só pode quando a conta
      // é só da equipe deste condomínio (ou não tem vínculo nenhum) — senão o síndico que cadastrou o
      // porteiro com o e-mail de um morador/síndico daqui tomava a conta dele.
      if (
        user &&
        !user.password &&
        (portaria.id_condominio == null ||
          !(await this.contaSoDaEquipeDoCondominio(user.id, portaria.id_condominio)))
      ) {
        throw new UnauthorizedException('Login ou Senha incorretos');
      }

      // Sincroniza / cria o registro em Users e Funcionarios para o mobile
      if (!user) {
        user = await this.prisma.users.create({
          data: {
            login: portaria.login,
            email: portaria.email || portaria.login,
            password: senhaHash,
            name: portaria.nome,
            phone: portaria.telefone,
            is_funcionario: 1,
            is_sindico: 0,
            is_morador: 0,
          },
          include: { funcionarios: { include: { condominio: { select: { ativo: true, aprovado_em: true } } } } },
        });
      } else {
        await this.prisma.users.update({
          where: { id: user.id },
          data: {
            is_funcionario: 1,
            password: user.password || senhaHash,
          },
        });
      }

      let func = await this.prisma.funcionarios.findFirst({ where: { id_user: user.id } });
      if (!func) {
        func = await this.prisma.funcionarios.create({
          data: {
            nome: portaria.nome,
            email: portaria.email || portaria.login,
            telefone: portaria.telefone,
            funcao: 'Porteiro',
            ch: portaria.turno || '',
            id_user: user.id,
            id_condominio: portaria.id_condominio,
            areas_sociais: 1,
            comunicados: 1,
            ocorrencias: 1,
            manutencoes_programadas: 1,
            prestadores_servico: 1,
            agendar_mudanca: 1,
            cadastrar_visitante: 1,
            apartamentos: 1,
            // Login de um prestador cujo acesso foi tirado (ou trocado de e-mail) com permissões restringidas pelo
            // síndico: voltam as guardadas na revogação, em vez de todas ligadas.
            ...(await this.permissoesSalvasDoLoginDePortaria(portaria)),
          },
        });
      }

      const userObj = {
        id: user.id,
        nome: func.nome,
        photo: user.photo ?? '',
        areas_sociais: func.areas_sociais ?? 1,
        comunicados: func.comunicados ?? 1,
        ocorrencias: func.ocorrencias ?? 1,
        manutencoes_programadas: func.manutencoes_programadas ?? 1,
        prestadores_servico: func.prestadores_servico ?? 1,
        agendar_mudanca: func.agendar_mudanca ?? 1,
        cadastrar_visitante: func.cadastrar_visitante ?? 1,
        apartamentos: func.apartamentos ?? 1,
      };
      const payload = { sub: user.id, nome: func.nome, typeAccess: 'Funcionario', user: userObj };
      const token = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
      this.auditarLoginApp(
        'LOGIN',
        'funcionário',
        [func.id_condominio ?? portaria.id_condominio],
        { id: user.id, nome: func.nome, email: user.email },
        login,
      );
      return { token, user: userObj };
    }

    let isMatch = await this.verifyPassword(senhaRaw, user.password, user.id);

    if (!isMatch) {
      // Se a senha falhar no Users, pode ser que tenha sido cadastrada/atualizada em Funcionarios_Portaria
      const portaria = await this.prisma.funcionarios_Portaria.findFirst({
        where: {
          OR: [
            { login: cleanLogin },
            { email: cleanLogin },
          ],
          // A senha de um login de portaria desativado não vale nem para adotar a senha da conta.
          ativo: 1,
        },
      });

      if (portaria) {
        const isPortariaMatch = await this.verifyPassword(senhaRaw, portaria.password, portaria.id, 'funcionarios_Portaria');
        // Só aceita se a portaria é do mesmo condomínio em que esta conta é funcionária E a conta é só da
        // equipe desse condomínio: aí quem cadastrou o porteiro administra TODOS os vínculos dela
        // (vinculos-usuario.util.ts) e pode definir a senha. Conta de síndico/morador, ou com vínculo em
        // outro prédio, entra só com a própria senha — senão o cadastro de porteiro trocava a senha dela.
        const mesmoCondominio = user.funcionarios.some((f) => f.id_condominio === portaria.id_condominio);
        if (
          isPortariaMatch &&
          mesmoCondominio &&
          (await this.contaSoDaEquipeDoCondominio(user.id, portaria.id_condominio))
        ) {
          const newHash = portaria.password.startsWith('$2')
            ? portaria.password
            : await bcrypt.hash(senhaRaw, 10);
          // senha_alterada_em: a senha da conta mudou, tokens emitidos com a anterior deixam de valer.
          await this.prisma.users.update({
            where: { id: user.id },
            data: { password: newHash, senha_alterada_em: momentoTrocaSenha() },
          });
          isMatch = true;
        }
      }
    }

    if (!isMatch) {
      this.auditarLoginApp(
        'LOGIN_FALHA',
        'funcionário',
        user.funcionarios.map((f) => f.id_condominio),
        { id: user.id, nome: user.funcionarios[0]?.nome, email: user.email },
        login,
      );
      throw new UnauthorizedException('Login ou Senha incorretos');
    }

    // Vínculo de equipe num condomínio onde o login de portaria está desativado (aba "Equipe da portaria") não
    // conta enquanto a linha estiver inativa. Sem nenhum outro, o login é recusado.
    const vinculos: typeof user.funcionarios = [];
    for (const f of user.funcionarios) {
      // Falha fechada: é autenticação — consulta com erro recusa (503) e a pessoa tenta de novo.
      if (!(await loginPortariaDesativadoNoCondominio(this.prisma, user.id, f.id_condominio, { falhaFechada: true }))) vinculos.push(f);
    }
    if (vinculos.length === 0) throw new UnauthorizedException(MSG_FUNCIONARIO_DESATIVADO);

    this.recusarSeSoCondominiosInativos(vinculos);

    const func = vinculos.find((f) => f.condominio?.ativo !== 0) ?? vinculos[0];
    const userObj = {
      id: user.id,
      nome: func.nome,
      photo: user.photo ?? '',
      areas_sociais: func.areas_sociais ?? 1,
      comunicados: func.comunicados ?? 1,
      ocorrencias: func.ocorrencias ?? 1,
      manutencoes_programadas: func.manutencoes_programadas ?? 1,
      prestadores_servico: func.prestadores_servico ?? 1,
      agendar_mudanca: func.agendar_mudanca ?? 1,
      cadastrar_visitante: func.cadastrar_visitante ?? 1,
      apartamentos: func.apartamentos ?? 1,
    };
    const payload = { sub: user.id, nome: func.nome, typeAccess: 'Funcionario', user: userObj };

    const token = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
    this.auditarLoginApp('LOGIN', 'funcionário', vinculos.map((f) => f.id_condominio), { id: user.id, nome: func.nome, email: user.email }, login);
    return { token, user: userObj };
  }

  /**
   * Permissões guardadas (Prestadores_servico.permissoes_app_salvas) do prestador DESTE condomínio dono deste login
   * de portaria, pelo critério do cadastro (ehLoginDoPrestador: e-mail + turno 'Geral' ou mesmo nome). Nada guardado,
   * login de outra pessoa ou qualquer falha na leitura → null, e o vínculo nasce com o padrão. Nunca derruba o login.
   */
  private async permissoesSalvasDoLoginDePortaria(portaria: {
    login: string;
    turno: string | null;
    nome: string | null;
    id_condominio: number | null;
  }) {
    if (portaria.id_condominio == null || !portaria.login) return null;
    try {
      // `as any`: coluna nova (2026-11-14-prestador-permissoes-salvas.sql); o cliente Prisma é gerado no deploy.
      const candidatos: any[] = await (this.prisma.prestadores_servico as any).findMany({
        where: { id_condominio: Number(portaria.id_condominio), email: portaria.login, permissoes_app_salvas: { not: null } },
        select: { id: true, nome: true, email: true, permissoes_app_salvas: true },
        orderBy: { id: 'asc' },
      });
      for (const p of candidatos ?? []) {
        if (!ehLoginDoPrestador(portaria, p)) continue;
        const salvas = lerPermissoesSalvas(p.permissoes_app_salvas);
        if (salvas) return salvas;
      }
    } catch (e: any) {
      this.logger.warn(`Permissões guardadas do login de portaria indisponíveis: ${e?.message ?? e}`);
    }
    return null;
  }

  /**
   * Condomínio do vínculo de equipe que o app resolve sozinho (resumo, "meus eventos", encomendas sem
   * id_condominio): não vale enquanto o login de portaria dele ali estiver desativado (aba "Equipe da portaria").
   */
  private async condominioDoVinculoSeAtivo(idUser: number, idCondominio?: number | null): Promise<number | undefined> {
    if (!idCondominio) return undefined;
    if (!(await loginPortariaDesativadoNoCondominio(this.prisma, idUser, idCondominio))) return idCondominio;
    // Quem trabalha em vários condomínios e tem este desativado cai no próximo vínculo ativo, não em nenhum.
    const outros = await this.prisma.funcionarios.findMany({
      where: { id_user: idUser, condominio: { ativo: 1 }, NOT: { id_condominio: idCondominio } },
      select: { id_condominio: true },
      orderBy: { id: 'asc' },
    });
    for (const o of outros ?? []) {
      if (!(await loginPortariaDesativadoNoCondominio(this.prisma, idUser, o.id_condominio))) return o.id_condominio;
    }
    return undefined;
  }

  async listCondominiosFuncionario(idUser: number) {
    if (!this.prisma.isConnected) {
      return [{
        id: 1, nome: 'Condomínio Premium', num_blocos: 2, num_aptos: 40, moeda: 'R$',
        updatedAt: '14/05/2026 às 12:00', photo: '', saldo: '15.500,00',
        vencimento_condominio: '30/12/2026', dias_restantes_condominio: 200
      }];
    }

    try {
      const funcs = await this.prisma.funcionarios.findMany({
        where: { id_user: idUser },
        include: {
          condominio: {
            include: { financeiro: { where: { pago: 1 }, select: { valor: true, created_at: true } }, apartamentos: true },
          },
        },
      });

      // Condomínio onde o login de portaria dele está desativado não entra na lista (as rotas recusam).
      const desativados = new Set<number>();
      for (const f of funcs) {
        if (await loginPortariaDesativadoNoCondominio(this.prisma, idUser, f.id_condominio)) desativados.add(f.id_condominio);
      }
      const resultList = funcs.map(f => {
        const c = f.condominio;
        if (!c || c.ativo === 0 || desativados.has(f.id_condominio)) return null;
        const saldoNum = c.financeiro?.reduce((acc, fin) => acc + (Number(fin.valor) || 0), 0) ?? 0;
        const saldoStr = saldoNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return {
          id: c.id,
          nome: c.nome,
          num_blocos: c.num_blocos,
          num_aptos: c.apartamentos?.length ?? c.num_aptos,
          moeda: c.moeda ?? 'R$',
          updatedAt: c.updated_at ? c.updated_at.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '',
          photo: c.photo ?? '',
          saldo: saldoStr,
          vencimento_condominio: c.vencimento ? c.vencimento.toLocaleDateString('pt-BR') : '',
          dias_restantes_condominio: c.vencimento ? Math.ceil((c.vencimento.getTime() - Date.now()) / 86400000) : 100,
        };
      }).filter(Boolean);

      if (resultList.length > 0) return resultList;
    } catch (e) {
      // Ignora erro interno do cliente do Prisma e retorna mock
    }

    return [];
  }

  // ==========================================
  // DASHBOARD SUMMARY
  // ==========================================
  async getSummary(idUser: number, typeAccess: string, payload?: JwtPayload) {
    if (!this.prisma.isConnected) {
      return typeAccess === 'Sindico'
        ? { debts: { count: 2, total: 450.0 }, occurrences: 1, packages: 2 }
        : { visits: 1, packages: 2 };
    }

    const type = (typeAccess ?? '').toLowerCase();

    if (type === 'sindico') {
      try {
        const rels = await this.prisma.sindicos_Condominios.findMany({
          where: { id_user: idUser, condominio: { ativo: 1 } },
          select: { id_condominio: true },
        });
        const ids = rels.map(r => r.id_condominio);
        if (ids.length === 0) return { debts: { count: 0, total: 0.0 }, occurrences: 0, packages: 0 };

        const fins = await this.prisma.financeiro.findMany({
          where: {
            id_condominio: { in: ids },
            pago: 0,
            tipo: 'C',
            valor: { gt: 0 },
            status: { not: '3' },
          },
          select: { valor: true },
        });
        const debtsTotal = fins.reduce((acc, f) => acc + (Number(f.valor) || 0), 0);

        const occurrencesCount = await this.prisma.ocorrencias.count({
          where: {
            id_condominio: { in: ids },
            status: { notIn: [...STATUS_SOLUCIONADO] },
          },
        });

        // Encomendas ainda não retiradas (mesmo filtro do resumo do funcionário):
        // alimenta o atalho "Encomendas" da home do síndico.
        const packagesCount = await this.prisma.encomendas.count({
          where: {
            id_condominio: { in: ids },
            status: { notIn: ['Retirada', 'retirada', 'Retirado', 'retirado', 'Cancelado', 'recusado'] },
          },
        });

        return {
          debts: { count: fins.length, total: debtsTotal },
          occurrences: occurrencesCount,
          packages: packagesCount,
        };
      } catch (e) {
        return { debts: { count: 0, total: 0.0 }, occurrences: 0, packages: 0 };
      }
    } else if (type === 'funcionario') {
      try {
        let condId: number | undefined;
        const func = await this.prisma.funcionarios.findFirst({
          where: { id_user: idUser, condominio: { ativo: 1 } },
          select: { id_condominio: true },
        });
        condId = await this.condominioDoVinculoSeAtivo(idUser, func?.id_condominio);

        if (!condId) {
          const userObj = await this.prisma.users.findUnique({
            where: { id: idUser },
            select: { email: true },
          });
          if (userObj?.email) {
            const port = await this.prisma.funcionarios_Portaria.findFirst({
              where: { email: userObj.email, ativo: 1, condominio: { ativo: 1 } },
              select: { id_condominio: true },
            });
            // O e-mail de Users não é verificado: a linha de portaria com o mesmo e-mail só conta se a conta tem
            // vínculo de verdade com aquele condomínio — senão as contagens dele vazariam para quem copiou o e-mail.
            condId =
              port?.id_condominio && (await usuarioTemVinculoNoCondominio(this.prisma as any, idUser, port.id_condominio))
                ? port.id_condominio
                : undefined;
          }
        }

        if (!condId) {
          return {
            packages: 0,
            visits_today: 0,
            inside_condo: 0,
            occurrences: 0,
          };
        }

        const { inicio: hojeIni, fim: hojeFim } = intervaloHojeBrasilia();
        // Sem a flag `ocorrencias`, o funcionário só lê as públicas e as que abriu: a contagem segue o
        // mesmo recorte. Sem payload, monta o do próprio funcionário (cai no recorte, nunca libera).
        const recorte = await this.tenant.recorteOcorrenciasPrivadas(
          condId,
          payload ?? { sub: idUser, nome: '', typeAccess: 'Funcionario' },
        );

        const [packagesCount, visitsToday, insideCondo, occurrencesCount] = await Promise.all([
          this.prisma.encomendas.count({
            where: {
              id_condominio: condId,
              status: { notIn: ['Retirada', 'retirada', 'Retirado', 'retirado', 'Cancelado', 'recusado'] },
            },
          }),
          pessoasMigrationEnabled(this.prisma)
            ? this.prisma.visitas.count({
                where: {
                  id_condominio: condId,
                  OR: [
                    { data_entrada: { gte: hojeIni, lte: hojeFim } },
                    { data_hora_inicio: { gte: hojeIni, lte: hojeFim } },
                  ],
                },
              })
            : this.prisma.visitantes.count({
                where: {
                  id_condominio: condId,
                  OR: [
                    { data_entrada: { gte: hojeIni, lte: hojeFim } },
                    { data_hora_inicio: { gte: hojeIni, lte: hojeFim } },
                  ],
                },
              }),
          pessoasMigrationEnabled(this.prisma)
            ? this.prisma.visitas.count({
                where: {
                  id_condominio: condId,
                  data_entrada: { not: null },
                  data_saida: null,
                },
              })
            : this.prisma.visitantes.count({
                where: {
                  id_condominio: condId,
                  data_entrada: { not: null },
                  data_saida: null,
                },
              }),
          this.prisma.ocorrencias.count({
            where: {
              id_condominio: condId,
              status: { notIn: [...STATUS_SOLUCIONADO] },
              ...(recorte != null && { OR: [{ publica: true }, { user: recorte }] }),
            },
          }),
        ]);

        return {
          packages: packagesCount,
          visits_today: visitsToday,
          visits: visitsToday,
          inside_condo: insideCondo,
          occurrences: occurrencesCount,
        };
      } catch (e) {
        console.error('Erro no dashboard summary do funcionário:', e);
        return {
          packages: 0,
          visits_today: 0,
          inside_condo: 0,
          occurrences: 0,
        };
      }
    } else {
      // Morador
      const { inicio: hojeIni, fim: hojeFim } = intervaloHojeBrasilia();

      const aptoUsers = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: idUser, apartamento: { condominio: { ativo: 1 } } },
        select: { id_apto: true },
      });
      const aptoIds = aptoUsers.map(a => a.id_apto);

      // Conta visitantes E prestadores: o card "Visitas Hoje" abre a lista
      // conjunta do app, então o número precisa bater com o que ela mostra.
      // Só o dia de hoje: quem entrou em dias anteriores e segue dentro já
      // aparece em `insideCount` (selo "X no local"), não em "agendadas hoje".
      const visitsCountWhere = {
        id_apartamento: { in: aptoIds },
        OR: [
          {
            data_entrada: { gte: hojeIni, lte: hojeFim },
          },
          {
            data_hora_inicio: { gte: hojeIni, lte: hojeFim },
          },
        ],
      };
      const visitsCount = pessoasMigrationEnabled(this.prisma)
        ? await this.prisma.visitas.count({ where: visitsCountWhere })
        : await this.prisma.visitantes.count({ where: visitsCountWhere });

      // Quem está dentro agora (selo "X no local" do card do condomínio).
      // Sem este campo o app usava as visitas do dia como presença.
      const insideWhere = {
        id_apartamento: { in: aptoIds },
        data_entrada: { not: null },
        data_saida: null,
      };
      const insideCount = pessoasMigrationEnabled(this.prisma)
        ? await this.prisma.visitas.count({ where: insideWhere })
        : await this.prisma.visitantes.count({ where: insideWhere });

      const moras = await this.prisma.moradores.findMany({
        where: { id_user: idUser, condominio: { ativo: 1 } },
      });

      let packagesCount = 0;
      for (const m of moras) {
        if (
          m.id_condominio === null ||
          m.id_condominio === undefined ||
          m.apartamento === null ||
          m.apartamento === undefined
        ) {
          continue;
        }
        const countWhere: any = {
          id_condominio: m.id_condominio,
          destinatario_apto: m.apartamento,
          status: 'Aguardando',
        };

        if (m.bloco === null || m.bloco === undefined || m.bloco.trim() === '') {
          countWhere.OR = [
            { destinatario_bloco: null },
            { destinatario_bloco: '' }
          ];
        } else {
          countWhere.destinatario_bloco = m.bloco;
        }

        const cnt = await this.prisma.encomendas.count({
          where: countWhere,
        });
        packagesCount += cnt;
      }

      return {
        visits: visitsCount,
        packages: packagesCount,
        inside_condo: insideCount,
      };
    }
  }

  // "Meus eventos" da home: acessos (entrada/saída) do próprio usuário como
  // morador + acessos dos visitantes/prestadores que ele cadastrou ou do seu
  // apartamento. Para funcionários/porteiros: acessos de todo o condomínio.
  // Últimos 30 dias, do mais recente para o mais antigo.
  async getMeusEventos(idUser: number, limit = 15, typeAccess?: string) {
    if (!this.prisma.isConnected) return [];
    const lim = Math.min(Math.max(Number(limit) || 15, 1), 50);

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);

    // Se for perfil Funcionário/Porteiro:
    let idCondominioFuncionario: number | null = null;
    if (typeAccess === 'Funcionario') {
      const func = await this.prisma.funcionarios.findFirst({
        where: { id_user: idUser, condominio: { ativo: 1 } },
        select: { id_condominio: true },
      });
      idCondominioFuncionario = (await this.condominioDoVinculoSeAtivo(idUser, func?.id_condominio)) ?? null;
    }

    if (idCondominioFuncionario) {
      const flagFuncionario = pessoasMigrationEnabled(this.prisma);
      const [facialEvents, visitorsRaw] = await Promise.all([
        this.prisma.acessos_Facial.findMany({
          where: {
            id_condominio: idCondominioFuncionario,
            evento: { in: ['entrada', 'saida'] },
            timestamp: { gte: cutoff },
          },
          orderBy: { timestamp: 'desc' },
          take: 50,
        }),
        flagFuncionario
          ? this.prisma.visitas.findMany({
              where: {
                id_condominio: idCondominioFuncionario,
                OR: [
                  { data_entrada: { gte: cutoff } },
                  { data_saida: { gte: cutoff } },
                ],
              },
              select: {
                id: true,
                id_pessoa: true,
                id_condominio: true,
                id_apartamento: true,
                is_prestador: true,
                data_entrada: true,
                data_saida: true,
                categorias: true,
                pessoa: { select: { nome: true, tipo_pessoa: true, foto_pessoa: true } },
              },
              take: 50,
            })
          : this.prisma.visitantes.findMany({
              where: {
                id_condominio: idCondominioFuncionario,
                OR: [
                  { data_entrada: { gte: cutoff } },
                  { data_saida: { gte: cutoff } },
                ],
              },
              select: {
                id: true,
                nome: true,
                id_condominio: true,
                is_prestador: true,
                data_entrada: true,
                data_saida: true,
                foto_pessoa: true,
              },
              take: 50,
            }),
      ]);

      // Normaliza para uma forma comum: no caminho migrado, `nome` vem da
      // Pessoa relacionada e `id_pessoa` (id de Pessoa) fica disponível à
      // parte do `id` (id de Visita) — usado abaixo só para o dedup, ver
      // comentário em `jaVeioDoFacial`.
      const visitors = flagFuncionario
        ? (visitorsRaw as any[]).map((v) => ({
            id: v.id,
            id_pessoa_alt: v.id_pessoa as number | undefined,
            nome: v.pessoa?.nome ?? '',
            id_condominio: v.id_condominio,
            is_prestador: v.is_prestador,
            tipo_pessoa: v.pessoa?.tipo_pessoa ?? (v.is_prestador === 1 ? 'prestador' : 'visitante'),
            data_entrada: v.data_entrada,
            data_saida: v.data_saida,
            foto: linkDaFoto(v.pessoa?.foto_pessoa),
            categorias: v.categorias as string | null,
            metodo_interfone: metodoDaCategoriaInterfone(v.categorias),
          }))
        : (visitorsRaw as any[]).map((v) => ({
            id: v.id,
            id_pessoa_alt: undefined as number | undefined,
            nome: v.nome,
            id_condominio: v.id_condominio,
            is_prestador: v.is_prestador,
            tipo_pessoa: v.is_prestador === 1 ? 'prestador' : 'visitante',
            data_entrada: v.data_entrada,
            data_saida: v.data_saida,
            foto: linkDaFoto(v.foto_pessoa),
            categorias: null as string | null,
            metodo_interfone: null as MetodoInterfone | null,
          }));
      // Funcionário: o condomínio inteiro é o escopo.
      const visitaPorIdFunc = mapaVisitaDoFeed(visitors, (v) => v.id_condominio === idCondominioFuncionario);
      const fotoEntradaFunc = await fotosDaEntradaPeloInterfone(
        this.prisma as any,
        visitors.map((v) => ({ id: v.id, id_pessoa: v.id_pessoa_alt, id_condominio: v.id_condominio, data_entrada: v.data_entrada, categorias: v.categorias })),
      );

      // Acesso facial pode guardar o tipo existente na hora da passagem.
      // A lista móvel usa a classificação vigente da Pessoa para não exibir
      // como prestador quem já é visitante recorrente.
      const tipoAtualPorId = new Map<number, string>();
      // Foto pelos dois espaços de id que o facial pode ter gravado.
      const fotoPorId = new Map<number, string | null>();
      for (const v of visitors) {
        tipoAtualPorId.set(v.id, v.tipo_pessoa);
        if (v.id_pessoa_alt != null) tipoAtualPorId.set(v.id_pessoa_alt, v.tipo_pessoa);
        fotoPorId.set(v.id, v.foto);
        if (v.id_pessoa_alt != null) fotoPorId.set(v.id_pessoa_alt, v.foto);
      }
      const idsMoradorNoFeed = [
        ...new Set(facialEvents.map((e) => idMoradorDoEvento(e)).filter((id): id is number => id != null)),
      ];
      const fotoMorador = new Map<number, string | null>(
        idsMoradorNoFeed.length
          ? (await this.prisma.moradores.findMany({
              where: { id: { in: idsMoradorNoFeed } },
              select: { id: true, foto_pessoa: true, user: { select: { photo: true } } },
            })).map((m: any) => [m.id, linkDaFoto(m.foto_pessoa, m.user?.photo)])
          : [],
      );
      const facialEventsAtualizados = facialEvents.map((e) => {
        const idVis = e.id_morador != null ? undefined : idVisitanteDoEvento(e);
        return { ...e, tipo_pessoa: (idVis != null ? tipoAtualPorId.get(idVis) : undefined) ?? e.tipo_pessoa };
      });

      const DEDUP_MS = 15_000;
      const facialBuckets = new Set<string>();
      for (const a of facialEventsAtualizados) {
        const b = Math.floor(a.timestamp.getTime() / DEDUP_MS);
        for (const id of idsDoEventoParaDedup(a)) {
          facialBuckets.add(`${id}:${a.evento}:${b}`);
          facialBuckets.add(`${id}:${a.evento}:${b - 1}`);
          facialBuckets.add(`${id}:${a.evento}:${b + 1}`);
        }
      }
      // `Acessos_Facial.id_pessoa` não tem um único espaço de id consistente
      // no caminho migrado — alguns tipos de evento gravam o id de `Visita`,
      // outros o de `Pessoa` (ver facial.service.ts, não alterado aqui;
      // limitação conhecida, correção definitiva exige mudança de schema,
      // rastreada separadamente). Por isso o dedup checa os dois ids quando
      // disponíveis (`idPessoaAlt`), em vez de assumir um espaço só — sem
      // isso, um acesso já contabilizado pelo facial podia reaparecer
      // duplicado como evento "manual" no feed.
      const jaVeioDoFacial = (
        idVis: number,
        evento: 'entrada' | 'saida',
        ts: Date,
        idPessoaAlt?: number,
      ) => {
        const bucket = Math.floor(ts.getTime() / DEDUP_MS);
        if (facialBuckets.has(`${idVis}:${evento}:${bucket}`)) return true;
        if (idPessoaAlt != null && facialBuckets.has(`${idPessoaAlt}:${evento}:${bucket}`)) return true;
        return false;
      };

      const manualEv = [];
      for (const v of visitors) {
        const marcos: [('entrada' | 'saida'), Date | null][] = [
          ['entrada', v.data_entrada],
          ['saida', v.data_saida],
        ];
        for (const [evento, ts] of marcos) {
          if (!ts || ts < cutoff || jaVeioDoFacial(v.id, evento, ts, v.id_pessoa_alt)) continue;
          manualEv.push({
            id: -(v.id * 2 + (evento === 'saida' ? 1 : 0)),
            id_pessoa: v.id,
            id_condominio: v.id_condominio,
            nome_pessoa: v.nome ?? '',
            evento,
            tipo_pessoa: v.tipo_pessoa,
            tipo_dispositivo: metodoDaEntradaManual(evento, v.metodo_interfone),
            confianca: null,
            timestamp: ts,
            // Entrada pelo interfone: a foto da chamada (recorte > snapshot), senão a da Pessoa.
            foto_evento: evento === 'entrada' ? fotoEntradaFunc.get(v.id) ?? null : null,
          });
        }
      }

      const conds = await this.prisma.condominios.findMany({
        where: { id: idCondominioFuncionario },
        select: { id: true, nome: true },
      });
      const condNome = conds.length ? conds[0].nome : '';

      const merged = [
        ...facialEventsAtualizados.map((e) => ({
          e,
          categoria: e.tipo_pessoa === 'morador' ? 'voce' : (e.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante'),
        })),
        ...manualEv.map((e) => ({
          e,
          categoria: e.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
        })),
      ];
      merged.sort((a, b) => b.e.timestamp.getTime() - a.e.timestamp.getTime());

      return merged.slice(0, lim).map(({ e, categoria }) => ({
        id: e.id,
        id_pessoa: e.id_pessoa,
        // Visita que o app abre (GET /visitantes/:id); morador e sem vínculo: null.
        id_visita: idMoradorDoEvento(e) != null
          ? null
          // Coluna do evento (o escopo é o condomínio inteiro, que a busca já filtra); legado: o mapa.
          : ((e as any).id_visita ?? visitaPorIdFunc.get(idVisitanteDoEvento(e as any) as number) ?? null),
        nome: (e.nome_pessoa || '').replace(/\s*\([^)]*\)\s*$/, '').trim(),
        evento: e.evento,
        tipo_pessoa: e.tipo_pessoa,
        tipo_dispositivo: e.tipo_dispositivo,
        metodo_label: rotuloDoMetodoNoFeed(e.tipo_dispositivo),
        confianca: e.confianca,
        categoria,
        // 01/12: o snapshot da chamada sem rosto não cobre a foto do cadastro (fotoDoEvento).
        foto:
          fotoDoEvento(
            (e as any).foto_evento,
            idMoradorDoEvento(e) != null
              ? fotoMorador.get(idMoradorDoEvento(e) as number)
              : fotoPorId.get(idVisitanteDoEvento(e as any) as number),
          ) ?? null,
        condominio: condNome,
        timestamp: e.timestamp,
      }));
    }

    const [moras, aptoUsers] = await Promise.all([
      this.prisma.moradores.findMany({
        where: { id_user: idUser, condominio: { ativo: 1 } },
        select: { id: true, foto_pessoa: true, user: { select: { photo: true } } },
      }),
      this.prisma.apartamentos_Users.findMany({ where: { id_user: idUser, apartamento: { condominio: { ativo: 1 } } }, select: { id_apto: true } }),
    ]);
    const moradorIds = moras.map((m) => m.id);
    const aptoIds = aptoUsers.map((a) => a.id_apto);

    const flagMorador = pessoasMigrationEnabled(this.prisma);
    const visitorsRaw = flagMorador
      ? await this.prisma.visitas.findMany({
          where: {
            OR: [
              { user: idUser },
              ...(aptoIds.length ? [{ id_apartamento: { in: aptoIds } }] : []),
            ],
          },
          select: {
            id: true,
            id_pessoa: true,
            id_condominio: true,
            id_apartamento: true,
            is_prestador: true,
            data_entrada: true,
            data_saida: true,
            data_hora_inicio: true,
            data_hora_termino: true,
            created_at: true,
            categorias: true,
            pessoa: { select: { nome: true, tipo_pessoa: true, foto_pessoa: true } },
          },
        })
      : await this.prisma.visitantes.findMany({
          where: {
            OR: [
              { user: idUser },
              ...(aptoIds.length ? [{ id_apartamento: { in: aptoIds } }] : []),
            ],
          },
          select: {
            id: true,
            nome: true,
            id_condominio: true,
            id_apartamento: true,
            is_prestador: true,
            data_entrada: true,
            data_saida: true,
            data_hora_inicio: true,
            data_hora_termino: true,
            created_at: true,
            foto_pessoa: true,
          },
        });

    // Mesma normalização do ramo funcionário acima: `id_pessoa_alt` só existe
    // no caminho migrado (id de Pessoa, à parte do `id` de Visita).
    const visitors = flagMorador
      ? (visitorsRaw as any[]).map((v) => ({
          id: v.id,
          id_pessoa_alt: v.id_pessoa as number | undefined,
          nome: v.pessoa?.nome ?? '',
          id_condominio: v.id_condominio,
          is_prestador: v.is_prestador,
          tipo_pessoa: v.pessoa?.tipo_pessoa ?? (v.is_prestador === 1 ? 'prestador' : 'visitante'),
          data_entrada: v.data_entrada,
          data_saida: v.data_saida,
          data_hora_inicio: v.data_hora_inicio as Date | null | undefined,
          data_hora_termino: v.data_hora_termino as Date | null | undefined,
          created_at: v.created_at as Date | null | undefined,
          foto: linkDaFoto(v.pessoa?.foto_pessoa),
          id_apartamento: v.id_apartamento as number | null | undefined,
          categorias: v.categorias as string | null,
          metodo_interfone: metodoDaCategoriaInterfone(v.categorias),
        }))
      : (visitorsRaw as any[]).map((v) => ({
          id: v.id,
          id_pessoa_alt: undefined as number | undefined,
          nome: v.nome,
          id_condominio: v.id_condominio,
          is_prestador: v.is_prestador,
          tipo_pessoa: v.tipo_pessoa,
          data_entrada: v.data_entrada,
          data_saida: v.data_saida,
          data_hora_inicio: v.data_hora_inicio as Date | null | undefined,
          data_hora_termino: v.data_hora_termino as Date | null | undefined,
          created_at: v.created_at as Date | null | undefined,
          foto: linkDaFoto(v.foto_pessoa),
          id_apartamento: v.id_apartamento as number | null | undefined,
          categorias: null as string | null,
          metodo_interfone: null as MetodoInterfone | null,
        }));
    // Morador: só as unidades DELE (a visita que ele criou para outra unidade aparece, mas não abre).
    const visitaPorId = mapaVisitaDoFeed(visitors, (v) => v.id_apartamento != null && aptoIds.includes(Number(v.id_apartamento)));
    const idsVisitaNoEscopo = new Set(visitaPorId.values());
    const fotoEntrada = await fotosDaEntradaPeloInterfone(
      this.prisma as any,
      visitors.map((v) => ({ id: v.id, id_pessoa: v.id_pessoa_alt, id_condominio: v.id_condominio, data_entrada: v.data_entrada, categorias: v.categorias })),
    );
    const visitorIds = visitors.map((v) => v.id);
    // No caminho migrado, o filtro de `Acessos_Facial.id_pessoa` abaixo
    // precisa cobrir os dois espaços de id possíveis para estes visitantes —
    // `Visitas.id` (visitorIds) e `Pessoas.id` (visitorPessoaIds) — porque
    // `id_pessoa` não tem um espaço único consistente no caminho migrado
    // (ver comentário completo abaixo, e o mesmo limite documentado no ramo
    // funcionário). Produção mantém as duas faixas de autoincrement
    // disjuntas hoje como rede de segurança operacional, mas isso não é uma
    // garantia — só o motivo de essa degradação ser segura no estado atual.
    const visitorPessoaIds = flagMorador
      ? [...new Set((visitors.map((v) => v.id_pessoa_alt).filter((id): id is number => id != null)))]
      : [];
    const visEvIdFilter = flagMorador
      ? [...new Set([...visitorIds, ...visitorPessoaIds])]
      : visitorIds;

    const [morEv, visEv] = await Promise.all([
      moradorIds.length
        ? this.prisma.acessos_Facial.findMany({
            where: {
              ...wherePessoaDoEvento('morador', moradorIds, ['morador']),
              evento: { in: ['entrada', 'saida'] },
              timestamp: { gte: cutoff },
            },
            orderBy: { timestamp: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
      visEvIdFilter.length
        ? this.prisma.acessos_Facial.findMany({
            where: {
              // Coluna tipada primeiro (visita / Pessoa / Visitantes legado); `id_pessoa` é polimórfico e só
              // vale para a linha sem nenhuma coluna tipada, e ainda assim dentro do condomínio.
              id_condominio: { in: [...new Set(visitors.map((v) => v.id_condominio))] },
              OR: [
                ...(flagMorador
                  ? [{ id_visita: { in: visitorIds } }, ...(visitorPessoaIds.length ? [{ id_pessoa_ref: { in: visitorPessoaIds } }] : [])]
                  : [{ id_visitante: { in: visitorIds } }]),
                {
                  id_visita: null, id_pessoa_ref: null, id_visitante: null, id_morador: null, id_prestador: null,
                  tipo_pessoa: { in: ['visitante', 'prestador'] },
                  id_pessoa: { in: visEvIdFilter },
                },
              ],
              evento: { in: ['entrada', 'saida'] },
              timestamp: { gte: cutoff },
            },
            orderBy: { timestamp: 'desc' },
            // Margem: o filtro da janela das visitas (em memória, abaixo) descarta parte; o corte em
            // MAX_EVENTOS_VISITANTES_FEED vem depois dele.
            take: BUSCA_EVENTOS_VISITANTES_FEED,
          })
        : Promise.resolve([]),
    ]);

    // Entrada/saída registrada na portaria (check-in manual ou PIN) não passa
    // pelo terminal, então não existe em Acessos_Facial: é montada a partir do
    // próprio registro do visitante, do mesmo jeito que a linha do tempo do
    // detalhe. Sem isso o feed do app perdia todo acesso que não fosse facial.
    const tipoAtualPorId = new Map<number, string>();
    // Foto pelos dois espaços de id que o facial pode ter gravado.
    const fotoPorId = new Map<number, string | null>();
    for (const v of visitors) {
      tipoAtualPorId.set(v.id, v.tipo_pessoa);
      if (v.id_pessoa_alt != null) tipoAtualPorId.set(v.id_pessoa_alt, v.tipo_pessoa);
      fotoPorId.set(v.id, v.foto);
      if (v.id_pessoa_alt != null) fotoPorId.set(v.id_pessoa_alt, v.foto);
    }
    const fotoMorador = new Map<number, string | null>(
      moras.map((m: any) => [m.id, linkDaFoto(m.foto_pessoa, m.user?.photo)]),
    );
    // O id da Pessoa cobre TODAS as visitas dela no condomínio (inclusive a outras unidades): o evento só
    // é do morador se cair na janela de uma visita dele, no mesmo condomínio.
    const FOLGA_JANELA_VISITA_MS = 60 * 60 * 1000;
    const ms = (d?: Date | null) => (d ? new Date(d).getTime() : null);
    // Fim da janela: a saída; senão o término agendado (mesmo com entrada); senão o teto a partir da entrada
    // (ou do início). Antes, entrada sem saída deixava a janela aberta até agora e casava as passagens da
    // mesma Pessoa por outras unidades, dias depois. Entrada depois do término agendado (atraso) estende o fim
    // até a entrada, para o próprio evento de entrada não cair fora.
    const janelas = visitors.map((v) => {
      const inicios = [v.data_hora_inicio, v.data_entrada, v.created_at].map(ms).filter((t): t is number => t != null);
      const entrada = ms(v.data_entrada);
      const termino = ms(v.data_hora_termino);
      const base = entrada ?? ms(v.data_hora_inicio) ?? ms(v.created_at);
      const fim =
        ms(v.data_saida) ??
        (termino != null ? Math.max(termino, entrada ?? termino) : base != null ? base + TETO_JANELA_VISITA_SEM_FIM_MS : -Infinity);
      return {
        ids: [v.id, v.id_pessoa_alt].filter((id): id is number => id != null),
        cond: v.id_condominio,
        de: inicios.length ? Math.min(...inicios) - FOLGA_JANELA_VISITA_MS : -Infinity,
        ate: fim + FOLGA_JANELA_VISITA_MS,
      };
    });
    // Corte DEPOIS do filtro: a busca traz uma margem maior (ver visEv acima).
    const visEvDoMorador = visEv
      .filter((e) => {
        const t = e.timestamp.getTime();
        // Evento com a visita gravada cai nela, sem olhar o horário; senão pela Pessoa/legado + janela.
        if (e.id_visita != null) return janelas.some((j) => j.cond === e.id_condominio && j.ids[0] === e.id_visita);
        const idPessoa = (e.id_pessoa_ref ?? e.id_visitante ?? e.id_pessoa) as number;
        return janelas.some((j) => j.cond === e.id_condominio && j.ids.includes(idPessoa) && t >= j.de && t <= j.ate);
      })
      .slice(0, MAX_EVENTOS_VISITANTES_FEED);
    const visEvAtualizados = visEvDoMorador.map((e) => {
      const idVis = idVisitanteDoEvento(e);
      return { ...e, tipo_pessoa: (idVis != null ? tipoAtualPorId.get(idVis) : undefined) ?? e.tipo_pessoa };
    });

    const DEDUP_MS = 15_000;
    const facialBuckets = new Set<string>();
    for (const a of visEvAtualizados) {
      const b = Math.floor(a.timestamp.getTime() / DEDUP_MS);
      for (const id of idsDoEventoParaDedup(a)) {
        facialBuckets.add(`${id}:${a.evento}:${b}`);
        facialBuckets.add(`${id}:${a.evento}:${b - 1}`);
        facialBuckets.add(`${id}:${a.evento}:${b + 1}`);
      }
    }
    // `Acessos_Facial.id_pessoa` não tem um único espaço de id consistente no
    // caminho migrado — alguns tipos de evento gravam o id de `Visita`,
    // outros o de `Pessoa` (ver facial.service.ts, não alterado aqui;
    // limitação conhecida, correção definitiva exige mudança de schema,
    // rastreada separadamente). Por isso o dedup checa os dois ids quando
    // disponíveis (`idPessoaAlt`).
    const jaVeioDoFacial = (
      idVis: number,
      evento: 'entrada' | 'saida',
      ts: Date,
      idPessoaAlt?: number,
    ) => {
      const bucket = Math.floor(ts.getTime() / DEDUP_MS);
      if (facialBuckets.has(`${idVis}:${evento}:${bucket}`)) return true;
      if (idPessoaAlt != null && facialBuckets.has(`${idPessoaAlt}:${evento}:${bucket}`)) return true;
      return false;
    };

    const manualEv = [];
    for (const v of visitors) {
      const marcos: [('entrada' | 'saida'), Date | null][] = [
        ['entrada', v.data_entrada],
        ['saida', v.data_saida],
      ];
      for (const [evento, ts] of marcos) {
        if (!ts || ts < cutoff || jaVeioDoFacial(v.id, evento, ts, v.id_pessoa_alt)) continue;
        manualEv.push({
          // Id sintético (negativo) — não colide com o id real do acesso facial,
          // que o app usa só para destacar o item vindo do push.
          id: -(v.id * 2 + (evento === 'saida' ? 1 : 0)),
          id_pessoa: v.id,
          id_condominio: v.id_condominio,
          nome_pessoa: v.nome ?? '',
          evento,
          tipo_pessoa: v.tipo_pessoa || (v.is_prestador === 1 ? 'prestador' : 'visitante'),
          tipo_dispositivo: metodoDaEntradaManual(evento, v.metodo_interfone),
          confianca: null,
          timestamp: ts,
          // Entrada pelo interfone: a foto da chamada (recorte > snapshot), senão a da Pessoa.
          foto_evento: evento === 'entrada' ? fotoEntrada.get(v.id) ?? null : null,
        });
      }
    }

    const condIds = [
      ...new Set([...morEv, ...visEvAtualizados, ...manualEv].map((e) => e.id_condominio)),
    ];
    const conds = condIds.length
      ? await this.prisma.condominios.findMany({
          where: { id: { in: condIds } },
          select: { id: true, nome: true },
        })
      : [];
    const condMap = new Map(conds.map((c) => [c.id, c.nome]));

    const merged = [
      ...morEv.map((e) => ({ e, categoria: 'voce' })),
      ...visEvAtualizados.map((e) => ({
        e,
        categoria: e.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
      })),
      ...manualEv.map((e) => ({ e, categoria: 'visitante' })),
    ];
    merged.sort((a, b) => b.e.timestamp.getTime() - a.e.timestamp.getTime());

    return merged.slice(0, lim).map(({ e, categoria }) => ({
      id: e.id,
      id_pessoa: e.id_pessoa,
      // Visita que o app abre (GET /visitantes/:id); o próprio morador e fora da unidade: null.
      id_visita: categoria === 'voce'
        ? null
        // Coluna do evento (só se a visita está no escopo dele); legado: o mapa.
        : ((e as any).id_visita != null
          ? (idsVisitaNoEscopo.has((e as any).id_visita) ? (e as any).id_visita : null)
          : (visitaPorId.get(idVisitanteDoEvento(e as any) as number) ?? null)),
      nome: (e.nome_pessoa || '').replace(/\s*\([^)]*\)\s*$/, '').trim(),
      evento: e.evento,
      tipo_pessoa: e.tipo_pessoa,
      tipo_dispositivo: e.tipo_dispositivo,
      metodo_label: rotuloDoMetodoNoFeed(e.tipo_dispositivo),
      confianca: e.confianca,
      categoria,
      // 01/12: o snapshot da chamada sem rosto não cobre a foto do cadastro (fotoDoEvento).
      foto:
        fotoDoEvento(
          (e as any).foto_evento,
          categoria === 'voce'
            ? fotoMorador.get((idMoradorDoEvento(e as any) ?? e.id_pessoa) as number)
            : fotoPorId.get(idVisitanteDoEvento(e as any) as number),
        ) ?? null,
      condominio: condMap.get(e.id_condominio) || '',
      timestamp: e.timestamp,
    }));
  }

  /**
   * Central de notificações do app: junta num feed único tudo que interessa ao
   * usuário — encomendas, comunicados, respostas de ocorrência, contas a pagar,
   * reservas e entradas/saídas.
   *
   * É montado por agregação das tabelas de origem, sem tabela própria de
   * notificações: evita migração e mantém o feed sempre coerente com o dado
   * real (nada de aviso órfão de algo que foi apagado). O "lido" fica no app.
   */
  async getNotificacoes(idUser: number, limit = 50) {
    if (!this.prisma.isConnected) return [];
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 100);

    const [user, moras] = await Promise.all([
      this.prisma.users.findUnique({
        where: { id: idUser },
        select: {
          notif_encomendas: true,
          notif_comunicados: true,
          notif_ocorrencias: true,
          notif_visitantes: true,
        },
      }),
      this.prisma.moradores.findMany({ where: { id_user: idUser, condominio: { ativo: 1 } } }),
    ]);

    const quer = (flag: number | undefined | null) => flag !== 0;

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);

    type Item = {
      id: string;
      tipo: string;
      titulo: string;
      descricao: string;
      timestamp: Date;
      /** Financeiro: data de vencimento (AAAA-MM-DD). `timestamp` é quando a conta apareceu no aviso (F6). */
      vencimento?: string;
      /** Ação do próprio usuário (entrou/saiu, reserva que ele registrou): o selo do sino não conta (F18). */
      proprio?: boolean;
      /** 'voce' nos mesmos itens de `proprio` (o app lê este nome). */
      categoria?: 'voce';
    };
    const itens: Item[] = [];

    // --- Solicitações de autorização pendentes (Portaria Remota) ---
    //
    // O id do apartamento vem de Apartamentos_Users, não de Moradores: lá o
    // campo `apartamento` é texto ("101"), não a chave. É por Apartamentos_Users
    // que o resto do sistema resolve esse vínculo.
    const vinculosApto = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: idUser, apartamento: { condominio: { ativo: 1 } } },
      select: { id_apto: true, apartamento: { select: { id_condominio: true, bloco: true, apto: true } } },
    });
    const aptoIds = [
      ...new Set(vinculosApto.map((v) => v.id_apto).filter((id): id is number => id != null)),
    ];
    // Condomínios dos comunicados: os das unidades a que a conta está ligada
    // hoje. Moradores ficava com a linha do ex-morador depois que a unidade
    // saía, e ele seguia lendo os comunicados no feed.
    const condIds = [
      ...new Set(
        vinculosApto.map((v) => v.apartamento?.id_condominio).filter((v): v is number => v != null),
      ),
    ];
    if (aptoIds.length) {
      // O id embutido em `solicitacao-${id}` é só decorativo hoje — o app
      // (notificacoes_page.dart) extrai o número mas, para o tipo
      // 'solicitacao'/'autorizacao_visitante', só usa para abrir
      // PendentesVisitantePage() sem repassar o id adiante; a tela então
      // busca sua própria lista via GET /visitantes/pendentes (já migrado,
      // devolve id de Visita). Mesmo assim, este id segue o mesmo espaço
      // usado por `autorizar`/`negar` (id de Visita) para não criar um
      // contrato divergente caso algum consumidor futuro passe a usá-lo.
      const prazoPedido = new Date(Date.now() - AUTORIZACAO_EXPIRACAO_MS);
      if (pessoasMigrationEnabled(this.prisma)) {
        const pendentes = await this.prisma.visitas.findMany({
          where: {
            id_apartamento: { in: aptoIds },
            auth_status: 'pendente',
            // Mesmo prazo da caixa de pendentes e do autorizar: pedido vencido
            // não "aguarda autorização" (antes ficava no feed para sempre).
            auth_solicitado_em: { gte: prazoPedido },
          },
          include: { pessoa: { select: { nome: true } } },
          take: 10,
        });
        for (const v of pendentes) {
          itens.push({
            id: `solicitacao-${v.id}`,
            tipo: 'solicitacao',
            titulo: 'Solicitação de Entrada na Portaria',
            descricao: `${v.pessoa.nome} aguarda sua autorização na portaria para entrar.`,
            timestamp: v.auth_solicitado_em || v.data_hora_inicio || new Date(),
          });
        }
      } else {
        const pendentes = await this.prisma.visitantes.findMany({
          where: {
            id_apartamento: { in: aptoIds },
            auth_status: 'pendente',
            auth_solicitado_em: { gte: prazoPedido },
          },
          take: 10,
        });
        for (const p of pendentes) {
          itens.push({
            id: `solicitacao-${p.id}`,
            tipo: 'solicitacao',
            titulo: 'Solicitação de Entrada na Portaria',
            descricao: `${p.nome} aguarda sua autorização na portaria para entrar.`,
            // `data_visita` não existe em Visitantes; a janela da visita começa
            // em data_hora_inicio.
            timestamp: p.auth_solicitado_em || p.data_hora_inicio || new Date(),
          });
        }
      }
    }

    // --- Encomendas endereçadas ao apto/bloco do morador ---
    if (quer(user?.notif_encomendas)) {
      const wheres = moras
        .filter((m) => m.id_condominio != null && m.apartamento != null)
        .map((m) => {
          const w: any = {
            id_condominio: m.id_condominio,
            destinatario_apto: m.apartamento,
          };
          if (!m.bloco || m.bloco.trim() === '') {
            w.OR = [{ destinatario_bloco: null }, { destinatario_bloco: '' }];
          } else {
            w.destinatario_bloco = m.bloco;
          }
          return w;
        });

      if (wheres.length) {
        const encomendas = await this.prisma.encomendas.findMany({
          where: { OR: wheres, created_at: { gte: cutoff } },
          orderBy: { created_at: 'desc' },
          take: 20,
        });
        for (const e of encomendas) {
          const status = (e.status || '').toLowerCase();
          const retirada = status === 'retirada';
          // `Esperando` = o morador avisou, mas ainda não chegou na portaria.
          const esperando = status === 'esperando';
          itens.push({
            id: `encomenda-${e.id}`,
            tipo: 'encomenda',
            titulo: retirada
              ? 'Encomenda retirada'
              : esperando
                ? 'Encomenda a caminho'
                : 'Encomenda recebida',
            descricao: retirada
              ? `${e.descricao} foi retirada.`
              : esperando
                ? `${e.descricao} foi avisada e ainda não chegou na portaria.`
                : `${e.descricao} chegou e está aguardando retirada.`,
            // Momento do evento mais recente: o app marca como nova comparando
            // com a última visita ao feed, e uma encomenda avisada (created_at)
            // que chega depois na portaria (recebido_em) precisa reaparecer.
            timestamp: retirada
              ? (e.retirado_em ?? e.recebido_em ?? e.created_at)
              : esperando
                ? e.created_at
                : (e.recebido_em ?? e.created_at),
          });
        }
      }
    }

    // --- Comunicados do(s) condomínio(s) ---
    if (quer(user?.notif_comunicados) && condIds.length) {
      // Recorte por bloco/unidade: a mesma regra do ComunicadosService
      // (contaVeComunicado), com as unidades da conta NO condomínio do
      // comunicado. Filtra antes de cortar em 20.
      const unidadesPorCond = new Map<number, Unidade[]>();
      for (const v of vinculosApto) {
        const cond = v.apartamento?.id_condominio;
        if (cond == null || v.id_apto == null) continue;
        const lista = unidadesPorCond.get(cond) ?? [];
        lista.push({ id_apto: v.id_apto, bloco: v.apartamento?.bloco ?? null, apto: v.apartamento?.apto ?? null });
        unidadesPorCond.set(cond, lista);
      }
      // Filtra depois de buscar: o recorte pode esconder quase tudo de uma página.
      // Busca em páginas de 100 até juntar 20 visíveis ou acabar (teto de 5).
      const PAGINA = 100;
      const comunicados: any[] = [];
      for (let pagina = 0; pagina < 5 && comunicados.length < 20; pagina++) {
        const candidatos = await this.prisma.comunicados.findMany({
          where: { id_condominio: { in: condIds }, created_at: { gte: cutoff } },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          skip: pagina * PAGINA,
          take: PAGINA,
          include: { destinos: { select: { bloco: true, id_apto: true } } },
        });
        for (const c of candidatos) {
          // Um comunicado novo entre duas páginas desliza os itens: não repete o id.
          if (comunicados.some((x) => x.id === c.id)) continue;
          if (contaVeComunicado(c, c.destinos, unidadesPorCond.get(c.id_condominio) ?? [])) comunicados.push(c);
        }
        if (candidatos.length < PAGINA) break;
      }
      comunicados.length = Math.min(comunicados.length, 20);
      for (const c of comunicados) {
        itens.push({
          id: `comunicado-${c.id}`,
          tipo: 'comunicado',
          titulo: c.titulo,
          descricao: (c.descricao || '').replace(/<[^>]*>/g, '').trim(),
          timestamp: c.created_at,
        });
      }
    }

    // --- Ocorrências do usuário que já foram respondidas ---
    if (quer(user?.notif_ocorrencias)) {
      const ocorrencias = await this.prisma.ocorrencias.findMany({
        where: { user: idUser, resposta_at: { not: null, gte: cutoff } },
        orderBy: { resposta_at: 'desc' },
        take: 20,
      });
      for (const o of ocorrencias) {
        itens.push({
          id: `ocorrencia-${o.id}`,
          tipo: 'ocorrencia',
          titulo: 'Ocorrência respondida',
          descricao: (o.resposta || '').trim(),
          timestamp: o.resposta_at as Date,
        });
      }
    }

    // --- Contas em aberto: vencidas e a vencer nos próximos 7 dias ---
    const limiteVencimento = new Date();
    limiteVencimento.setDate(limiteVencimento.getDate() + 7);
    const contas = await this.prisma.financeiro.findMany({
      where: {
        id_usuario: idUser,
        pago: 0,
        data_vencimento: { not: null, lte: limiteVencimento },
      },
      orderBy: { data_vencimento: 'asc' },
      take: 20,
    });
    // data_vencimento é @db.Date: compara com a data de hoje em Brasília.
    const hoje = hojeBrasilia();
    const agoraMs = Date.now();
    const JANELA_AVISO_MS = 7 * 24 * 60 * 60 * 1000;
    for (const f of contas) {
      const venc = f.data_vencimento as Date;
      const vencida = venc < hoje;
      const valor = Number(f.valor ?? 0).toFixed(2).replace('.', ',');
      // F6: o vencimento (futuro) no `timestamp` deixava o selo do sino aceso
      // até a conta vencer. O aviso "nasce" quando a conta entra na janela de
      // 7 dias ou quando é emitida, o que vier depois, e nunca no futuro.
      const emitida = f.created_at ? new Date(f.created_at).getTime() : 0;
      const entrouNaJanela = new Date(venc).getTime() - JANELA_AVISO_MS;
      const nasceu = Math.min(agoraMs, Math.max(emitida || 0, entrouNaJanela));
      // O app (inclusive o 1.2.49 das lojas) mostrava o vencimento pelo
      // `timestamp`; agora ele vai no texto, que toda versão exibe.
      const [ano, mes, dia] = new Date(venc).toISOString().slice(0, 10).split('-');
      const quando = `${vencida ? 'venceu' : 'vence'} em ${dia}/${mes}/${ano}`;
      itens.push({
        id: `financeiro-${f.id}`,
        tipo: 'financeiro',
        titulo: vencida ? 'Conta vencida' : 'Conta a vencer',
        descricao: `${f.nome ?? 'Cobrança'} — R$ ${valor} · ${quando}`,
        timestamp: new Date(nasceu),
        vencimento: new Date(venc).toISOString().slice(0, 10),
      });
    }

    // --- Reservas de áreas comuns ---
    const reservas = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: { id_user: idUser, updated_at: { gte: cutoff } },
      orderBy: { updated_at: 'desc' },
      include: { area: { select: { nome: true } } },
      take: 20,
    });
    for (const r of reservas) {
      const st = (r.status || '').toLowerCase();
      // Um rótulo por estado: só o pendente fala em "aguardando"; cancelada (pelo morador, pela
      // administração, manutenção ou falta de confirmação) e estados sem rótulo nunca caem em "registrada".
      const pendente = st === 'pendente';
      const rotulo =
        st === 'aprovado' || st === 'aprovada'
          ? 'Reserva aprovada'
          : st === 'recusado' || st === 'recusada'
            ? 'Reserva recusada'
            : st.startsWith('cancel')
              ? 'Reserva cancelada'
              : pendente
                ? 'Reserva aguardando aprovação'
                : 'Reserva atualizada';
      const dia = r.data ? new Date(r.data).toLocaleDateString('pt-BR') : '';
      // Pendente é o próprio pedido do usuário; aprovação, recusa e
      // cancelamento podem vir de terceiros e contam.
      const proprio = pendente;
      itens.push({
        id: `reserva-${r.id}`,
        tipo: 'reserva',
        titulo: rotulo,
        descricao: `${r.area?.nome ?? 'Área comum'}${dia ? ` — ${dia}` : ''}`,
        timestamp: r.updated_at,
        ...(proprio ? { proprio: true, categoria: 'voce' as const } : {}),
      });
    }

    // --- Entradas e saídas (reaproveita o feed de acessos já existente) ---
    if (quer(user?.notif_visitantes)) {
      const eventos = await this.getMeusEventos(idUser, 20);
      for (const e of eventos as any[]) {
        const entrou = e.evento === 'entrada';
        const souEu = e.categoria === 'voce';
        itens.push({
          id: `acesso-${e.id}`,
          tipo: 'acesso',
          titulo: entrou ? 'Entrada registrada' : 'Saída registrada',
          descricao: souEu
            ? `Você ${entrou ? 'entrou' : 'saiu'} no condomínio.`
            : `${e.nome} ${entrou ? 'entrou' : 'saiu'}.`,
          timestamp: e.timestamp,
          ...(souEu ? { proprio: true, categoria: 'voce' as const } : {}),
        });
      }
    }

    itens.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return itens.slice(0, lim);
  }

  // Exclusão de conta (LGPD / requisito Play Store): apaga o usuário logado e,
  // por cascata de FK no banco, seus dados vinculados (morador/síndico, veículos,
  // vagas, etc.). Escopo estrito por id do JWT — remove apenas a própria conta.
  // O rosto nos terminais não segue a cascata: as linhas são lidas antes e o rosto sai DEPOIS do
  // DELETE bem-sucedido (se o DELETE falhar, a conta continua e o rosto também).
  async deleteAccount(idUser: number) {
    if (!this.prisma.isConnected) return { success: true };
    if (!idUser || Number.isNaN(idUser)) {
      return { success: false, message: 'Usuário inválido' };
    }
    // Login web de funcionário (Funcionarios_Portaria) não tem FK para Users;
    // remove pelo e-mail do usuário para não deixar acesso órfão — mas só nos
    // condomínios em que a pessoa é da equipe (Funcionarios ou
    // Sindicos_Condominios). O e-mail do Users não é verificado: só pelo
    // e-mail, uma conta criada com o e-mail do porteiro de outro prédio
    // apagava o acesso dele ao console. Os vínculos são lidos antes do DELETE,
    // que os leva em cascata.
    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      select: { login: true, email: true, name: true, photo: true, profile_image: true },
    });
    const emails = [...new Set([user?.login, user?.email].filter((e): e is string => !!e))];
    // Auditoria: os vínculos somem na cascata do DELETE, então os condomínios são lidos antes.
    const condominiosDaConta: Array<number | null | undefined> = [];
    if (emails.length > 0) {
      const [comoFuncionario, comoSindico] = await Promise.all([
        this.prisma.funcionarios.findMany({ where: { id_user: idUser }, select: { id_condominio: true } }),
        this.prisma.sindicos_Condominios.findMany({ where: { id_user: idUser }, select: { id_condominio: true } }),
      ]);
      const condominios = [...new Set([...comoFuncionario, ...comoSindico].map((v) => v.id_condominio))];
      condominiosDaConta.push(...condominios);
      if (condominios.length > 0) {
        await this.prisma.funcionarios_Portaria.deleteMany({
          where: { login: { in: emails }, id_condominio: { in: condominios } },
        });
      }
    }
    // O rosto do morador também está gravado nos terminais. A cascata apaga as linhas de Moradores,
    // que são o único lugar com o face_id, e o template biométrico ficava no aparelho. Por isso as
    // linhas são lidas ANTES do DELETE, e o rosto sai DEPOIS dele, só se deu certo: antes, o unsync
    // saía primeiro e um DELETE recusado (ex.: FK RESTRICT da vaga) deixava a conta ativa sem rosto.
    // Best-effort, como no remove do morador: falha de terminal não desfaz a exclusão.
    // As mesmas linhas dizem de quem revogar os passes da carteira depois.
    let linhasMorador: Array<{
      id: number;
      face_id: string | null;
      id_condominio: number | null;
      foto_pessoa?: string | null;
      foto_documento?: string | null;
    }> = [];
    const tagsGuarita: number[] = [];
    try {
      linhasMorador = await this.prisma.moradores.findMany({
        where: { id_user: idUser },
        select: { id: true, face_id: true, id_condominio: true, foto_pessoa: true, foto_documento: true },
      });
      // Módulo Guarita: as tags vêm pelos veículos, que a cascata do DELETE leva.
      if (this.guarita) {
        for (const m of linhasMorador) tagsGuarita.push(...(await this.guarita.tagsDoMorador(m.id)));
      }
    } catch (err: any) {
      this.logger.warn(`Exclusão de conta ${idUser}: não foi possível listar os rostos: ${err?.message ?? err}`);
    }
    condominiosDaConta.push(...linhasMorador.map((m) => m.id_condominio));
    try {
      const unidades = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: idUser },
        select: { apartamento: { select: { id_condominio: true } } },
      });
      condominiosDaConta.push(...(unidades ?? []).map((u) => u.apartamento?.id_condominio));
    } catch {
      // Só a auditoria perde o condomínio da unidade; a exclusão segue.
    }
    // Cobrança do condomínio (tudo que não é conta pessoal 'D') guarda o morador em id_usuario e
    // fk_fin_user é ON DELETE CASCADE: a exclusão apagava a taxa condominial da unidade. Desvincula antes,
    // na mesma transação do DELETE. Votos de assembleia/enquete FICAM: desde
    // prisma/sql/2026-11-15-assembleia-robusta.sql a FK fk_vu_user é ON DELETE SET NULL (id_user vira
    // nulo) e o voto guarda o retrato (tipo do vínculo, nome do votante, rótulo da unidade), então a
    // apuração e o mapa de votação não mudam. Mensagens de ocorrência (OcorrenciaMensagens.id_usuario)
    // ainda são NOT NULL e seguem em cascata até aplicar a parte 2 de
    // prisma/sql/2026-11-12-PROPOSTA-exclusao-conta-preserva-votos-mensagens.sql (não aplicado).
    // Visitas/vagas/convites que a conta cadastrou nas unidades dela: lidos ANTES do DELETE (a FK
    // fk_visita_user vira NULL e o autor some) e revogados DEPOIS, só se a exclusão deu certo.
    let planoRevogacao: Awaited<ReturnType<RevogarAcessosDoMoradorService['coletar']>> | null = null;
    if (this.revogador) {
      try {
        planoRevogacao = await this.revogador.coletar(idUser, await this.revogador.todasAsUnidades(idUser));
      } catch (err: any) {
        this.logger.error(`Exclusão de conta ${idUser}: não foi possível listar os acessos a revogar: ${err?.message ?? err}`);
      }
    }
    await this.prisma.$transaction([
      this.prisma.financeiro.updateMany({
        where: { id_usuario: idUser, OR: [{ tipo: null }, { NOT: { tipo: 'D' } }] },
        data: { id_usuario: null },
      }),
      // LGPD: a leitura de comunicado continua contando para a unidade, mas sem o nome da pessoa
      // (a FK id_user vira NULL no DELETE; o nome_leitor é o retrato que ficaria para sempre).
      this.prisma.comunicados_Leituras.updateMany({
        where: { id_user: idUser },
        data: { nome_leitor: 'Conta excluída' },
      }),
      this.prisma.$executeRaw`DELETE FROM Users WHERE id = ${idUser}`,
    ]);
    if (planoRevogacao && this.revogador) {
      await this.revogador
        .aplicar(planoRevogacao, 'conta excluída')
        .catch((err: any) => this.logger.error(`Exclusão de conta ${idUser}: revogação dos acessos falhou: ${err?.message ?? err}`));
    }
    // Só com a conta apagada (DELETE recusado não vira linha de exclusão). Rota sem id_condominio: o interceptor
    // não grava. Uma linha em cada condomínio do vínculo; sem vínculo, nada (nunca id_condominio 0).
    await this.auditarNoApp(condominiosDaConta, {
      usuario_nome: (user?.name || user?.email || user?.login || `Conta #${idUser}`).toString(),
      usuario_email: user?.email || undefined,
      acao: 'DELETE',
      modulo: 'users',
      entidade_id: idUser,
      descricao: 'Conta excluída pelo próprio usuário',
      detalhes: { id_user: idUser, app: true },
    });
    // Só aqui, com a conta apagada: rosto, Guarita e carteira (em segundo plano, nunca lançam).
    // Também sem face_id: o terminal de área com reserva matricula sem gravar face_id (F5).
    for (const m of linhasMorador) {
      this.facial
        .unsyncMoradorExcluido(m.id, m.face_id, m.id_condominio)
        .catch((err: any) =>
          this.logger.warn(`Unsync facial morador ${m.id} (exclusão de conta) falhou: ${err?.message ?? err}`),
        );
    }
    // C10 (12/12): os arquivos saíam do alcance junto com as linhas (rosto e documento de cada cadastro
    // de morador, foto do perfil). Depois do DELETE, e só o que nenhuma outra linha ainda referencia; o
    // que falhar aqui a varredura diária de órfãos apaga (common/storage/fotos-sem-referencia.ts).
    await apagarFotosSemReferencia(
      this.prisma,
      this.storage,
      [user?.photo, user?.profile_image, ...linhasMorador.flatMap((m) => [m.foto_pessoa, m.foto_documento])],
      PREFIXOS_FOTO_CONTA,
      this.logger,
    );
    if (tagsGuarita.length && this.guarita) {
      await this.guarita
        .enfileirarRemocoes(tagsGuarita, 'Exclusão de conta')
        .catch((err: any) => this.logger.warn(`Exclusão de conta ${idUser}: remoção no Guarita falhou: ${err?.message ?? err}`));
    }
    // Passe da carteira: a validação já nega (morador_removido); revogar e avisar faz o passe
    // aparecer inválido no celular. Em segundo plano (revogarDoMorador nunca lança).
    if (this.wallet) {
      for (const m of linhasMorador) {
        if (m.id_condominio) void this.wallet.revogarDoMorador(m.id, m.id_condominio);
      }
    }
    return { success: true };
  }

  // ==========================================
  // PUSH / FCM
  // ==========================================

  /**
   * Registra o aparelho do usuário logado para receber push.
   *
   * Chamado pelo app na abertura e após qualquer login. Sem isso o usuário
   * não recebe nada — inclusive a autorização de portaria remota, que depende
   * da notificação chegar no morador para ele liberar ou negar a entrada.
   *
   * Um usuário pode ter VÁRIOS aparelhos (`Users_Devices`), e é isso que faz
   * celular e tablet — ou Android e iPhone — receberem os dois. Antes havia só
   * `Users.fcm_token`, um por usuário, e o último aparelho a abrir o app
   * silenciava o outro.
   *
   * Um token, porém, pertence a um aparelho só: se o celular troca de dono
   * (o porteiro sai, o morador entra), o registro MIGRA para o novo usuário,
   * senão a notificação do novo continuaria caindo na conta antiga.
   */
  async updateFcmToken(
    idUser: number,
    fcmToken: string,
    plataforma?: string,
    cardTokenInicio?: string,
    cardAndroid?: boolean,
    cardTema?: string,
    cardVersao?: number,
    voipToken?: string | null,
    interfoneVersao?: number,
    alarme?: { versao?: unknown; pronto?: unknown; critico?: unknown },
  ) {
    if (!this.prisma.isConnected) return { success: true };
    if (!idUser || Number.isNaN(idUser)) {
      throw new BadRequestException('Usuário inválido');
    }
    const token = (fcmToken ?? '').trim();
    if (!token) {
      throw new BadRequestException('FCM Token é obrigatório');
    }

    // Token de push-to-start do card ao vivo (iPhone 17.2+). Ausente = não
    // mexe (app antigo, Android); string vazia = o aparelho deixou de ter.
    const card =
      cardTokenInicio === undefined || cardTokenInicio === null
        ? undefined
        : /^[0-9a-fA-F]{16,200}$/.test(cardTokenInicio.trim())
          ? cardTokenInicio.trim()
          : null;
    // Tema do app (o card do iPhone segue Claro/Escuro/Sistema). Ausente ou
    // inválido = não mexe (app antigo).
    const tema = temaValido(cardTema);
    // Versão do card que o app sabe desenhar (2 = também o de delivery).
    // Ausente ou inválida = não mexe (app antigo fica na 1, o padrão).
    const versao =
      typeof cardVersao === 'number' && Number.isInteger(cardVersao) && cardVersao >= 1 && cardVersao <= 99
        ? cardVersao
        : null;
    // Interfone: token PushKit (VoIP) do iPhone. Mesma regra do token do card:
    // ausente = não mexe; vazio ou inválido = o aparelho deixou de ter.
    const voip =
      voipToken === undefined || voipToken === null
        ? undefined
        : typeof voipToken === 'string' && /^[0-9a-fA-F]{16,200}$/.test(voipToken.trim())
          ? voipToken.trim()
          : null;
    // Versão do interfone que o app sabe atender (0 = sem interfone). Ausente
    // ou inválida = não mexe.
    const versaoInterfone =
      typeof interfoneVersao === 'number' && Number.isInteger(interfoneVersao) && interfoneVersao >= 0 && interfoneVersao <= 99
        ? interfoneVersao
        : null;
    // Alarme de plantão (app novo): ausente ou inválido = não mexe, campo a campo (app antigo fica em 0).
    const camposAlarme = camposDoAlarme(alarme);

    // O token é único na tabela: o upsert é o que migra o aparelho de dono.
    // Antes dele, encerra os cards ao vivo que o aparelho ainda mostra do dono
    // anterior (logout que não chegou ao servidor); os do próprio usuário ficam.
    if (this.cardAoVivo) {
      await this.cardAoVivo.encerrarDoToken(token, idUser).catch(() => undefined);
    }
    await this.prisma.users_Devices.upsert({
      where: { fcm_token: token },
      create: {
        id_user: idUser,
        fcm_token: token,
        plataforma: plataforma ?? null,
        ...(card ? { card_token_inicio: card } : {}),
        ...(cardAndroid === true ? { card_android: 1 } : {}),
        ...(tema ? { card_tema: tema } : {}),
        ...(versao ? { card_versao: versao } : {}),
        ...(voip ? { voip_token: voip } : {}),
        ...(versaoInterfone !== null ? { interfone_versao: versaoInterfone } : {}),
        ...camposAlarme,
      },
      update: {
        id_user: idUser,
        plataforma: plataforma ?? undefined,
        ...(card !== undefined ? { card_token_inicio: card } : {}),
        // App Android 1.2.42+ monta o card ao vivo; o antigo não manda o campo.
        ...(cardAndroid === true ? { card_android: 1 } : {}),
        ...(tema ? { card_tema: tema } : {}),
        ...(versao ? { card_versao: versao } : {}),
        ...(voip !== undefined ? { voip_token: voip } : {}),
        ...(versaoInterfone !== null ? { interfone_versao: versaoInterfone } : {}),
        ...camposAlarme,
      },
    });

    // Um token VoIP é um iPhone: se ele aparece noutro registro (o FCM trocou
    // de token e de conta ao mesmo tempo), sai de lá — senão o interfone da
    // conta antiga continuaria tocando neste aparelho.
    if (voip && this.prisma.users_Devices?.updateMany) {
      await this.prisma.users_Devices
        .updateMany({ where: { voip_token: voip, fcm_token: { not: token } }, data: { voip_token: null } })
        .catch(() => undefined);
    }

    // 14/12: mesma regra para o token de abertura do card: é do iPhone, não do
    // token FCM. Se o FCM do aparelho trocou, a linha antiga com o mesmo card
    // abriria o card duas vezes no mesmo iPhone (ou na conta antiga).
    if (card && this.prisma.users_Devices?.updateMany) {
      await this.prisma.users_Devices
        .updateMany({ where: { card_token_inicio: card, fcm_token: { not: token } }, data: { card_token_inicio: null } })
        .catch(() => undefined);
    }

    // 14/12: NÃO apaga mais os outros aparelhos do usuário. O deleteMany de
    // 13/08 (e3f1af53) silenciava o celular de verdade quando o morador abria o
    // app no tablet ou no emulador: sem interfone, card e alarme até ele reabrir
    // o app. O token que troca de conta já migra no upsert (fcm_token é único);
    // linha velha de token morto sai no envio (esquecerToken / tokenMorto) e o
    // logout apaga a linha do aparelho que saiu. Só um teto contra acúmulo.
    await this.limitarAparelhosDoUsuario(idUser);

    // `Users.fcm_token` continua recebendo o token mais recente porque é o que
    // os pontos de envio leem; o alcance aos demais aparelhos vem do fan-out
    // no NotificationsService, a partir de Users_Devices.
    await this.prisma.users.updateMany({
      where: { fcm_token: token, id: { not: idUser } },
      data: { fcm_token: null },
    });
    await this.prisma.users.update({
      where: { id: idUser },
      data: { fcm_token: token },
    });
    return { success: true };
  }

  /**
   * 14/12: guarda só os MAX_APARELHOS_POR_USUARIO aparelhos mais recentes do
   * usuário (o recém-registrado é o mais recente). Token de aparelho que o FCM
   * ainda não recusou (app reinstalado várias vezes, emuladores) não acumula
   * para sempre. Nunca lança: falha aqui não impede o registro.
   */
  private async limitarAparelhosDoUsuario(idUser: number): Promise<void> {
    const devices = this.prisma.users_Devices;
    if (typeof devices?.findMany !== 'function' || typeof devices?.deleteMany !== 'function') return;
    try {
      const excedentes: { id: number }[] = await devices.findMany({
        where: { id_user: idUser },
        orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
        skip: MAX_APARELHOS_POR_USUARIO,
        select: { id: true },
      });
      if (!excedentes?.length) return;
      await devices.deleteMany({ where: { id: { in: excedentes.map((d) => d.id) } } });
    } catch (e: any) {
      this.logger.warn(`Teto de aparelhos do usuário ${idUser} não aplicado: ${e?.message ?? e}`);
    }
  }

  /**
   * Remove o registro do aparelho (logout / encerramento de sessão).
   * Impede que notificações continuem chegando após o logout.
   */
  async removeFcmToken(idUser: number, fcmToken?: string) {
    if (!this.prisma.isConnected) return { success: true };
    const token = (fcmToken ?? '').trim();
    const idOk = !!idUser && !Number.isNaN(idUser);
    // F4: tudo aqui vale só para o aparelho que saiu. Antes o logout anulava
    // Users.fcm_token sempre, fechava os cards de todos os aparelhos e, sem
    // token, apagava todos os Users_Devices — o outro aparelho logado ficava
    // mudo. Sem token não há como saber qual aparelho saiu: nada é apagado
    // (o app ainda apaga o token no FCM, e o envio seguinte limpa a linha).
    if (!token || !idOk) return { success: true };

    // Antes de apagar o token: o Android precisa dele para fechar a notificação.
    if (this.cardAoVivo) {
      await this.cardAoVivo.encerrarDoAparelho(idUser, token).catch(() => undefined);
    }
    await this.prisma.users_Devices.deleteMany({
      where: { fcm_token: token, id_user: idUser },
    });
    // Só anula se o principal era este token; senão o outro aparelho segue.
    await this.prisma.users.updateMany({
      where: { id: idUser, fcm_token: token },
      data: { fcm_token: null },
    });
    await promoverAparelhoMaisRecente(this.prisma, idUser);
    return { success: true };
  }

  /**
   * Testa o push do usuário logado e devolve o que o FCM respondeu por
   * aparelho, sem esconder erro. Usado para separar "não registrou o token"
   * de "registrou mas a entrega falha".
   */
  async diagnosticarPush(idUser: number) {
    if (!this.prisma.isConnected) return { erro: 'Banco indisponível' };

    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      select: { id: true, login: true, fcm_token: true },
    });
    const devices = await this.prisma.users_Devices.findMany({
      where: { id_user: idUser },
      select: { fcm_token: true, plataforma: true, updated_at: true },
    });

    // Une o token da coluna antiga com os da tabela: um aparelho que registrou
    // antes do deploy novo só existe na coluna.
    const tokens = new Map<string, string | null>();
    for (const d of devices) tokens.set(d.fcm_token, d.plataforma);
    if (user?.fcm_token) if (!tokens.has(user.fcm_token)) tokens.set(user.fcm_token, '(coluna Users)');

    if (tokens.size === 0) {
      return {
        usuario: user?.login,
        aparelhos: 0,
        aviso: 'Nenhum token registrado: o app não chegou a se registrar neste usuário.',
      };
    }

    const resultados = [];
    for (const [token, plataforma] of tokens) {
      const r = await this.notifications.enviarDiagnostico(
        token,
        'Teste do Click',
        'Se você está vendo isto, o push chegou.',
      );
      resultados.push({ plataforma, token: `...${token.slice(-12)}`, ...r });
    }
    return { usuario: user?.login, aparelhos: tokens.size, resultados };
  }

  /**
   * Preferências de notificação do usuário logado.
   *
   * Devolve 1/0 (não booleano) de propósito: a tela do app compara
   * `data['notif_encomendas'] == 1`, então booleano viria como desligado.
   */
  async getNotificationSettings(idUser: number) {
    const padrao = {
      notif_encomendas: 1,
      notif_comunicados: 1,
      notif_ocorrencias: 1,
      notif_visitantes: 1,
    };
    if (!this.prisma.isConnected) return padrao;
    if (!idUser || Number.isNaN(idUser)) {
      throw new BadRequestException('Usuário inválido');
    }
    const u = await this.prisma.users.findUnique({
      where: { id: idUser },
      select: {
        notif_encomendas: true,
        notif_comunicados: true,
        notif_ocorrencias: true,
        notif_visitantes: true,
      },
    });
    if (!u) throw new NotFoundException('Usuário não encontrado');
    return {
      notif_encomendas: u.notif_encomendas ?? 1,
      notif_comunicados: u.notif_comunicados ?? 1,
      notif_ocorrencias: u.notif_ocorrencias ?? 1,
      notif_visitantes: u.notif_visitantes ?? 1,
    };
  }

  async updateNotificationSettings(
    idUser: number,
    prefs: {
      notif_encomendas?: boolean;
      notif_comunicados?: boolean;
      notif_ocorrencias?: boolean;
      notif_visitantes?: boolean;
    },
  ) {
    if (!this.prisma.isConnected) return { success: true };
    if (!idUser || Number.isNaN(idUser)) {
      throw new BadRequestException('Usuário inválido');
    }
    const flag = (v: unknown) => (v === true || v === 1 || v === '1' ? 1 : 0);
    await this.prisma.users.update({
      where: { id: idUser },
      data: {
        ...(prefs.notif_encomendas !== undefined && {
          notif_encomendas: flag(prefs.notif_encomendas),
        }),
        ...(prefs.notif_comunicados !== undefined && {
          notif_comunicados: flag(prefs.notif_comunicados),
        }),
        ...(prefs.notif_ocorrencias !== undefined && {
          notif_ocorrencias: flag(prefs.notif_ocorrencias),
        }),
        ...(prefs.notif_visitantes !== undefined && {
          notif_visitantes: flag(prefs.notif_visitantes),
        }),
      },
    });
    return { success: true };
  }

  // ==========================================
  // CONDOMÍNIO DETALHES GERAL
  // ==========================================
  async getCondominioById(id: number, user?: JwtPayload) {
    // FORA do try: o catch abaixo vira 503, e engoliria o 403 do tenant.
    await this.tenant.assertCondominio(Number(id), user);

    try {
      const c = await this.prisma.condominios.findUnique({
        where: { id: Number(id) },
        include: {
          apartamentos: true,
          enderecoRel: true,
        },
      });

      if (!c) throw new NotFoundException('Condomínio não encontrado.');

      // O saldo do card do dashboard é o MESMO que a tela de Financeiro do
      // condomínio mostra — por isso vem de getAll, e não de uma soma própria.
      //
      // A soma anterior pegava todo lançamento pago de todos os tempos,
      // inclusive taxa de morador e conta pessoal, então o card exibia um
      // numero que nao existia em tela nenhuma. Sem mês, getAll assume o
      // último com movimento, que é o mesmo padrão da tela.
      // Repassa o user: o getAll revalida o vínculo por conta própria, então o
      // saldo nunca sai daqui sem ter passado por uma checagem de tenant.
      const financeiro = await this.financeiro.getAll(Number(id), undefined, undefined, true, user);
      const saldoStr = (financeiro?.saldo ?? '')
        .toString()
        // getAll ja devolve formatado ("R$ 1.234,56"); o app remonta com a
        // moeda do condomínio, entao aqui vai so o numero.
        .replace(/[^\d.,-]/g, '')
        .trim();

      return {
        id: c.id,
        nome: c.nome,
        saldo: saldoStr,
        photo: c.photo ?? '',
        num_aptos: c.apartamentos?.length ?? c.num_aptos ?? 40,
        num_blocos: c.num_blocos ?? 2,
        moeda: c.moeda ?? 'R$',
        identificacao: c.identificacao ?? '',
        subsindico_nome: c.subsindico_nome ?? '',
        liberado_exclusao: c.liberado_exclusao ?? 0,
        cidade: c.enderecoRel?.cidade ?? 'São Paulo',
        uf: c.enderecoRel?.uf ?? 'SP',
      };
    } catch (e: any) {
      if (e instanceof HttpException) throw e;
      this.logger.error(`Falha ao carregar o condomínio ${id}: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('Não foi possível carregar o condomínio agora. Tente de novo em instantes.');
    }
  }

  async registerCondominio(body: any, idUser: number) {
    const data = body.condominio || {};
    const addr = body.address || {};

    const nome = data.nome || 'Novo Condomínio';
    const identificacao = data.identificacao || '';

    try {
      return await this.prisma.$transaction(async (tx) => {
      // 1. Criar Endereço se houver dados
      let idEndereco = null;
      if (addr.cep || addr.rua) {
        const e = await tx.endereco.create({
          data: {
            cep: addr.cep,
            rua: addr.rua,
            numero: String(addr.numero || ''),
            complemento: addr.complemento,
            bairro: addr.bairro,
            cidade: addr.cidade,
            uf: addr.uf,
            pais: addr.pais,
          }
        });
        idEndereco = e.id;
      }

      // 2. Criar Condomínio
      const c = await tx.condominios.create({
        data: {
          nome: nome,
          identificacao: identificacao,
          subsindico_nome: data.subsindico_nome,
          num_blocos: Number(data.num_blocos) || 1,
          num_aptos: Number(data.num_aptos) || 0,
          moeda: 'BRL',
          // Autocadastro nasce pendente: só o CRM ativa (crm-condominios.service reativar).
          ativo: 0,
          aprovado_em: null,
          endereco: idEndereco,
        }
      });

      // 3. Vincular o usuário como síndico desse condomínio
      await tx.sindicos_Condominios.create({
        data: {
          id_user: idUser,
          id_condominio: c.id,
        }
      });

      return { success: true, id: c.id, nome: c.nome };
      });
    } catch (e: any) {
      this.logger.error(`Erro ao registrar condomínio: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('Não foi possível cadastrar o condomínio agora. Tente de novo.');
    }
  }

  private parsePtBrDate(dateStr: string): Date | null {
    if (!dateStr) return null;
    const parts = dateStr.split('/');
    if (parts.length === 3) {
      const day = Number(parts[0]);
      const month = Number(parts[1]) - 1;
      const year = Number(parts[2]);
      return new Date(year, month, day);
    }
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? null : d;
  }

  async getInfosCondominio(id: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(id, user);
    try {
    const c = await this.prisma.condominios.findUnique({
      where: { id },
      select: {
        nome: true,
        identificacao: true,
        subsindico_nome: true,
        photo: true,
        data_inicio_mandato: true,
        data_termino_mandato: true,
      },
    });
    if (!c) throw new NotFoundException('Condomínio não encontrado.');
    return {
      nome: c.nome,
      identificacao: c.identificacao ?? '',
      subsindico_nome: c.subsindico_nome ?? '',
      photo: c.photo ?? '',
      data_inicio_mandato: c.data_inicio_mandato ? c.data_inicio_mandato.toLocaleDateString('pt-BR') : '',
      data_termino_mandato: c.data_termino_mandato ? c.data_termino_mandato.toLocaleDateString('pt-BR') : '',
    };
    } catch (e: any) {
      if (e instanceof HttpException) throw e;
      this.logger.error(`Falha ao carregar os dados do condomínio ${id}: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('Não foi possível carregar o condomínio agora. Tente de novo em instantes.');
    }
  }

  async getAddressCondominio(idCondominio: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    try {
    const c = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: {
        enderecoRel: {
          select: {
            cep: true,
            pais: true,
            uf: true,
            cidade: true,
            bairro: true,
            rua: true,
            numero: true,
            complemento: true,
          },
        },
      },
    });
    if (!c) throw new NotFoundException('Condomínio não encontrado.');
    return c.enderecoRel ?? null;
    } catch (e: any) {
      if (e instanceof HttpException) throw e;
      this.logger.error(`Falha ao carregar o endereço do condomínio ${idCondominio}: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('Não foi possível carregar o condomínio agora. Tente de novo em instantes.');
    }
  }

  async updateInfosCondominio(body: any, user?: JwtPayload) {
    const data = body.condominio || {};
    const id = Number(data.id);
    if (!id) throw new BadRequestException('ID do condomínio é obrigatório.');
    assertSindico(user, 'editar dados do condomínio');
    await this.tenant.assertCondominio(id, user);

    if (!this.prisma.isConnected) return { success: true };

    let photoUrl = data.photo;
    // URL do bucket só se for a foto que o condomínio já tem (exigirArquivoDoRegistro).
    await this.storage.exigirArquivoDoRegistro(photoUrl, async () => {
      const atual = await this.prisma.condominios.findUnique({ where: { id }, select: { photo: true } });
      return [atual?.photo];
    });
    if (photoUrl && this.storage.isDataUrl(photoUrl)) {
      const enviada = await this.storage.uploadDataUrl(photoUrl, `condominios/${id}`, 'profile');

      // `uploadDataUrl` NUNCA lança: se o S3 falhar (ou o storage estiver
      // desativado por env incompleta) ela devolve o próprio data URL. Gravar
      // esse retorno direto em `Condominios.photo` — que é `text`, teto de
      // 65535 — fazia o MySQL truncar o base64 no meio, em silêncio. O
      // resultado é o pior dos mundos: o app recebe "sucesso", a coluna fica
      // com uma imagem impossível de decodificar, e cada resposta que carrega
      // o condomínio passa a arrastar 64KB de lixo (daí a lentidão geral).
      //
      // Mesma guarda que `AreasSociaisService.resolveImagem` já fazia. Aqui a
      // foto antiga é preservada e o erro sobe, em vez de corromper a coluna.
      if (!enviada || this.storage.isDataUrl(enviada)) {
        this.logger.error(
          `Upload da foto do condomínio ${id} falhou (storage desativado ou erro no S3). Foto anterior preservada.`,
        );
        throw new ServiceUnavailableException(
          'Não foi possível enviar a imagem agora. Os outros dados foram mantidos — tente a imagem novamente em instantes.',
        );
      }
      photoUrl = enviada;
    }

    const updateData: any = {};
    if (data.nome !== undefined) updateData.nome = data.nome;
    if (data.identificacao !== undefined) updateData.identificacao = data.identificacao;
    if (data.subsindico_nome !== undefined) updateData.subsindico_nome = data.subsindico_nome;
    if (data.inicio_mandato !== undefined) updateData.data_inicio_mandato = this.parsePtBrDate(data.inicio_mandato);
    if (data.termino_mandato !== undefined) updateData.data_termino_mandato = this.parsePtBrDate(data.termino_mandato);
    if (photoUrl !== undefined) updateData.photo = photoUrl;

    await this.prisma.condominios.update({
      where: { id },
      data: updateData,
    });

    return { success: true };
  }

  async updateAddressCondominio(body: any, user?: JwtPayload) {
    const addr = body.address || {};
    const idCondominio = Number(addr.idCondominio);
    if (!idCondominio) throw new BadRequestException('ID do condomínio é obrigatório.');
    assertSindico(user, 'editar endereço do condomínio');
    await this.tenant.assertCondominio(idCondominio, user);

    if (!this.prisma.isConnected) return { success: true };

    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { endereco: true },
    });

    if (!cond) throw new NotFoundException('Condomínio não encontrado.');

    const updateData = {
      cep: addr.cep,
      rua: addr.rua,
      numero: String(addr.numero ?? ''),
      complemento: addr.complemento,
      bairro: addr.bairro,
      cidade: addr.cidade,
      uf: addr.uf,
      pais: addr.pais,
    };

    if (cond.endereco) {
      await this.prisma.endereco.update({
        where: { id: cond.endereco },
        data: updateData,
      });
    } else {
      const e = await this.prisma.endereco.create({
        data: updateData,
      });
      await this.prisma.condominios.update({
        where: { id: idCondominio },
        data: { endereco: e.id },
      });
    }

    return { success: true };
  }

  async updateMoedaCondominio(body: any, user?: JwtPayload) {
    const data = body.condominio || {};
    const id = Number(data.id);
    if (!id) throw new BadRequestException('ID do condomínio é obrigatório.');
    assertSindico(user, 'editar moeda do condomínio');
    await this.tenant.assertCondominio(id, user);

    if (!this.prisma.isConnected) return { success: true };

    await this.prisma.condominios.update({
      where: { id },
      data: { moeda: data.moeda },
    });

    return { success: true };
  }

  async updateAssinaturaCondominio(body: any, idUser: number, requester?: JwtPayload) {
    const data = body.assinatura || {};
    const idCondominio = Number(data.id_condominio);
    const idPlano = data.id_plano;
    const codigo = data.codigo || '';
    const plataforma = data.plataforma || 'Mobile';

    if (!idCondominio) throw new BadRequestException('ID do condomínio é obrigatório.');
    if (!idPlano) throw new BadRequestException('ID/Nome do plano é obrigatório.');
    assertSindico(requester, 'editar assinatura do condomínio');
    await this.tenant.assertCondominio(idCondominio, requester);

    if (!this.prisma.isConnected) return { success: true };

    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { vencimento: true },
    });

    if (!cond) throw new NotFoundException('Condomínio não encontrado.');

    const plano = await this.prisma.planos.findFirst({
      where: { nome: idPlano },
    });
    if (!plano) throw new NotFoundException('Plano não encontrado.');

    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      select: { login: true },
    });

    const vencimento_atual = cond.vencimento;
    const dias_restantes = vencimento_atual ? Math.ceil((vencimento_atual.getTime() - Date.now()) / 86400000) : 0;

    let novoVencimento: Date;
    if (dias_restantes > 0 && vencimento_atual) {
      novoVencimento = new Date(vencimento_atual);
      novoVencimento.setDate(novoVencimento.getDate() + plano.dias);
    } else {
      novoVencimento = new Date();
      novoVencimento.setDate(novoVencimento.getDate() + plano.dias);
    }

    await this.prisma.condominios.update({
      where: { id: idCondominio },
      data: { vencimento: novoVencimento },
    });

    await this.prisma.assinaturas_Condominios.create({
      data: {
        id_condominio: idCondominio,
        email_user: user?.login ?? null,
        codigo: codigo,
        data_ini: dias_restantes > 0 && vencimento_atual ? new Date(vencimento_atual.getTime() + 86400000) : new Date(),
        data_fim: novoVencimento,
        dias: plano.dias,
        plano: plano.nome,
        plataforma: plataforma,
        valor: plano.valor,
      },
    });

    return { success: true };
  }


  // ==========================================
  // RECUPERAÇÃO DE SENHA SEGURA (F2 — DEEP LINK)
  // ==========================================
  private gerarNovaSenha(): string {
    return randomBytes(4).toString('hex'); // 8 chars alfanumérico
  }

  async solicitarRedefinicaoSenha(
    email: string,
    papel: 'sindico' | 'morador' | 'funcionario',
    ip?: string,
  ): Promise<{ success: boolean; message: string }> {
    const defaultResponse = {
      success: true,
      message: 'Se o e-mail estiver cadastrado, enviamos as instruções para redefinição.',
    };

    if (!email || typeof email !== 'string') {
      return defaultResponse;
    }

    const emailNormalizado = email.trim().toLowerCase();
    if (!emailNormalizado || !this.prisma.isConnected) {
      return defaultResponse;
    }

    try {
      let idConta: number | null = null;
      let papelNome = 'Usuário';

      if (papel === 'sindico') {
        const user = await this.prisma.users.findFirst({
          where: { login: emailNormalizado },
          include: { sindicos: true },
        });
        if (user && user.sindicos && user.sindicos.length > 0) {
          idConta = user.id;
          papelNome = 'Síndico';
        }
      } else if (papel === 'morador') {
        const morador = await this.prisma.moradores.findFirst({ where: { email: emailNormalizado } });
        if (morador) {
          const user = await this.prisma.users.findFirst({ where: { login: emailNormalizado } });
          if (user) {
            idConta = user.id;
            papelNome = 'Morador';
          }
        }
      } else if (papel === 'funcionario') {
        const func = await this.prisma.funcionarios_Portaria.findFirst({ where: { login: emailNormalizado } });
        if (func) {
          idConta = func.id;
          papelNome = 'Funcionário';
        }
      }

      if (idConta != null) {
        // Rate limit: máximo 3 solicitações por hora por conta e papel (anti-spam de caixa de entrada)
        const umaHoraAtras = new Date(Date.now() - 60 * 60 * 1000);
        const pedidosRecentes = await this.prisma.redefinicoes_Senha.count({
          where: {
            id_conta: idConta,
            papel,
            criado_em: { gte: umaHoraAtras },
          },
        });

        if (pedidosRecentes >= 3) {
          this.logger.warn(
            `[solicitarRedefinicaoSenha] Limite de 3 pedidos/hora excedido para id_conta=${idConta} (${papel})`,
          );
          return defaultResponse;
        }

        const token = await this.emitirTokenRedefinicao(idConta, papel, ip);

        // Envio assíncrono para neutralizar timing attack (tempo de resposta idêntico a e-mail inexistente)
        setImmediate(() => {
          this.mail.sendResetPasswordLink(emailNormalizado, token, papelNome).catch((mailErr: any) => {
            this.logger.error(
              `Falha ao enviar e-mail de redefinição para ${emailNormalizado}: ${mailErr?.message ?? mailErr}`,
            );
          });
        });
      }
    } catch (err: any) {
      this.logger.error(`Erro ao processar solicitação de redefinição para ${emailNormalizado}: ${err?.message ?? err}`);
    }

    return defaultResponse;
  }

  /** Invalida os tokens ativos da conta/papel e grava um novo, válido por 30 minutos. Devolve o token em claro. */
  private async emitirTokenRedefinicao(idConta: number, papel: string, ip?: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await this.prisma.redefinicoes_Senha.updateMany({
      where: { id_conta: idConta, papel, usado_em: null },
      data: { usado_em: new Date() },
    });
    await this.prisma.redefinicoes_Senha.create({
      data: {
        papel,
        id_conta: idConta,
        token_hash: tokenHash,
        expira_em: new Date(Date.now() + 30 * 60 * 1000),
        ip: ip ?? null,
      },
    });
    return token;
  }

  /**
   * Variante do operador (portaria/síndico mandando o acesso a um morador): espera o e-mail sair e
   * propaga o erro. O "Esqueci a senha" público continua em segundo plano (timing attack); aqui quem
   * pede é um operador autenticado e precisa saber se o link saiu.
   */
  async enviarLinkDefinirSenhaOperador(idUser: number): Promise<void> {
    const user = await this.prisma.users.findUnique({ where: { id: idUser }, select: { id: true, login: true } });
    const login = String(user?.login ?? '').trim().toLowerCase();
    if (!user || !login) throw new NotFoundException('Conta de acesso não encontrada.');
    const token = await this.emitirTokenRedefinicao(user.id, 'morador');
    await this.mail.sendResetPasswordLink(login, token, 'Morador');
  }

  private maskEmail(email: string): string {
    if (!email || !email.includes('@')) return 'e-mail';
    const [user, domain] = email.split('@');
    if (user.length <= 2) {
      return `${user.charAt(0)}*@${domain}`;
    }
    const prefix = user.substring(0, 2);
    return `${prefix}****@${domain}`;
  }

  async solicitarCodigoRedefinicao(
    email: string,
    papel: string,
    ip?: string,
  ): Promise<{ success: boolean; ticket_id: string; email_masked: string; expira_em_segundos: number; message: string }> {
    const emailNormalizado = (email || '').toLowerCase().trim();
    const fakeTicket = randomUUID();
    const defaultResponse = {
      success: true,
      ticket_id: fakeTicket,
      email_masked: this.maskEmail(emailNormalizado),
      expira_em_segundos: 600,
      message: 'Se o e-mail estiver cadastrado, enviamos o código de verificação.',
    };

    if (!emailNormalizado || !emailNormalizado.includes('@')) {
      return defaultResponse;
    }

    try {
      let idConta: number | null = null;
      let papelNome = 'Usuário';
      let nomeUsuario = 'Usuário';

      if (papel === 'sindico') {
        const user = await this.prisma.users.findFirst({
          where: { OR: [{ email: emailNormalizado }, { login: emailNormalizado }] },
          include: { sindicos: true },
        });
        if (user && user.sindicos && user.sindicos.length > 0) {
          idConta = user.id;
          papelNome = 'Síndico';
          nomeUsuario = user.sindicos[0]?.name || user.name || 'Síndico';
        }
      } else if (papel === 'morador') {
        const user = await this.prisma.users.findFirst({
          where: { OR: [{ email: emailNormalizado }, { login: emailNormalizado }] },
          include: { moradores: true },
        });
        if (user && user.moradores && user.moradores.length > 0) {
          idConta = user.id;
          papelNome = 'Morador';
          nomeUsuario = user.moradores[0]?.nome || user.name || 'Morador';
        }
      } else if (papel === 'funcionario') {
        const func = await this.prisma.funcionarios_Portaria.findFirst({
          where: { OR: [{ login: emailNormalizado }, { email: emailNormalizado }] },
        });
        if (func) {
          idConta = func.id;
          papelNome = 'Funcionário';
          nomeUsuario = func.nome || func.login || 'Funcionário';
        }
      }

      if (idConta != null) {
        // Rate limit: máximo 3 solicitações por hora por conta e papel
        const umaHoraAtras = new Date(Date.now() - 60 * 60 * 1000);
        const pedidosRecentes = await this.prisma.redefinicoes_Senha.count({
          where: {
            id_conta: idConta,
            papel,
            criado_em: { gte: umaHoraAtras },
          },
        });

        if (pedidosRecentes >= 3) {
          this.logger.warn(
            `[solicitarCodigoRedefinicao] Limite de 3 pedidos/hora excedido para id_conta=${idConta} (${papel})`,
          );
          return defaultResponse;
        }

        // Gerar código numérico de 6 dígitos e ticket seguro
        const code = randomInt(100000, 999999).toString();
        const ticketId = randomUUID();
        const codeHash = await bcrypt.hash(code, 10);

        // Invalidar códigos ativos anteriores desta conta e papel
        await this.prisma.redefinicoes_Senha.updateMany({
          where: { id_conta: idConta, papel, usado_em: null },
          data: { usado_em: new Date() },
        });

        const expiraEm = new Date(Date.now() + 10 * 60 * 1000); // 10 minutos
        await this.prisma.redefinicoes_Senha.create({
          data: {
            papel,
            id_conta: idConta,
            ticket_id: ticketId,
            codigo_hash: codeHash,
            tentativas: 0,
            expira_em: expiraEm,
            ip: ip ?? null,
          },
        });

        // Envio assíncrono do e-mail para neutralizar timing attack
        setImmediate(() => {
          this.mail.sendResetPasswordCode(emailNormalizado, nomeUsuario, code, papelNome).catch((mailErr: any) => {
            this.logger.error(
              `Falha ao enviar código de recuperação para ${emailNormalizado}: ${mailErr?.message ?? mailErr}`,
            );
          });
        });

        return {
          success: true,
          ticket_id: ticketId,
          email_masked: this.maskEmail(emailNormalizado),
          expira_em_segundos: 600,
          message: defaultResponse.message,
        };
      }
    } catch (err: any) {
      this.logger.error(`Erro ao processar solicitação de código para ${emailNormalizado}: ${err?.message ?? err}`);
    }

    return defaultResponse;
  }

  async validarCodigoRedefinicao(
    ticketId: string,
    codigo: string,
  ): Promise<{ success: boolean; reset_token: string; message: string }> {
    if (!ticketId || !codigo) {
      throw new BadRequestException('Identificador de sessão e código de 6 dígitos são obrigatórios.');
    }

    const cleanCode = codigo.toString().trim();
    if (cleanCode.length !== 6) {
      throw new BadRequestException('O código deve conter exatamente 6 dígitos.');
    }

    const registro = await this.prisma.redefinicoes_Senha.findFirst({
      where: {
        ticket_id: ticketId.trim(),
        usado_em: null,
        expira_em: { gt: new Date() },
      },
    });

    if (!registro || !registro.codigo_hash) {
      throw new BadRequestException(MSG_CODIGO_INVALIDO);
    }

    if (registro.tentativas >= 5) {
      try {
        await this.prisma.redefinicoes_Senha.update({
          where: { id: registro.id },
          data: { usado_em: new Date() },
        });
      } catch (_) {}
      throw new BadRequestException(MSG_CODIGO_INVALIDO);
    }

    // Reserva a tentativa ANTES de conferir o código (atômico, como no MFA): requisições paralelas
    // liam o mesmo contador, todas rodavam o bcrypt e a rajada passava do limite de 5. Cada uma só
    // testa um código se conseguiu uma vaga; sem vaga, o ticket é invalidado.
    const reserva = await this.prisma.redefinicoes_Senha.updateMany({
      where: { id: registro.id, usado_em: null, tentativas: { lt: 5 }, expira_em: { gt: new Date() } },
      data: { tentativas: { increment: 1 } },
    });
    if (Number(reserva?.count ?? 0) !== 1) {
      await this.prisma.redefinicoes_Senha
        .updateMany({ where: { id: registro.id, usado_em: null }, data: { usado_em: new Date() } })
        .catch(() => null);
      throw new BadRequestException(MSG_CODIGO_INVALIDO);
    }

    const isMatch = await bcrypt.compare(cleanCode, registro.codigo_hash);
    if (!isMatch) {
      // A tentativa já foi contada na reserva.
      throw new BadRequestException(MSG_CODIGO_INVALIDO);
    }

    // Código válido! Gera reset_token descartável com hash SHA-256
    const resetToken = randomBytes(32).toString('base64url');
    const resetTokenHash = createHash('sha256').update(resetToken).digest('hex');

    // Grava só se o ticket ainda está em aberto: invalidado no meio (esgotou, pedido novo de
    // código) não emite reset_token.
    const consumido = await this.prisma.redefinicoes_Senha.updateMany({
      where: { id: registro.id, usado_em: null },
      data: {
        verificado_em: new Date(),
        reset_token_hash: resetTokenHash,
      },
    });
    if (Number(consumido?.count ?? 0) !== 1) {
      throw new BadRequestException(MSG_CODIGO_INVALIDO);
    }

    return {
      success: true,
      reset_token: resetToken,
      message: 'Código validado com sucesso!',
    };
  }

  async confirmarRedefinicaoSenha(
    token: string,
    novaSenha: string,
    papel?: string,
  ): Promise<{ success: boolean; message: string; token?: string; user?: any; login_type?: string }> {
    if (!token || typeof token !== 'string' || !novaSenha || typeof novaSenha !== 'string') {
      throw new BadRequestException('Token e nova senha são obrigatórios.');
    }

    const senhaLimpa = novaSenha.trim();
    if (senhaLimpa.length < 6) {
      throw new BadRequestException('A nova senha deve ter no mínimo 6 caracteres.');
    }

    const tokenHash = createHash('sha256').update(token.trim()).digest('hex');
    const now = new Date();

    // Equipe e síndico (console): mesma regra da troca de senha (8+ e fora da lista de óbvias). Vem ANTES de gastar o
    // link, para uma recusa por senha fraca não obrigar a pedir outro e-mail. Só lê quando a senha é fraca; o morador
    // (só app) segue com o mínimo de 6.
    if (senhaFraca(senhaLimpa)) {
      const pendente = await this.prisma.redefinicoes_Senha.findFirst({
        where: {
          OR: [{ token_hash: tokenHash }, { reset_token_hash: tokenHash }],
          usado_em: null,
          expira_em: { gt: now },
        },
        select: { papel: true },
      });
      if (pendente && (pendente.papel === 'funcionario' || pendente.papel === 'sindico')) {
        throw new BadRequestException(MSG_SENHA_FRACA);
      }
    }

    // 1. Atualização atômica suportando tanto o token de link web (token_hash) quanto o reset_token do código
    const updateResult = await this.prisma.redefinicoes_Senha.updateMany({
      where: {
        OR: [
          { token_hash: tokenHash },
          { reset_token_hash: tokenHash },
        ],
        usado_em: null,
        expira_em: { gt: now },
      },
      data: {
        usado_em: now,
      },
    });

    if (updateResult.count === 0) {
      throw new BadRequestException('Link ou código de redefinição inválido ou expirado.');
    }

    const registro = await this.prisma.redefinicoes_Senha.findFirst({
      where: {
        OR: [
          { token_hash: tokenHash },
          { reset_token_hash: tokenHash },
        ],
      },
    });

    if (!registro) {
      throw new BadRequestException('Link ou código de redefinição inválido ou expirado.');
    }

    const hash = await bcrypt.hash(senhaLimpa, 10);

    // Condomínios onde a redefinição fica registrada: os do vínculo da conta (sem vínculo, nenhum; nunca 0).
    let condominios: Array<number | null | undefined> = [];
    let usuarioNome = `Conta #${registro.id_conta} (${registro.papel})`;
    let usuarioEmail: string | null = null;

    if (registro.papel === 'funcionario') {
      await this.prisma.funcionarios_Portaria.update({
        where: { id: registro.id_conta },
        data: { password: hash },
      });
      let func: { id_condominio: number | null; nome: string | null; login: string | null; email: string | null } | null = null;
      try {
        func = await this.prisma.funcionarios_Portaria.findFirst({
          where: { id: registro.id_conta },
          select: { id_condominio: true, nome: true, login: true, email: true },
        });
        if (func) {
          condominios = [func.id_condominio];
          usuarioNome = func.nome || func.login || usuarioNome;
          usuarioEmail = func.email || func.login || null;
        }
      } catch (_) {}
      // A conta de app (Users, mesmo login) do porteiro: os tokens 'Funcionario' têm sub=Users.id e só caem
      // com senha_alterada_em. A senha da conta só acompanha a nova quando ela é só da equipe deste
      // condomínio — conta com outros papéis segue com a própria senha (mesma regra do loginFuncionario).
      if (func?.login) {
        const userApp = await this.prisma.users.findFirst({
          where: { OR: [{ login: func.login }, { email: func.login }] },
        });
        if (userApp) {
          const soEquipe =
            func.id_condominio != null && (await this.contaSoDaEquipeDoCondominio(userApp.id, func.id_condominio));
          await this.prisma.users.update({
            where: { id: userApp.id },
            data: soEquipe
              ? { password: hash, senha_alterada_em: momentoTrocaSenha() }
              : { senha_alterada_em: momentoTrocaSenha() },
          });
        }
      }
    } else if (registro.papel === 'sindico') {
      // senha_alterada_em derruba os tokens emitidos antes (JwtStrategy).
      await this.prisma.users.update({
        where: { id: registro.id_conta },
        data: { password: hash, senha_alterada_em: momentoTrocaSenha(), sessao_versao: { increment: 1 } },
      });
      // O código/link chegou no e-mail da conta: a posse está provada (ativa conta do signup não confirmada).
      try {
        await this.prisma.users.updateMany({
          where: { id: registro.id_conta, email_confirmado_em: null },
          data: { email_confirmado_em: new Date() },
        });
      } catch (err: any) {
        this.logger.warn(`Confirmação do e-mail na redefinição não gravada: ${err?.message ?? err}`);
      }
      await this.revogarCredenciaisAposTrocaDeSenha(registro.id_conta);
      try {
        const user = await this.prisma.users.findUnique({
          where: { id: registro.id_conta },
          select: { name: true, email: true },
        });
        if (user) {
          usuarioNome = user.name || usuarioNome;
          usuarioEmail = user.email || null;
        }
      } catch (_) {}
      condominios = await this.condominiosDaConta(registro.id_conta);
    } else {
      // 'morador'
      await this.prisma.users.update({
        where: { id: registro.id_conta },
        data: { password: hash, senha_alterada_em: momentoTrocaSenha(), sessao_versao: { increment: 1 } },
      });
      await this.revogarCredenciaisAposTrocaDeSenha(registro.id_conta);
      try {
        const morador = await this.prisma.moradores.findFirst({
          where: { id_user: registro.id_conta },
          select: { nome: true, email: true },
        });
        if (morador) {
          usuarioNome = morador.nome || usuarioNome;
          usuarioEmail = morador.email || null;
        } else {
          const user = await this.prisma.users.findUnique({
            where: { id: registro.id_conta },
            select: { name: true, email: true },
          });
          if (user) {
            usuarioNome = user.name || usuarioNome;
            usuarioEmail = user.email || null;
          }
        }
      } catch (_) {}
      condominios = await this.condominiosDaConta(registro.id_conta);
    }

    // Auditoria em cada condomínio do vínculo. Sem `ip`: o registrar usa o da requisição atual (antes ia o IP
    // de quando o código foi PEDIDO). Rota pública, sem req.user: o autor vai explícito.
    await this.auditarNoApp(condominios, {
      usuario_nome: usuarioNome,
      usuario_email: usuarioEmail || undefined,
      autor_id: registro.id_conta,
      autor_tipo: registro.papel === 'funcionario' ? 'funcionario_portaria' : 'user',
      acao: 'UPDATE',
      modulo: 'auth',
      entidade_id: registro.id_conta,
      descricao:
        registro.reset_token_hash === tokenHash
          ? 'Senha redefinida por código de e-mail'
          : 'Senha redefinida pelo link de e-mail',
      detalhes: { papel: registro.papel, app: true },
    });

    // Bootstrapping de sessão de login para auto-login imediato no mobile
    let tokenAuth: string | undefined;
    let userAuth: any = undefined;

    try {
      if (this.jwt?.sign) {
        if (registro.papel === 'funcionario') {
          // id_conta aqui é Funcionarios_Portaria.id, NÃO Users.id (outra tabela, outra numeração). Usá-lo como
          // Users.id entregava uma sessão de 365 dias de OUTRA pessoa. Resolve a conta real pelo login.
          const fp = await this.prisma.funcionarios_Portaria.findUnique({
            where: { id: registro.id_conta },
            select: { login: true, id_condominio: true },
          });
          const userRec = fp?.login
            ? await this.prisma.users.findFirst({ where: { OR: [{ login: fp.login }, { email: fp.login }] } })
            : null;
          const funcRec = userRec
            ? await this.prisma.funcionarios.findFirst({
                where: { id_user: userRec.id, id_condominio: fp!.id_condominio },
              })
            : null;
          if (!userRec || !funcRec) {
            // Sem conta de app correspondente: a senha foi redefinida, mas não há auto-login.
            throw new Error('sem-conta-app');
          }
          const userObj = {
            id: userRec.id,
            nome: funcRec?.nome || usuarioNome,
            photo: userRec?.photo ?? '',
            areas_sociais: funcRec?.areas_sociais ?? 1,
            comunicados: funcRec?.comunicados ?? 1,
            ocorrencias: funcRec?.ocorrencias ?? 1,
            manutencoes_programadas: funcRec?.manutencoes_programadas ?? 1,
            prestadores_servico: funcRec?.prestadores_servico ?? 1,
            agendar_mudanca: funcRec?.agendar_mudanca ?? 1,
            cadastrar_visitante: funcRec?.cadastrar_visitante ?? 1,
            apartamentos: funcRec?.apartamentos ?? 1,
          };
          const payload = {
            sub: userRec.id,
            nome: funcRec?.nome || usuarioNome,
            typeAccess: 'Funcionario',
            user: userObj,
          };
          tokenAuth = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
          userAuth = userObj;
        } else if (registro.papel === 'sindico') {
          const userRec = await this.prisma.users.findUnique({
            where: { id: registro.id_conta },
            include: { sindicos: true },
          });
          const sindicoRec = userRec?.sindicos?.[0];
          const userObj = {
            id: registro.id_conta,
            name: sindicoRec?.name || userRec?.name || usuarioNome,
            photo: userRec?.photo ?? '',
          };
          const payload = {
            sub: registro.id_conta,
            nome: sindicoRec?.name || userRec?.name || usuarioNome,
            typeAccess: 'Sindico',
            user: userObj,
          };
          tokenAuth = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
          userAuth = userObj;
        } else {
          // 'morador'
          const userRec = await this.prisma.users.findUnique({
            where: { id: registro.id_conta },
            include: { moradores: true },
          });
          const moradorRec = userRec?.moradores?.[0];
          const userObj = {
            id: registro.id_conta,
            nome: moradorRec?.nome || userRec?.name || usuarioNome,
            photo: userRec?.photo ?? '',
          };
          const payload = {
            sub: registro.id_conta,
            nome: moradorRec?.nome || userRec?.name || usuarioNome,
            typeAccess: 'Morador',
            user: userObj,
          };
          tokenAuth = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });
          userAuth = userObj;
        }
      }
    } catch (_) {}

    return {
      success: true,
      message: 'Senha redefinida com sucesso!',
      token: tokenAuth,
      user: userAuth,
      login_type: registro.papel,
    };
  }

  async recoveryPasswordSindico(email: string) {
    return this.solicitarRedefinicaoSenha(email, 'sindico');
  }

  async recoveryPasswordMorador(email: string) {
    return this.solicitarRedefinicaoSenha(email, 'morador');
  }

  async recoveryPasswordFuncionario(email: string) {
    return this.solicitarRedefinicaoSenha(email, 'funcionario');
  }

  // ==========================================
  // FUNCIONÁRIOS DE PORTARIA (MOBILE) — persistência real
  // ==========================================

  async getAllFuncionarios(idCond: number, user?: JwtPayload) {
    // E-mail e telefone da equipe: a lista é das telas de staff, não do morador.
    assertOperador(user, 'listar os funcionários do condomínio');
    await this.tenant.assertCondominio(idCond, user);
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const reais = await this.prisma.funcionarios_Portaria.findMany({
      where: { id_condominio: Number(idCond), ativo: 1 },
      orderBy: { nome: 'asc' },
    });
    
    const logins = reais.map(f => f.login).filter(Boolean);
    const users = await this.prisma.users.findMany({
      where: { login: { in: logins } },
      select: { id: true, login: true, photo: true }
    });
    const userPhotoMap = new Map(users.map(u => [u.login, u.photo]));
    // id_user (Users.id) é usado como responsável de ocorrências (mini-helpdesk).
    const userIdMap = new Map(users.map(u => [u.login, u.id]));

    return reais.map(f => ({
      id: f.id,
      id_user: userIdMap.get(f.login) ?? null,
      nome: f.nome ?? '',
      documento: '',
      email: f.email ?? f.login ?? '',
      telefone: f.telefone ?? '',
      funcao: f.turno ? `Porteiro ${f.turno}` : 'Porteiro',
      cargo: f.turno ? `Porteiro ${f.turno}` : 'Porteiro',
      ch: f.turno ?? '',
      photo: userPhotoMap.get(f.login) ?? '',
      hasPortariaAccess: true,
    }));
  }

  async getFuncionarioById(id: number, requester?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }

    // Quando quem pergunta é o próprio funcionário, o `id` da query é ignorado
    // e devolvemos o cadastro dele. É o que a tela "Editar meus dados" do app
    // espera: ela chama /funcionarios/get?id=0 sem saber o próprio id.
    // (Sem isso, o findUnique com id=0 devolvia 404 e a tela não abria.)
    const tipo = requester?.typeAccess ?? requester?.user?.typeAccess;
    if (tipo === 'Funcionario') {
      return this.getMeuCadastroFuncionario(requester);
    }
    // Mesma regra do getAllFuncionarios: e-mail (ou o login do console), telefone e foto da equipe são
    // das telas de staff. Sem isto o morador lia um a um pelo id sequencial.
    assertOperador(requester, 'ver os dados de um funcionário do condomínio');

    const f = await this.prisma.funcionarios_Portaria.findUnique({ where: { id: Number(id) } });
    if (!f) throw new NotFoundException('Funcionário não encontrado.');
    await this.tenant.assertEntidade(f.id_condominio, requester, `funcionário #${id}`);
    const user = await this.prisma.users.findFirst({
      where: { login: f.login },
      select: { photo: true }
    });
    return {
      id: f.id,
      nome: f.nome ?? '',
      documento: '',
      email: f.email ?? f.login ?? '',
      telefone: f.telefone ?? '',
      funcao: f.turno ? `Porteiro ${f.turno}` : 'Porteiro',
      ch: f.turno ?? '',
      photo: user?.photo ?? '',
      hasPortariaAccess: true,
    };
  }

  /** Cadastro do funcionário logado (tabela Funcionarios, do app). */
  private async getMeuCadastroFuncionario(requester?: JwtPayload) {
    const idUser = Number(requester?.user?.id ?? requester?.sub);
    if (!idUser || Number.isNaN(idUser)) {
      throw new UnauthorizedException('Sessão inválida.');
    }
    const f = await this.prisma.funcionarios.findFirst({
      where: { id_user: idUser },
      include: { user: { select: { photo: true, email: true } } },
    });
    if (!f) throw new NotFoundException('Funcionário não encontrado.');
    return {
      id: f.id_user,
      nome: f.nome ?? '',
      documento: f.documento ?? '',
      email: f.email ?? f.user?.email ?? '',
      telefone: f.telefone ?? '',
      funcao: f.funcao ?? '',
      ch: f.ch ?? '',
      photo: f.user?.photo ?? '',
    };
  }

  /**
   * Funcionário editando o PRÓPRIO perfil (nome, documento, e-mail, telefone,
   * foto). Diferente de saveFuncionario, que é gestão de porteiros e exige
   * síndico — aqui o alvo é sempre quem está no JWT, nunca um id do corpo.
   *
   * Devolve token+user novos porque o login do app é o e-mail: se ele mudar,
   * o token antigo continuaria apontando para o login velho.
   */
  async updateInfosFuncionario(body: any, requester?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const idUser = Number(requester?.user?.id ?? requester?.sub);
    if (!idUser || Number.isNaN(idUser)) {
      throw new UnauthorizedException('Sessão inválida.');
    }

    const func = body?.funcionario ?? body?.funcionarios ?? {};
    // Domínio das lápides da revogação de portaria (common/email-reservado.util).
    assertEmailNaoReservado(func.email);
    const atual = await this.prisma.funcionarios.findFirst({
      where: { id_user: idUser },
    });
    if (!atual) throw new NotFoundException('Funcionário não encontrado.');

    const email = func.email ? String(func.email).trim() : null;
    let trocaEmail = false;
    // Fora do if: a transação abaixo precisa do login/e-mail ANTIGOS para levar o login de portaria junto.
    let contaAtual: { email: string | null; login: string | null } | null = null;
    if (email) {
      contaAtual = await this.prisma.users.findUnique({
        where: { id: idUser },
        select: { email: true, login: true },
      });
      // Também não é troca reenviar o Funcionarios.email desta conta (a conta
      // pode ter trocado o e-mail por outro papel sem atualizar Funcionarios).
      trocaEmail =
        this.ehTrocaDoEmailDaConta(email, contaAtual) && this.ehTrocaDoEmailDaConta(email, { email: atual.email });
      if (trocaEmail) {
        // Senha antes do conflito: sem ela, e-mail em uso e e-mail livre
        // recebem a mesma resposta (não vira oráculo de contas).
        await this.exigirSenhaAtualParaTrocaDeEmail(idUser, func.senha_atual ?? body?.senha_atual);
        const conflito = await this.prisma.users.findFirst({
          where: { OR: [{ email }, { login: email }], NOT: { id: idUser } },
          select: { id: true },
        });
        if (conflito) throw new BadRequestException('Já existe outro usuário com este e-mail.');
        await this.assertEmailLivreNaPortaria(email, 'Já existe outro usuário com este e-mail.');
        await this.assertEmailLivreDePrestadorDaEquipe(idUser, email, 'Já existe outro usuário com este e-mail.');
      }
    }

    let photoUrl: string | null = null;
    if (func.photo) {
      // URL do bucket só se for a foto que a conta já tem (exigirArquivoDoRegistro).
      await this.storage.exigirArquivoDoRegistro(func.photo, async () => {
        const conta = await this.prisma.users.findUnique({
          where: { id: idUser },
          select: { photo: true, profile_image: true },
        });
        return [conta?.photo, conta?.profile_image];
      });
      photoUrl = this.storage.isDataUrl(func.photo)
        ? await this.storage.uploadDataUrl(func.photo, 'funcionarios')
        : func.photo;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.funcionarios.update({
        where: { id: atual.id },
        data: {
          ...(func.nome !== undefined && { nome: func.nome }),
          ...(func.documento !== undefined && { documento: func.documento || null }),
          ...(email !== null && { email }),
          ...(func.telefone !== undefined && { telefone: func.telefone || null }),
        },
      });
      await tx.users.update({
        where: { id: idUser },
        data: {
          ...(func.nome !== undefined && { name: func.nome }),
          ...(func.documento !== undefined && { cpf: func.documento || null }),
          ...(trocaEmail && { email, login: email }),
          ...(func.telefone !== undefined && { phone: func.telefone || null }),
          ...(photoUrl !== null && { photo: photoUrl, profile_image: photoUrl }),
        },
      });
      if (trocaEmail) await this.levarLoginDePortariaJunto(tx, idUser, contaAtual, email as string);
    });

    // Reemite a sessão com os dados atualizados (mesmo shape do loginFuncionario,
    // que é o que o storageFuncionario do app consome).
    const user = await this.prisma.users.findUnique({
      where: { id: idUser },
      include: { funcionarios: true },
    });
    const f = user?.funcionarios?.[0];
    const userObj = {
      id: idUser,
      nome: f?.nome ?? func.nome ?? '',
      photo: user?.photo ?? '',
      areas_sociais: f?.areas_sociais ?? 0,
      comunicados: f?.comunicados ?? 0,
      ocorrencias: f?.ocorrencias ?? 0,
      manutencoes_programadas: f?.manutencoes_programadas ?? 0,
      prestadores_servico: f?.prestadores_servico ?? 0,
      agendar_mudanca: f?.agendar_mudanca ?? 0,
      cadastrar_visitante: f?.cadastrar_visitante ?? 0,
      apartamentos: f?.apartamentos ?? 0,
    };
    const payload = {
      sub: idUser,
      nome: userObj.nome,
      typeAccess: 'Funcionario',
      user: userObj,
    };
    return { token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }), user: userObj };
  }

  async saveFuncionario(body: any, isEdit: boolean, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    // Gerenciar porteiro/funcionário é exclusivo de síndico — um porteiro
    // não deveria conseguir criar/editar outro porteiro (nem de si mesmo).
    // Pelo typeAccess (todo token de síndico do app carrega 'Sindico'), não pelo `turno`, que é texto livre.
    assertSindicoEstrito(user, 'gerenciar funcionários');
    const func = body.funcionario || body.funcionarios || {};
    // E-mail/login vão direto para findFirst/findUnique: objeto vira filtro do Prisma (oráculo de logins).
    if ((func.email != null && typeof func.email !== 'string') || (func.login != null && typeof func.login !== 'string')) {
      throw new BadRequestException('E-mail inválido.');
    }
    // Domínio das lápides da revogação de portaria (common/email-reservado.util).
    assertEmailNaoReservado(func.email, func.login);
    // Turno 'Síndico' é reservado: o assertSindico (não estrito) aceitava esse turno como síndico, e o porteiro que o
    // recebesse ganhava sessão de console com poderes de síndico. Mesma regra da aba "Equipe da portaria". Recusado
    // só quando o turno PASSA a ser esse (criação, ou edição que o muda): o app reenvia o turno salvo em toda edição,
    // e editar nome/telefone de um funcionário legado com esse turno não pode dar 400.
    const turnoPedido = func.ch ?? func.turno;
    const pedeTurnoReservado = typeof turnoPedido === 'string' && nomeNormalizado(turnoPedido) === 'sindico';
    if (pedeTurnoReservado && !isEdit) throw new BadRequestException('Este turno é reservado.');
    const idCondominio = Number(body.id_condominio);

    // Resolvida em cada ramo, depois da autorização: URL do bucket só passa se
    // for a foto que a conta do porteiro já tem (exigirArquivoDoRegistro).
    const resolverFoto = async (gravados: Gravados): Promise<string | null> => {
      if (!func.photo) return null;
      if (this.storage.isDataUrl(func.photo)) return this.storage.uploadDataUrl(func.photo, 'funcionarios');
      await this.storage.exigirArquivoDoRegistro(func.photo, gravados);
      return func.photo;
    };

    const idSolicitante = idUsuarioDoToken(user);

    // Função auxiliar para sincronizar com as tabelas de Users e Funcionarios do app mobile
    // `herdado`: vínculo de equipe tirado da conta antiga na troca de e-mail — a conta nova herda função e permissões.
    const sincronizarUsuarioMobile = async (fp: any, senhaPlana?: string, uploadedPhotoUrl?: string | null, herdado?: Record<string, any> | null) => {
      try {
        let user = await this.prisma.users.findFirst({ where: { login: fp.login } });
        // Por condomínio: sem o recorte, o vínculo de equipe que a pessoa tem em
        // OUTRO prédio era achado aqui e "movido" para este pelo update abaixo.
        const f = user
          ? await this.prisma.funcionarios.findFirst({ where: { id_user: user.id, id_condominio: fp.id_condominio } })
          : null;
        // Conta achada só pelo texto do login e ainda não é da equipe daqui: mesma prova de posse do cadastro
        // (os chamadores já conferiram antes de gravar; aqui é a rede de segurança, e o erro não é engolido).
        if (user && !f) await this.assertContaLivreParaPortaria(user.id, fp.id_condominio, idSolicitante);
        // Se veio senha em texto, grava em bcrypt. Sem senha nova, reaproveita
        // o hash ja armazenado (que pode ser legado — o login migra no acesso).
        const senhaHash = senhaPlana ? await bcrypt.hash(senhaPlana, 10) : fp.password;

        if (!user) {
          user = await this.prisma.users.create({
            data: {
              login: fp.login,
              email: fp.email || fp.login,
              password: senhaHash,
              name: fp.nome,
              phone: fp.telefone,
              is_funcionario: 1,
              is_sindico: 0,
              is_morador: 0,
              photo: uploadedPhotoUrl ?? null,
              profile_image: uploadedPhotoUrl ?? null,
            }
          });
        } else {
          // Não sobrescreve a senha de um usuário que já possui credenciais próprias
          // (ex.: síndico ou morador com o mesmo e-mail). A senha do porteiro é
          // gerenciada pela tabela Funcionarios_Portaria; aqui só garantimos que o
          // vínculo mobile (is_funcionario + Funcionarios) existe.
          // Users é global: conta com vínculo em OUTRO condomínio não recebe nome/telefone/e-mail/foto/senha
          // deste cadastro (mesma regra da edição de morador); o vínculo de equipe daqui segue atualizado.
          const deOutroCondominio = await usuarioTemVinculoEmOutroCondominio(this.prisma as any, user.id, fp.id_condominio);
          const patch: any = deOutroCondominio
            ? { is_funcionario: 1 }
            : {
                name: fp.nome,
                phone: fp.telefone,
                email: fp.email || fp.login,
                is_funcionario: 1,
                ...(uploadedPhotoUrl !== undefined && { photo: uploadedPhotoUrl, profile_image: uploadedPhotoUrl }),
              };
          // Só atualiza a senha se o usuário ainda não tem uma definida
          if (!user.password && !deOutroCondominio) patch.password = senhaHash;
          await this.prisma.users.update({ where: { id: user.id }, data: patch });
        }

        if (!f) {
          const flag = (k: string) => (herdado && herdado[k] != null ? Number(herdado[k]) : 1);
          await this.prisma.funcionarios.create({
            data: {
              nome: fp.nome,
              email: fp.email || fp.login,
              telefone: fp.telefone,
              funcao: herdado?.funcao ?? 'Porteiro',
              ch: fp.turno || '',
              id_user: user.id,
              id_condominio: fp.id_condominio,
              areas_sociais: flag('areas_sociais'),
              comunicados: flag('comunicados'),
              ocorrencias: flag('ocorrencias'),
              manutencoes_programadas: flag('manutencoes_programadas'),
              prestadores_servico: flag('prestadores_servico'),
              agendar_mudanca: flag('agendar_mudanca'),
              cadastrar_visitante: flag('cadastrar_visitante'),
              apartamentos: flag('apartamentos'),
            }
          });
        } else {
          await this.prisma.funcionarios.update({
            where: { id: f.id },
            data: {
              nome: fp.nome,
              email: fp.email || fp.login,
              telefone: fp.telefone,
              ch: fp.turno || '',
              id_condominio: fp.id_condominio,
            }
          });
        }
      } catch (err) {
        // A recusa de posse não é falha de sincronização: chega ao síndico.
        if (err instanceof HttpException) throw err;
        console.error('Falha ao sincronizar funcionário com tabelas mobile:', err);
      }
    };

    if (isEdit) {
      const id = Number(func.id);
      if (!id) throw new BadRequestException('ID do funcionário é obrigatório para edição.');
      const atual = await this.prisma.funcionarios_Portaria.findUnique({ where: { id } });
      if (!atual) throw new NotFoundException('Funcionário não encontrado.');
      await this.tenant.assertEntidade(atual.id_condominio, user, `funcionário #${id}`);
      if (pedeTurnoReservado && nomeNormalizado(atual.turno) !== 'sindico') {
        throw new BadRequestException('Este turno é reservado.');
      }
      const photoUrl = await resolverFoto(async () => {
        const conta = await this.prisma.users.findFirst({
          where: { login: atual.login },
          select: { photo: true, profile_image: true },
        });
        return [conta?.photo, conta?.profile_image];
      });

      const data: any = {};
      const emailEdit: string | null | undefined = typeof func.email === 'string' ? func.email.trim() : func.email;
      if (func.nome !== undefined) data.nome = func.nome;
      if (func.email !== undefined) data.email = emailEdit;
      if (func.telefone !== undefined) data.telefone = func.telefone;
      if (func.ch !== undefined || func.turno !== undefined) data.turno = func.ch ?? func.turno;
      // Se mudou o login (email), atualiza também
      if (emailEdit && emailEdit !== atual.login) {
        const conflito = await this.prisma.funcionarios_Portaria.findFirst({
          where: { login: emailEdit, NOT: { id } },
          select: { id: true },
        });
        if (conflito) throw new BadRequestException('Já existe outro funcionário com este e-mail.');
        // Login = e-mail de um prestador daqui seria tratado como o login DO prestador (PrestadoresService).
        const doPrestador = await this.prisma.prestadores_servico.findFirst({
          where: { email: emailEdit, id_condominio: atual.id_condominio },
          select: { id: true },
        });
        if (doPrestador) throw new BadRequestException('Já existe outro funcionário com este e-mail.');
        await this.assertLoginLivreParaPortaria(emailEdit, atual.id_condominio, idUsuarioDoToken(user));
        data.login = emailEdit;
      }
      // Antes de gravar: a sincronização abaixo vincularia ao condomínio a conta com este login.
      await this.assertPosseDaContaDoLoginDePortaria(data.login ?? atual.login, atual.id_condominio, idSolicitante);

      // Trocar o e-mail (= login) do funcionário troca de conta: a sincronização abaixo acha (ou cria) a conta do
      // e-mail NOVO. A conta ANTIGA não pode ficar com o vínculo deste condomínio — seguia entrando no app com a mesma
      // senha, fora do alcance da aba "Equipe da portaria". Mesma regra do cadastro de prestador no console: no mesmo
      // ato (transação), a conta antiga sai da equipe daqui e perde os tokens; vira lápide só se era exclusivamente
      // desta equipe (auth/revogacao-conta-equipe.util). Só caixa diferente não é troca. Edição sem trocar o e-mail
      // (nome, telefone, turno) não revoga nada.
      const loginMuda = !!data.login && data.login.trim().toLowerCase() !== (atual.login ?? '').trim().toLowerCase();
      let updated: any;
      let vinculoHerdado: Record<string, any> | null = null;
      if (loginMuda) {
        const novo = String(data.login).trim().toLowerCase();
        // A conta do login antigo que também é a do e-mail novo (login 'joao', e-mail 'joao@x') é a mesma pessoa: fica.
        const antiga = await contaDoLoginNaEquipe(this.prisma, atual.login, atual.id_condominio);
        const mesmaPessoa = !!antiga && [antiga.login, antiga.email].some((v: any) => (v ?? '').trim().toLowerCase() === novo);
        try {
          const r = await this.prisma.$transaction(async (tx: any) => {
            const vinculo = mesmaPessoa
              ? null
              : await tirarContaDaEquipe(tx, atual.login, atual.id_condominio, { logger: this.logger, pularConta: idSolicitante });
            const linha = await tx.funcionarios_Portaria.update({ where: { id }, data });
            return { vinculo, linha };
          });
          updated = r.linha;
          vinculoHerdado = r.vinculo;
        } catch (err: any) {
          console.error(`[saveFuncionario] Falha ao trocar o e-mail do funcionário ${id}: ${err?.message ?? err}`);
          throw new BadRequestException('Não foi possível trocar o e-mail do funcionário. Tente novamente.');
        }
      } else {
        updated = await this.prisma.funcionarios_Portaria.update({ where: { id }, data });
      }
      // Mesmo teste do cadastro: só espaços é "sem senha" (antes era truthy e virava a senha da conta do app).
      const senhaEdit = [func.senha, func.password].find((s) => typeof s === 'string' && s.trim() !== '') as string | undefined;
      await sincronizarUsuarioMobile(updated, senhaEdit, photoUrl, vinculoHerdado);
      return '';
    }

    // Criação
    if (!idCondominio) throw new BadRequestException('id_condominio é obrigatório.');
    await this.tenant.assertCondominio(idCondominio, user);
    if (!func.nome) throw new BadRequestException('Nome é obrigatório.');
    // Sem espaços, como na edição: o login gravado aqui é o que a portaria compara no acesso.
    const emailNovo: string | null | undefined = typeof func.email === 'string' ? func.email.trim() : func.email;
    const loginFinal = emailNovo || (typeof func.login === 'string' ? func.login.trim() : func.login);
    if (!loginFinal) throw new BadRequestException('E-mail é obrigatório para login do porteiro.');

    const conflito = await this.prisma.funcionarios_Portaria.findUnique({ where: { login: loginFinal } });
    if (conflito) throw new BadRequestException('Já existe um funcionário com este e-mail.');
    // Login = e-mail de um prestador daqui seria tratado como o login DO prestador (PrestadoresService).
    const doPrestador = await this.prisma.prestadores_servico.findFirst({
      where: { email: loginFinal, id_condominio: idCondominio },
      select: { id: true },
    });
    if (doPrestador) throw new BadRequestException('Já existe um funcionário com este e-mail.');
    await this.assertLoginLivreParaPortaria(loginFinal, idCondominio, idUsuarioDoToken(user));
    // Mesma prova da edição, antes de gravar: a sincronização abaixo recusaria a conta achada pelo login
    // depois do create, e a linha de portaria ficaria gravada (a nova tentativa caía em "já existe").
    await this.assertPosseDaContaDoLoginDePortaria(loginFinal, idCondominio, idSolicitante);
    // Porteiro novo não tem foto gravada: URL do bucket nunca é dele.
    const photoUrl = await resolverFoto([]);

    // Sem senha padrão: '123456' e os dígitos do CPF eram a senha de um login de portaria ativo e sem
    // MFA. A senha escolhida no formulário passa intacta (normalizar destruiria letras/símbolos).
    const senhaInicial = [func.senha, func.password].find((s) => typeof s === 'string' && s.trim() !== '') as string | undefined;
    if (!senhaInicial) throw new BadRequestException('Informe uma senha para o funcionário.');
    // Senha inicial em bcrypt (nunca MD5 sem sal).
    const senhaHash = await bcrypt.hash(senhaInicial, 10);

    const created = await this.prisma.funcionarios_Portaria.create({
      data: {
        nome: func.nome,
        login: loginFinal,
        password: senhaHash,
        email: emailNovo ?? null,
        telefone: func.telefone ?? null,
        turno: func.ch ?? func.turno ?? null,
        ativo: 1,
        id_condominio: idCondominio,
      },
    });

    await sincronizarUsuarioMobile(created, senhaInicial, photoUrl);

    return { id: created.id };
  }

  /**
   * A sincronização do porteiro com o app (sincronizarUsuarioMobile) acha a conta só por `Users.login` e lhe
   * dá vínculo de equipe com todas as flags. Conta que ainda não é da equipe deste condomínio passa pela mesma
   * verificação de posse/colisão do cadastro (assertLoginLivreParaPortaria): um login de portaria cujo texto
   * coincide com o login de OUTRA pessoa não liga a conta dela em silêncio.
   */
  private async assertPosseDaContaDoLoginDePortaria(login: string, idCondominio: number, idSolicitante?: number | null) {
    if (!login) return;
    const conta = await this.prisma.users.findFirst({ where: { login }, select: { id: true } });
    if (!conta) return;
    const equipeAqui = await this.prisma.funcionarios.findFirst({
      where: { id_user: conta.id, id_condominio: idCondominio },
      select: { id: true },
    });
    if (equipeAqui) return;
    await this.assertContaLivreParaPortaria(conta.id, idCondominio, idSolicitante);
  }

  /**
   * O login do porteiro (Funcionarios_Portaria) é único só na própria tabela. Sem esta checagem,
   * um síndico (inclusive de signup anônimo) cadastrava um porteiro com o e-mail de OUTRA pessoa
   * (síndico/morador de outro condomínio) e, pelo loginFuncionario/selecionarCondominio, herdava a conta dela.
   *
   * Vínculo em outro condomínio barra SEMPRE, mesmo havendo vínculo aqui: o vínculo daqui pode ter sido
   * fabricado por este mesmo síndico (o cadastro de morador liga uma conta existente pelo e-mail/CPF).
   * Exceção: a conta é a do próprio solicitante (síndico cadastrando o login de portaria dele) — a sessão
   * prova a posse.
   */
  private async assertLoginLivreParaPortaria(login: string, idCondominio: number, idSolicitante?: number | null) {
    const u = await this.prisma.users.findFirst({
      where: { OR: [{ login }, { email: login }] },
      select: { id: true },
    });
    if (!u) return;
    await this.assertContaLivreParaPortaria(u.id, idCondominio, idSolicitante);
  }

  /** Regra de posse de assertLoginLivreParaPortaria, para uma conta já identificada. */
  private async assertContaLivreParaPortaria(idConta: number, idCondominio: number, idSolicitante?: number | null) {
    if (idSolicitante && idConta === idSolicitante) return;
    if (await usuarioTemVinculoEmOutroCondominio(this.prisma as any, idConta, idCondominio)) {
      throw new BadRequestException('Já existe uma conta com este e-mail. Use outro e-mail para o porteiro.');
    }
    // Conta existente sem vínculo nenhum (síndico que se cadastrou e ainda não registrou prédio, morador
    // que saiu de todas as unidades): nada prova que quem cadastra o porteiro é o dono dela.
    if (!(await usuarioTemVinculoNoCondominio(this.prisma as any, idConta, idCondominio))) {
      throw new BadRequestException('Já existe uma conta com este e-mail. Use outro e-mail para o porteiro.');
    }
  }

  /**
   * A conta existe só como equipe deste condomínio: nenhum perfil de síndico, nenhum vínculo de
   * síndico/morador/unidade e nenhum vínculo de equipe em outro prédio. Só então o síndico deste
   * condomínio administra todos os vínculos dela e pode definir a senha pelo cadastro do porteiro.
   * Critério comum com o cadastro de prestadores (conta-so-de-equipe.util).
   */
  private contaSoDaEquipeDoCondominio(idUser: number, idCondominio: number): Promise<boolean> {
    return contaSoDaEquipeDoCondominio(this.prisma as any, idUser, idCondominio);
  }

  async removeFuncionario(id: number, requester?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    assertSindico(requester, 'remover funcionário');
    const fp = await this.prisma.funcionarios_Portaria.findUnique({ where: { id: Number(id) } });
    if (!fp) throw new NotFoundException('Funcionário não encontrado.');
    await this.tenant.assertEntidade(fp.id_condominio, requester, `funcionário #${id}`);
    try {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.users.findFirst({ where: { login: fp.login } });
        if (user) {
          // Escopo por condomínio: sem ele, tirar a pessoa da equipe de um
          // prédio apagava o vínculo dela em TODOS os outros onde trabalha.
          // O remove de moradores já fazia esse recorte; aqui faltava.
          await tx.funcionarios.deleteMany({
            where: { id_user: user.id, id_condominio: fp.id_condominio },
          });

          // Só apaga a conta global quando ela não tem NENHUM outro vínculo (perfil/vínculo de síndico,
          // morador, unidade ou equipe em outro prédio). As flags is_sindico/is_morador não bastam: o
          // cadastro de morador liga conta existente sem marcar is_morador, e o DELETE leva em cascata o
          // cadastro de morador da pessoa em outro condomínio. Flags ficam como trava extra.
          // A contagem roda na própria transação (tx): fora dela, um vínculo criado no meio não seria visto.
          if (!user.is_sindico && !user.is_morador && (await contaSoDaEquipeDoCondominio(tx as any, user.id, fp.id_condominio))) {
            await tx.users.delete({ where: { id: user.id } });
          }
        }
        await tx.funcionarios_Portaria.delete({ where: { id: Number(id) } });
      });
    } catch (err: any) {
      // Quinta ocorrência do padrão: o catch respondia sempre "não
      // encontrado" e escondia a causa real. A existência já foi conferida.
      console.error(
        `[removeFuncionario] Falha ao excluir ${id}: ${err?.message ?? err}`,
      );
      throw new BadRequestException(
        `Não foi possível remover o funcionário. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }
    // Rota do app sem id_condominio: o interceptor não grava. `fp` foi lido antes da exclusão.
    await this.auditarNoApp([fp.id_condominio], {
      usuario_nome: this.nomeDoToken(requester, 'Síndico'),
      acao: 'DELETE',
      modulo: 'funcionarios',
      entidade_id: fp.id,
      descricao: `Removeu o funcionário "${fp.nome || fp.login}"`,
      detalhes: { id_funcionario_portaria: fp.id, app: true },
    });
    return true;
  }

  // ==========================================
  // EQUIPE DA PORTARIA (aba do console, só síndico)
  // ==========================================

  /**
   * Todos os logins de portaria (Funcionarios_Portaria) do condomínio, ativos e inativos: os cadastrados pelo app
   * (saveFuncionario) e os dados pelo cadastro de prestador. O getAllFuncionarios do app devolve só os ativos e é
   * lido também por funcionário; esta lista é da gestão da equipe, então só o síndico (pelo typeAccess, como em toda
   * gestão de login de portaria) e sem senha.
   *
   * `origem`: 'prestador' quando o login é de um prestador deste condomínio pelo critério do cadastro
   * (ehLoginDoPrestador); senão 'app'. `email_de_prestador`: o e-mail é de um prestador, mas o critério não reconhece
   * mais o login como dele (o síndico mudou turno e nome pelo app) — é por aqui que o síndico o acha.
   * `ultimo_acesso`: último LOGIN no console por senha (audit_logs); null se não há ou a consulta falhou.
   */
  async listarEquipePortaria(idCond: number, user?: JwtPayload) {
    assertSindicoEstrito(user, 'ver a equipe da portaria');
    await this.tenant.assertCondominio(idCond, user);
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco indisponível.');
    const idCondominio = Number(idCond);

    const linhas = await this.prisma.funcionarios_Portaria.findMany({
      where: { id_condominio: idCondominio },
      select: { id: true, nome: true, login: true, email: true, telefone: true, turno: true, ativo: true, created_at: true },
      orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
    });
    if (linhas.length === 0) return [];
    const logins = linhas.map((f) => f.login);
    const chave = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

    const prestadores = await this.prisma.prestadores_servico.findMany({
      where: { id_condominio: idCondominio, email: { in: logins } },
      select: { id: true, nome: true, email: true },
    });
    const sindicos = await this.prisma.users.findMany({
      where: { login: { in: logins }, sindicos: { some: {} }, sindicosCondominios: { some: { id_condominio: idCondominio } } },
      select: { login: true },
    });
    const loginsDeSindico = new Set(sindicos.map((u) => chave(u.login)));
    const meuLogin = await this.loginsDaContaDoToken(user);
    // Conta do app de cada login (o elo do saveFuncionario: Users.login): o login por QR é auditado com Users.id.
    const contas = await this.prisma.users.findMany({ where: { login: { in: logins } }, select: { id: true, login: true } });
    const contaPorLogin = new Map(contas.map((u) => [chave(u.login), u.id]));
    const ultimos = await this.ultimosLoginsNoConsole(
      idCondominio,
      linhas.map((f) => ({ idPortaria: f.id, idConta: contaPorLogin.get(chave(f.login)) ?? null })),
    );

    return linhas.map((f) => {
      const comMesmoEmail = prestadores.filter((p) => chave(p.email) === chave(f.login));
      const dono = comMesmoEmail.find((p) => ehLoginDoPrestador(f, p)) ?? null;
      return {
        id: f.id,
        nome: f.nome ?? '',
        login: f.login,
        email: f.email ?? f.login,
        telefone: f.telefone ?? '',
        turno: f.turno ?? '',
        ativo: f.ativo === 1,
        ultimo_acesso: ultimos.get(f.id) ?? null,
        criado_em: f.created_at ?? null,
        origem: dono ? ('prestador' as const) : ('app' as const),
        prestador: dono ? { id: dono.id, nome: dono.nome } : null,
        email_de_prestador: !dono && comMesmoEmail.length > 0,
        sindico: loginsDeSindico.has(chave(f.login)),
        voce: meuLogin.has(chave(f.login)),
      };
    });
  }

  /**
   * Ativa/desativa e muda o turno de um login de portaria deste condomínio. Só o síndico (assertSindicoEstrito).
   * Criar e excluir seguem pelos caminhos de sempre (app do síndico, cadastro de prestador).
   *
   * - Desativar grava `ativo = 0`: o loginPortaria não acha mais a linha e o JwtStrategy.porteiroAtivo derruba a
   *   sessão aberta do console em até 30 s (cache). O vínculo de equipe do app (Funcionarios) não muda — a linha
   *   não tem "ativo" e muitos pontos conferem só a existência dela.
   * - O síndico não desativa a própria linha de portaria.
   * - Turno: texto curto (VarChar(20)). 'Síndico' é recusado (o assertSindico, não estrito, aceita esse turno como
   *   síndico); 'Geral' só no login que é de um prestador (é a marca da concessão pelo cadastro). O turno do vínculo
   *   de equipe deste condomínio (Funcionarios.ch) acompanha, como no saveFuncionario. Nenhuma senha, e-mail ou
   *   conta Users é tocada.
   */
  async alterarLoginPortaria(idCond: number, id: number, body: any, user?: JwtPayload) {
    assertSindicoEstrito(user, 'alterar a equipe da portaria');
    await this.tenant.assertCondominio(idCond, user);
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco indisponível.');
    const idCondominio = Number(idCond);

    const ativo = body?.ativo;
    const turnoBruto = body?.turno;
    if (ativo === undefined && turnoBruto === undefined) throw new BadRequestException('Nada para alterar.');
    if (ativo !== undefined && typeof ativo !== 'boolean') throw new BadRequestException('Valor inválido para ativo.');
    let turno: string | undefined;
    if (turnoBruto !== undefined) {
      if (typeof turnoBruto !== 'string' || !turnoBruto.trim()) throw new BadRequestException('Informe o turno.');
      turno = turnoBruto.replace(/\s+/g, ' ').trim();
      if (turno.length > 20) throw new BadRequestException('O turno deve ter no máximo 20 caracteres.');
    }

    // Por id E condomínio: id de outro prédio responde como inexistente.
    const fp = await this.prisma.funcionarios_Portaria.findFirst({
      where: { id: Number(id), id_condominio: idCondominio },
      select: { id: true, nome: true, login: true, turno: true, ativo: true },
    });
    if (!fp) throw new NotFoundException('Funcionário não encontrado.');

    // Login de prestador: o elo com o cadastro é o e-mail + (turno 'Geral' OU mesmo nome). Sair de 'Geral' com um
    // nome diferente do prestador desfaria o elo (remover/desligar o prestador deixaria de alcançar o login): o nome
    // da linha passa a ser o do prestador dono, na mesma gravação. Sem um dono identificável, não sai de 'Geral'.
    let nomeDoDono: string | undefined;
    if (turno !== undefined) {
      const t = nomeNormalizado(turno);
      if (t === 'sindico') throw new BadRequestException('Este turno é reservado.');
      const saiDeGeral = fp.turno === 'Geral' && t !== 'geral';
      if (t === 'geral' || saiDeGeral) {
        const prestadores = await this.prisma.prestadores_servico.findMany({
          where: { id_condominio: idCondominio, email: fp.login },
          select: { id: true, nome: true, email: true },
        });
        const donos = prestadores.filter((p) => ehLoginDoPrestador(fp, p));
        if (t === 'geral') {
          if (donos.length === 0) throw new BadRequestException('Este turno é reservado.');
          turno = 'Geral';
        } else if (donos.length !== 1) {
          throw new BadRequestException(
            'Este login foi dado pelo cadastro de prestador e não há um prestador com este e-mail para ligá-lo: o turno continua "Geral".',
          );
        } else if (nomeNormalizado(donos[0].nome) !== nomeNormalizado(fp.nome)) {
          nomeDoDono = donos[0].nome;
        }
      }
    }
    if (ativo === false && (await this.loginsDaContaDoToken(user)).has(fp.login.trim().toLowerCase())) {
      throw new BadRequestException('Você não pode desativar o seu próprio acesso.');
    }

    const data: { ativo?: number; turno?: string; nome?: string } = {};
    if (ativo !== undefined) data.ativo = ativo ? 1 : 0;
    if (turno !== undefined) data.turno = turno;
    if (nomeDoDono !== undefined) data.nome = nomeDoDono;

    const atualizado = await this.prisma.$transaction(async (tx) => {
      const r = await tx.funcionarios_Portaria.update({ where: { id: fp.id }, data, select: { id: true, ativo: true, turno: true, nome: true } });
      if (turno !== undefined) {
        // A conta do app deste login (o mesmo elo do saveFuncionario: Users.login) e só o vínculo DESTE condomínio.
        const conta = await tx.users.findFirst({ where: { login: fp.login }, select: { id: true } });
        if (conta) await tx.funcionarios.updateMany({ where: { id_user: conta.id, id_condominio: idCondominio }, data: { ch: turno } });
      }
      return r;
    });

    // O helper do bloqueio guarda 30 s em cache: ativar/desativar vale na hora nesta instância.
    if (data.ativo !== undefined) limparCacheLoginPortariaDesativado(idCondominio);

    const mudancas: string[] = [];
    if (data.ativo !== undefined && data.ativo !== fp.ativo) mudancas.push(data.ativo ? 'ativado' : 'desativado');
    if (data.turno !== undefined && data.turno !== fp.turno) mudancas.push(`turno ${fp.turno ?? '—'} → ${data.turno}`);
    if (data.nome !== undefined) mudancas.push(`nome igualado ao do prestador (${data.nome})`);
    if (mudancas.length && this.auditoria) {
      void this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: (user?.nome ?? user?.user?.nome ?? 'Síndico').toString(),
          autor_id: idUsuarioDoToken(user),
          autor_tipo: 'user',
          acao: 'UPDATE',
          modulo: 'portaria-equipe',
          entidade_id: fp.id,
          descricao: `Login de portaria de ${fp.nome}: ${mudancas.join(', ')}`,
          detalhes: { id_funcionario_portaria: fp.id, ...data },
        })
        .catch(() => undefined);
    }

    return { id: atualizado.id, ativo: atualizado.ativo === 1, turno: atualizado.turno ?? '', nome: atualizado.nome ?? fp.nome };
  }

  /** Login e e-mail (minúsculos) da conta Users do token; vazio para token sem Users.id (porteiro do console). */
  private async loginsDaContaDoToken(user?: JwtPayload): Promise<Set<string>> {
    const idUser = idUsuarioDoToken(user);
    if (!idUser) return new Set();
    const conta = await this.prisma.users.findUnique({ where: { id: idUser }, select: { login: true, email: true } });
    return new Set([conta?.login, conta?.email].filter((s): s is string => !!s).map((s) => s.trim().toLowerCase()));
  }

  /**
   * Último LOGIN no console de cada login de portaria (audit_logs), nos últimos 90 dias — a janela usa o índice
   * (id_condominio, created_at). Por senha o autor é a linha de portaria ('funcionario_portaria'); pelo QR do app é a
   * conta Users dele ('user'). Vale o mais recente dos dois. Falha → mapa vazio (a coluna sai vazia).
   */
  private async ultimosLoginsNoConsole(
    idCondominio: number,
    itens: { idPortaria: number; idConta: number | null }[],
  ): Promise<Map<number, Date>> {
    const out = new Map<number, Date>();
    try {
      const desde = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      const base = { id_condominio: idCondominio, acao: 'LOGIN', created_at: { gte: desde } };
      const idsContas = [...new Set(itens.map((i) => i.idConta).filter((v): v is number => v != null))];
      const [porSenha, porConta] = await Promise.all([
        this.prisma.auditLog.groupBy({
          by: ['autor_id'],
          where: { ...base, autor_tipo: 'funcionario_portaria', autor_id: { in: itens.map((i) => i.idPortaria) } },
          _max: { created_at: true },
        }),
        idsContas.length
          ? this.prisma.auditLog.groupBy({
              by: ['autor_id'],
              where: { ...base, autor_tipo: 'user', autor_id: { in: idsContas } },
              _max: { created_at: true },
            })
          : Promise.resolve([]),
      ]);
      const mapa = (grupos: any[]) => {
        const m = new Map<number, Date>();
        for (const g of grupos ?? []) if (g.autor_id != null && g._max?.created_at) m.set(g.autor_id, g._max.created_at);
        return m;
      };
      const senha = mapa(porSenha as any[]);
      const conta = mapa(porConta as any[]);
      for (const i of itens) {
        const datas = [senha.get(i.idPortaria), i.idConta != null ? conta.get(i.idConta) : undefined].filter(
          (d): d is Date => !!d,
        );
        if (datas.length) out.set(i.idPortaria, new Date(Math.max(...datas.map((d) => +new Date(d)))));
      }
    } catch (e: any) {
      this.logger.warn(`Último acesso da equipe da portaria indisponível: ${e?.message ?? e}`);
      out.clear();
    }
    return out;
  }

  /**
   * Morador mobile só alcança apartamento a que está vinculado. Porteiro
   * (id_condominio no token), síndico e funcionário seguem alcançando
   * qualquer unidade do condomínio deles — o tenant já foi conferido antes.
   *
   * Mesma definição usada nos módulos de visitante e prestador: funcionário é
   * equipe, não morador, e a maioria não tem apartamento.
   */
  private async assertAptoDoMorador(idApto: number, payload?: JwtPayload) {
    if (!payload) return;

    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase();
    const ehMoradorMobile = !payload.id_condominio && tipo !== 'sindico' && tipo !== 'funcionario';
    if (!ehMoradorMobile) return;

    const userId = Number(payload.user?.id ?? payload.sub);
    if (!userId) throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');

    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: userId, id_apto: Number(idApto) },
      select: { id_apto: true },
    });
    if (!vinculo) {
      throw new ForbiddenException('Acesso negado: este apartamento não pertence a você.');
    }
  }

  async getAllMoradores(idCond: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCond, user);
    // Devolve o cadastro do predio inteiro — nome, CPF, e-mail, telefone,
    // nascimento e unidade. A tela que consome (Moradores) so aparece para o
    // sindico, mas a restricao vivia so no app: qualquer morador chamava a
    // rota e levava a lista completa com os documentos.
    // F3-4 (11/12): CPF, telefone, e-mail e nascimento do prédio inteiro — funcionário do app só com a flag
    // `apartamentos` (a mesma que libera editar o cadastro).
    await this.tenant.assertOperadorCom(idCond, 'apartamentos', user, 'listar os moradores do condominio');
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const reais = await this.prisma.moradores.findMany({
      where: { id_condominio: Number(idCond) },
      include: {
        user: true,
      },
      orderBy: { nome: 'asc' },
    });
    // O tipo vem do vinculo em Apartamentos_Users (fonte de verdade das
    // permissoes e do detalhe do apartamento); Moradores.tipo so serve de
    // reserva. Uma consulta so para a lista toda.
    const idsUser = [...new Set(reais.map(m => m.id_user).filter((v): v is number => v != null))];
    const vinculos = idsUser.length
      ? await this.prisma.apartamentos_Users.findMany({
          where: { id_user: { in: idsUser }, apartamento: { id_condominio: Number(idCond) } },
          include: { apartamento: { select: { bloco: true, apto: true } } },
          orderBy: { id: 'desc' },
        })
      : [];
    const tipoPorVinculo = new Map<string, string | null>();
    for (const v of vinculos) {
      const k = `${v.id_user}|${chaveUnidade(v.apartamento?.bloco, v.apartamento?.apto)}`;
      if (!tipoPorVinculo.has(k)) tipoPorVinculo.set(k, v.tipo);
    }
    // O app (inclusive versoes antigas) conta "dependente", nao "membro".
    const tipoParaApp = (raw: string | null | undefined) => {
      const t = this.normalizeTipo(raw);
      return t === 'membro' ? 'dependente' : t;
    };
    // Conta que também é de OUTRO condomínio não empresta a foto global (Users) a esta lista.
    const compartilhadas = await usuariosComVinculoEmOutroCondominio(
      this.prisma as any,
      reais.filter((m) => m.user?.photo).map((m) => m.id_user),
      Number(idCond),
    );
    return reais.map(m => {
      const k = `${m.id_user}|${chaveUnidade(m.bloco, m.apartamento)}`;
      const tipo = tipoParaApp(tipoPorVinculo.has(k) ? tipoPorVinculo.get(k) : m.tipo);
      const fotoConta = m.id_user != null && compartilhadas.has(m.id_user) ? null : m.user?.photo;
      return {
      id: m.id,
      nome: m.nome ?? '',
      documento: m.documento ?? '',
      email: m.email ?? '',
      telefone: m.telefone ?? '',
      data_nascimento: m.data_nascimento ?? null,
      bloco: m.bloco ?? '',
      apartamento: m.apartamento ?? '',
      photo: fotoConta || m.foto_pessoa || '',
      foto_pessoa: m.foto_pessoa || fotoConta || '',
      vinculo: tipo,
      tipo,
      extra1: m.extra1 ?? '',
      extra2: m.extra2 ?? '',
      extra3: m.extra3 ?? '',
      extra4: m.extra4 ?? '',
      };
    });
  }

  async getMoradorById(id: number, idUser: number, idCondominio?: number, requester?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    let m;
    if (id === 0) {
      // id===0 = "meu próprio perfil" — idUser vem do JWT, não do cliente, então
      // já é inerentemente seguro (não dá pra ler o perfil de outro morador aqui).
      if (idCondominio) {
        m = await this.prisma.moradores.findFirst({
          where: { id_user: idUser, id_condominio: idCondominio },
          include: { user: true },
        });
      }
      if (!m) {
        m = await this.prisma.moradores.findFirst({
          where: { id_user: idUser },
          include: { user: true },
        });
      }
    } else {
      m = await this.prisma.moradores.findUnique({
        where: { id: Number(id) },
        include: { user: true },
      });
    }

    if (!m) throw new NotFoundException('Morador não encontrado.');
    if (Number(id) !== 0) {
      await this.tenant.assertEntidade(m.id_condominio, requester, `morador #${id}`);
      // Só o próprio morador ou a equipe (síndico/funcionário) pode ver o perfil.
      if (m.id_user !== idUser) assertStaff(requester, 'ver dados de outro morador');
    }

    // Formatar data_nascimento para DD/MM/YYYY
    let dobString = '';
    if (m.data_nascimento) {
      const d = new Date(m.data_nascimento);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      dobString = `${day}/${month}/${year}`;
    }

    // Conta que também é de OUTRO condomínio não empresta a foto global (Users) a quem vê de fora — mesma
    // regra do MoradoresService.findOne. O próprio dono continua vendo a foto dele.
    const fotoConta =
      m.user?.photo && m.id_user !== idUser && m.id_user != null && m.id_condominio != null &&
      (await usuarioTemVinculoEmOutroCondominio(this.prisma as any, m.id_user, m.id_condominio))
        ? null
        : m.user?.photo;

    return {
      id: m.id,
      nome: m.nome ?? '',
      documento: m.documento ?? '',
      email: m.email ?? '',
      telefone: m.telefone ?? '',
      data_nascimento: dobString,
      bloco: m.bloco ?? '',
      apartamento: m.apartamento ?? '',
      photo: fotoConta || m.foto_pessoa || '',
      foto_pessoa: m.foto_pessoa || fotoConta || '',
      vinculo: m.tipo ?? 'proprietario',
      tipo: m.tipo ?? 'proprietario',
      extra1: m.extra1 ?? '',
      extra2: m.extra2 ?? '',
      extra3: m.extra3 ?? '',
      extra4: m.extra4 ?? '',
    };
  }

  /**
   * O facial só enrola quem tem consentimento de biometria registrado. O menor
   * não consente sozinho: vale o termo aceito pelo responsável no app, que
   * fica registrado em nome do menor (o texto do termo cita o responsável).
   *
   * Com `liberarRevogacaoNoCondominio` (só o termo enviado pelo PRÓPRIO responsável — ver
   * ehResponsavelDoMenorRevogado), o termo vale como a nova resposta que o menor não pode dar
   * sozinho: tira a marca da revogação pelo operador das linhas dele naquele condomínio, como o
   * ConsentimentosService.registrar faz para o titular adulto. Vindo da equipe, a marca fica.
   */
  private async registrarTermoResponsavel(db: any, idUserMenor: number, liberarRevogacaoNoCondominio?: number) {
    await db.consentimentos.create({
      data: { id_user: idUserMenor, tipo: 'biometria', versao: POLITICA_VERSAO, aceito: 1 },
    });
    if (liberarRevogacaoNoCondominio != null) {
      await db.moradores.updateMany({
        where: {
          id_user: idUserMenor,
          id_condominio: liberarRevogacaoNoCondominio,
          face_sync_error: REVOGADO_PELO_OPERADOR,
        },
        data: { face_sync_error: null },
      });
    }
  }

  /**
   * S22: quem edita o cadastro `atual` é o responsável pelo menor revogado pelo operador agindo
   * pelo próprio app? Tudo vem do token e do banco, nunca do corpo:
   *  - o cadastro é de menor (data gravada) e tem a marca de revogação pelo operador;
   *  - o token é de morador do app (isOperador recusa console, síndico, funcionário e porteiro);
   *  - quem chama não é síndico nem funcionário deste condomínio — mesmo com o token de morador,
   *    a equipe não desfaz a própria revogação (lado fechado);
   *  - é maior de idade pelo cadastro dele neste condomínio (sem data, não comprova);
   *  - tem vínculo (Apartamentos_Users) com uma unidade do menor neste condomínio.
   */
  private async ehResponsavelDoMenorRevogado(
    atual: { id_user: number | null; id_condominio: number | null; data_nascimento: Date | null; face_sync_error: string | null },
    user?: JwtPayload,
  ): Promise<boolean> {
    if (atual.face_sync_error !== REVOGADO_PELO_OPERADOR) return false;
    if (!atual.data_nascimento || calcularIdade(atual.data_nascimento) >= 18) return false;
    if (!atual.id_user || atual.id_condominio == null) return false;
    const idResp = idUsuarioDoToken(user);
    if (!idResp || isOperador(user) || idResp === atual.id_user) return false;
    const idCond = atual.id_condominio;

    const [sindico, funcionario] = await Promise.all([
      this.prisma.sindicos_Condominios.count({ where: { id_user: idResp, id_condominio: idCond } }),
      this.prisma.funcionarios.count({ where: { id_user: idResp, id_condominio: idCond } }),
    ]);
    if (sindico + funcionario > 0) return false;

    const cadastros = await this.prisma.moradores.findMany({
      where: { id_user: idResp, id_condominio: idCond },
      select: { data_nascimento: true },
    });
    if (!cadastros.some((c) => !!c.data_nascimento && calcularIdade(c.data_nascimento) >= 18)) return false;

    const unidadesDoMenor = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: atual.id_user, apartamento: { id_condominio: idCond } },
      select: { id_apto: true },
    });
    if (unidadesDoMenor.length === 0) return false;
    const vinculo = await this.prisma.apartamentos_Users.count({
      where: { id_user: idResp, id_apto: { in: unidadesDoMenor.map((u) => u.id_apto) } },
    });
    return vinculo > 0;
  }

  async saveMorador(
    body: any,
    isEdit: boolean,
    user?: JwtPayload,
    opts: { permitirSemStaff?: boolean } = {},
  ) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível. Tente novamente em instantes.');
    }
    const mor = body.morador || body.moradores || {};
    // Corpo sem DTO: um objeto/array no e-mail virava filtro do Prisma na busca de conflito em Users
    // (resposta diferente para "existe" e "não existe" — oráculo de e-mails de qualquer condomínio).
    if (mor.email != null && typeof mor.email !== 'string') {
      throw new BadRequestException('E-mail inválido.');
    }
    // Domínio das lápides da revogação de portaria (common/email-reservado.util).
    assertEmailNaoReservado(mor.email);
    const idAptoRaw = mor.id_apto ?? body.id_apto;
    const idApto = idAptoRaw ? Number(idAptoRaw) : null;
    const tipoRaw = String(mor.tipo || mor.vinculo || 'proprietario');
    // Normaliza: "Proprietário" -> "proprietario", "Inquilino" -> "inquilino"
    const tipo = tipoRaw
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .trim();

    // Resolvida em cada ramo, depois da autorização: URL do bucket só passa se
    // for a foto que o cadastro já tem (exigirArquivoDoRegistro).
    let photoUrl: string | null = null;
    const resolverFoto = async (gravados: Gravados): Promise<string | null> => {
      if (!mor.photo) return null;
      if (this.storage.isDataUrl(mor.photo)) return this.storage.uploadDataUrl(mor.photo, 'moradores');
      await this.storage.exigirArquivoDoRegistro(mor.photo, gravados);
      return mor.photo;
    };

    try {
      // ===== EDIÇÃO =====
      if (isEdit) {
        const idMorador = Number(mor.id);
        if (!idMorador) throw new BadRequestException('ID do morador é obrigatório para edição.');

        const atual = await this.prisma.moradores.findUnique({
          where: { id: idMorador },
          include: { user: true },
        });
        if (!atual) throw new NotFoundException('Morador não encontrado.');
        await this.tenant.assertEntidade(atual.id_condominio, user, `morador #${idMorador}`);
        // O próprio morador pode editar o próprio cadastro; editar o de outro é
        // ação de síndico/funcionário.
        const callerId = user?.user?.id ?? user?.sub;
        if (atual.id_user !== callerId) {
          // S22: o menor revogado pelo operador não tem login para dar a nova resposta. O responsável,
          // pelo app dele, reenvia a foto com o termo: só isso é gravado (o resto do cadastro segue
          // com a equipe) e a marca da revogação sai neste condomínio. Fora desse caso, regra de sempre.
          // O termo tem de ser NOVO: a revogação mantém o extra2, e o app reenvia o termo gravado num
          // simples "Salvar" — reenviá-lo não é nova resposta do responsável.
          const termoNovo =
            temTermoResponsavel(mor.extra2) && String(mor.extra2).trim() !== String(atual.extra2 ?? '').trim();
          if (
            mor.photo &&
            termoNovo &&
            (await this.ehResponsavelDoMenorRevogado(atual, user))
          ) {
            photoUrl = await resolverFoto([atual.foto_pessoa, atual.user?.photo, atual.user?.profile_image]);
            validarBiometria(atual.data_nascimento, true);
            await this.prisma.$transaction(async (tx) => {
              await tx.moradores.update({
                where: { id: idMorador },
                data: { foto_pessoa: photoUrl, extra2: mor.extra2 },
              });
              await this.registrarTermoResponsavel(tx, atual.id_user, atual.id_condominio as number);
            });
            return '';
          }
          assertStaff(user, 'editar dados de outro morador');
          // Cadastro de morador é da área "apartamentos" — a flag com que o
          // síndico limita a equipe no console vale também pelo app.
          await this.exigirFlagFuncionario(atual.id_condominio, 'apartamentos', user);
        }
        photoUrl = await resolverFoto([atual.foto_pessoa, atual.user?.photo, atual.user?.profile_image]);

        // Menor não tem conta no app (Cláusula 8.3). A versão do app nas lojas
        // manda o "e-mail do responsável" no campo de e-mail do menor — era
        // isso que derrubava o cadastro. Ignora o e-mail em vez de recusar.
        const dnEdicao = mor.data_nascimento ?? atual.data_nascimento;
        if (dnEdicao && calcularIdade(dnEdicao) < 18) delete mor.email;

        const normEmail = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
        const emailMudou = mor.email !== undefined && normEmail(mor.email) !== normEmail(atual.email);
        // Só é troca do e-mail de ACESSO se o novo não for o email/login da conta
        // (o app reenvia o Moradores.email, que pode diferir de Users).
        const trocaDaConta = emailMudou && this.ehTrocaDoEmailDaConta(mor.email, atual.user);
        const autoedicao = !!atual.id_user && atual.id_user === callerId;
        // F3-2 (11/12): o morador trocava o PRÓPRIO `tipo` (ex.: "funcionario") e passava a entrar nas áreas sociais
        // sem reserva; e uma edição sem `tipo` regravava o default 'proprietario' (inquilino virava proprietário).
        // Na edição o tipo só muda quando vem no corpo, nunca na autoedição (salvo o síndico), e "funcionario" só
        // pelo síndico.
        const tipoInformado = mor.tipo != null || mor.vinculo != null;
        let tipoEdicao: string | undefined = tipoInformado ? tipo : undefined;
        if (tipoEdicao && autoedicao && !isSindicoEstrito(user)) tipoEdicao = undefined;
        if (tipoEdicao && tipoEdicao !== String(atual.tipo ?? '').toLowerCase() && tipoEdicao === 'funcionario') {
          assertSindicoEstrito(user, 'marcar morador como funcionário');
        }

        // Autoedição do e-mail de acesso: prova de posse com a senha atual —
        // ANTES do conflito, para e-mail em uso e livre terem a mesma resposta.
        if (trocaDaConta && autoedicao) {
          await this.exigirSenhaAtualParaTrocaDeEmail(atual.id_user, mor.senha_atual ?? body.senha_atual);
        }

        if (emailMudou && mor.email && (trocaDaConta || !autoedicao)) {
          const emailBusca = normEmail(mor.email);
          const conflito = await this.prisma.users.findFirst({
            where: {
              OR: [{ email: emailBusca }, { login: emailBusca }],
              NOT: { id: atual.id_user },
            },
            select: { id: true },
          });
          if (conflito) throw new BadRequestException('Já existe outro usuário com este e-mail.');
          // Só a autoedição grava o e-mail novo como Users.login (terceiros não trocam a credencial, no
          // userPatch abaixo): esse login também não pode ser login/e-mail de uma linha de portaria.
          if (trocaDaConta && autoedicao) {
            await this.assertEmailLivreNaPortaria(emailBusca, 'Já existe outro usuário com este e-mail.');
            await this.assertEmailLivreDePrestadorDaEquipe(atual.id_user as number, emailBusca, 'Já existe outro usuário com este e-mail.');
          }
        }

        // Cláusula 8.3: Bloqueio de menor de 18 anos para login e biometria
        const dnFinal = mor.data_nascimento ?? atual.data_nascimento;
        const ehMenorUpdate = dnFinal ? calcularIdade(dnFinal) < 18 : false;
        if (ehMenorUpdate) {
          if (mor.email || (emailMudou && mor.email)) {
            throw new BadRequestException(
              'Menores de 18 anos não podem possuir conta de usuário no aplicativo conforme a Cláusula 8.3 do contrato.',
            );
          }
          // Foto/biometria de menor: permitida com o termo do responsável
          // (LGPD Art. 14), aceito no app e gravado em extra2.
          if (photoUrl !== null) {
            validarBiometria(dnFinal, temTermoResponsavel(mor.extra2 ?? atual.extra2));
          }
        }

        // Users é global: quem edita o cadastro de OUTRA pessoa cuja conta também é de outro condomínio
        // grava só no Moradores daqui — nome, telefone e foto da conta são do titular.
        const contaDeOutroCondominio =
          !!atual.id_user &&
          atual.id_user !== callerId &&
          atual.id_condominio != null &&
          (await usuarioTemVinculoEmOutroCondominio(this.prisma as any, atual.id_user, atual.id_condominio));

        await this.prisma.$transaction(async (tx) => {
          await tx.moradores.update({
            where: { id: idMorador },
            data: {
              ...(mor.nome !== undefined && { nome: mor.nome }),
              ...(mor.documento !== undefined && { documento: mor.documento }),
              ...(mor.email !== undefined && { email: mor.email }),
              ...(mor.telefone !== undefined && { telefone: mor.telefone }),
              ...(mor.data_nascimento && { data_nascimento: this.parseDate(mor.data_nascimento) }),
              ...(tipoEdicao && { tipo: tipoEdicao }),
              ...(photoUrl !== null && { foto_pessoa: photoUrl }),
              // Entrega A (Task 9): só a autoedição que TROCA a foto marca a selfie sem prova de vida (galeria ou
              // câmera indisponível) com o ref da foto; prova feita ou app antigo (sem o campo) limpa. Foto trocada
              // por outra via deixa de bater com o ref e a marca some sozinha da ficha.
              ...(autoedicao && !!photoUrl && photoUrl !== atual.foto_pessoa && {
                foto_sem_prova_vida: mor.prova_vida === 'sem_prova' ? refFoto(photoUrl) : null,
              }),
              ...(mor.extra1 !== undefined && { extra1: mor.extra1 || null }),
              ...(mor.extra2 !== undefined && { extra2: mor.extra2 || null }),
            },
          });
          if (ehMenorUpdate && photoUrl !== null && temTermoResponsavel(mor.extra2) && atual.id_user) {
            await this.registrarTermoResponsavel(tx, atual.id_user);
          }

           const userPatch: any = {};
          if (mor.nome !== undefined) userPatch.name = mor.nome;
          if (mor.telefone !== undefined) userPatch.phone = mor.telefone;
          if (mor.documento !== undefined) userPatch.cpf = mor.documento || null;
          if (trocaDaConta) {
            userPatch.email = mor.email || null;
            userPatch.login = mor.email || null;
          }
          if (photoUrl !== null) {
            userPatch.photo = photoUrl;
            userPatch.profile_image = photoUrl;
          }
          // Quem edita o cadastro de OUTRA pessoa nunca troca a credencial da conta
          // (e-mail/login/CPF de Users): isso seria tomar a conta dela. Os campos
          // seguem valendo no cadastro do condomínio (Moradores).
          if (atual.id_user !== callerId) {
            delete userPatch.email;
            delete userPatch.login;
            delete userPatch.cpf;
          }
          if (Object.keys(userPatch).length > 0 && atual.id_user && !contaDeOutroCondominio) {
            await tx.users.update({ where: { id: atual.id_user }, data: userPatch });
            // Autoedição que trocou o login da conta: o login de portaria dela (morador que também é
            // porteiro) muda junto, com o mesmo texto gravado em Users.login.
            if (userPatch.login) await this.levarLoginDePortariaJunto(tx, atual.id_user, atual.user, userPatch.login);
          }
        });

        // Foto trocada pelo app (Perfil > Editar): o `tickSyncRetry` só refaz os pendentes, então quem já
        // estava `synced` ficava com o rosto antigo no facial. O sync confere consentimento e idade sozinho.
        // Sem await, como o `fireFacialSync` do MoradoresService. A mesma URL reenviada não dispara nada.
        // Entrega A: foto nova é avaliada (caixa do rosto no cache, para o recorte do terminal) antes do sync.
        if (photoUrl && photoUrl !== atual.foto_pessoa) {
          void Promise.resolve()
            .then(() => this.facial.syncDepoisDeFotoNova('morador', idMorador))
            .catch((err: any) => this.logger.warn(`Sync facial do morador ${idMorador} (foto pelo app) falhou: ${err?.message ?? err}`));
        }

        const updatedUser = await this.prisma.users.findUnique({
          where: { id: atual.id_user },
          include: { moradores: true },
        });

        // O token novo é da PESSOA editada. Só faz sentido devolvê-lo quando é
        // ela mesma quem edita o próprio perfil — antes, o síndico que editava
        // o cadastro de alguém recebia uma sessão de 365 dias dessa pessoa.
        if (atual.id_user !== callerId) return '';

        if (updatedUser && updatedUser.moradores && updatedUser.moradores.length > 0) {
          const moradorObj = updatedUser.moradores[0];
          const userObj = { id: updatedUser.id, nome: moradorObj.nome, photo: updatedUser.photo ?? '' };
          const payload = { sub: updatedUser.id, nome: moradorObj.nome, typeAccess: 'Morador', user: userObj };
          return { token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }), user: userObj };
        }

        return '';
      }

      // ===== CRIAÇÃO =====
      // Cadastrar um novo morador é ação de síndico/funcionário, não self-service.
      // A exceção é o cadastro de familiar (insertFamiliar), que já validou que
      // quem chama é o proprietário do apartamento antes de delegar para cá.
      if (!opts.permitirSemStaff) assertStaff(user, 'cadastrar morador');
      if (!idApto) throw new BadRequestException('Apartamento não informado.');

      const apto = await this.prisma.apartamentos.findUnique({ where: { id: idApto } });
      if (!apto) throw new NotFoundException('Apartamento não encontrado.');

      const idCondominio = Number(body.id_condominio) || apto.id_condominio;
      await this.tenant.assertCondominio(idCondominio, user);
      // O familiar (insertFamiliar) é do proprietário, não da equipe: sem flag.
      if (!opts.permitirSemStaff) {
        await this.exigirFlagFuncionario(idCondominio, 'apartamentos', user);
      }
      // O apto tem de ser do condomínio informado: senão o vínculo (autoridade de morador) caía em outro prédio.
      if (apto.id_condominio !== idCondominio) {
        throw new BadRequestException('Apartamento não pertence a este condomínio.');
      }

      // Menor não tem conta no app: o e-mail que o app antigo manda é do
      // responsável. Ignorado ANTES da checagem de duplicidade — senão o
      // e-mail do pai/mãe já cadastrado acusava "morador duplicado".
      if (mor.data_nascimento && calcularIdade(mor.data_nascimento) < 18) {
        mor.email = null;
        mor.sendCredentials = false;
      }

      // Validar duplicidade de morador no condomínio
      const emailNorm = mor.email ? mor.email.toLowerCase().trim() : null;
      const docNorm = mor.documento ? String(mor.documento).trim() : null;
      const nomeNorm = mor.nome ? mor.nome.trim() : null;

      const duplicationCheck = await this.prisma.moradores.findFirst({
        where: {
          id_condominio: idCondominio,
          OR: [
            ...(emailNorm ? [{ email: emailNorm }] : []),
            ...(docNorm ? [{ documento: docNorm }] : []),
            ...(nomeNorm ? [{
              nome: nomeNorm,
              bloco: apto.bloco || null,
              apartamento: apto.apto || null
            }] : [])
          ]
        }
      });

      if (duplicationCheck) {
        throw new BadRequestException('Este morador já está cadastrado neste condomínio (e-mail, documento ou nome/apartamento duplicado).');
      }

      // Cadastro novo não tem foto gravada: URL do bucket nunca é dele.
      photoUrl = await resolverFoto([]);

      // Cria/reutiliza Users por email OU cpf — senha inicial aleatória
      const cpf = mor.documento ? String(mor.documento).trim() : null;
      const ehMenor = mor.data_nascimento ? calcularIdade(mor.data_nascimento) < 18 : false;
      if (mor.email || mor.sendCredentials !== false) {
        validarMaioridade(mor.data_nascimento, 'criação de conta de usuário');
      }
      const termoResponsavel = temTermoResponsavel(mor.extra2);
      if (photoUrl !== null) {
        validarBiometria(mor.data_nascimento, termoResponsavel);
      }

      let userId: number;
      let passwordWasSet = false;
      let contaOrfaAdotada = false;
      // Senha inicial SEMPRE aleatória. Com envio de credenciais ela vai no e-mail
      // de boas-vindas; sem, ninguém a conhece e a conta é ativada depois por
      // "Enviar credenciais" (moradores.sendCredentials) ou "Esqueci a senha".
      // Antes, sem o envio, virava os dígitos do CPF — que não é segredo.
      const senhaInicial = this.gerarNovaSenha();
      const senhaHash = await bcrypt.hash(senhaInicial, 10);

      // Procura usuário existente: por email ou por CPF (campos UNIQUE)
      const existing = await this.prisma.users.findFirst({
        where: {
          OR: [
            ...(mor.email ? [{ email: mor.email }] : []),
            ...(cpf ? [{ cpf }] : []),
          ],
        },
      });

      if (existing) {
        // Se já existe Users, verifica se NÃO é morador deste mesmo apartamento ainda
        const jaVinculado = await this.prisma.apartamentos_Users.findFirst({
          where: { id_user: existing.id, id_apto: apto.id },
        });
        if (jaVinculado) {
          throw new BadRequestException(
            `${existing.name ?? 'Este usuário'} já está cadastrado neste apartamento.`,
          );
        }

        // Se o conflito é por CPF mas email é DIFERENTE → bloqueia (são pessoas distintas)
        if (cpf && existing.cpf === cpf && mor.email && existing.email && existing.email !== mor.email) {
          throw new BadRequestException(
            'Já existe uma conta com este CPF. Use o e-mail da conta existente ou fale com o suporte.',
          );
        }

        userId = existing.id;
        // Users é global. Conta com vínculo em OUTRO condomínio só é ligada a este apartamento:
        // login, e-mail, CPF, senha, telefone, nome e foto dela não são gravados aqui (vinculos-usuario.util).
        // Antes, quem cadastrava achava a conta pelo CPF, gravava o PRÓPRIO e-mail como login
        // e uma senha que conhecia, e entrava como a pessoa — com os vínculos dela no outro prédio.
        // Vínculo só com condomínio de autocadastro pendente não conta (adocao-conta.util): a conta do signup
        // com ele cai na regra da conta órfã abaixo.
        const contaDeOutroCondominio = await contaTemVinculoEmOutroCondominioValido(this.prisma as any, existing.id, idCondominio);
        // Ligar aqui uma conta que já é de OUTRO condomínio, achada só por e-mail/CPF, entregava a este
        // condomínio o perfil dela (e-mail, telefone, CPF, foto). Quem liga é o titular; exceção: a conta
        // é a do próprio solicitante (a sessão prova a posse).
        if (contaDeOutroCondominio && existing.id !== idUsuarioDoToken(user)) {
          throw new BadRequestException(MSG_CONTA_DE_OUTRO_CONDOMINIO);
        }
        // CPF não é segredo: conta achada só por ele (cadastro sem e-mail ou com outro e-mail) não é adotada —
        // quem tem o CPF de um futuro familiar criava a conta no signup com o próprio e-mail e herdava a unidade.
        // Exceção: a conta é a do próprio solicitante (a sessão prova a posse).
        if (!contaCasaComEmail(existing, mor.email) && existing.id !== idUsuarioDoToken(user)) {
          throw new BadRequestException(MSG_CONTA_SO_POR_CPF);
        }
        // Conta achada pelo e-mail, com senha e sem vínculo em condomínio nenhum (a do /sindico/signup): só é
        // ligada com senha nova enviada ao e-mail dela, sessões derrubadas e credenciais revogadas.
        contaOrfaAdotada =
          !contaDeOutroCondominio && (await contaOrfaAutocriada(this.prisma as any, existing, idUsuarioDoToken(user)));
        const patch: any = {};
        if (!contaDeOutroCondominio) {
          // Garante que o usuário tem login/senha para acessar o app. O login novo não pode ser login/e-mail
          // de uma linha de portaria (ligadas só por texto): a conta passaria a ser tratada como o porteiro.
          if (!existing.login && mor.email) {
            await this.assertEmailLivreNaPortaria(mor.email, 'Já existe outro usuário com este e-mail.');
            patch.login = mor.email;
          }
          if (!existing.password) {
            patch.password = senhaHash;
            passwordWasSet = true;
          }
          if (!existing.email && mor.email) patch.email = mor.email;
          if (!existing.cpf && cpf) patch.cpf = cpf;
          if (!existing.phone && mor.telefone) patch.phone = mor.telefone;
          if (!existing.name && mor.nome) patch.name = mor.nome;
        }
        // Não troca a foto de quem já tem conta em outro condomínio.
        if (photoUrl !== null && !contaDeOutroCondominio) {
          patch.photo = photoUrl;
          patch.profile_image = photoUrl;
        }
        if (contaOrfaAdotada) {
          await invalidarPosseDaConta(this.prisma as any, existing.id, senhaHash, patch);
          passwordWasSet = true;
        } else if (Object.keys(patch).length > 0) {
          await this.prisma.users.update({ where: { id: existing.id }, data: patch });
        }
      } else if (ehMenor) {
        // Menor de 18 anos: cria apenas registro básico sem acesso ao aplicativo (is_morador: 0)
        const u = await this.prisma.users.create({
          data: {
            name: mor.nome,
            phone: mor.telefone,
            cpf,
            is_morador: 0,
            login_type: 'dependente_menor',
            photo: null,
            profile_image: null,
          },
        });
        userId = u.id;
      } else if (mor.email) {
        // Mesmo motivo do patch.login acima: o login da conta nova não pode ser de uma linha de portaria.
        await this.assertEmailLivreNaPortaria(mor.email, 'Já existe outro usuário com este e-mail.');
        const u = await this.prisma.users.create({
          data: {
            name: mor.nome,
            email: mor.email,
            login: mor.email,
            password: senhaHash,
            phone: mor.telefone,
            cpf,
            is_morador: 1,
            login_type: 'morador',
            photo: photoUrl,
            profile_image: photoUrl,
          },
        });
        userId = u.id;
        passwordWasSet = true;
      } else {
        // Morador sem email — cria Users só para satisfazer FK, mas sem acesso ao app
        const u = await this.prisma.users.create({
          data: {
            name: mor.nome,
            phone: mor.telefone,
            cpf,
            is_morador: 1,
            login_type: 'morador',
            photo: photoUrl,
            profile_image: photoUrl,
          },
        });
        userId = u.id;
      }

      // Vincula em Apartamentos_Users (45 dias de vencimento padrão)
      const venc = new Date();
      venc.setDate(venc.getDate() + 45);
      try {
        await this.prisma.apartamentos_Users.create({
          data: { id_apto: apto.id, id_user: userId, tipo, vencimento: venc },
        });
      } catch {
        // Vínculo pode já existir (mesmo user em outro fluxo). Ignora.
      }

      // Cria Moradores
      const created = await this.prisma.moradores.create({
        data: {
          nome: mor.nome ?? '',
          documento: mor.documento ?? null,
          email: mor.email ?? null,
          telefone: mor.telefone ?? null,
          data_nascimento: mor.data_nascimento ? this.parseDate(mor.data_nascimento) : null,
          tipo,
          id_user: userId,
          id_condominio: idCondominio,
          bloco: apto.bloco || null,
          apartamento: apto.apto || null,
          // A foto ia só para Users.photo — e o menor não tem foto em Users —,
          // então o cadastro de menor perdia a foto. O terminal facial lê daqui.
          ...(photoUrl !== null && { foto_pessoa: photoUrl }),
          ...(mor.extra1 && { extra1: mor.extra1 }),
          ...(mor.extra2 && { extra2: mor.extra2 }),
        },
      });
      if (ehMenor && photoUrl !== null && termoResponsavel) {
        await this.registrarTermoResponsavel(this.prisma, userId);
      }

      // Dispara email de boas-vindas (assíncrono, não bloqueia resposta)
      if (contaOrfaAdotada) {
        // A senha nova é a única forma de o dono da conta entrar: vai ao e-mail dela mesmo sem sendCredentials.
        this.mail
          .sendWelcomeMorador(existing!.email || mor.email!, mor.nome ?? '', senhaInicial)
          .catch(() => {});
      } else if (mor.email && mor.sendCredentials !== false && (passwordWasSet || !existing || existing.email === mor.email)) {
        if (passwordWasSet) {
          this.mail
            .sendWelcomeMorador(mor.email, mor.nome ?? '', senhaInicial)
            .catch(() => {});
        } else {
          this.mail
            .sendWelcomeMoradorExisting(mor.email, mor.nome ?? '')
            .catch(() => {});
        }
      }

      // Mão dupla com a Superlógica. É AQUI que o cadastro do app chega — o
      // app chama /moradores/insert, que cai neste service, e não no
      // MoradoresService (usado pelo painel web). Sem este gancho, morador
      // criado pelo celular nunca subia para o ERP.
      //
      // Best-effort: o ERP fora do ar não pode derrubar o cadastro. O serviço
      // checa sozinho se o condomínio tem escrita ligada.
      if (mor.skipSuperlogica !== true) {
        this.superlogicaWrite
          .enviarMorador(created.id)
          .catch((err) =>
            this.logger.error(
              `Falha ao enviar morador ${created.id} à Superlógica: ${err?.message ?? err}`,
            ),
          );
      }

      return { id: created.id };
    } catch (e: any) {
      // Repassa exceptions Nest (BadRequest, NotFound, etc.)
      if (e?.response && e?.status) throw e;
      // Traduz erros conhecidos do Prisma para mensagens claras
      if (e?.code === 'P2002') {
        const target = (e?.meta?.target as string | undefined)?.toLowerCase() ?? '';
        if (target.includes('cpf')) throw new BadRequestException('Já existe um usuário com este CPF.');
        if (target.includes('email')) throw new BadRequestException('Já existe um usuário com este e-mail.');
        if (target.includes('login')) throw new BadRequestException('Já existe um usuário com este e-mail (login).');
        throw new BadRequestException('Já existe outro registro com esses dados únicos.');
      }
      throw new BadRequestException(e?.message ?? 'Erro ao salvar morador.');
    }
  }

  /**
   * Cadastro de familiar ("membro") feito pelo próprio morador.
   *
   * Diferente de saveMorador, que é ação de síndico/funcionário: aqui quem
   * chama é o morador, então a autorização não é "é staff?" e sim "é o
   * PROPRIETÁRIO deste apartamento?". Inquilino e membro não podem cadastrar
   * mais gente no apto — senão qualquer morador vinculado conseguiria criar
   * acessos no apartamento em que mora.
   *
   * O tipo é forçado para 'membro': o corpo vem do app e não pode escolher
   * virar proprietário.
   */
  async insertFamiliar(body: any, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível. Tente novamente em instantes.');
    }
    const mor = body?.morador ?? {};
    const idApto = Number(mor.id_apto ?? body?.id_apto);
    if (!idApto || Number.isNaN(idApto)) {
      throw new BadRequestException('Apartamento não informado.');
    }

    const callerId = Number(user?.user?.id ?? user?.sub);
    if (!callerId || Number.isNaN(callerId)) {
      throw new UnauthorizedException('Sessão inválida.');
    }

    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_apto: idApto, id_user: callerId },
      select: { tipo: true },
    });
    if (!vinculo || this.normalizeTipo(vinculo.tipo) !== 'proprietario') {
      throw new ForbiddenException(
        'Apenas o proprietário do apartamento pode cadastrar familiares.',
      );
    }

    // F3-5 (11/12): o e-mail de uma conta que já é morador de OUTRA unidade ligava essa conta como "membro" desta
    // unidade (e trocava a foto dela) sem ela saber. Familiar pelo app só cria conta nova ou liga conta sem unidade;
    // juntar contas de unidades diferentes é com o síndico.
    const emailFamiliar = typeof mor.email === 'string' ? mor.email.trim().toLowerCase() : '';
    if (emailFamiliar) {
      const conta = await this.prisma.users.findFirst({
        where: { OR: [{ email: emailFamiliar }, { login: emailFamiliar }] },
        select: { id: true },
      });
      if (conta && conta.id !== callerId) {
        const outraUnidade = await this.prisma.apartamentos_Users.findFirst({
          where: { id_user: conta.id, id_apto: { not: idApto } },
          select: { id_apto: true },
        });
        if (outraUnidade) {
          throw new ForbiddenException(
            'Este e-mail já é de um morador de outra unidade. Para vinculá-lo a esta unidade, fale com o síndico.',
          );
        }
      }
    }

    return this.saveMorador(
      { ...body, morador: { ...mor, id_apto: idApto, tipo: 'membro' } },
      false,
      user,
      { permitirSemStaff: true },
    );
  }

  async removeMorador(id: number, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    assertStaff(user, 'remover morador');
    const atual = await this.prisma.moradores.findUnique({ where: { id: Number(id) } });
    if (!atual) throw new NotFoundException('Morador não encontrado.');
    await this.tenant.assertEntidade(atual.id_condominio, user, `morador #${id}`);
    await this.exigirFlagFuncionario(atual.id_condominio, 'apartamentos', user);
    // Módulo Guarita: tags pelos veículos, lidas antes da cascata da transação.
    const tagsGuarita = this.guarita ? await this.guarita.tagsDoMorador(Number(id)).catch(() => [] as number[]) : [];
    const aptosAntes =
      this.revogador && atual.id_user && atual.id_condominio
        ? await this.revogador.unidadesNoCondominio(atual.id_user, atual.id_condominio)
        : [];
    // Mesma regra do painel web (MoradoresService.remove): apagar só a linha
    // de Moradores deixava o vínculo Apartamentos_Users — o usuário seguia
    // com acesso à unidade, e a lista do apto o mostrava com o Users.id no
    // lugar do id de Morador, abrindo (e excluindo) o cadastro de outra pessoa.
    try {
      await this.prisma.$transaction(async (tx) => {
        if (atual.id_user && atual.id_condominio) {
          const aptos = await tx.apartamentos.findMany({
            where: { id_condominio: atual.id_condominio },
            select: { id: true },
          });
          const aptoIds = aptos.map((a) => a.id);
          if (aptoIds.length > 0) {
            await tx.apartamentos_Users.deleteMany({
              where: { id_user: atual.id_user, id_apto: { in: aptoIds } },
            });
          }
        }
        await tx.moradores.delete({ where: { id: Number(id) } });
      });
    } catch (err: any) {
      this.logger.error(`[removeMorador] Falha ao excluir ${id}: ${err?.message ?? err}`);
      throw new BadRequestException(
        `Não foi possível remover o morador. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }
    // Rota do app sem id_condominio: o interceptor não grava. Os dados vêm de `atual`, lido antes da exclusão.
    const unidade = [rotuloBloco(atual.bloco), atual.apartamento?.trim() ? `Apto ${atual.apartamento.trim()}` : '']
      .filter(Boolean)
      .join(', ');
    await this.auditarNoApp([atual.id_condominio], {
      usuario_nome: this.nomeDoToken(user, 'Usuário do app'),
      acao: 'DELETE',
      modulo: 'moradores',
      entidade_id: Number(id),
      descricao: `Removeu o morador "${atual.nome}"${unidade ? ` (${unidade})` : ''}`,
      detalhes: { id_morador: Number(id), id_user: atual.id_user, app: true },
    });
    // O que ele cadastrou nas unidades que perdeu deixa de valer (nunca lança).
    if (this.revogador && aptosAntes.length > 0) {
      await this.revogador.revogarUnidadesPerdidas(atual.id_user, atual.id_condominio, aptosAntes, 'morador removido pelo síndico no app');
      await this.revogador.limparAparelhosSemVinculo(atual.id_user);
    }
    // Passe da carteira: mesmo caminho do remove do painel (MoradoresService.remove). Não
    // bloqueia a exclusão; revogarDoMorador nunca lança.
    if (atual.id_condominio && this.wallet) {
      void this.wallet.revogarDoMorador(Number(id), atual.id_condominio);
    }
    // Também sem face_id: o terminal de área com reserva matricula sem gravar face_id (F5).
    this.facial
      .unsyncMoradorExcluido(Number(id), atual.face_id, atual.id_condominio)
      .catch((err: any) => this.logger.warn(`Unsync facial morador ${id} falhou: ${err?.message ?? err}`));
    if (tagsGuarita.length && this.guarita) {
      await this.guarita.enfileirarRemocoes(tagsGuarita, user?.nome ?? 'Síndico (app)');
    }
    return true;
  }

  // ==========================================
  // APARTAMENTOS (MOBILE)
  // ==========================================

  async getAllApartamentos(idCond: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCond, user);
    // Devolve, junto de cada unidade, o campo `moradores` com os NOMES de quem
    // mora nela — na prática um diretório de "quem mora onde" do prédio
    // inteiro. É seletor de apartamento das telas de staff: no app, todo
    // chamador faz `if (morador) usa o próprio apto; else carrega a lista`.
    // A restrição existia em cinco telas do Flutter e em nenhum lugar aqui.
    assertOperador(user, 'listar os apartamentos do condomínio');
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const reais = await this.prisma.apartamentos.findMany({
      where: { id_condominio: Number(idCond) },
      include: {
        users: { include: { user: true } },
      },
    });

    reais.sort((a, b) => {
      if (a.bloco === b.bloco) {
        return (a.apto ?? '').localeCompare(b.apto ?? '', 'pt', { numeric: true });
      }
      return (a.bloco ?? '').localeCompare(b.bloco ?? '');
    });

    return reais.map(a => {
      // Contagem canônica = vínculos distintos por usuário (não há unique em Apartamentos_Users).
      const idsUnicos = new Set(a.users.map(u => u.id_user));
      const nomes = Array.from(
        new Map(a.users.map(u => [u.id_user, u.user?.name ?? ''])).values()
      ).filter(Boolean);
      return {
        id: a.id,
        bloco: a.bloco ?? '',
        apto: a.apto ?? '',
        numero: a.apto ?? '',
        fracao: a.fracao ?? '',
        qtd_vagas: a.qtd_vagas ?? 0,
        id_condominio: a.id_condominio,
        qtdMoradores: idsUnicos.size,
        moradores: nomes.join(', '),
      };
    });
  }

  async getMoradoresApto(idApto: number, tipo?: string, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const apto = await this.prisma.apartamentos.findUnique({
      where: { id: Number(idApto) },
      select: { id_condominio: true },
    });
    if (!apto) throw new NotFoundException('Apartamento não encontrado.');
    await this.tenant.assertEntidade(apto.id_condominio, user, `apartamento #${idApto}`);
    // O tenant sozinho aceitava QUALQUER id_apto do condominio: bastava
    // enumerar os ids para listar os moradores de todo apartamento do predio.
    // A tela que usa isto e a "meu apartamento" — morador ve so a unidade
    // dele; portaria e sindico seguem vendo qualquer uma.
    await this.assertAptoDoMorador(Number(idApto), user);
    // F3-4 (11/12): funcionário do app vê os moradores (com CPF/telefone/e-mail) de unidade que não é a dele só com a
    // flag `apartamentos`.
    if (ehFuncionarioDoApp(user)) {
      const idUserFunc = Number(user.user?.id ?? user.sub);
      const daUnidade = idUserFunc
        ? await this.prisma.apartamentos_Users.findFirst({ where: { id_user: idUserFunc, id_apto: Number(idApto) }, select: { id_apto: true } })
        : null;
      if (!daUnidade) {
        await this.tenant.assertOperadorCom(apto.id_condominio, 'apartamentos', user, 'ver os moradores de outra unidade');
      }
    }
    // Filtro de tipo opcional, comparado de forma robusta (normalizado x normalizado),
    // pois o banco tem valores legados/sujos ('Proprietário'/'morador'/null/'dependente').
    const tipoFiltro = tipo ? this.normalizeTipo(tipo) : undefined;

    // Sem `tipo` no WHERE: trazemos todos os vínculos do apto e filtramos em JS.
    const rels = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: Number(idApto) },
      include: {
        apartamento: true,
        user: { include: { moradores: true } },
      },
    });
    // Users é global: conta que também é de OUTRO condomínio não empresta e-mail, telefone, CPF e foto
    // dela a esta lista — valem só os dados do cadastro daqui (Moradores).
    const compartilhadas = await usuariosComVinculoEmOutroCondominio(
      this.prisma as any,
      rels.filter((r) => r.user?.photo || r.user?.email || r.user?.phone || r.user?.cpf).map((r) => r.id_user),
      apto.id_condominio,
    );

    // De-dup por id_user (não há unique em Apartamentos_Users) e aplica o filtro de tipo.
    const seen = new Set<number>();
    const result: any[] = [];
    for (const r of rels) {
      if (seen.has(r.id_user)) continue;
      const tipoNorm = this.normalizeTipo(r.tipo);
      if (tipoFiltro && tipoNorm !== tipoFiltro) continue;
      seen.add(r.id_user);

      // O app usa `id` para abrir e para EXCLUIR o cadastro (/moradores/get e
      // /moradores/remove) — tem de ser um Moradores.id deste condomínio.
      // Antes: sem cadastro aqui, caía para o de outro condomínio ou para o
      // Users.id, que coincide com o Moradores.id de outra pessoa.
      const condId = r.apartamento?.id_condominio;
      const m = condId ? r.user?.moradores?.find((mor) => mor.id_condominio === condId) : undefined;
      if (!m) {
        this.logger.warn(
          `[getMoradoresApto] vínculo sem cadastro de morador: apto ${idApto}, user ${r.id_user} — omitido`,
        );
        continue;
      }
      const u = compartilhadas.has(r.id_user) ? null : r.user;
      result.push({
        id: m.id, // Flutter usa esse id para abrir o detalhe
        id_user: r.id_user,
        nome: m?.nome ?? u?.name ?? '',
        documento: m?.documento ?? u?.cpf ?? '',
        email: m?.email ?? u?.email ?? '',
        telefone: m?.telefone ?? u?.phone ?? '',
        data_nascimento: m?.data_nascimento ?? null,
        bloco: m?.bloco ?? '',
        apartamento: m?.apartamento ?? '',
        photo: u?.photo || m?.foto_pessoa || '',
        foto_pessoa: m?.foto_pessoa || u?.photo || '',
        tipo: tipoNorm,
        extra1: m?.extra1 ?? '',
        extra2: m?.extra2 ?? '',
        extra3: m?.extra3 ?? '',
        extra4: m?.extra4 ?? '',
      });
    }
    return result;
  }

  /**
   * Cadastrar/editar apartamento pelo app.
   *
   * Delega para o ApartamentosService, como o removeApto. A cópia daqui não
   * deduplicava: "A"/"Bloco A", "0101"/"101" e bloco NULL × '' passavam pelo
   * @@unique e viravam duas linhas da mesma unidade — quórum inflado e, com
   * proprietário numa e inquilino na outra, dois votos.
   */
  async saveApto(body: any, isEdit: boolean, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    assertStaff(user, 'gerenciar apartamentos');
    const idCond = Number(body.id_condominio);
    const data = body.Apartamento ?? body.apartamento ?? {};

    if (!data.apto) throw new BadRequestException('Apto é obrigatório.');

    const campos = {
      ...(data.bloco !== undefined && { bloco: data.bloco }),
      ...(data.apto !== undefined && { apto: data.apto }),
      ...(data.fracao !== undefined && { fracao: data.fracao }),
      ...(data.qtd_vagas !== undefined && { qtd_vagas: data.qtd_vagas }),
    };
    if (isEdit) {
      const id = Number(data.id);
      if (!id) throw new BadRequestException('ID do apartamento é obrigatório para edição.');
      return this.apartamentos.update(id, campos, user);
    }
    if (!idCond) throw new BadRequestException('id_condominio é obrigatório.');
    return this.apartamentos.create({ ...campos, apto: data.apto, id_condominio: idCond }, user);
  }

  /**
   * Excluir apartamento pelo app.
   *
   * Delega para o ApartamentosService em vez de repetir a exclusão aqui. Eram
   * duas implementações da MESMA operação destrutiva, e elas já tinham
   * divergido: a do console conta o que a cascata leva junto (vínculos de
   * morador, visitantes, vagas, reservas, mudanças), registra na auditoria e
   * devolve o erro real; esta apagava calada e respondia "não encontrado"
   * para qualquer falha. Uma cópia só — quem corrigir uma, corrige as duas.
   */
  async removeApto(id: number, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    return this.apartamentos.remove(Number(id), user);
  }

  // ==========================================
  // OCORRÊNCIAS (MOBILE)
  // ==========================================

  async listOcorrenciasCategorias() {
    if (!this.prisma.isConnected) return [];
    return this.prisma.ocorrencias_Categorias.findMany({
      orderBy: { prioridade: 'asc' },
    });
  }

  async saveOcorrencia(body: any, idUser: number, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco indisponível.');
    }
    const data = body.ocorrencia ?? body;
    const idCondominio = body.id_condominio ?? data.id_condominio;
    // Só espaços passava e virava ocorrência sem relato.
    const descricao = typeof data.descricao === 'string' ? data.descricao.trim() : '';
    const tipo = data.tipo;
    const publica = data.publica === true || data.publica === 1 || data.publica === 'true';

    if (!descricao) throw new BadRequestException('Descrição é obrigatória.');
    if (!idCondominio) throw new BadRequestException('id_condominio é obrigatório.');
    await this.tenant.assertCondominio(Number(idCondominio), user);

    // As fotos (`docs`) eram ignoradas: a ocorrência nascia sem anexo.
    const anexos = await subirAnexosOcorrencia(this.storage, data.docs);

    // SLA: prazo = agora + sla_horas da categoria (se configurado).
    const tipoNum = tipo ? Number(tipo) : null;
    let prazo: Date | null = null;
    if (tipoNum != null) {
      const cat = await this.prisma.ocorrencias_Categorias.findUnique({
        where: { id: tipoNum },
        select: { sla_horas: true },
      });
      if (cat?.sla_horas != null) {
        prazo = new Date(Date.now() + cat.sla_horas * 3600 * 1000);
      }
    }

    try {
      return await this.prisma.ocorrencias.create({
        data: {
          id_condominio: Number(idCondominio),
          descricao: descricao,
          anexos,
          tipo: tipoNum,
          user: idUser,
          status: 'Pendente',
          publica: publica,
          prazo,
        },
      });
    } catch (e: any) {
      throw new BadRequestException(e?.message ?? 'Erro ao salvar ocorrência.');
    }
  }

  async listOcorrencias(idUser: number) {
    if (!this.prisma.isConnected) return [];
    
    // Condomínio das ocorrências públicas: o de uma unidade a que a conta está
    // ligada hoje (Apartamentos_Users, como o assertCondominio). A linha em
    // Moradores sobrevive à exclusão da unidade e mantinha o ex-morador lendo
    // as públicas.
    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: idUser, apartamento: { condominio: { ativo: 1 } } },
      select: { apartamento: { select: { id_condominio: true } } },
    });
    const morador = vinculo?.apartamento ? { id_condominio: vinculo.apartamento.id_condominio } : null;

    // Condomínio desativado no CRM: nem as ocorrências próprias saem pelo app.
    const where: any = {
      OR: [
        { user: idUser, condominio: { ativo: 1 } },
      ]
    };

    if (morador?.id_condominio) {
      where.OR.push({
        id_condominio: morador.id_condominio,
        publica: true,
      });
    }

    const list = await this.prisma.ocorrencias.findMany({
      where,
      include: { categoria: true, criadoPor: { select: { name: true } }, funcionarioPortaria: { select: { nome: true } } },
      orderBy: { created_at: 'desc' },
    });

    return this.mapOcorrenciasComResp(list);
  }

  /**
   * Lista todas as ocorrências visíveis para o usuário logado.
   * - Síndico/Funcionário: vê todas do condomínio.
   * - Morador: vê só as próprias ou as públicas.
   */
  async listOcorrenciasTodos(idCondominio: number, idUser: number, typeAccess: string, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    if (!this.prisma.isConnected) return [];
    const isPrivileged = await this.vePrivadasDoCondominio(idCondominio, typeAccess, user);
    const where: any = { id_condominio: Number(idCondominio) };
    if (!isPrivileged) {
      where.OR = [
        { user: Number(idUser) },
        { publica: true }
      ];
    }

    const list = await this.prisma.ocorrencias.findMany({
      where,
      include: { categoria: true, criadoPor: { select: { name: true } }, funcionarioPortaria: { select: { nome: true } } },
      orderBy: { created_at: 'desc' },
    });
    return this.mapOcorrenciasComResp(list);
  }

  /**
   * Lista somente as ocorrências NÃO solucionadas (Pendente, Ciente, etc.).
   */
  async listOcorrenciasPendentes(idCondominio: number, idUser: number, typeAccess: string, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    if (!this.prisma.isConnected) return [];
    const isPrivileged = await this.vePrivadasDoCondominio(idCondominio, typeAccess, user);
    const where: any = {
      id_condominio: Number(idCondominio),
      status: { notIn: [...STATUS_SOLUCIONADO] },
    };
    if (!isPrivileged) {
      where.OR = [
        { user: Number(idUser) },
        { publica: true }
      ];
    }

    const list = await this.prisma.ocorrencias.findMany({
      where,
      include: { categoria: true, criadoPor: { select: { name: true } }, funcionarioPortaria: { select: { nome: true } } },
      orderBy: { created_at: 'desc' },
    });
    return this.mapOcorrenciasComResp(list);
  }

  /**
   * Flag de área da tabela `Funcionarios`. Só o token de funcionário do app
   * depende dela — síndico, morador e o console seguem as próprias regras.
   */
  private async exigirFlagFuncionario(idCondominio: number | null, flag: PermissaoFuncionario, user?: JwtPayload) {
    if (!ehFuncionarioDoApp(user)) return;
    // Sem condomínio não há linha em Funcionarios que case: nega.
    await this.tenant.assertPermissaoFuncionario(Number(idCondominio), flag, user);
  }

  /**
   * Quem recebe a lista inteira do condomínio, privadas inclusive: síndico e
   * funcionário com a flag `ocorrencias`. Funcionário sem a flag recebe o
   * mesmo recorte do morador (as dele + as públicas) — é a regra que o
   * `getOcorrenciaById` já aplicava ao abrir a ocorrência.
   */
  private async vePrivadasDoCondominio(idCondominio: number, typeAccess: string, user?: JwtPayload) {
    if (typeAccess === 'Sindico') return true;
    if (typeAccess !== 'Funcionario') return false;
    try {
      await this.exigirFlagFuncionario(Number(idCondominio), 'ocorrencias', user);
      return true;
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  }

  /** Resolve os nomes dos responsáveis (Users.name) em lote e mapeia a lista. */
  private async mapOcorrenciasComResp(list: any[]) {
    const ids = [...new Set(list.map(o => o.id_responsavel).filter((v): v is number => v != null))];
    let nomes = new Map<number, string>();
    if (ids.length > 0) {
      const users = await this.prisma.users.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      });
      nomes = new Map(users.map(u => [u.id, u.name ?? '']));
    }
    return list.map(o => this.mapOcorrencia(o, o.id_responsavel ? nomes.get(o.id_responsavel) ?? null : null));
  }

  private mapOcorrencia(o: any, responsavelNome: string | null = null) {
    return {
      id: o.id,
      descricao: o.descricao ?? '',
      tipo: o.categoria?.nome ?? '',
      tipoId: o.tipo,
      sla_horas: o.categoria?.sla_horas ?? null,
      prazo: o.prazo ?? null,
      id_responsavel: o.id_responsavel ?? null,
      responsavelNome: responsavelNome,
      status: o.status ?? 'Pendente',
      resposta: o.resposta ?? '',
      resposta_at: o.resposta_at,
      // Com origem (porteiro, CRM, monitor), o rótulo de quem abriu; sem
      // ela, o nome do usuário como sempre ('' quando não há).
      criado_por: o.origem
        ? autorOcorrencia(o.criadoPor?.name, o.categoria?.nome, o.origem, o.funcionarioPortaria?.nome)
        : o.criadoPor?.name ?? '',
      created_at: o.created_at,
      updated_at: o.updated_at,
      anexos: o.anexos ?? '',
      publica: o.publica ?? false,
      user: o.user,
    };
  }

  async getOcorrenciaById(id: number, requester?: JwtPayload) {
    if (!this.prisma.isConnected) return null;
    const o = await this.prisma.ocorrencias.findUnique({
      where: { id },
      include: { categoria: true, criadoPor: { select: { name: true } }, funcionarioPortaria: { select: { nome: true } } },
    });
    if (!o) return null;
    await this.tenant.assertEntidade(o.id_condominio, requester, `ocorrência #${id}`);
    const typeAccess = requester?.typeAccess ?? requester?.user?.typeAccess;
    const callerId = requester?.user?.id ?? requester?.sub;

    // Ocorrência privada é onde o morador relata briga de vizinho, saúde,
    // dívida. Todo Funcionario era tratado como privilegiado aqui, ignorando
    // a flag `ocorrencias` — que existe justamente para o síndico definir quem
    // da equipe pode ler isso. A flag só é cobrada no conteúdo restrito:
    // ocorrência pública é mural do condomínio.
    if (!o.publica && o.user !== callerId) {
      if (typeAccess === 'Sindico') {
        // segue
      } else if (typeAccess === 'Funcionario') {
        await this.tenant.assertPermissaoFuncionario(o.id_condominio, 'ocorrencias', requester);
      } else {
        throw new ForbiddenException('Acesso negado: ocorrência não pertence a você');
      }
    }
    let respNome: string | null = null;
    if (o.id_responsavel) {
      const u = await this.prisma.users.findUnique({
        where: { id: o.id_responsavel },
        select: { name: true },
      });
      respNome = u?.name ?? null;
    }
    return this.mapOcorrencia(o, respNome);
  }

  // O financeiro do app é servido pelo FinanceiroController
  // (/financeiro/get-by-user), que filtra pela unidade do morador. Aqui
  // existia um `listFinanceiroByUser` sem rota — e que devolvia TODAS as
  // cobranças em aberto do condomínio, de todos os apartamentos, para
  // qualquer morador. Removido: era um vazamento esperando alguém plugar
  // um @Get nele.

  // ==========================================
  // ENCOMENDAS (MOBILE)
  // ==========================================

  async listEncomendasByUser(idUser: number, idCondominio?: number, typeAccess?: string, status?: string, payload?: JwtPayload) {
    try {
      if (this.prisma.isConnected) {
        const type = (typeAccess ?? '').toLowerCase();

        // Se for Síndico ou Funcionário, retorna as encomendas do condomínio
        if (type === 'sindico' || type === 'funcionario') {
          let condId = idCondominio;

          if (!condId) {
            if (type === 'funcionario') {
              const func = await this.prisma.funcionarios.findFirst({
                where: { id_user: idUser, condominio: { ativo: 1 } },
              });
              condId = await this.condominioDoVinculoSeAtivo(idUser, func?.id_condominio);
            } else {
              const sind = await this.prisma.sindicos_Condominios.findFirst({
                where: { id_user: idUser, condominio: { ativo: 1 } },
              });
              condId = sind?.id_condominio;
            }
          }

          if (condId) {
            // id_condominio vem da query: sem isto, qualquer síndico/funcionário lia as encomendas de outro condomínio.
            await this.tenant.assertCondominio(Number(condId), payload);
            const list = await this.prisma.encomendas.findMany({
              where: {
                id_condominio: Number(condId),
                ...(status ? { status } : {}),
              },
              orderBy: { created_at: 'desc' },
            });
            return list;
          }
        }

        // Caso seja Morador, busca somente as encomendas do seu próprio apartamento/bloco
        const moras = await this.prisma.moradores.findMany({
          where: { id_user: idUser, condominio: { ativo: 1 } },
        });

        let total: any[] = [];
        for (const m of moras) {
          if (
            m.id_condominio === null ||
            m.id_condominio === undefined ||
            m.apartamento === null ||
            m.apartamento === undefined
          ) {
            continue;
          }
          if (idCondominio && m.id_condominio !== idCondominio) {
            continue;
          }
          const listWhere: any = {
            id_condominio: m.id_condominio,
            destinatario_apto: m.apartamento,
            ...(status ? { status } : {}),
          };

          if (m.bloco === null || m.bloco === undefined || m.bloco.trim() === '') {
            listWhere.OR = [
              { destinatario_bloco: null },
              { destinatario_bloco: '' }
            ];
          } else {
            listWhere.destinatario_bloco = m.bloco;
          }

          const list = await this.prisma.encomendas.findMany({
            where: listWhere,
            orderBy: { created_at: 'desc' },
          });
          total = [...total, ...list];
        }
        return total;
      }
    } catch (e) {
      console.error('Erro ao listar encomendas:', e);
    }
    return [];
  }

  /**
   * Retirada feita pelo próprio morador — condomínios sem portaria, onde não há
   * porteiro para dar baixa. O morador confirma que pegou o volume e (opcional)
   * anexa uma foto como comprovante.
   *
   * Só libera se a encomenda for endereçada a um dos apto/bloco do morador; sem
   * essa checagem qualquer morador daria baixa na encomenda alheia (IDOR).
   */
  async retirarEncomendaMorador(
    idUser: number,
    idEncomenda: number,
    fotoDataUrl?: string,
  ) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }

    const encomenda = await this.prisma.encomendas.findUnique({
      where: { id: Number(idEncomenda) },
    });
    if (!encomenda) {
      throw new NotFoundException('Encomenda não encontrada.');
    }

    const norm = (v?: string | null) => (v ?? '').trim().toLowerCase();

    const moras = await this.prisma.moradores.findMany({
      where: { id_user: idUser, condominio: { ativo: 1 } },
    });
    const dono = moras.find(
      (m) =>
        m.id_condominio === encomenda.id_condominio &&
        norm(m.apartamento) === norm(encomenda.destinatario_apto) &&
        norm(m.bloco) === norm(encomenda.destinatario_bloco),
    );
    if (!dono) {
      throw new ForbiddenException('Esta encomenda não é do seu apartamento.');
    }

    if (norm(encomenda.status) === 'retirada') {
      throw new BadRequestException('Esta encomenda já foi retirada.');
    }
    // Foto chega como data URL do app; o storage devolve a URL pública.
    let fotoUrl: string | null = fotoDataUrl ?? null;
    await this.storage.exigirArquivoDoRegistro(fotoUrl, [encomenda.retirado_foto]);
    if (fotoUrl && this.storage.isDataUrl(fotoUrl)) {
      const uploaded = await this.storage.uploadDataUrl(fotoUrl, 'encomendas');
      if (uploaded) {
        fotoUrl = uploaded;
      }
    }

    // Baixa atômica: só de 'Aguardando' ou do pré-registro 'Esperando' (o
    // morador pode ter pego direto); outra baixa no meio não grava por cima.
    const transicao = await this.prisma.encomendas.updateMany({
      where: { id: encomenda.id, status: { in: ['Aguardando', 'Esperando'] } },
      data: {
        retirado_em: new Date(),
        retirado_por: dono.nome,
        retirado_foto: fotoUrl,
        status: 'Retirada',
        entregue_por_user: idUser,
      },
    });
    if (transicao.count === 0) {
      throw new BadRequestException('Esta encomenda já foi retirada.');
    }
    return this.prisma.encomendas.findUnique({ where: { id: encomenda.id } });
  }

  /**
   * Troca ou redefinição de senha: o segredo do QR do app e os passes da carteira emitidos antes caem junto
   * com os tokens (R6). O app emite um QR novo na próxima abertura. A leitura também nega credencial
   * anterior a `senha_alterada_em`; isto anula o passe no aparelho. Nunca lança.
   */
  private async revogarCredenciaisAposTrocaDeSenha(
    idUser: number,
    aparelhos: { manterToken?: string | null; nenhum?: boolean } = {},
  ): Promise<void> {
    // Seg-pessoas (11/12): o celular perdido deixa de receber push/VoIP da conta (interfone, card ao vivo).
    // Regressão 11/12 (I1): na troca feita pelo próprio app, o aparelho que trocou fica (manterToken). O app
    // em produção não manda o token: sem saber qual é o dele, nenhum aparelho é apagado (senão quem trocou a
    // senha ficava sem interfone/portaria remota até reabrir o app).
    if (!aparelhos.nenhum) await apagarAparelhosDaConta(this.prisma as any, idUser, this.logger, aparelhos.manterToken);
    if (this.wallet) return this.wallet.revogarCredenciaisDaConta(idUser);
    try {
      await revogarCredenciaisDaConta(this.prisma as any, idUser);
    } catch (e: any) {
      this.logger.warn(`Credenciais da conta ${idUser} não foram revogadas após a troca de senha: ${e?.message ?? e}`);
    }
  }

  async updatePassword(
    idUser: number,
    newPasswordPlana: string,
    typeAccess: string,
    senhaAtual?: string,
    fcmTokenDoAparelho?: string | null,
  ) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível. Tente novamente em instantes.');
    }

    // Prova de posse. Sem isto, o JWT (365 dias) é suficiente para trocar a
    // senha e tomar a conta — celular destravado por meio minuto bastava.
    // verifyPassword cobre o hash bcrypt e o MD5 legado, então quem nunca
    // fez login depois da migração continua conseguindo trocar a senha.
    const atual = await this.prisma.users.findUnique({ where: { id: idUser } });
    const confere = !!senhaAtual && (await this.verifyPassword(senhaAtual, atual?.password, idUser));
    if (!confere) {
      throw new UnauthorizedException('Senha atual incorreta.');
    }

    const hash = await bcrypt.hash(newPasswordPlana, 10);
    // senha_alterada_em derruba as outras sessões; o token devolvido abaixo é emitido depois e segue valendo.
    const user = await this.prisma.users.update({
      where: { id: idUser },
      data: { password: hash, senha_alterada_em: momentoTrocaSenha(), sessao_versao: { increment: 1 } },
      include: {
        sindicos: true,
        moradores: true,
        funcionarios: true,
        sindicosCondominios: true,
      },
    });
    const tokenDoAparelho = typeof fcmTokenDoAparelho === 'string' && fcmTokenDoAparelho.trim() ? fcmTokenDoAparelho.trim() : null;
    await this.revogarCredenciaisAposTrocaDeSenha(
      idUser,
      tokenDoAparelho ? { manterToken: tokenDoAparelho } : { nenhum: true },
    );
    // Rota do app sem id_condominio: o interceptor não grava. A senha vale em todos os vínculos da conta.
    if (this.auditoria) {
      await this.auditarNoApp(await this.condominiosDaConta(idUser), {
        usuario_nome: String(
          user.sindicos?.[0]?.name || user.moradores?.[0]?.nome || user.funcionarios?.[0]?.nome || user.name || user.login || `Conta #${idUser}`,
        ),
        usuario_email: user.email || undefined,
        acao: 'UPDATE',
        modulo: 'auth',
        entidade_id: idUser,
        descricao: 'Senha alterada pelo app',
        detalhes: { app: true },
      });
    }

    if (typeAccess.toLowerCase() === 'sindico') {
      const sindico = user.sindicos[0];
      const payload: JwtPayload = { sub: user.id, nome: sindico?.name || '', typeAccess: 'Sindico' };
      return {
        access_token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }),
        id: user.id,
        nome: sindico?.name || '',
        user: {
          id: user.id,
          login: user.login,
          photo: user.photo,
          id_condominio: user.sindicosCondominios[0]?.id_condominio ?? 1,
          sindico,
        },
      };
    } else if (typeAccess.toLowerCase() === 'morador') {
      const morador = user.moradores[0];
      const payload: JwtPayload = { sub: user.id, nome: morador?.nome || '', typeAccess: 'Morador' };
      return {
        access_token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }),
        id: user.id,
        nome: morador?.nome || '',
        user: {
          id: user.id,
          login: user.login,
          photo: user.photo,
          id_condominio: morador?.id_condominio ?? 1,
          morador,
        },
      };
    } else {
      const func = user.funcionarios[0];
      const payload: JwtPayload = { sub: user.id, nome: func?.nome || '', typeAccess: 'Funcionario' };
      return {
        access_token: this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' }),
        id: user.id,
        nome: func?.nome || '',
        user: {
          id: user.id,
          login: user.login,
          photo: user.photo,
          id_condominio: func?.id_condominio ?? 1,
          funcionario: func,
        },
      };
    }
  }

  async cadastrarRastreioMorador(
    idUser: number,
    dto: {
      descricao: string;
      recebido_de?: string | null;
      codigo_rastreio?: string;
      codigo_validacao?: string;
      id_condominio?: number;
      destinatario_apto?: string;
      destinatario_bloco?: string;
    },
    payload?: JwtPayload,
  ) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }

    const email = (payload as any)?.email ?? payload?.user?.email;
    let idCondominio = dto.id_condominio ? Number(dto.id_condominio) : payload?.id_condominio;
    let apto = dto.destinatario_apto ? String(dto.destinatario_apto).trim() : '';
    let bloco = dto.destinatario_bloco ? String(dto.destinatario_bloco).trim() : null;

    // Se faltar id_condominio ou apto, busca na tabela de moradores
    if (!idCondominio || !apto) {
      const morador =
        (await this.prisma.moradores.findFirst({
          where: {
            OR: [
              { id_user: idUser },
              ...(email ? [{ email }] : []),
            ],
            ...(idCondominio ? { id_condominio: idCondominio } : {}),
          },
        })) ||
        (await this.prisma.moradores.findFirst({
          where: { id_user: idUser },
        }));

      if (morador) {
        if (!idCondominio && morador.id_condominio) idCondominio = morador.id_condominio;
        if (!apto && morador.apartamento) apto = morador.apartamento;
        if (!bloco && morador.bloco) bloco = morador.bloco;
      }
    }

    // Se ainda não tiver condomínio, tenta pelo usuário / sindico
    if (!idCondominio) {
      const sc = await this.prisma.sindicos_Condominios.findFirst({
        where: { id_user: idUser },
      });
      if (sc) idCondominio = sc.id_condominio;
    }

    if (!idCondominio) {
      throw new BadRequestException('Condomínio não identificado.');
    }
    // id_condominio do body: exige vínculo do chamador com ele (evita cadastrar/rastrear em outro condomínio).
    await this.tenant.assertCondominio(Number(idCondominio), payload);

    // F3-6 (11/12): o morador só pré-registra encomenda para unidade com que tem vínculo atual — bloco/apto do corpo
    // eram aceitos como vinham, e o aviso podia casar com o pacote real de outra unidade. A equipe segue como antes.
    if (!isOperador(payload)) {
      const vinculos = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: idUser, apartamento: { id_condominio: Number(idCondominio) } },
        select: { apartamento: { select: { bloco: true, apto: true } } },
      });
      const norm = (v: unknown) => (v == null ? '' : String(v).trim().toLowerCase());
      const unidades = (vinculos ?? []).map((v: any) => v.apartamento).filter(Boolean);
      const escolhida = dto.destinatario_apto
        ? unidades.find((u: any) => norm(u.apto) === norm(apto) && (dto.destinatario_bloco == null || norm(u.bloco) === norm(bloco)))
        : unidades.find((u: any) => norm(u.apto) === norm(apto) && norm(u.bloco) === norm(bloco)) ?? unidades[0];
      if (!escolhida) {
        throw new ForbiddenException('Você só pode registrar encomendas para a sua unidade.');
      }
      apto = String(escolhida.apto ?? '');
      bloco = escolhida.bloco ?? null;
    }

    if (!apto) {
      apto = 'Portaria';
    }

    return this.prisma.encomendas.create({
      data: {
        descricao: dto.descricao,
        destinatario_apto: apto,
        destinatario_bloco: bloco || null,
        // Dono 01/12: sem loja informada fica vazio (antes virava "iFood" e o aviso nunca casava com o
        // pacote liberado pelo interfone).
        recebido_de: (typeof dto.recebido_de === 'string' ? dto.recebido_de.trim() : '') || null,
        codigo_rastreio: dto.codigo_rastreio?.trim() || null,
        codigo_validacao: dto.codigo_validacao?.trim() || null,
        status: 'Esperando',
        id_condominio: idCondominio,
        notificado: 0,
      },
    });
  }

  // === Veículos do morador (app) =============================================

  /**
   * Resolve o Moradores.id do usuário no condomínio.
   *
   * `idApartamento` (opcional, a unidade aberta no app) só ESCOLHE entre os
   * vínculos do próprio usuário — dono do 101 e do 202 que abre o 202 opera o
   * 202; unidade que não é dele dá 403. Sem ele (app já publicado), o vínculo
   * mais antigo, sempre o mesmo: sem `orderBy` o MySQL escolhia pelo plano de
   * execução e o morador abria uma unidade e operava a outra.
   */
  private async resolveMoradorId(
    idUser: number,
    idCondominio?: number,
    idApartamento?: number,
  ): Promise<{ id: number; id_condominio: number; apto?: any } | null> {
    const where: any = { id_user: idUser, condominio: { ativo: 1 } };
    if (idCondominio) where.id_condominio = idCondominio;
    const escolhida = idApartamento != null && Number(idApartamento) > 0 ? Number(idApartamento) : undefined;
    if (escolhida !== undefined) {
      const apto = await this.aptoDoUsuario(idUser, escolhida, idCondominio);
      // O registro de Moradores da própria unidade (quem tem duas unidades
      // tem um por unidade); se não houver, o mais antigo do condomínio.
      const noCondominio = { ...where, id_condominio: apto.id_condominio };
      const morador =
        (await this.prisma.moradores.findFirst({
          where: { ...noCondominio, bloco: apto.bloco, apartamento: apto.apto },
          orderBy: { id: 'asc' },
        })) ?? (await this.prisma.moradores.findFirst({ where: noCondominio, orderBy: { id: 'asc' } }));
      if (!morador || !morador.id_condominio) return null;
      return { id: morador.id, id_condominio: morador.id_condominio, apto };
    }
    const morador = await this.prisma.moradores.findFirst({ where, orderBy: { id: 'asc' } });
    if (!morador || !morador.id_condominio) return null;
    return { id: morador.id, id_condominio: morador.id_condominio };
  }

  /**
   * A unidade `idApto`, desde que seja do usuário: vínculo em
   * Apartamentos_Users ou, na falta dele, registro de Moradores com o mesmo
   * bloco/apto (o mesmo fallback de `resolveMoradorApto`). Senão, 403.
   */
  private async aptoDoUsuario(idUser: number, idApto: number, idCondominio?: number) {
    const noCondominio: any = { condominio: { ativo: 1 } };
    if (idCondominio) noCondominio.id_condominio = idCondominio;
    const rel = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: idUser, id_apto: idApto, apartamento: noCondominio },
      include: { apartamento: true },
    });
    if (rel?.apartamento) return rel.apartamento;
    const apto = await this.prisma.apartamentos.findFirst({ where: { id: idApto, ...noCondominio } });
    if (apto && apto.bloco != null && apto.apto != null) {
      const mor = await this.prisma.moradores.findFirst({
        where: { id_user: idUser, id_condominio: apto.id_condominio, bloco: apto.bloco, apartamento: apto.apto },
        select: { id: true },
      });
      if (mor) return apto;
    }
    throw new ForbiddenException('Você não está vinculado a esta unidade.');
  }

  /**
   * F3-1 (11/12): placa e tag abrem o portão, então cadastrar/editar veículo pelo app exige vínculo ATUAL com uma
   * unidade (Apartamentos_Users) — a linha de Moradores sozinha não basta: o morador marcado "Sem unidade" (saiu)
   * continua com ela e cadastrava placa/tag com o token do app. Com a unidade escolhida, o vínculo tem de ser com ela.
   */
  private async exigirVinculoAtualParaVeiculo(idUser: number, m: { id_condominio: number; apto?: any }) {
    // (resolveMoradorId já exige condomínio ativo.) Duas consultas simples em vez do filtro pela relação.
    const vincs = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: idUser, ...(m.apto?.id ? { id_apto: Number(m.apto.id) } : {}) },
      select: { id_apto: true },
    });
    const idsAptos = [...new Set((vincs ?? []).map((v: any) => Number(v.id_apto)))];
    const noCondominio = idsAptos.length
      ? await this.prisma.apartamentos.count({ where: { id: { in: idsAptos }, id_condominio: Number(m.id_condominio) } })
      : 0;
    if (!noCondominio) {
      throw new ForbiddenException('Você não está vinculado a uma unidade deste condomínio. Fale com o síndico.');
    }
  }

  /** Normaliza e valida (padrão antigo ou Mercosul); lança 400 se inválida. */
  private normalizarPlaca(v: any) {
    return validarPlaca((v?.placa ?? '').toString());
  }

  async listVeiculosByUser(idUser: number, idCondominio?: number, idApartamento?: number) {
    if (!this.prisma.isConnected) return [];
    const m = await this.resolveMoradorId(idUser, idCondominio, idApartamento);
    if (!m) return [];
    const list = await this.prisma.veiculos.findMany({
      where: { id_morador: m.id, ativo: 1 },
      include: { tag: true },
      orderBy: { created_at: 'desc' },
    });
    // Formato esperado pelo app (VeiculoModel.fromJson lê tag_codigo).
    return list.map((v) => ({
      id: v.id,
      placa: v.placa,
      cor: v.cor,
      marca_modelo: v.marca_modelo,
      id_tag: v.id_tag,
      id_condominio: v.id_condominio,
      tag_codigo: v.tag?.codigo ?? null,
      // Módulo Guarita: só aparece quando a tag é de um Guarita (app 1.2.49 ignora).
      ...camposGuaritaParaApp(v.tag),
    }));
  }

  async criarVeiculoMorador(idUser: number, idCondominio: number, veiculo: any, idApartamento?: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const placa = this.normalizarPlaca(veiculo);
    if (!placa) throw new BadRequestException('Placa é obrigatória.');
    const m = await this.resolveMoradorId(idUser, idCondominio, idApartamento);
    if (!m) throw new BadRequestException('Você não é morador deste condomínio.');
    await this.exigirVinculoAtualParaVeiculo(idUser, m);
    try {
      const criado = await this.prisma.veiculos.create({
        data: {
          id_morador: m.id,
          id_condominio: m.id_condominio,
          placa,
          cor: veiculo?.cor?.toString().trim() || null,
          marca_modelo: veiculo?.marca_modelo?.toString().trim() || null,
        },
      });
      // Tag opcional: o morador digita o código impresso na tag física.
      if (veiculo?.tag_codigo !== undefined) {
        await this.vincularTagAoVeiculo(m.id_condominio, criado.id, veiculo.tag_codigo);
      }
      const campos = await this.estadoGuaritaDoVeiculo(criado.id);
      return campos ? { ...criado, ...campos } : criado;
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new BadRequestException('Já existe um veículo com essa placa neste condomínio.');
      }
      throw err;
    }
  }

  /**
   * Vincula (ou desvincula) uma tag RFID ao veículo pelo código digitado pelo
   * morador. Código vazio desvincula. A tag é criada no condomínio se ainda não
   * existir (upsert), e recusamos se ela já estiver em outro veículo ativo — sem
   * isso um morador "roubaria" a tag de acesso de outro.
   */
  private async vincularTagAoVeiculo(idCondominio: number, idVeiculo: number, codigoRaw: any) {
    const digitado = (codigoRaw ?? '').toString().trim();

    // Módulo Guarita (só condomínio com Guarita ativo): a tag atual do veículo,
    // se for de um Guarita, é removida dele quando o morador a troca ou
    // desvincula; o app reenvia o código a cada edição, e o código da tag do
    // Guarita (G<tipo>-<serial>) reenviado não mexe em nada.
    const guaritas = this.guarita ? await this.guarita.guaritasDoCondominio(idCondominio) : [];
    // A tag atual é olhada mesmo com o Guarita desativado ou offline: trocar ou
    // tirar a tag pelo app enfileira a remoção dela (fica pendente na fila).
    const tagAtual = this.guarita ? await this.tagAtualDoVeiculo(idVeiculo) : null;
    if (tagAtual?.id_device != null && digitado && digitado.toUpperCase() === String(tagAtual.codigo).toUpperCase()) {
      return;
    }

    if (!digitado) {
      await this.prisma.veiculos.update({
        where: { id: idVeiculo },
        data: { id_tag: null },
      });
      if (tagAtual?.id_device != null && this.guarita) {
        await this.guarita.enfileirarRemocao(tagAtual.id, 'App do morador (desvinculou a tag)');
      }
      return;
    }

    // Grava a forma NORMALIZADA: é com ela que a leitura do leitor é comparada
    // (o leitor manda hex/decimal/Wiegand; o morador digita o que está impresso).
    const validado = validarCodigoTag(digitado, 100);
    if (validado.erro !== undefined) throw new BadRequestException(validado.erro);
    const codigo = validado.codigo;

    // Tag bloqueada pela portaria (perdida/roubada): o morador não a reativa.
    // O `update: { ativo: 1 }` abaixo desfazia o bloqueio só de salvar o
    // veículo com o código. Se ela já é a tag DESTE veículo, a edição segue
    // sem mexer nela (o app reenvia o código a cada edição).
    const existente = await this.prisma.tags.findUnique({
      where: { id_condominio_codigo: { id_condominio: idCondominio, codigo } },
      select: { id: true, ativo: true, id_device: true, guarita_estado: true },
    });
    if (existente && existente.ativo !== 1) {
      const jaVinculada = await this.prisma.veiculos.findFirst({
        where: { id: idVeiculo, id_tag: existente.id },
        select: { id: true },
      });
      if (jaVinculada) return;
      throw new BadRequestException('Esta tag está bloqueada. Procure a portaria.');
    }

    // A mesma tag física em outro formato ("12345678" x "BC614E") — em outra
    // Tag, como tag pessoal de alguém ou de visitante — não pode ser cadastrada
    // de novo: o morador passaria a ser registrado no lugar do dono. A Tag de
    // código exato é tratada pelo "em outro veículo" abaixo; se ela já é a
    // DESTE veículo, a edição segue (o app reenvia o código a cada edição).
    const jaDesteVeiculo = existente
      ? await this.prisma.veiculos.findFirst({
          where: { id: idVeiculo, id_tag: existente.id },
          select: { id: true },
        })
      : null;
    if (!jaDesteVeiculo) {
      // Módulo Guarita: tag com operação pendente lá (ou fora dele) não ganha
      // outro veículo. Tag comum (sem id_device) segue como antes.
      if (existente?.id_device != null) {
        const estado = existente.guarita_estado ?? '';
        if (ESTADOS_TAG_COM_OPERACAO_PENDENTE.includes(estado)) throw new BadRequestException(MSG_TAG_COM_OPERACAO_PENDENTE);
        if (estado === ESTADO_TAG.ausente) throw new BadRequestException(MSG_TAG_AUSENTE_DO_GUARITA);
      }
      await assertTagNaoEmUso(this.prisma, idCondominio, codigo, {
        ignorar: { idTag: existente?.id ?? null },
      });
    }

    const tag = await this.prisma.tags.upsert({
      where: { id_condominio_codigo: { id_condominio: idCondominio, codigo } },
      create: { id_condominio: idCondominio, codigo, tipo: 'rfid' },
      update: { ativo: 1 },
    });

    const emOutro = await this.prisma.veiculos.findFirst({
      where: { id_tag: tag.id, ativo: 1, id: { not: idVeiculo } },
    });
    if (emOutro) {
      throw new BadRequestException('Esta tag já está vinculada a outro veículo.');
    }

    await this.prisma.veiculos.update({
      where: { id: idVeiculo },
      data: { id_tag: tag.id },
    });

    if (this.guarita && tagAtual?.id_device != null && tagAtual.id !== tag.id) {
      await this.guarita.enfileirarRemocao(tagAtual.id, 'App do morador (trocou a tag)');
    }
    if (guaritas.length && this.guarita) {
      // A gravação vale no portão de verdade e o app deixa digitar qualquer
      // código: a portaria aprova no console antes de ir para o Guarita.
      if ((tag as any).id_device == null) {
        await this.guarita.marcarAguardandoAprovacao(tag.id, guaritas[0].id, digitado);
      }
    }
  }

  /** Tag atual do veículo (para o Módulo Guarita). */
  private async tagAtualDoVeiculo(idVeiculo: number) {
    const v = await this.prisma.veiculos.findUnique({ where: { id: idVeiculo }, select: { id_tag: true } });
    if (v?.id_tag == null) return null;
    return this.prisma.tags.findUnique({
      where: { id: v.id_tag },
      select: { id: true, codigo: true, id_device: true, guarita_estado: true, guarita_erro: true },
    });
  }

  /** `guarita_estado`/`guarita_erro` da tag do veículo para o app, ou null (campos opcionais). */
  private async estadoGuaritaDoVeiculo(idVeiculo: number): Promise<Record<string, string | boolean | null> | null> {
    if (!this.guarita) return null;
    const campos = camposGuaritaParaApp(await this.tagAtualDoVeiculo(idVeiculo));
    return Object.keys(campos).length ? campos : null;
  }

  async atualizarVeiculoMorador(idUser: number, idCondominio: number, veiculo: any, idApartamento?: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const placa = this.normalizarPlaca(veiculo);
    if (!veiculo?.id) throw new BadRequestException('Veículo inválido.');
    if (!placa) throw new BadRequestException('Placa é obrigatória.');
    const m = await this.resolveMoradorId(idUser, idCondominio, idApartamento);
    if (!m) throw new BadRequestException('Acesso negado.');
    await this.exigirVinculoAtualParaVeiculo(idUser, m);
    try {
      // updateMany escopado ao morador — não deixa editar carro de outro.
      const r = await this.prisma.veiculos.updateMany({
        where: { id: Number(veiculo.id), id_morador: m.id },
        data: {
          placa,
          cor: veiculo?.cor?.toString().trim() || null,
          marca_modelo: veiculo?.marca_modelo?.toString().trim() || null,
        },
      });
      if (r.count === 0) throw new BadRequestException('Veículo não encontrado.');
      // Só mexe na tag se o app enviou o campo (edições antigas não desvinculam).
      if (veiculo?.tag_codigo !== undefined) {
        await this.vincularTagAoVeiculo(m.id_condominio, Number(veiculo.id), veiculo.tag_codigo);
      }
      const campos = await this.estadoGuaritaDoVeiculo(Number(veiculo.id));
      return campos ? { ok: true, ...campos } : { ok: true };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new BadRequestException('Já existe um veículo com essa placa neste condomínio.');
      }
      throw err;
    }
  }

  async removerVeiculoMorador(idUser: number, idCondominio: number, id: number, idApartamento?: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const m = await this.resolveMoradorId(idUser, idCondominio, idApartamento);
    if (!m) throw new BadRequestException('Acesso negado.');
    // Módulo Guarita: a tag do veículo é lida antes do delete; a remoção entra na fila depois.
    const tagsGuarita = this.guarita
      ? await this.guarita.tagsDosVeiculos({ id: Number(id), id_morador: m.id })
      : [];
    await this.prisma.veiculos.deleteMany({ where: { id: Number(id), id_morador: m.id } });
    if (tagsGuarita.length && this.guarita) {
      await this.guarita.enfileirarRemocoes(tagsGuarita, 'App do morador (excluiu o veículo)');
    }
    return { ok: true };
  }

  // ==========================================
  // VAGAS (app do morador) — liberar vaga p/ visitante/inquilino
  // ==========================================

  /** Resolve o morador logado + o apartamento a que pertence (com qtd_vagas). */
  private async resolveMoradorApto(idUser: number, idCondominio?: number, idApartamento?: number) {
    const m = await this.resolveMoradorId(idUser, idCondominio, idApartamento);
    if (!m) return null;
    // Unidade escolhida pelo app (já conferida contra os vínculos do usuário).
    if (m.apto) return { moradorId: m.id, idCondominio: m.id_condominio, apto: m.apto };
    // Preferimos o vínculo em Apartamentos_Users (id_apto direto); se não houver,
    // caímos no match por bloco/apto do registro de Moradores.
    const rel = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: idUser, apartamento: { id_condominio: m.id_condominio, condominio: { ativo: 1 } } },
      include: { apartamento: true },
      // Sem a unidade do app: o vínculo mais antigo, sempre o mesmo.
      orderBy: { id: 'asc' },
    });
    let apto = rel?.apartamento ?? null;
    if (!apto) {
      const mor = await this.prisma.moradores.findFirst({ where: { id: m.id } });
      if (mor?.bloco != null && mor?.apartamento != null) {
        apto = await this.prisma.apartamentos.findFirst({
          where: { id_condominio: m.id_condominio, bloco: mor.bloco, apto: mor.apartamento },
        });
      }
    }
    if (!apto) return null;
    return { moradorId: m.id, idCondominio: m.id_condominio, apto };
  }

  /**
   * Moradores do apto pelo par (bloco, apto) — mesmo critério de
   * `VagasService.moradoresDoApto` (vagas/vagas.service.ts). Antes desta
   * correção, `liberarVaga`/`listVagasByUser` contavam só os veículos do
   * morador LOGADO — apto com 2 vagas e dois moradores com 1 carro cada: a
   * portaria recusava a 3ª vaga, mas o app (logado como qualquer um dos
   * dois) aceitava, porque só via o próprio carro. Divergência real entre os
   * dois consoles, sempre na direção de liberar vaga a mais.
   */
  private async moradoresDoApto(apto: { id_condominio: number; bloco: string | null; apto: string | null }) {
    return this.prisma.moradores.findMany({
      where: { id_condominio: apto.id_condominio, bloco: apto.bloco, apartamento: apto.apto },
      select: { id: true },
    });
  }

  private mapVaga(v: any) {
    return {
      id: v.id,
      tipo_ocupacao: v.tipo_ocupacao,
      id_veiculo: v.id_veiculo,
      id_visitante: v.id_visitante,
      id_visita: v.id_visita ?? null,
      id_morador_beneficiario: v.id_morador_beneficiario,
      placa: v.placa ?? v.veiculo?.placa ?? null,
      inicio: v.inicio,
      fim: v.fim,
      vencida: vagaVencida(v),
      ocupante_nome:
        v.tipo_ocupacao === 'visitante'
          ? (v.visita?.pessoa?.nome ?? v.visitante?.nome ?? null)
          : v.tipo_ocupacao === 'inquilino'
            ? v.beneficiario?.nome ?? null
            : v.titular?.nome ?? null,
    };
  }

  async listVagasByUser(idUser: number, idCondominio?: number, idApartamento?: number) {
    if (!this.prisma.isConnected) return { qtd_vagas: 0, ocupadas: 0, vagas: [] };
    const ctx = await this.resolveMoradorApto(idUser, idCondominio, idApartamento);
    if (!ctx) return { qtd_vagas: 0, ocupadas: 0, vagas: [] };
    const moradores = await this.moradoresDoApto(ctx.apto);
    const moradorIds = moradores.map((m) => m.id);
    const [vagas, veiculos] = await Promise.all([
      this.prisma.vagas.findMany({
        where: { id_apartamento: ctx.apto.id, ativo: 1 },
        include: {
          veiculo: true,
          visitante: true,
          visita: { include: { pessoa: true } },
          beneficiario: true,
          titular: true,
        },
        orderBy: { created_at: 'desc' },
      }),
      // Veículos próprios de QUALQUER morador do apto (não só o logado)
      // ocupam automaticamente uma vaga "proprio" (sintetizada em leitura,
      // sem materializar linha em Vagas) — mesmo critério de VagasService.
      moradorIds.length
        ? this.prisma.veiculos.findMany({
            where: { id_morador: { in: moradorIds }, ativo: 1 },
            orderBy: { created_at: 'desc' },
          })
        : Promise.resolve([]),
    ]);
    const proprios = veiculos.map((v) => ({
      id: null,
      tipo_ocupacao: 'proprio',
      id_veiculo: v.id,
      id_visitante: null,
      id_visita: null,
      id_morador_beneficiario: null,
      placa: v.placa ?? null,
      inicio: null,
      fim: null,
      vencida: false,
      ocupante_nome: v.marca_modelo ?? null,
    }));
    const todas = [...proprios, ...vagas.map((v) => this.mapVaga(v))];
    return {
      qtd_vagas: ctx.apto.qtd_vagas ?? 0,
      // Vaga de visitante vencida segue na lista (para revogar), mas não ocupa.
      ocupadas: todas.filter((v) => !v.vencida).length,
      vagas: todas,
    };
  }

  /**
   * Beneficiários possíveis: visitantes do apto + moradores tipo Inquilino.
   * Suporta o modelo Pessoas + Visitas e legado.
   */
  async listBeneficiariosVaga(idUser: number, idCondominio?: number, idApartamento?: number) {
    if (!this.prisma.isConnected) return { visitantes: [], inquilinos: [] };
    const ctx = await this.resolveMoradorApto(idUser, idCondominio, idApartamento);
    if (!ctx) return { visitantes: [], inquilinos: [] };

    if (pessoasMigrationEnabled(this.prisma)) {
      const visitasRaw = await this.prisma.visitas.findMany({
        where: { id_apartamento: ctx.apto.id, is_visitante: 1 },
        select: {
          pessoa: { select: { id: true, nome: true, doc_identificacao: true, foto_pessoa: true } },
        },
        orderBy: { created_at: 'desc' },
      });

      const pessoasUnicas = new Map<number, { id: number; nome: string; doc_identificacao: string | null; foto_pessoa: string | null }>();
      for (const v of visitasRaw) {
        const p = v.pessoa;
        if (p && !pessoasUnicas.has(p.id)) pessoasUnicas.set(p.id, p);
      }
      const visitantesUnicos = Array.from(pessoasUnicas.values()).sort((a, b) =>
        (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'),
      );

      const inquilinos = await this.getMoradoresApto(ctx.apto.id, 'Inquilino');
      return {
        visitantes: visitantesUnicos.map((v) => ({
          id: v.id,
          nome: v.nome,
          doc_identificacao: v.doc_identificacao,
          tem_foto: !!(v.foto_pessoa && v.foto_pessoa.trim() !== ''),
        })),
        inquilinos: (inquilinos ?? []).map((i: any) => ({ id: i.id, nome: i.nome })),
      };
    }

    const visitantesRaw = await this.prisma.visitantes.findMany({
      where: { id_apartamento: ctx.apto.id, is_visitante: 1 },
      select: { id: true, nome: true, doc_identificacao: true, foto_pessoa: true, created_at: true },
      orderBy: { created_at: 'desc' },
    });

    // Dedup: mesma regra de moradores/visitantes (documento, fallback por nome).
    const mapUnicos = new Map<string, typeof visitantesRaw[0]>();
    for (const v of visitantesRaw) {
      const doc = (v.doc_identificacao ?? '').trim();
      const nome = (v.nome ?? '').trim().toLowerCase();
      const key = doc ? `doc:${doc}` : `nome:${nome}`;
      if (!mapUnicos.has(key)) {
        mapUnicos.set(key, v);
      } else {
        const existente = mapUnicos.get(key)!;
        const existenteTemFoto = !!(existente.foto_pessoa && existente.foto_pessoa.trim() !== '');
        const novoTemFoto = !!(v.foto_pessoa && v.foto_pessoa.trim() !== '');
        if (!existenteTemFoto && novoTemFoto) {
          mapUnicos.set(key, v);
        }
      }
    }

    const visitantesUnicos = Array.from(mapUnicos.values()).sort((a, b) =>
      (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'),
    );

    const inquilinos = await this.getMoradoresApto(ctx.apto.id, 'Inquilino');
    return {
      // tem_foto indica se o visitante pode ser liberado no facial/portão: sem
      // foto, o app avisa que o reconhecimento não abre (só PIN/código).
      visitantes: visitantesUnicos.map((v) => ({
        id: v.id,
        nome: v.nome,
        doc_identificacao: v.doc_identificacao,
        tem_foto: !!(v.foto_pessoa && v.foto_pessoa.trim() !== ''),
      })),
      inquilinos: (inquilinos ?? []).map((i: any) => ({ id: i.id, nome: i.nome })),
    };
  }

  async liberarVaga(idUser: number, idCondominio: number, body: any, idApartamento?: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const ctx = await this.resolveMoradorApto(idUser, idCondominio, idApartamento);
    if (!ctx) throw new BadRequestException('Você não é morador deste condomínio.');

    const tipo = (body?.tipo ?? '').toString();
    if (tipo !== 'visitante' && tipo !== 'inquilino') {
      throw new BadRequestException('Tipo de liberação inválido.');
    }

    // Checa vaga livre: (ativas liberadas + veículos próprios) < qtd_vagas.
    // Veículos de TODOS os moradores do apto contam, não só o logado — mesma
    // regra de VagasService.liberar (portaria-web).
    const moradoresDoAptoLiberar = await this.moradoresDoApto(ctx.apto);
    const moradorIdsLiberar = moradoresDoAptoLiberar.map((m) => m.id);
    const [ativas, veiculosProprios] = await Promise.all([
      this.prisma.vagas.count({ where: { id_apartamento: ctx.apto.id, ativo: 1, ...whereVagaVigente() } }),
      moradorIdsLiberar.length
        ? this.prisma.veiculos.count({ where: { id_morador: { in: moradorIdsLiberar }, ativo: 1 } })
        : Promise.resolve(0),
    ]);
    if (ativas + veiculosProprios >= (ctx.apto.qtd_vagas ?? 0)) {
      throw new BadRequestException('Não há vagas livres neste apartamento.');
    }

    // O carro vinha do corpo sem conferência: a vaga do apto ficava presa ao
    // veículo de outra unidade. Tem de ser de um morador deste apartamento —
    // conferido antes de liberar o visitante, que já grava.
    const idVeiculo = Number(body?.id_veiculo) || null;
    if (idVeiculo) {
      const veiculo = moradorIdsLiberar.length
        ? await this.prisma.veiculos.findFirst({
            where: { id: idVeiculo, id_condominio: ctx.idCondominio, id_morador: { in: moradorIdsLiberar } },
            select: { id: true },
          })
        : null;
      if (!veiculo) throw new BadRequestException('Veículo não encontrado neste apartamento.');
    }

    // O app manda data local sem fuso ("2026-09-23T10:00:00.000"); o servidor
    // roda em UTC e `new Date()` lia isso como UTC — janela 3h adiantada.
    const inicio = body?.inicio ? parseLocalTimeToUTC(body.inicio) : null;
    const fim = body?.fim ? parseLocalTimeToUTC(body.fim) : null;
    // Segurança 11/12 (E1): o mesmo prazo do console — sem fim a vaga era eterna.
    if (tipo === 'visitante') assertPrazoVagaVisitante(inicio, fim);
    const placa = body?.placa ? body.placa.toString().toUpperCase().trim() : null;

    let idVisitante: number | null = null;
    let idVisita: number | null = null;
    let idBeneficiario: number | null = null;

    if (tipo === 'visitante') {
      const idAlvo = Number(body?.id_visita ?? body?.id_pessoa ?? body?.id_visitante) || null;
      if (!idAlvo) throw new BadRequestException('Selecione um visitante cadastrado.');

      let visitaEncontrada: any = null;
      let visitanteLegado: any = null;

      if (pessoasMigrationEnabled(this.prisma)) {
        visitaEncontrada = await this.prisma.visitas.findFirst({
          where: {
            id_apartamento: ctx.apto.id,
            OR: [{ id: idAlvo }, { id_pessoa: idAlvo }],
          },
          orderBy: { created_at: 'desc' },
        });
        if (!visitaEncontrada) {
          visitanteLegado = await this.prisma.visitantes.findFirst({
            where: { id: idAlvo, id_apartamento: ctx.apto.id },
          });
        }
      } else {
        visitanteLegado = await this.prisma.visitantes.findFirst({
          where: { id: idAlvo, id_apartamento: ctx.apto.id },
        });
        if (!visitanteLegado) {
          visitaEncontrada = await this.prisma.visitas.findFirst({
            where: {
              id_apartamento: ctx.apto.id,
              OR: [{ id: idAlvo }, { id_pessoa: idAlvo }],
            },
            orderBy: { created_at: 'desc' },
          });
        }
      }

      if (!visitaEncontrada && !visitanteLegado) {
        throw new BadRequestException('Visitante não encontrado neste apartamento.');
      }

      if (visitaEncontrada) {
        // Regressões 11/12 (ponto 15): o bloqueio da Pessoa também barra (o portão negaria).
        const pessoaDaVisita = visitaEncontrada.id_pessoa
          ? await this.prisma.pessoas.findUnique({
              where: { id: Number(visitaEncontrada.id_pessoa) },
              select: { bloqueado: true },
            })
          : null;
        if (visitaEncontrada.bloqueado === 1 || pessoaDaVisita?.bloqueado === 1) {
          throw new BadRequestException(
            'Este visitante está bloqueado pela portaria. Fale com a portaria antes de liberar a vaga.',
          );
        }
        // Visita encerrada vira uma nova e pessoa dentro é recusada: zerar
        // entrada/saída aqui apagava a passagem do histórico da portaria.
        idVisita = await visitaParaNovaPassagem(this.prisma, visitaEncontrada, { auditoria: this.auditoria });
        const pin =
          (idVisita === visitaEncontrada.id && visitaEncontrada.codigo_acesso) ||
          (await gerarPinUnicoVisita(this.prisma, { idCondominio: visitaEncontrada.id_condominio }));
        await this.prisma.visitas.update({
          where: { id: idVisita },
          data: {
            liberado: 1,
            codigo_acesso: pin,
            ...(inicio ? { data_hora_inicio: inicio } : {}),
            ...(fim ? { data_hora_termino: fim } : {}),
          },
        });
      } else if (visitanteLegado) {
        // Junções 11/12: o visitante legado bloqueado também é recusado (antes só o caminho Pessoas/Visitas barrava).
        if (Number(visitanteLegado.bloqueado ?? 0) === 1) {
          throw new BadRequestException(
            'Este visitante está bloqueado pela portaria. Fale com a portaria antes de liberar a vaga.',
          );
        }
        idVisitante = visitanteLegado.id;
        // Segurança 11/12 (E7/A4): CSPRNG e sem colisão com outra visita aberta (era Math.random sem conferir).
        const pin =
          visitanteLegado.codigo_acesso ||
          (await gerarPinUnicoVisita(this.prisma, { idCondominio: visitanteLegado.id_condominio }));
        await this.prisma.visitantes.update({
          where: { id: visitanteLegado.id },
          data: {
            liberado: 1,
            data_entrada: null,
            data_saida: null,
            codigo_acesso: pin,
            ...(inicio ? { data_hora_inicio: inicio } : {}),
            ...(fim ? { data_hora_termino: fim } : {}),
          },
        });
      }
    } else {
      idBeneficiario = Number(body?.id_morador_beneficiario) || null;
      if (!idBeneficiario) throw new BadRequestException('Selecione um inquilino.');
      // Morador DESTE apartamento (mesmo critério bloco/apto de moradoresDoApto):
      // só o condomínio era conferido, e a vaga ia para morador de outra unidade.
      const inq = await this.prisma.moradores.findFirst({
        where: {
          id: idBeneficiario,
          id_condominio: ctx.idCondominio,
          bloco: ctx.apto.bloco,
          apartamento: ctx.apto.apto,
        },
      });
      if (!inq) throw new BadRequestException('Inquilino não encontrado neste apartamento.');
    }

    const vaga = await this.prisma.vagas.create({
      data: {
        id_condominio: ctx.idCondominio,
        id_apartamento: ctx.apto.id,
        id_morador_titular: ctx.moradorId,
        tipo_ocupacao: tipo,
        id_visitante: idVisitante,
        id_visita: idVisita,
        id_morador_beneficiario: idBeneficiario,
        id_veiculo: idVeiculo,
        placa,
        inicio,
        fim,
      },
      include: {
        veiculo: true,
        visitante: true,
        visita: { include: { pessoa: true } },
        beneficiario: true,
        titular: true,
      },
    });

    // Liberação automática do facial/portão:
    // syncVisitante já despacha para syncPessoa quando sob a migração
    const idParaSync = idVisita ?? idVisitante;
    if (idParaSync) {
      this.facial
        .syncVisitante(idParaSync)
        .catch((err) =>
          console.error('[vagas] falha ao sincronizar facial do visitante', idParaSync, err?.message),
        );
    }

    return this.mapVaga(vaga);
  }

  async revogarVaga(idUser: number, idCondominio: number, id: number, idApartamento?: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const ctx = await this.resolveMoradorApto(idUser, idCondominio, idApartamento);
    if (!ctx) throw new BadRequestException('Acesso negado.');
    // Busca a vaga antes de revogar para conhecer o tipo/visitante afetado.
    const vaga = await this.prisma.vagas.findFirst({
      where: { id: Number(id), id_apartamento: ctx.apto.id, ativo: 1 },
    });
    if (!vaga) throw new BadRequestException('Vaga não encontrada.');

    // Revoga a vaga E o crachá/PIN por trás dela na mesma transação: sem isto
    // o rosto/PIN da Visita continuava liberando a portaria mesmo com a vaga
    // marcada como revogada — o botão "revogar" mentia para o morador.
    // Exceção: o mesmo visitante tem OUTRA vaga vigente (cedida de novo, na
    // mesma visita). Revogar esta — vencida, por exemplo — não pode tirar o
    // acesso daquela: só a vaga vira ativo=0. Mesma regra de VagasService.revogar.
    // Vaga já vencida também não mexe: o liberado/PIN atual da visita pode ser
    // de uma autorização nova (Solicitar depois do prazo reaproveita a visita).
    const whereOutra = vaga.tipo_ocupacao === 'visitante' ? whereOutraVagaVigenteDoVisitante(vaga) : null;
    const mexeNoVisitante =
      vaga.tipo_ocupacao === 'visitante' &&
      !vagaVencida(vaga) &&
      (!whereOutra || (await this.prisma.vagas.count({ where: whereOutra })) === 0);

    const updates: any[] = [this.prisma.vagas.update({ where: { id: vaga.id }, data: { ativo: 0 } })];
    if (mexeNoVisitante && vaga.id_visita) {
      // PIN/QR no facial: quem só tem o usuário do PIN no aparelho também fica pendente.
      const comCredencial = await pessoasDasVisitasComCredencial(this.prisma, [vaga.id_visita]);
      updates.push(
        this.prisma.visitas.update({
          where: { id: vaga.id_visita },
          data: { liberado: 0, codigo_acesso: null },
        }),
        // N1 (11/12): rosto a reconciliar marcado na mesma transação (o retry de pendentes refaz).
        this.prisma.pessoas.updateMany({
          where: { ...comRostoOuCredencial(comCredencial), visitas: { some: { id: vaga.id_visita } } },
          data: { face_sync_status: 'pending' },
        }),
      );
    } else if (mexeNoVisitante && vaga.id_visitante) {
      updates.push(
        this.prisma.visitantes.update({
          where: { id: vaga.id_visitante },
          data: { liberado: 0, codigo_acesso: null, face_sync_status: 'pending' },
        }),
      );
    }
    await this.prisma.$transaction(updates);

    // Reconcilia o estado no device: re-sincroniza o visitante para refletir a
    // vaga revogada. Suporta tanto id_visita quanto id_visitante.
    const idParaSync = vaga.id_visita ?? vaga.id_visitante;
    if (mexeNoVisitante && idParaSync) {
      this.facial
        .syncVisitante(idParaSync)
        .catch((err) =>
          console.error('[vagas] falha ao reconciliar facial do visitante', idParaSync, err?.message),
        );
    }

    return { ok: true };
  }

  async listSindicosByCondominio(idCond: number, user?: JwtPayload) {
    // Sem esta checagem, qualquer usuário autenticado (morador ou funcionário de
    // OUTRO condomínio) itera id_condominio e extrai nome + e-mail de todos os
    // síndicos da base. O TenantGuard global não cobre: ele só valida o route
    // param :idCondominio, e aqui o id vem por query string.
    await this.tenant.assertCondominio(Number(idCond), user);
    if (!this.prisma.isConnected) return [];
    const links = await this.prisma.sindicos_Condominios.findMany({
      where: { id_condominio: Number(idCond) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            sindicos: {
              select: {
                name: true,
                email: true,
              },
            },
          },
        },
      },
    });
    return links.map((l) => ({
      id_user: l.id_user,
      nome: l.user?.sindicos?.[0]?.name ?? l.user?.email ?? '',
      email: l.user?.sindicos?.[0]?.email ?? l.user?.email ?? '',
    }));
  }
}
