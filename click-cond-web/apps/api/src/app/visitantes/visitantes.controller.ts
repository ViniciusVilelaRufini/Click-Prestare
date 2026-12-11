import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query,
} from '@nestjs/common';
import {
  CreateVisitanteDto, VisitantesService,
} from './visitantes.service';

import { Throttle } from '@nestjs/throttler';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { assertOperador, assertSindicoEstrito, isSindicoEstrito } from '../auth/tenant.util';
import { Optional, ForbiddenException } from '@nestjs/common';
import { TenantAccessService, ehFuncionarioDoApp } from '../auth/tenant-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { formatarDataHoraBrasilia } from '../common/hora-brasilia.util';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { ehDocumentoMascarado } from '../common/documento.util';
import { vinculoVigente } from '../facial/lpr-vinculo.util';

/** Documento das leituras do console (lista de visitas, detalhes) mascarado; o cheio vem só por /pessoas/:id/documento, auditado. */
function docMascarado(doc: unknown) {
  return doc ? mascararDocumento(String(doc)) : doc;
}

/**
 * Superfície do CONSOLE (portaria-web). Enxerga o condomínio inteiro: todas
 * as visitas de todos os apartamentos, com nome, documento e foto.
 *
 * O TenantGuard protege pelo :idCondominio da rota — mas morador também
 * pertence ao condomínio, então ele sozinho não basta aqui. Sem o
 * assertOperador, qualquer morador autenticado listava os visitantes do
 * prédio inteiro e, pior, editava a identidade ou apagava as visitas de
 * qualquer pessoa cadastrada.
 *
 * O contraste estava explícito no próprio código: `findAllMobile`, que serve
 * o app, restringe TODO usuário (inclusive síndico) aos apartamentos a que
 * ele está vinculado, e o comentário lá diz que "ver todos" é exclusivo do
 * console web. Só que nada impunha esse "exclusivo" — a regra existia na
 * documentação e não no código.
 */
