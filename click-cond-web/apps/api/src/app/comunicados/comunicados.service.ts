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
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { TenantAccessService } from '../auth/tenant-access.service';
import { assertStaff, isOperador } from '../auth/tenant.util';
import { avisarMoradoresDoCondominio, destinatariosDoAviso, enviarAvisoMoradores } from './avisar-moradores.util';
import { avisarPorEmailQuemNaoTemApp } from './avisar-por-email.util';
import { MailService } from '../common/mail/mail.service';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { MSG_ARQUIVO_INVALIDO, StorageService } from '../common/storage/storage.service';
import {
  type Alvo,
  type Destino,
  type Unidade,
  normalizarBloco,
  resumoDestinos,
  unidadesDestinatarias,
} from './destinatarios.util';
import { alvoDe, contaVeComunicado, unidadesDaContaNoRecorte } from './visibilidade';
import { textoUnidade } from '../common/rotulo-bloco.util';
import { formatarDataHoraBrasilia } from '../common/hora-brasilia.util';
// Util puro (só bytes → tipo), sem dependência do módulo do chat.
import { detectarMime } from '../chat-ia/anexo-ia';

/** Texto sem espaços nas pontas; vazio/só espaços → 400 com a mensagem dada. */
function textoObrigatorio(valor: unknown, mensagem: string): string {
  const texto = String(valor ?? '').trim();
  if (!texto) throw new BadRequestException(mensagem);
  return texto;
}

export interface CreateComunicadoDto {
  titulo: string;
  descricao?: string;
  id_condominio: number;
  /** Ausente = 'todos' (app 1.2.61 e console antigo só mandam título/descrição). */
  alvo?: Alvo;
  blocos?: string[];
  unidades?: number[];
  exige_ciencia?: boolean | 0 | 1;
  /** Cada item: data URL nova (PDF/imagem) ou URL de anexo já gravado no comunicado. */
  anexos?: string[];
}

const ALVOS: readonly Alvo[] = ['todos', 'blocos', 'unidades'];
/** Pasta do bucket dos anexos de comunicado (upload, conferência e exclusão). */
const PASTA_ANEXOS = 'comunicados';
const PREFIXOS_ANEXOS: readonly string[] = [`${PASTA_ANEXOS}/`];
const MAX_ANEXOS = 5;
const MAX_BYTES_ANEXO = 10 * 1024 * 1024;
/**
 * Tipos do spec (PDF, JPEG, PNG, WEBP), com o tipo canônico que o conteúdo
 * precisa ter (detectarMime). image/jpg é apelido de jpeg. GIF/HEIC ficam de
 * fora: HEIC não abre no console nem em boa parte dos Android, e nenhum dos
 * dois é conferido pelo conteúdo.
 */
const TIPOS_ANEXO: Record<string, string> = {
  'application/pdf': 'application/pdf',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
};
/** Intervalo mínimo entre dois lembretes do mesmo comunicado. */
const INTERVALO_LEMBRETE_MS = 24 * 60 * 60 * 1000;

/** Ordem de exibição das unidades: bloco (sem bloco primeiro) e apto, com números em ordem numérica. */
function compararUnidades(a: Unidade, b: Unidade): number {
  const opts = { numeric: true, sensitivity: 'base' } as const;
  return (
    normalizarBloco(a.bloco).localeCompare(normalizarBloco(b.bloco), 'pt-BR', opts) ||
    (a.apto ?? '').trim().localeCompare((b.apto ?? '').trim(), 'pt-BR', opts) ||
    a.id_apto - b.id_apto
  );
}

/** Teto de unidades distintas num recorte (cabe com folga no maior condomínio). */
const MAX_UNIDADES = 2000;

/** Recorte já conferido: o que vai para Comunicados_Destinos e quem recebe o push. */
interface Recorte {
  alvo: Alvo;
  destinos: { bloco: string | null; id_apto: number | null }[];
  /** undefined em 'todos' (push de hoje, sem filtro). */
  idsApto?: number[];
}

/**
 * Staff vê todo comunicado do condomínio e a contagem de leitura: síndico,
 * funcionário e porteiro do console (isOperador). Sessão de morador é sempre
 * morador, mesmo com flag de funcionário no objeto do token.
 */
function ehStaff(user?: JwtPayload): boolean {
  const tipo = (user?.typeAccess ?? user?.user?.typeAccess ?? '').toString().toLowerCase();
  if (tipo === 'morador') return false;
  return isOperador(user);
}

/** Quem é o morador logado neste condomínio: unidades (Apartamentos_Users, por id) e a ficha. */
interface ContaMorador {
  idUser: number | null;
  unidades: Unidade[];
  ficha: { nome: string | null; bloco: string | null; apartamento: string | null } | null;
}

/** id de comunicado: inteiro positivo; o resto é 400 (e não NaN no where do Prisma). */
export function exigirIdValido(id: unknown): asserts id is number {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new BadRequestException('id inválido');
}

/** true/1/'1'/'true' → 1; o resto → 0. */
function flagCiencia(v: unknown): 0 | 1 {
  return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
}

/** Bytes decodificados de uma data URL base64 (sem decodificar). */
function bytesDaDataUrl(base64: string): number {
  const limpo = base64.replace(/\s+/g, '');
  const padding = limpo.endsWith('==') ? 2 : limpo.endsWith('=') ? 1 : 0;
  return Math.floor((limpo.length * 3) / 4) - padding;
}

@Injectable()
export class ComunicadosService {
  private readonly logger = new Logger(ComunicadosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly tenant: TenantAccessService,
    private readonly notifications: NotificationsService,
    // Opcional só para os specs antigos (construtor com 4 argumentos); no Nest
    // vem do StorageModule global.
    @Optional() private readonly storage?: StorageService,
    // Opcional pelo mesmo motivo; no Nest vem do MailModule global. Sem ele
    // (ou sem provedor configurado) o aviso por e-mail não sai.
    @Optional() private readonly mail?: MailService,
  ) {}

  /**
   * Confere o recorte pedido contra as unidades do condomínio. `alvo` fora de
   * todos|blocos|unidades é recusado aqui: o util de destinatário trata
   * desconhecido como 'todos' (fail-open) e um erro de digitação viraria
   * comunicado para o condomínio inteiro.
   */
  private async resolverRecorte(idCondominio: number, dto: Partial<CreateComunicadoDto>): Promise<Recorte> {
    const alvo = (dto.alvo ?? 'todos') as Alvo;
    if (typeof alvo !== 'string' || !ALVOS.includes(alvo)) throw new BadRequestException('Destinatário inválido.');
    if (alvo === 'todos') return { alvo, destinos: [] };

    if (alvo === 'blocos') {
      // Texto como o síndico mandou (aparado); repetido pela forma normalizada sai.
      const pedidos = new Map<string, string>();
      for (const b of Array.isArray(dto.blocos) ? dto.blocos : []) {
        const texto = typeof b === 'string' ? b.trim() : '';
        const chave = normalizarBloco(texto);
        if (chave && !pedidos.has(chave)) pedidos.set(chave, texto);
      }
      if (pedidos.size === 0) throw new BadRequestException('Escolha pelo menos um bloco.');
      const unidades = await this.prisma.apartamentos.findMany({
        where: { id_condominio: idCondominio },
        select: { id: true, bloco: true },
      });
      const existentes = new Set(unidades.map((u) => normalizarBloco(u.bloco)).filter(Boolean));
      for (const [chave, texto] of pedidos) {
        // Coluna bloco é VARCHAR(50), como Apartamentos.bloco.
        if (!existentes.has(chave) || texto.length > 50) {
          throw new BadRequestException('Bloco não encontrado neste condomínio.');
        }
      }
      return {
        alvo,
        destinos: [...pedidos.values()].map((bloco) => ({ bloco, id_apto: null })),
        idsApto: unidades.filter((u) => pedidos.has(normalizarBloco(u.bloco))).map((u) => u.id),
      };
    }

    // 'unidades'
    const brutos = Array.isArray(dto.unidades) ? dto.unidades : [];
    if (brutos.length === 0) throw new BadRequestException('Escolha pelo menos uma unidade.');
    // Set (ordem de chegada) e teto: lista enorme não trava o laço nem vai inteira ao IN.
    const vistos = new Set<number>();
    for (const v of brutos) {
      const id = typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) throw new BadRequestException('Unidade não pertence a este condomínio.');
      vistos.add(id);
      if (vistos.size > MAX_UNIDADES) throw new BadRequestException(`Escolha no máximo ${MAX_UNIDADES} unidades.`);
    }
    const ids = [...vistos];
    const doCondominio = await this.prisma.apartamentos.findMany({
      where: { id: { in: ids }, id_condominio: idCondominio },
      select: { id: true },
    });
    if (doCondominio.length !== ids.length) throw new BadRequestException('Unidade não pertence a este condomínio.');
    return { alvo, destinos: ids.map((id_apto) => ({ bloco: null, id_apto })), idsApto: ids };
  }

  /** Anexos gravados no comunicado que são do bucket, na pasta comunicados/. */
  private anexosDaColuna(anexos: string | null | undefined): string[] {
    return (anexos ?? '')
      .split(';')
      .map((parte) => parte.trim())
      .filter((parte) => (this.storage?.chaveDoArquivo(parte) ?? '').startsWith(PREFIXOS_ANEXOS[0]));
  }

  /**
   * Confere a lista de anexos ANTES de subir qualquer coisa: no máximo 5; data
   * URL só PDF/imagem até 10 MB; o resto tem de ser anexo já gravado neste
   * comunicado (StorageService.exigirArquivoDoRegistro — a API assina toda URL
   * do bucket que devolve, então aceitar outra seria dar link novo para
   * arquivo alheio). URL fora do bucket também é recusada.
   */
  private async conferirAnexos(anexos: unknown, gravados: string[]): Promise<string[]> {
    if (!Array.isArray(anexos)) throw new BadRequestException(MSG_ARQUIVO_INVALIDO);
    const itens = anexos.map((a) => (typeof a === 'string' ? a.trim() : a)).filter((a) => a !== '' && a != null);
    if (itens.length > MAX_ANEXOS) throw new BadRequestException(`Anexe no máximo ${MAX_ANEXOS} arquivos.`);
    const storage = this.storage;
    if (itens.length > 0 && !storage) throw new ServiceUnavailableException('Não foi possível enviar o anexo. Tente de novo.');
    const out: string[] = [];
    for (const item of itens) {
      if (typeof item !== 'string') throw new BadRequestException(MSG_ARQUIVO_INVALIDO);
      if (item.startsWith('data:')) {
        const i = item.indexOf(';base64,');
        const tipo = i > 0 ? item.slice(5, i).split(';')[0].trim().toLowerCase() : '';
        const esperado = Object.prototype.hasOwnProperty.call(TIPOS_ANEXO, tipo) ? TIPOS_ANEXO[tipo] : null;
        if (!esperado) throw new BadRequestException('Anexo deve ser PDF ou imagem.');
        const base64 = item.slice(i + 8);
        // Só base64 depois da vírgula: nada de "data:...;<URL do bucket>" colado.
        if (!/^[A-Za-z0-9+/=\s]*$/.test(base64)) throw new BadRequestException(MSG_ARQUIVO_INVALIDO);
        if (bytesDaDataUrl(base64) > MAX_BYTES_ANEXO) throw new BadRequestException('Anexo acima de 10 MB.');
        // O conteúdo manda, não o rótulo: HTML/SVG com "image/png" (ou vazio)
        // viraria objeto lixo servido pelo link assinado. Os primeiros bytes bastam.
        const cabecalho = Buffer.from(base64.replace(/\s+/g, '').slice(0, 32), 'base64');
        if (detectarMime(cabecalho) !== esperado) throw new BadRequestException('Anexo deve ser PDF ou imagem.');
        out.push(item);
        continue;
      }
      // A coluna é gravada com join(';'): cada parte é conferida.
      for (const parte of item.split(';').map((p) => p.trim())) {
        await storage!.exigirArquivoDoRegistro(parte, gravados);
        if (!storage!.ehArquivoDoBucket(parte)) throw new BadRequestException(MSG_ARQUIVO_INVALIDO);
      }
      if (item.includes(';')) throw new BadRequestException(MSG_ARQUIVO_INVALIDO);
      // Forma canônica (sem assinatura): o link assinado que o cliente reenvia expira.
      // O mesmo anexo repetido na lista entra uma vez só.
      const canonica = storage!.urlPublicaDaChave(storage!.chaveDoArquivo(item)!);
      if (!out.includes(canonica)) out.push(canonica);
    }
    return out;
  }

  /**
   * Sobe as data URLs (pasta comunicados/) e devolve a lista final + o que
   * esta chamada enviou. Upload que não devolve URL do bucket (o storage
   * devolve a própria data URL quando o S3 falha) aborta e apaga o que já subiu.
   */
  private async subirAnexos(conferidos: string[]): Promise<{ urls: string[]; enviados: string[] }> {
    const urls: string[] = [];
    const enviados: string[] = [];
    for (const item of conferidos) {
      if (!this.storage!.isDataUrl(item)) {
        urls.push(item);
        continue;
      }
      const url = await this.storage!.uploadDataUrl(item, PASTA_ANEXOS);
      if (!url || !this.storage!.ehArquivoDoBucket(url)) {
        await this.apagarAnexos(enviados);
        throw new ServiceUnavailableException('Não foi possível enviar o anexo. Tente de novo.');
      }
      enviados.push(url);
      urls.push(url);
    }
    return { urls, enviados };
  }

  /** Best-effort: deleteUrl não lança e só apaga dentro de comunicados/. */
  private async apagarAnexos(urls: string[]) {
    if (!this.storage) return;
    for (const url of urls) await this.storage.deleteUrl(url, PREFIXOS_ANEXOS);
  }

  /**
   * Push "Novo comunicado" para os moradores do condomínio que deixaram a
   * preferência ligada. Fire-and-forget: falha no FCM não desfaz a publicação.
   */
  private async notificarMoradores(
    idCondominio: number,
    titulo: string,
    id: number,
    idAutor: number | null,
    idsApto?: number[],
  ) {
    await avisarMoradoresDoCondominio(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      idCondominio,
      {
        titulo: 'Novo comunicado',
        corpo: titulo,
        data: { type: 'comunicado', id: String(id) },
        // O síndico que publica e mora no condomínio não recebe o próprio aviso.
        excluirUserId: idAutor,
        // Recorte por bloco/unidade: só essas unidades. 'todos': como sempre (sem filtro).
        ...(idsApto ? { idsApto } : {}),
      },
    );
  }

  /**
   * E-mail do comunicado novo para quem recebe o push mas não tem o app.
   * Segundo plano, nunca lança. A auditoria leva só a contagem (nunca os
   * endereços), num registro à parte: o do create já foi gravado antes do envio.
   */
  private async avisarPorEmail(
    criado: { id: number; id_condominio: number; titulo: string; descricao: string | null; anexos: string | null },
    idAutor: number | null,
    idsApto: number[] | undefined,
    quemPublicou: string,
  ): Promise<void> {
    try {
      const r = await avisarPorEmailQuemNaoTemApp(
        { prisma: this.prisma, mail: this.mail, logger: this.logger },
        criado.id_condominio,
        criado,
        { excluirUserId: idAutor, ...(idsApto ? { idsApto } : {}) },
      );
      if (r.enviados === 0) return;
      await this.auditoria.registrar({
        id_condominio: criado.id_condominio,
        usuario_nome: quemPublicou,
        acao: 'STATUS',
        modulo: 'comunicados',
        entidade_id: criado.id,
        descricao: `Avisou por e-mail ${r.enviados} morador(es) sem o app sobre o comunicado "${criado.titulo}"`,
        detalhes: { emails_previstos: r.previstos, emails_enviados: r.enviados, teto_atingido: r.tetoAtingido },
      });
    } catch (e: any) {
      this.logger.error(`[comunicados.email] ${e?.message ?? e}`);
    }
  }

  /**
   * Contexto rico de comunicado: título, autor, data, tamanho da descrição.
   * Responde no painel: "que comunicado foi publicado, por quem, para qual
   * condomínio, com que conteúdo".
   */
  private async carregarContextoComunicado(idComunicado: number) {
    const c = await this.prisma.comunicados.findUnique({
      where: { id: idComunicado },
      include: {
        criadoPor: { select: { id: true, name: true, email: true } },
        _count: { select: { destinos: true } },
      },
    });
    if (!c) return null;
    const cc: any = c;

    const fmtDate = (d: Date | null) =>
      d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : null;

    return {
      comunicado: {
        id: c.id,
        titulo: c.titulo,
        descricao: c.descricao,
        tamanhoConteudo: c.descricao?.length ?? 0,
      },
      // Recorte e anexos em quantidade — nunca o conteúdo nem as URLs dos arquivos.
      recorte: {
        alvo: cc.alvo ?? 'todos',
        destinos: cc._count?.destinos ?? 0,
        anexos: (cc.anexos ?? '').split(';').filter((p: string) => p.trim()).length,
        exige_ciencia: cc.exige_ciencia === 1,
      },
      autor: c.criadoPor
        ? { id: c.criadoPor.id, nome: c.criadoPor.name, email: c.criadoPor.email }
        : null,
      publicado: {
        em: fmtDate(c.created_at as any),
        atualizadoEm: fmtDate(c.updated_at as any),
      },
    };
  }

  /**
   * O que o console pode oferecer a quem está logado — a mesma regra das rotas
   * de escrita (assertStaff + flag `comunicados` do funcionário do app), para a
   * tela não mostrar Novo/Editar/Excluir que vão dar 403. Porteiro de
   * login/senha: só leitura.
   */
  async acesso(idCondominio: number, user?: JwtPayload): Promise<{ gerenciar: boolean }> {
    await this.tenant.assertCondominio(idCondominio, user);
    try {
      assertStaff(user, 'gerenciar comunicados');
      await this.tenant.assertPermissaoFuncionario(idCondominio, 'comunicados', user);
      return { gerenciar: true };
    } catch (e) {
      if (e instanceof ForbiddenException) return { gerenciar: false };
      throw e;
    }
  }

  /** Unidades do condomínio no formato do util de destinatário. */
  private async unidadesDoCondominio(idCondominio: number): Promise<Unidade[]> {
    const aptos = await this.prisma.apartamentos.findMany({
      where: { id_condominio: idCondominio },
      select: { id: true, bloco: true, apto: true },
    });
    return aptos.map((a) => ({ id_apto: a.id, bloco: a.bloco, apto: a.apto }));
  }

  /**
   * Unidades da conta neste condomínio (vínculo em Apartamentos_Users, na ordem
   * do vínculo) e a ficha de morador, se houver. Sem Users.id: nenhuma.
   */
  private async contaMorador(idCondominio: number, user?: JwtPayload, comFicha = false): Promise<ContaMorador> {
    const idUser = idUsuarioDoToken(user);
    if (!idUser) return { idUser: null, unidades: [], ficha: null };
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: idUser, apartamento: { id_condominio: idCondominio } },
      orderBy: { id: 'asc' },
      select: { id_apto: true, apartamento: { select: { bloco: true, apto: true } } },
    });
    const unidades = vinculos.map((v) => ({ id_apto: v.id_apto, bloco: v.apartamento.bloco, apto: v.apartamento.apto }));
    const ficha = comFicha
      ? await this.prisma.moradores.findFirst({
          where: { id_user: idUser, id_condominio: idCondominio },
          orderBy: { id: 'asc' },
          select: { nome: true, bloco: true, apartamento: true },
        })
      : null;
    return { idUser, unidades, ficha };
  }

  /**
   * Morador vê 'todos' sempre (como hoje: o tenant já conferiu o condomínio,
   * vale também quem só tem ficha em Moradores) e bloco/unidade só com
   * vínculo a uma unidade do recorte.
   */
  private minhasNoRecorte(c: { alvo?: string | null }, destinos: Destino[], conta: ContaMorador): Unidade[] {
    return unidadesDaContaNoRecorte(c, destinos, conta.unidades);
  }

  private moradorVe(c: { alvo?: string | null }, destinos: Destino[], conta: ContaMorador): boolean {
    return contaVeComunicado(c, destinos, conta.unidades);
  }

  /**
   * Unidades destinatárias e, delas, as que têm leitura / ciência (leitura de
   * unidade fora do recorte não conta). Base da contagem `leitura` da lista e
   * do detalhe, do painel e do lembrete — os números batem nos três.
   */
  private leituraPorUnidade(
    c: { alvo?: string | null },
    destinos: Destino[],
    leituras: { id_apto: number | null; ciente_em: Date | null }[],
    unidades: Unidade[],
  ) {
    const destinatarias = unidadesDestinatarias(alvoDe(c), destinos, unidades);
    const alvo = new Set(destinatarias.map((u) => u.id_apto));
    const leram = new Set<number>();
    const cientes = new Set<number>();
    for (const l of leituras) {
      if (l.id_apto == null || !alvo.has(l.id_apto)) continue;
      leram.add(l.id_apto);
      if (l.ciente_em) cientes.add(l.id_apto);
    }
    return { destinatarias, leram, cientes };
  }

  /** Unidades destinatárias × unidades com leitura / com ciência. */
  private contagemLeitura(
    c: { alvo?: string | null },
    destinos: Destino[],
    leituras: { id_apto: number | null; ciente_em: Date | null }[],
    unidades: Unidade[],
  ) {
    const { destinatarias, leram, cientes } = this.leituraPorUnidade(c, destinos, leituras, unidades);
    return { unidades_total: destinatarias.length, unidades_leram: leram.size, unidades_cientes: cientes.size };
  }

  /**
   * Painel e lembrete: staff com a flag `comunicados` (a mesma regra de quem
   * publica; morador e porteiro do console → 403) e comunicado deste
   * condomínio (id da URL diferente do gravado → 404, como id inexistente).
   */
  private async comunicadoDoPainel(idCondominio: number, id: number, user: JwtPayload | undefined, contexto: string) {
    assertStaff(user, contexto);
    const c: any = await this.prisma.comunicados.findUnique({
      where: { id },
      include: {
        destinos: { select: { bloco: true, id_apto: true } },
        leituras: {
          select: { id_apto: true, nome_leitor: true, rotulo_unidade: true, lido_em: true, ciente_em: true },
        },
      },
    });
    if (!c) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertEntidade(c.id_condominio, user, `comunicado #${id}`);
    if (Number(c.id_condominio) !== Number(idCondominio)) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertPermissaoFuncionario(c.id_condominio, 'comunicados', user);
    const destinos: Destino[] = c.destinos ?? [];
    const unidades = await this.unidadesDoCondominio(c.id_condominio);
    const porUnidade = this.leituraPorUnidade(c, destinos, c.leituras ?? [], unidades);
    const faltam = porUnidade.destinatarias.filter((u) => !porUnidade.leram.has(u.id_apto)).sort(compararUnidades);
    return { c, porUnidade, faltam };
  }

  /**
   * Condomínio do comunicado, para as rotas do app que só recebem o id dele.
   * Quem não é staff, id inexistente, condomínio alheio e staff sem a flag
   * `comunicados` recebem o mesmo 404 (nada de oráculo de existência).
   */
  async idCondominioDoComunicado(id: number, user?: JwtPayload): Promise<number> {
    exigirIdValido(id);
    const naoEncontrado = () => new NotFoundException(`Comunicado ${id} não encontrado`);
    if (!ehStaff(user)) throw naoEncontrado();
    const c = await this.prisma.comunicados.findUnique({ where: { id }, select: { id_condominio: true } });
    if (!c) throw naoEncontrado();
    try {
      await this.tenant.assertEntidade(c.id_condominio, user, `comunicado #${id}`);
      await this.tenant.assertPermissaoFuncionario(c.id_condominio, 'comunicados', user);
    } catch (e) {
      if (e instanceof ForbiddenException) throw naoEncontrado();
      throw e;
    }
    return c.id_condominio;
  }

  /** Blocos e unidades do condomínio para o seletor de destinatários do console. */
  async destinosDisponiveis(
    idCondominio: number,
    user?: JwtPayload,
  ): Promise<{ blocos: string[]; unidades: Array<{ id_apto: number; rotulo: string; bloco: string | null }> }> {
    assertStaff(user, 'escolher destinatários de comunicado');
    await this.tenant.assertCondominio(idCondominio, user);
    await this.tenant.assertPermissaoFuncionario(idCondominio, 'comunicados', user);
    const unidades = (await this.unidadesDoCondominio(idCondominio)).sort(compararUnidades);
    // Um bloco por forma normalizada (a mesma do recorte), com o texto do primeiro cadastro.
    const blocos = new Map<string, string>();
    for (const u of [...unidades].sort((a, b) => a.id_apto - b.id_apto)) {
      const chave = normalizarBloco(u.bloco);
      if (chave && !blocos.has(chave)) blocos.set(chave, (u.bloco ?? '').trim().replace(/\s+/g, ' '));
    }
    return {
      blocos: [...blocos.entries()]
        .sort(([a], [b]) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }))
        .map(([, texto]) => texto),
      unidades: unidades.map((u) => ({
        id_apto: u.id_apto,
        rotulo: textoUnidade(u.apto, u.bloco),
        bloco: (u.bloco ?? '').trim() || null,
      })),
    };
  }

  /**
   * Quem leu (cada leitura gravada, com o retrato do leitor — inclusive de
   * unidade apagada ou que saiu do recorte) e quais unidades destinatárias
   * ainda não leram. Os números são os mesmos da contagem `leitura`.
   */
  async leituras(idCondominio: number, id: number, user?: JwtPayload) {
    exigirIdValido(id);
    const { c, porUnidade, faltam } = await this.comunicadoDoPainel(idCondominio, id, user, 'ver leituras de comunicado');
    const rotuloAtual = new Map(porUnidade.destinatarias.map((u) => [u.id_apto, textoUnidade(u.apto, u.bloco)]));
    const leram = [...(c.leituras ?? [])]
      .sort((a: any, b: any) => +new Date(b.lido_em) - +new Date(a.lido_em))
      .map((l: any) => ({
        id_apto: l.id_apto ?? null,
        unidade: l.rotulo_unidade?.trim() || (l.id_apto != null ? rotuloAtual.get(l.id_apto) : undefined) || 'Sem unidade',
        leitor: l.nome_leitor,
        lido_em: formatarDataHoraBrasilia(l.lido_em),
        ciente_em: l.ciente_em ? formatarDataHoraBrasilia(l.ciente_em) : null,
      }));
    return {
      unidades_total: porUnidade.destinatarias.length,
      unidades_leram: porUnidade.leram.size,
      unidades_cientes: porUnidade.cientes.size,
      leram,
      faltam: faltam.map((u) => ({ id_apto: u.id_apto, unidade: textoUnidade(u.apto, u.bloco) })),
    };
  }

  /**
   * Push "Você ainda não leu: <título>" só às contas das unidades que faltam,
   * no máximo um a cada 24 h. A janela é reservada num updateMany condicionado
   * (lembrete_em null ou mais antigo que 24 h): dois cliques ao mesmo tempo,
   * só um passa. A resposta sai logo depois da reserva, com o número de contas
   * que vão receber; o envio segue em segundo plano. Se nenhum push sair de
   * fato, a reserva é desfeita (lembrete_em só fica gravado com lembrete enviado)
   * e nada vai para a auditoria.
   */
  async lembrar(idCondominio: number, id: number, user?: JwtPayload): Promise<{ enviados: number }> {
    exigirIdValido(id);
    const { c, faltam } = await this.comunicadoDoPainel(idCondominio, id, user, 'enviar lembrete de comunicado');
    if (faltam.length === 0) throw new BadRequestException('Todas as unidades já leram.');

    const deps = { prisma: this.prisma, notifications: this.notifications, logger: this.logger };
    // Mesmo critério do envio: unidades que faltam, token e preferência ligada, menos quem pediu.
    const contas = await destinatariosDoAviso(deps, c.id_condominio, {
      excluirUserId: idUsuarioDoToken(user),
      idsApto: faltam.map((u) => u.id_apto),
    });
    if (contas.length === 0) {
      throw new BadRequestException('Ninguém para lembrar: as unidades que faltam não têm o app com notificações ligadas.');
    }

    // lembrete_em é DateTime(0): sem milissegundos, o valor gravado é este mesmo
    // (o rollback compara por igualdade).
    const agora = new Date(Math.floor(Date.now() / 1000) * 1000);
    // updated_at explícito: o lembrete não conta como edição do comunicado.
    const reserva = await this.prisma.comunicados.updateMany({
      where: {
        id: c.id,
        OR: [{ lembrete_em: null }, { lembrete_em: { lt: new Date(agora.getTime() - INTERVALO_LEMBRETE_MS) } }],
      },
      data: { lembrete_em: agora, updated_at: c.updated_at },
    });
    if (reserva.count === 0) throw new ConflictException('Já foi enviado um lembrete nas últimas 24 horas.');

    void this.enviarLembrete(c, agora, contas, faltam.length, user?.nome ?? 'Portaria');
    return { enviados: contas.length };
  }

  /** Segundo plano do lembrete: envia, e desfaz a reserva ou audita. Nunca lança. */
  private async enviarLembrete(
    c: any,
    reservadoEm: Date,
    contas: Array<{ fcm_token: string }>,
    unidadesFaltando: number,
    quemPediu: string,
  ): Promise<void> {
    try {
      const enviados = await enviarAvisoMoradores(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        c.id_condominio,
        {
          titulo: 'Lembrete de comunicado',
          corpo: `Você ainda não leu: ${c.titulo}`,
          data: { type: 'comunicado', id: String(c.id) },
        },
        contas,
      );
      if (enviados === 0) {
        // Só desfaz a própria reserva (outra gravação depois dela fica).
        await this.prisma.comunicados.updateMany({
          where: { id: c.id, lembrete_em: reservadoEm },
          data: { lembrete_em: c.lembrete_em ?? null, updated_at: c.updated_at },
        });
        return;
      }
      await this.auditoria.registrar({
        id_condominio: c.id_condominio,
        usuario_nome: quemPediu,
        acao: 'STATUS',
        modulo: 'comunicados',
        entidade_id: c.id,
        descricao: `Enviou lembrete do comunicado "${c.titulo}"`,
        detalhes: { unidades_faltando: unidadesFaltando, contas: contas.length, enviados },
      });
    } catch (e: any) {
      this.logger.error(`[comunicados.lembrete] ${e?.message ?? e}`);
    }
  }

  /** Colunas do comunicado sem as relações carregadas (destinos/leituras não saem cruas). */
  private colunas(c: any) {
    const { destinos: _d, leituras: _l, ...resto } = c;
    return resto;
  }

  async findAll(idCondominio: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    const staff = ehStaff(user);
    const conta = staff ? null : await this.contaMorador(idCondominio, user);
    const lista: any[] = await this.prisma.comunicados.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { created_at: 'desc' },
      include: {
        destinos: { select: { bloco: true, id_apto: true } },
        // Staff: leituras para a contagem; morador: só a dele (lido/ciente). Sem Users.id: nenhuma.
        leituras: staff
          ? { select: { id_apto: true, ciente_em: true } }
          : { where: { id_user: conta?.idUser ?? -1 }, select: { lido_em: true, ciente_em: true } },
      },
    });
    const unidades = await this.unidadesDoCondominio(idCondominio);
    const saida: any[] = [];
    for (const c of lista) {
      const destinos: Destino[] = c.destinos ?? [];
      const base = { ...this.colunas(c), destinos_resumo: resumoDestinos(alvoDe(c), destinos, unidades) };
      if (staff) {
        saida.push({ ...base, leitura: this.contagemLeitura(c, destinos, c.leituras ?? [], unidades) });
        continue;
      }
      if (!this.moradorVe(c, destinos, conta!)) continue;
      const minha = (c.leituras ?? [])[0];
      saida.push({ ...base, lido: !!minha, ciente: !!minha?.ciente_em });
    }
    return saida;
  }

  async findOne(id: number, user?: JwtPayload) {
    exigirIdValido(id);
    const staff = ehStaff(user);
    const c: any = await this.prisma.comunicados.findUnique({
      where: { id },
      include: {
        destinos: { select: { bloco: true, id_apto: true } },
        ...(staff ? { leituras: { select: { id_apto: true, ciente_em: true } } } : {}),
      },
    });
    if (!c) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertEntidade(c.id_condominio, user, `comunicado #${id}`);
    const destinos: Destino[] = c.destinos ?? [];
    const unidades = await this.unidadesDoCondominio(c.id_condominio);
    const base = { ...this.colunas(c), destinos_resumo: resumoDestinos(alvoDe(c), destinos, unidades) };

    if (staff) {
      // Staff que também mora no recorte conta como leitor da própria unidade
      // (só grava; o que ele vê continua sendo a visão de staff). Sem unidade: nada.
      const minha = await this.contaMorador(c.id_condominio, user);
      if (minha.idUser && this.minhasNoRecorte(c, destinos, minha).length > 0) {
        await this.garantirLeitura(c, destinos, minha, user, null);
      }
      // Leva o recorte para a tela de edição.
      return {
        ...base,
        leitura: this.contagemLeitura(c, destinos, c.leituras ?? [], unidades),
        blocos: destinos.filter((d) => d.bloco != null).map((d) => d.bloco as string),
        unidades: destinos.filter((d) => d.id_apto != null).map((d) => d.id_apto as number),
      };
    }

    const conta = await this.contaMorador(c.id_condominio, user, true);
    // Fora do recorte: mesmo 404 de id inexistente (não revela que existe).
    if (!this.moradorVe(c, destinos, conta)) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    if (!conta.idUser) return { ...base, lido: false, ciente: false };
    const leitura = await this.garantirLeitura(c, destinos, conta, user, null);
    return { ...base, lido: true, ciente: !!leitura?.ciente_em };
  }

  /**
   * Leitura da pessoa (uma por comunicado + Users.id). Já existe: devolve a
   * linha. Não existe: grava com o retrato do leitor — nome, unidade e rótulo
   * da primeira unidade dele no recorte (em 'todos' sem vínculo, o rótulo da
   * ficha). Corrida (P2002): a outra gravação venceu, relê.
   */
  private async garantirLeitura(
    c: { id: number; alvo?: string | null },
    destinos: Destino[],
    conta: ContaMorador,
    user: JwtPayload | undefined,
    cienteEm: Date | null,
  ): Promise<{ ciente_em: Date | null } | null> {
    const chave = { id_comunicado_id_user: { id_comunicado: c.id, id_user: conta.idUser! } };
    const existente = await this.prisma.comunicados_Leituras.findUnique({ where: chave });
    const noRecorte = this.minhasNoRecorte(c, destinos, conta);
    const unidade = noRecorte[0] ?? null;
    if (existente) {
      // Recorte editado: a unidade gravada saiu (ou era null em 'todos') e a
      // conta tem outra dentro → a leitura passa a contar para ela. Datas não mudam.
      const gravadaDentro = noRecorte.some((u) => u.id_apto === existente.id_apto);
      if (unidade && !gravadaDentro) {
        const mudanca = {
          id_apto: unidade.id_apto,
          rotulo_unidade: textoUnidade(unidade.apto, unidade.bloco).slice(0, 120),
        };
        await this.prisma.comunicados_Leituras.update({ where: chave, data: mudanca });
        return { ...existente, ...mudanca };
      }
      return existente;
    }

    const nomeFicha = conta.ficha?.nome?.trim();
    let nome = nomeFicha || '';
    if (!nome) {
      const u = await this.prisma.users.findUnique({ where: { id: conta.idUser! }, select: { name: true } });
      nome = u?.name?.trim() || String(user?.nome ?? '').trim() || 'Morador';
    }
    let rotulo: string | null = null;
    if (unidade) rotulo = textoUnidade(unidade.apto, unidade.bloco);
    else if (conta.ficha?.apartamento?.trim()) rotulo = textoUnidade(conta.ficha.apartamento, conta.ficha.bloco);
    const agora = new Date();
    const dados = {
      id_comunicado: c.id,
      id_user: conta.idUser!,
      id_apto: unidade?.id_apto ?? null,
      nome_leitor: nome.slice(0, 255),
      rotulo_unidade: rotulo ? rotulo.slice(0, 120) : null,
      lido_em: agora,
      ciente_em: cienteEm,
    };
    try {
      await this.prisma.comunicados_Leituras.create({ data: dados });
      return dados;
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e;
      return this.prisma.comunicados_Leituras.findUnique({ where: chave });
    }
  }

  /**
   * "Li e estou ciente": só destinatário (staff só se tiver unidade no
   * recorte; em 'todos', unidade ou ficha no condomínio) e só em comunicado
   * que pede ciência. Repetir não muda o ciente_em gravado.
   */
  async registrarCiencia(id: number, user?: JwtPayload): Promise<{ ok: true }> {
    exigirIdValido(id);
    const c: any = await this.prisma.comunicados.findUnique({
      where: { id },
      include: { destinos: { select: { bloco: true, id_apto: true } } },
    });
    if (!c) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertEntidade(c.id_condominio, user, `comunicado #${id}`);
    const destinos: Destino[] = c.destinos ?? [];
    const conta = await this.contaMorador(c.id_condominio, user, true);
    const destinatario =
      !!conta.idUser &&
      (ehStaff(user)
        ? this.minhasNoRecorte(c, destinos, conta).length > 0 || (alvoDe(c) === 'todos' && !!conta.ficha)
        : this.moradorVe(c, destinos, conta));
    if (!destinatario) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    if (c.exige_ciencia !== 1) throw new BadRequestException('Este comunicado não pede ciência.');

    const agora = new Date();
    const leitura = await this.garantirLeitura(c, destinos, conta, user, agora);
    if (leitura && !leitura.ciente_em) {
      // Condicionado a ciente_em null: dois toques simultâneos não regravam o horário.
      await this.prisma.comunicados_Leituras.updateMany({
        where: { id_comunicado: c.id, id_user: conta.idUser!, ciente_em: null },
        data: { ciente_em: agora },
      });
    }
    return { ok: true };
  }

  async create(dto: CreateComunicadoDto, operador?: JwtPayload) {
    assertStaff(operador, 'publicar comunicado');
    await this.tenant.assertCondominio(dto.id_condominio, operador);
    // assertStaff so garante "nao e morador": publicar comunicado e comunicacao
    // oficial do condominio, e a flag existe para o sindico controlar isso.
    await this.tenant.assertPermissaoFuncionario(dto.id_condominio, 'comunicados', operador);
    // Sem título nada é gravado nem notificado (antes um Salvar vazio
    // empurrava "Novo comunicado" em branco para todos os moradores).
    const titulo = textoObrigatorio(dto.titulo, 'Informe o título do comunicado.');
    // Descrição é opcional (a portaria-web manda '' quando vazia): grava null.
    const descricao = String(dto.descricao ?? '').trim() || null;
    // Tudo conferido antes de subir arquivo: erro de recorte não deixa anexo no bucket.
    const recorte = await this.resolverRecorte(dto.id_condominio, dto);
    // Comunicado novo não tem anexo gravado: só data URL passa.
    const conferidos = dto.anexos !== undefined && dto.anexos !== null ? await this.conferirAnexos(dto.anexos, []) : [];
    const { urls, enviados } = conferidos.length ? await this.subirAnexos(conferidos) : { urls: [], enviados: [] };

    let criado;
    try {
      // Destinos no create aninhado: o Prisma grava comunicado e destinos numa
      // transação só (comunicado sem o recorte nunca fica visível).
      criado = await this.prisma.comunicados.create({
        data: {
          titulo,
          descricao,
          id_condominio: dto.id_condominio,
          user: operador?.sub ?? null,
          alvo: recorte.alvo,
          exige_ciencia: flagCiencia(dto.exige_ciencia),
          anexos: urls.length ? urls.join(';') : null,
          ...(recorte.destinos.length ? { destinos: { create: recorte.destinos } } : {}),
        },
      });
    } catch (e) {
      await this.apagarAnexos(enviados);
      throw e;
    }
    const ctx = await this.carregarContextoComunicado(criado.id);
    await this.auditoria.registrar({
      id_condominio: dto.id_condominio,
      usuario_nome: operador?.nome ?? 'Portaria',
      acao: 'CREATE',
      modulo: 'comunicados',
      entidade_id: criado.id,
      descricao: `Publicou comunicado "${criado.titulo}"`,
      detalhes: {
        ...(ctx ?? {}),
        recorte: {
          alvo: recorte.alvo,
          destinos: recorte.destinos.length,
          anexos: urls.length,
          exige_ciencia: flagCiencia(dto.exige_ciencia) === 1,
        },
      },
    });
    void this.notificarMoradores(
      dto.id_condominio,
      criado.titulo,
      criado.id,
      idUsuarioDoToken(operador),
      recorte.idsApto,
    );
    // Só na publicação (editar e lembrar não mandam e-mail).
    void this.avisarPorEmail(criado, idUsuarioDoToken(operador), recorte.idsApto, operador?.nome ?? 'Portaria');
    return criado;
  }

  async update(id: number, dto: Partial<CreateComunicadoDto>, operador?: JwtPayload) {
    assertStaff(operador, 'editar comunicado');
    const antes = await this.prisma.comunicados.findUnique({ where: { id } });
    if (!antes) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertEntidade(antes.id_condominio, operador, `comunicado #${id}`);
    await this.tenant.assertPermissaoFuncionario(antes.id_condominio, 'comunicados', operador);
    // Só valida o que veio no corpo; o que veio é gravado já sem as pontas.
    const titulo =
      dto.titulo !== undefined ? textoObrigatorio(dto.titulo, 'Informe o título do comunicado.') : undefined;
    const descricao =
      dto.descricao !== undefined
        ? String(dto.descricao ?? '').trim() || null
        : undefined;
    // Recorte só muda quando `alvo` vem no corpo (null/ausente = não mexe;
    // blocos/unidades sem alvo são ignorados). Mudar o recorte troca os destinos; as leituras ficam.
    const recorte = dto.alvo != null ? await this.resolverRecorte(antes.id_condominio, dto) : undefined;
    const exigeCiencia = dto.exige_ciencia != null ? flagCiencia(dto.exige_ciencia) : undefined;
    const anexosAntes = this.anexosDaColuna((antes as any).anexos);
    const conferidos =
      dto.anexos !== undefined && dto.anexos !== null ? await this.conferirAnexos(dto.anexos, anexosAntes) : undefined;
    const subida = conferidos?.length ? await this.subirAnexos(conferidos) : { urls: [] as string[], enviados: [] as string[] };
    const anexos = conferidos !== undefined ? (subida.urls.length ? subida.urls.join(';') : null) : undefined;

    let atualizado;
    try {
      atualizado = await this.prisma.comunicados.update({
        where: { id },
        data: {
          ...(titulo !== undefined && { titulo }),
          ...(descricao !== undefined && { descricao }),
          ...(exigeCiencia !== undefined && { exige_ciencia: exigeCiencia }),
          ...(anexos !== undefined && { anexos }),
          ...(recorte && {
            alvo: recorte.alvo,
            // Update aninhado: troca os destinos na mesma transação do comunicado.
            destinos: { deleteMany: {}, ...(recorte.destinos.length ? { create: recorte.destinos } : {}) },
          }),
        },
      });
    } catch {
      // Anexo que ESTA chamada subiu sai do bucket.
      await this.apagarAnexos(subida.enviados);
      throw new NotFoundException(`Comunicado ${id} não encontrado`);
    }

    // Anexo que saiu da lista: apagado do bucket depois de gravar (best-effort).
    if (conferidos !== undefined) {
      const ficou = new Set(subida.urls.map((u) => this.storage?.chaveDoArquivo(u)));
      await this.apagarAnexos(anexosAntes.filter((u) => !ficou.has(this.storage?.chaveDoArquivo(u))));
    }

    // Diff: registra titulo e tamanho do conteúdo (não o conteúdo inteiro
    // pra não inflar o log com megabytes de HTML). Anexos e destinos em quantidade.
    const changes: Record<string, any> = {};
    if (dto.titulo !== undefined && antes.titulo !== atualizado.titulo) {
      changes['titulo'] = { de: antes.titulo, para: atualizado.titulo };
    }
    if (dto.descricao !== undefined && antes.descricao !== atualizado.descricao) {
      changes['descricao_tamanho'] = {
        de: antes.descricao?.length ?? 0,
        para: atualizado.descricao?.length ?? 0,
      };
    }
    if (recorte) {
      changes['recorte'] = { de: (antes as any).alvo ?? 'todos', para: recorte.alvo, destinos: recorte.destinos.length };
    }
    if (exigeCiencia !== undefined && ((antes as any).exige_ciencia ?? 0) !== exigeCiencia) {
      changes['exige_ciencia'] = { de: (antes as any).exige_ciencia === 1, para: exigeCiencia === 1 };
    }
    if (conferidos !== undefined) {
      changes['anexos'] = { de: anexosAntes.length, para: subida.urls.length };
    }

    const ctx = await this.carregarContextoComunicado(atualizado.id);
    await this.auditoria.registrar({
      id_condominio: atualizado.id_condominio,
      usuario_nome: operador?.nome ?? 'Portaria',
      acao: 'UPDATE',
      modulo: 'comunicados',
      entidade_id: atualizado.id,
      descricao: `Editou comunicado "${atualizado.titulo}"`,
      detalhes: { contexto: ctx, changes },
    });

    // Editar não reenvia push (regra de sempre).
    return atualizado;
  }

  async remove(id: number, operador?: JwtPayload) {
    assertStaff(operador, 'remover comunicado');
    const ctx = await this.carregarContextoComunicado(id);
    const existing = await this.prisma.comunicados.findUnique({
      where: { id },
      select: { id_condominio: true, titulo: true, anexos: true },
    });
    if (!existing) throw new NotFoundException(`Comunicado ${id} não encontrado`);
    await this.tenant.assertEntidade(existing.id_condominio, operador, `comunicado #${id}`);
    await this.tenant.assertPermissaoFuncionario(existing.id_condominio, 'comunicados', operador);
    try {
      // Destinos e leituras saem em cascata (FK ON DELETE CASCADE).
      await this.prisma.comunicados.delete({ where: { id } });
    } catch {
      throw new NotFoundException(`Comunicado ${id} não encontrado`);
    }
    // Arquivos do comunicado apagado: fora do bucket depois do delete (best-effort).
    await this.apagarAnexos(this.anexosDaColuna(existing.anexos));
    await this.auditoria.registrar({
      id_condominio: existing.id_condominio,
      usuario_nome: operador?.nome ?? 'Portaria',
      acao: 'DELETE',
      modulo: 'comunicados',
      entidade_id: id,
      descricao: `Removeu comunicado "${existing.titulo}"`,
      detalhes: ctx ?? undefined,
    });
  }
}