@Controller('condominios/:idCondominio/visitantes')
export class VisitantesController {
  constructor(
    private readonly service: VisitantesService,
    // F1-3 (11/12): só para saber se a pessoa está bloqueada antes de deixar desbloquear (@Optional: specs antigos).
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  /** F1-3: a pessoa (ou, sem a migração, o cadastro legado) está bloqueada hoje? Sem banco → trata como bloqueada. */
  private async pessoaBloqueada(idCondominio: number, idRef: number): Promise<boolean> {
    if (!this.prisma) return true;
    const db: any = this.prisma;
    const linha = pessoasMigrationEnabled(db)
      ? await db.pessoas.findUnique({ where: { id: Number(idRef) }, select: { bloqueado: true, id_condominio: true } })
      : await db.visitantes.findUnique({ where: { id: Number(idRef) }, select: { bloqueado: true, id_condominio: true } });
    return !!linha && Number(linha.id_condominio) === Number(idCondominio) && Number(linha.bloqueado ?? 0) === 1;
  }

  /** Achata a relação `apartamento` em `apto` / `apto_bloco` (compatível com o frontend antigo). */
  private flatten<T extends { apartamento?: { bloco: string | null; apto: string | null } | null }>(v: T) {
    const { apartamento, ...rest } = v;
    // Horário de Brasília: o servidor roda em UTC, e o app devolve esta
    // string ao salvar — `parseLocalTimeToUTC` a lê como Brasília.
    const formatDateTime = (date: any) => (date ? formatarDataHoraBrasilia(date) : null);
    return {
      ...rest,
      apto: apartamento?.apto ?? null,
      apto_bloco: apartamento?.bloco ?? null,
      photo: (v as any).foto_pessoa ?? null,
      data_inicio: (v as any).data_hora_inicio ? formatDateTime((v as any).data_hora_inicio) : null,
      data_termino: (v as any).data_hora_termino ? formatDateTime((v as any).data_hora_termino) : null,
    };
  }

  @Get()
  async list(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
    @Query('search') search?: string,
  ) {
    assertOperador(payload, 'listar os visitantes do condomínio');
    const list = await this.service.findAll(idCondominio, search);
    return list.map((v) => ({ ...this.flatten(v), doc_identificacao: docMascarado((v as any).doc_identificacao) }));
  }

  /**
   * Lista pessoas únicas (agrupadas por documento/nome). Cada item
   * representa 1 pessoa, com agregados de todas as visitas. É a fonte
   * principal da página /visitantes.
   */
  @Get('pessoas')
  pessoas(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
    @Query('search') search?: string,
  ) {
    assertOperador(payload, 'listar as pessoas cadastradas no condomínio');
    return this.service.listarPessoas(idCondominio, search);
  }

  /**
   * Documento cheio de uma pessoa (o olho da lista, que agora vem mascarada).
   * Registra DOCUMENTO_REVELADO; pessoa de outro condomínio é 404 no service.
   */
  @Get('pessoas/:idPessoa/documento')
  revelarDocumentoPessoa(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('idPessoa', ParseIntPipe) idPessoa: number,
    @ReqUser() payload: JwtPayload,
  ) {
    assertOperador(payload, 'ver o documento de um visitante');
    return this.service.revelarDocumentoPessoa(idCondominio, idPessoa, payload);
  }

  @Get(':id/detalhes')
  detalhes(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
  ) {
    // O service já confere o vínculo com o visitante; aqui é a camada de
    // papel — detalhes traz histórico completo, documento e fotos.
    assertOperador(payload, 'abrir os detalhes de um visitante');
    return this.service.detalhes(id, payload).then((r: any) =>
      r?.visitante ? { ...r, visitante: { ...r.visitante, doc_identificacao: docMascarado(r.visitante.doc_identificacao) } } : r,
    );
  }

  @Get('buscar/pessoa')
  buscarPessoa(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
    @Query('doc') doc?: string,
    @Query('nome') nome?: string,
  ) {
    // Busca por documento/nome em todo o condomínio: é consulta de portaria.
    assertOperador(payload, 'buscar pessoas no condomínio');
    return this.service.buscarPessoa(idCondominio, doc, nome);
  }

  /**
   * Cria uma nova visita para uma pessoa já cadastrada. Só pede apto +
   * validade — nome, foto, doc e face_id são copiados do registro de
   * referência. Endpoint do botão "Nova Visita" na lista.
   */
  @Post('pessoa/:idRef/nova-visita')
  novaVisitaPessoa(
    @Param('idRef', ParseIntPipe) idRef: number,
    @Body() body: {
      id_apartamento: number;
      data_hora_inicio?: string;
      data_hora_termino?: string;
      /** Dias da semana marcados ('seg,qua'); vazio = todos; ausente = herda da última visita. */
      dias_semana?: string | null;
    },
    @ReqUser() payload: JwtPayload,
  ) {
    // Copia identidade (nome, doc, foto, face_id) de um cadastro qualquer do
    // condomínio para uma visita nova. O create validado adiante já impede
    // apontar para apartamento alheio, mas escolher DE QUEM copiar é ação de
    // portaria.
    assertOperador(payload, 'criar nova visita a partir de um cadastro');
    return this.service.novaVisitaParaPessoa(idRef, body, payload);
  }

  /**
   * Atualiza dados de IDENTIDADE da pessoa em todos os seus registros
   * (nome, doc, fotos). Apartamento e datas pertencem a cada visita
   * individual e são editados por outro fluxo.
   */
  @SkipAudit()
  @Put('pessoa/:idRef')
  async atualizarPessoa(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('idRef', ParseIntPipe) idRef: number,
    @Body() body: {
      nome?: string;
      doc_identificacao?: string;
      foto_pessoa?: string;
      foto_documento?: string;
      is_visitante?: number;
      is_prestador?: number;
      tag_rfid?: string | null;
      dias_semana?: string;
      categorias?: string;
    },
    @ReqUser() payload: JwtPayload,
  ) {
    // Reescreve nome, documento, fotos e credencial RFID de uma pessoa em
    // TODAS as visitas dela. Sem checagem de papel, um morador reescrevia o
    // cadastro de qualquer visitante do prédio — incluindo a tag de acesso.
    assertOperador(payload, 'editar o cadastro de uma pessoa');
    // F1-3 (11/12): desbloquear quem está bloqueado devolve o acesso (e o service regrava tag_rfid/PIN): é do
    // síndico, como reativar tag. Bloquear continua com a portaria; reenviar `bloqueado: 0` de quem já está
    // desbloqueado (o formulário manda o objeto inteiro) não muda nada e segue liberado.
    const pedeDesbloqueio =
      body != null && (body as any).bloqueado !== undefined && (body as any).bloqueado !== null && Number((body as any).bloqueado) === 0;
    if (pedeDesbloqueio && !isSindicoEstrito(payload) && (await this.pessoaBloqueada(idCondominio, idRef))) {
      assertSindicoEstrito(payload, 'desbloquear pessoa bloqueada');
    }
    return this.service.atualizarPessoa(idCondominio, idRef, body, payload);
  }

  /**
   * Remove TODAS as visitas dessa pessoa no condomínio + desinscreve do
   * terminal facial. Endpoint do botão "Remover" da lista.
   */
  @SkipAudit()
  @Delete('pessoa/:idRef')
  removerPessoa(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('idRef', ParseIntPipe) idRef: number,
    @ReqUser() payload: JwtPayload,
  ) {
    // Apaga o cadastro e TODAS as visitas da pessoa. Era a rota mais exposta
    // do módulo: destrutiva, em massa, e alcançável por qualquer morador.
    assertOperador(payload, 'remover o cadastro de uma pessoa');
    return this.service.removerPessoa(idCondominio, idRef, payload);
  }

  @SkipAudit()
  @Post()
  create(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: Omit<CreateVisitanteDto, 'id_condominio'>,
    @ReqUser() payload: JwtPayload,
  ) {
    // A ficha vinda da lista traz o documento mascarado (`***.***.*88-52`): com `*` não é documento digitado
    // e não pode ser gravado (como no PUT de pessoa). A visita nasce sem documento.
    if (ehDocumentoMascarado(body?.doc_identificacao)) {
      const { doc_identificacao: _mascarado, ...semDocumento } = body;
      body = semDocumento;
    }
    return this.service.create({ ...body, id_condominio: idCondominio }, payload);
  }

  // PUT /:id e DELETE /:id foram removidos. Para atualizar identidade de
  // uma pessoa em todas as suas visitas, use PUT /pessoa/:idRef. Para
  // remover, use DELETE /pessoa/:idRef. Atualizações específicas de uma
  // visita ainda podem ser feitas via POST /visitantes/update (legacy,
  // usado pelo app Flutter).
}

@Controller('visitantes')
export class VisitantesGlobalController {
  constructor(
    private readonly service: VisitantesService,
    // F1-1 (11/12): só para a trava do funcionário do app abaixo. @Optional para os specs antigos, que instanciam só
    // com o service; em produção o Nest sempre injeta (PrismaModule e TenantAccessModule são globais).
    @Optional() private readonly tenant?: TenantAccessService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  /**
   * F1-1 (11/12): a flag `cadastrar_visitante` não cobria as ações que ABREM acesso — o service só confere o
   * condomínio para funcionário. Aqui, antes do service (que não foi tocado): funcionário do app (inclusive no
   * console pelo QR) precisa da flag para check-in/liberar/solicitar; e `autorizar`/`negar` — a resposta do
   * MORADOR — exigem dele vínculo atual com a unidade da visita. Síndico, console de portaria e morador: nada muda.
   */
  private async travaFuncionarioDoApp(id: number, payload: JwtPayload | undefined, modo: 'flag' | 'morador') {
    if (!ehFuncionarioDoApp(payload)) return;
    if (!this.prisma || !this.tenant) throw new ForbiddenException('Acesso negado: não foi possível conferir seu perfil.');
    const db: any = this.prisma;
    const alvo: { id_condominio: number | null; id_apartamento: number | null } | null = pessoasMigrationEnabled(db)
      ? await db.visitas.findUnique({ where: { id: Number(id) }, select: { id_condominio: true, id_apartamento: true } })
      : await db.visitantes.findUnique({ where: { id: Number(id) }, select: { id_condominio: true, id_apartamento: true } });
    if (!alvo) return; // o service devolve o 404 de sempre
    if (modo === 'flag') {
      await this.tenant.assertOperadorCom(alvo.id_condominio, 'cadastrar_visitante', payload, 'liberar acesso de visitante');
      return;
    }
    const idUser = idUsuarioDoToken(payload);
    // F15 (11/12): o vínculo tem de valer HOJE (inquilino com contrato vencido não responde),
    // mesmo critério da LPR/ligar-portão (vinculoVigente).
    const vinculos: Array<{ vencimento: Date | null }> =
      idUser && alvo.id_apartamento
        ? await db.apartamentos_Users.findMany({
            where: { id_user: idUser, id_apto: Number(alvo.id_apartamento) },
            select: { vencimento: true },
          })
        : [];
    if (!vinculos.some((v) => vinculoVigente(v))) {
      throw new ForbiddenException('Acesso negado: só o morador da unidade responde a esta autorização.');
    }
  }

  private flatten<T extends { apartamento?: { bloco: string | null; apto: string | null } | null }>(v: T) {
    const { apartamento, ...rest } = v;
    // Horário de Brasília: o servidor roda em UTC, e o app devolve esta
    // string ao salvar — `parseLocalTimeToUTC` a lê como Brasília.
    const formatDateTime = (date: any) => (date ? formatarDataHoraBrasilia(date) : null);
    return {
      ...rest,
      apto: apartamento?.apto ?? null,
      apto_bloco: apartamento?.bloco ?? null,
      photo: (v as any).foto_pessoa ?? null,
      data_inicio: (v as any).data_hora_inicio ? formatDateTime((v as any).data_hora_inicio) : null,
      data_termino: (v as any).data_hora_termino ? formatDateTime((v as any).data_hora_termino) : null,
    };
  }

  // Rate-limit estrito: o PIN é só 6 dígitos (1M combinações). Sem limite,
  // um autenticado varre o espaço de PINs ativos. 10 tentativas/min/IP.
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Get('validar/:codigo')
  async validarCodigo(
    @Param('codigo') codigo: string,
    @Query('id_condominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
  ) {
    // Só pode validar PIN do próprio condomínio — senão dá pra varrer PINs
    // de qualquer prédio passando o id_condominio na query.
    await this.service.assertUsuarioNoCondominio(idCondominio, payload);
    // E só a portaria valida PIN: é o botão "Validar PIN" do console, que o
    // app nunca chama. Um acerto devolve o cadastro inteiro do visitante
    // (nome, documento, foto, apartamento de destino), então deixar morador
    // consultar entregava dado do vizinho a quem tivesse o código na mão.
    assertOperador(payload, 'validar PIN de acesso');
    return this.service.validarCodigo(idCondominio, codigo);
  }

  @SkipAudit()
  @Post('check-in')
  async checkIn(
    @Body('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
    @Body('id_apartamento') idApartamento?: number,
    // auth_status que a tela viu ao abrir o modal (opcional; o app não manda).
    @Body('esperado') esperado?: string | null,
  ) {
    await this.travaFuncionarioDoApp(id, payload, 'flag');
    return this.service.checkIn(id, payload, idApartamento ? Number(idApartamento) : undefined, esperado);
  }

  @SkipAudit()
  @Post('liberar')
  async liberarAcesso(
    @Body('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
    @Body('id_apartamento') idApartamento?: number,
    // auth_status que a tela viu (o console manda; ver assertNegativaConhecida).
    @Body('esperado') esperado?: string | null,
  ) {
    await this.travaFuncionarioDoApp(id, payload, 'flag');
    return this.service.liberarAcesso(id, payload, idApartamento ? Number(idApartamento) : undefined, esperado);
  }

  @SkipAudit()
  @Post('check-out')
  async checkOut(
    @Body('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.checkOut(id, payload);
  }

  // ===== Portaria remota — autorização em tempo real =====

  // Porteiro/portaria-web pede autorização ao morador (deixa pendente + push).
  @SkipAudit()
  @Post(':id/solicitar-autorizacao')
  async solicitarAutorizacao(
    @Param('id', ParseIntPipe) id: number,
    @Body('id_apartamento') idApartamento: number | string | undefined,
    @ReqUser() payload: JwtPayload,
  ) {
    await this.travaFuncionarioDoApp(id, payload, 'flag');
    return this.service.solicitarAutorizacao(
      id,
      payload,
      idApartamento ? Number(idApartamento) : undefined,
    );
  }

  // Morador autoriza (libera acesso + facial, com opção de registrar entrada direta).
  @SkipAudit()
  @Post(':id/autorizar')
  async autorizar(
    @Param('id', ParseIntPipe) id: number,
    @Body('darEntrada') darEntrada: boolean | undefined,
    @ReqUser() payload: JwtPayload,
  ) {
    await this.travaFuncionarioDoApp(id, payload, 'morador');
    return this.service.autorizar(id, payload, darEntrada);
  }

  // Morador nega (mantém bloqueado).
  @SkipAudit()
  @Post(':id/negar')
  async negar(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
  ) {
    await this.travaFuncionarioDoApp(id, payload, 'morador');
    return this.service.negar(id, payload);
  }

  // Inbox do morador: solicitações pendentes dos seus apartamentos.
  @Get('pendentes')
  async pendentes(
    @Query('id_condominio') idCondominioStr: string | undefined,
    @ReqUser() payload: JwtPayload,
  ) {
    const idCondominio =
      idCondominioStr && idCondominioStr !== 'null' && idCondominioStr !== 'undefined'
        ? Number(idCondominioStr)
        : undefined;
    return this.service.listarPendentes(idCondominio, payload);
  }

  @Get('get')
  async getOne(
    @Query('id') id: string,
    @ReqUser() payload: JwtPayload,
  ) {
    const v = await this.service.findOne(Number(id), payload);
    return this.flatten(v);
  }

  @Get('get-all')
  async getAll(
    @Query('id_condominio') idCondominioStr: string | undefined,
    @Query('id_apto') idAptoStr: string | undefined,
    @Query('search') search: string | undefined,
    @Query('offset') offsetStr: string | undefined,
    @ReqUser() payload: JwtPayload,
  ) {
    const idCondominio = (idCondominioStr && idCondominioStr !== 'null' && idCondominioStr !== 'undefined')
      ? Number(idCondominioStr)
      : undefined;
    const idApto = idAptoStr ? Number(idAptoStr) : undefined;
    const offset = offsetStr ? Number(offsetStr) : 0;
    // Users.id de verdade: no token da portaria-web `sub` é o id do operador
    // em Funcionarios_Portaria e listava as visitas de outro usuário.
    const userId = idUsuarioDoToken(payload);
    const userType = payload?.typeAccess ?? payload?.user?.typeAccess;

    const list = await this.service.findAllMobile(
      idCondominio,
      idApto,
      search,
      offset,
      userId ? Number(userId) : undefined,
      userType,
    );
    return list.map((v) => this.flatten(v));
  }

  @SkipAudit()
  @Post('insert')
  async insert(
    @Body() body: { id_condominio: string; visitante: any },
    @ReqUser() payload: JwtPayload,
  ) {
    const idCondominio = Number(body.id_condominio);
    await this.service.assertUsuarioNoCondominio(idCondominio, payload);
    const vis = body.visitante;

    const saved = await this.service.create({
      nome: vis.nome,
      doc_identificacao: vis.doc_identificacao,
      data_hora_inicio: vis.data_inicio || vis.data_hora_inicio,
      data_hora_termino: vis.data_termino || vis.data_hora_termino,
      is_visitante: vis.is_visitante !== undefined ? Number(vis.is_visitante) : 1,
      is_prestador: vis.is_prestador !== undefined ? Number(vis.is_prestador) : 0,
      id_apartamento: Number(vis.id_apartamento),
      id_condominio: idCondominio,
      foto_documento: vis.foto_documento,
      foto_pessoa: vis.foto_pessoa || vis.photo,
      dias_semana: vis.dias_semana,
      id_anterior: vis.id_anterior ? Number(vis.id_anterior) : undefined,
      nome_anterior: vis.nome_anterior ? String(vis.nome_anterior) : undefined,
    }, payload);

    return saved;
  }

  /**
   * Excluir uma visita — o par do /prestadores/remove.
   *
   * O app chama esta rota desde sempre (`apiDeleteObject('visitantes', id)`),
   * mas ela não existia no controller: respondia 404 e o botão de excluir
   * visitante falhava em silêncio, porque o helper do app só olha o status.
   * Prestador tinha a rota; visitante, não.
   */
  @SkipAudit()
  @Post('remove')
  async remove(
    @Body('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.remove(id, payload);
  }

  @SkipAudit()
  @Post('update')
  async update(
    @Body() body: { id_condominio: string; visitante: any },
    @ReqUser() payload: JwtPayload,
  ) {
    const vis = body.visitante;

    return this.service.update({
      id: Number(vis.id),
      nome: vis.nome,
      doc_identificacao: vis.doc_identificacao,
      data_hora_inicio: vis.data_inicio || vis.data_hora_inicio,
      data_hora_termino: vis.data_termino || vis.data_hora_termino,
      is_visitante: vis.is_visitante !== undefined ? Number(vis.is_visitante) : undefined,
      is_prestador: vis.is_prestador !== undefined ? Number(vis.is_prestador) : undefined,
      id_apartamento: vis.id_apartamento ? Number(vis.id_apartamento) : undefined,
      foto_documento: vis.foto_documento,
      foto_pessoa: vis.foto_pessoa || vis.photo,
      dias_semana: vis.dias_semana,
    }, payload);
  }
}