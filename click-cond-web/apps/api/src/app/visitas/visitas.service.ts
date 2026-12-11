import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OpcoesObterOuCriar, PessoasService, pessoaTemVisitaForaDosAptos } from '../pessoas/pessoas.service';
import { pessoaHomonimaNaUnidade } from '../pessoas/pessoa-homonima';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { encerrarVencidasComEntrada, terminoPadraoVisita } from '../common/visita-passagem.util';
import { CriarVisitaDto } from './dto/criar-visita.dto';
import { validarCodigoTag } from '../common/tag-codigo.util';
import { assertTagNaoEmUso } from '../common/tag-em-uso.util';

/** Extras de `criarVisita` que não são do DTO. */
export interface ExtrasCriarVisita {
  /** Relógio de quem chama (o interfone usa o dele); padrão Date.now. */
  agoraMs?: number;
}

@Injectable()
export class VisitasService {
  private readonly logger = new Logger(VisitasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pessoasService: PessoasService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /**
   * Produção 02/12 (Erika Vilela, pessoas 2000022 e 2000032): Pessoa sem documento, sem face_id e
   * sem id é a que `obterOuCriar` sempre CRIA. Antes, a Pessoa sem documento com visita nesta
   * unidade e o mesmo nome normalizado (`pessoaHomonimaNaUnidade`) é a do cadastro: o id vai no DTO
   * e o `obterOuCriar` a devolve como está — nome e rosto dela não são trocados. Só a foto VAZIA é
   * preenchida com a deste cadastro (escrita condicional), e nunca na Pessoa com visita fora dos
   * apartamentos do morador que cadastra. Mais de uma candidata: cria como antes e registra o aviso.
   * Nunca lança (na dúvida, cria como antes).
   */
  private async pessoaDoCadastroSemDocumento(dto: CriarVisitaDto, opts?: OpcoesObterOuCriar): Promise<CriarVisitaDto['pessoa']> {
    const p: any = dto.pessoa;
    if (!p || p.id_pessoa || PessoasService.normalizarDoc(p.doc_identificacao) || p.face_id) return dto.pessoa;
    try {
      const achada = await pessoaHomonimaNaUnidade(this.prisma, Number(dto.id_condominio), Number(dto.id_apartamento), p.nome);
      if (!achada) return dto.pessoa;
      if ('varias' in achada) {
        this.logger.warn(
          `Cadastro sem documento na unidade ${dto.id_apartamento}: ${achada.varias.length} Pessoas sem documento com o mesmo nome (${achada.varias.join(', ')}) — Pessoa nova, sem fundir.`,
        );
        return dto.pessoa;
      }
      const pessoa = achada.pessoa;
      this.logger.log(`Cadastro sem documento na unidade ${dto.id_apartamento}: reaproveitada a Pessoa ${pessoa.id} (mesmo nome, sem documento).`);
      const alheia = !!opts?.aptosDoChamador && (await pessoaTemVisitaForaDosAptos(this.prisma, pessoa.id, opts.aptosDoChamador));
      if (!pessoa.foto_pessoa && p.foto_pessoa && !alheia) {
        await this.prisma.pessoas.updateMany({ where: { id: pessoa.id, foto_pessoa: null }, data: { foto_pessoa: p.foto_pessoa } });
      }
      return { ...p, id_pessoa: pessoa.id };
    } catch (e: any) {
      this.logger.warn(`Homônima sem documento na unidade ${dto.id_apartamento} não conferida: ${e?.message ?? e}`);
      return dto.pessoa;
    }
  }

  /**
   * Confere que o apartamento pertence ao condomínio da rota antes de
   * anexar uma visita a ele.
   *
   * `id_condominio` do DTO já é o `:idCondominio` da rota (o controller
   * sempre sobrescreve — ver `CriarVisitaDto`), validado pelo TenantGuard +
   * `assertOperador`. Mas `id_apartamento` vem cru do body: sem esta
   * checagem, um operador do condomínio A criava uma visita apontando para
   * um apartamento do condomínio B — a mesma falha que
   * `VisitantesService.assertPodeUsarApartamento` já fecha no caminho
   * legado (`visitantes.service.ts`).
   */
  private async assertApartamentoDoCondominio(
    idApartamento: number,
    idCondominio: number,
  ): Promise<void> {
    const apto = await this.prisma.apartamentos.findUnique({
      where: { id: Number(idApartamento) },
      select: { id: true, id_condominio: true },
    });
    if (!apto) {
      throw new BadRequestException('Apartamento não encontrado.');
    }
    if (apto.id_condominio !== Number(idCondominio)) {
      throw new ForbiddenException('Acesso negado: este apartamento pertence a outro condomínio.');
    }
  }

  async criarVisita(dto: CriarVisitaDto, opts?: OpcoesObterOuCriar, extras?: ExtrasCriarVisita) {
    await this.assertApartamentoDoCondominio(Number(dto.id_apartamento), Number(dto.id_condominio));

    // Tag RFID gravada NORMALIZADA (ver tag-codigo.util) — é a forma comparada
    // com a leitura do leitor; mesmo padrão de VisitantesService. Vazio/null
    // = sem tag; código inválido é recusado antes de qualquer gravação.
    // 50 = tamanho da coluna Visitas.tag_rfid.
    //
    // Exceção: tag IGUAL à já gravada numa visita da própria pessoa (a nova
    // visita herda a tag dela) fica como está, sem revalidar — cadastro antigo
    // fora do padrão não pode travar o registro de uma nova visita.
    let tagRfid: string | null = null;
    const tagDigitada = (dto.tag_rfid ?? '').toString().trim();
    let erroTag: string | null = null;
    if (tagDigitada) {
      const validado = validarCodigoTag(tagDigitada, 50);
      if (validado.erro !== undefined) {
        // Só segue se esse texto exato já está gravado em alguma visita do
        // condomínio (a conferência de que é da MESMA pessoa vem abaixo).
        const gravadaAssim = await this.prisma.visitas.findFirst({
          where: { id_condominio: Number(dto.id_condominio), tag_rfid: tagDigitada },
          select: { id: true },
        });
        if (!gravadaAssim) throw new BadRequestException(validado.erro);
        erroTag = validado.erro;
        tagRfid = tagDigitada;
      } else {
        tagRfid = validado.codigo;
      }
    }

    // `opts` só chega quando quem registra é morador (VisitantesService). Sem
    // ele a chamada fica idêntica à anterior (visitas.service.spec confere os
    // argumentos exatos).
    const dtoPessoa = await this.pessoaDoCadastroSemDocumento(dto, opts);
    const pessoa = opts
      ? await this.pessoasService.obterOuCriar(Number(dto.id_condominio), dtoPessoa, opts)
      : await this.pessoasService.obterOuCriar(Number(dto.id_condominio), dtoPessoa);

    if (tagDigitada && tagRfid) {
      const jaDaPessoa = await this.prisma.visitas.findFirst({
        where: {
          id_pessoa: pessoa.id,
          id_condominio: Number(dto.id_condominio),
          tag_rfid: tagDigitada,
        },
        select: { id: true },
      });
      if (jaDaPessoa) {
        tagRfid = tagDigitada;
      } else {
        if (erroTag) throw new BadRequestException(erroTag);
        // Unicidade por variantes: a mesma tag em outro formato, com outra
        // pessoa/veículo, é recusada. As visitas da própria pessoa não contam.
        await assertTagNaoEmUso(this.prisma, Number(dto.id_condominio), tagRfid, {
          ignorar: { idPessoa: pessoa.id },
          tabelaVisitas: 'visitas',
        });
      }
    }

    const inicio = dto.data_hora_inicio ? new Date(dto.data_hora_inicio) : null;
    // Segurança 11/12 (A1): sem término a visita valia para sempre — visitante até o fim do dia,
    // prestador e visita recorrente (dias_semana) por 365 dias.
    const termino = terminoPadraoVisita(
      dto.data_hora_termino,
      dto.is_prestador,
      extras?.agoraMs ?? Date.now(),
      inicio,
      dto.dias_semana,
    );

    // Produção 02/12 (visitas 1000092 e 1000096): uma visita aberta por Pessoa e unidade — a vencida
    // com entrada e sem saída desta Pessoa NESTA unidade é fechada no fim da janela antes da nova
    // (auditada). Nunca lança. Reaproveitar a vigente é decisão de quem chama (o interfone já faz).
    await encerrarVencidasComEntrada(
      this.prisma,
      { idPessoa: pessoa.id, idApartamento: Number(dto.id_apartamento), agoraMs: extras?.agoraMs },
      this.auditoria,
    );

    return this.prisma.visitas.create({
      data: {
        id_pessoa: pessoa.id,
        id_condominio: Number(dto.id_condominio),
        id_apartamento: Number(dto.id_apartamento),
        user: dto.user ? Number(dto.user) : null,
        is_visitante: dto.is_visitante ?? 1,
        is_prestador: dto.is_prestador ?? 0,
        data_hora_inicio: inicio,
        data_hora_termino: termino,
        codigo_acesso: dto.codigo_acesso ?? null,
        liberado: dto.liberado ?? 1,
        avisar: dto.avisar ?? 1,
        tag_rfid: tagRfid,
        dias_semana: dto.dias_semana ?? null,
        categorias: dto.categorias ?? null,
        auth_status: dto.auth_status ?? null,
      },
      include: {
        pessoa: true,
        apartamento: true,
        // Morador que convidou — só usado pela auditoria (Task 4:
        // construirContextoAuditoria em visitantes.service.ts). Sem isto o
        // `convidadoPor` do detalhe de auditoria ficava hardcoded null,
        // mesmo quando `user` estava preenchido.
        criadoPor: { select: { id: true, name: true } },
      },
    });
  }

  /**
   * Confere que a Visita existe e pertence ao condomínio da rota antes de
   * escrever nela.
   *
   * Duas falhas cobertas de uma vez:
   *  - Sem checar existência, um `id` inexistente deixava o P2025 do Prisma
   *    escapar cru do `update` e virar 500 — em vez do 404 que o controller
   *    já sabe tratar.
   *  - Sem checar `id_condominio`, `idVisita` é um id global (não escopado
   *    por condomínio na URL) — um operador do condomínio A conseguia
   *    registrar entrada/saída na visita do condomínio B só chutando o id
   *    (IDOR cross-tenant). `idCondominio` vem do `:idCondominio` da rota,
   *    que o TenantGuard já validou pertencer ao usuário autenticado.
   */
  private async assertVisitaDoCondominio(idVisita: number, idCondominio: number): Promise<void> {
    const existente = await this.prisma.visitas.findUnique({
      where: { id: Number(idVisita) },
      select: { id: true, id_condominio: true },
    });
    if (!existente) {
      throw new NotFoundException('Visita não encontrada.');
    }
    if (existente.id_condominio !== Number(idCondominio)) {
      throw new ForbiddenException('Acesso negado: esta visita pertence a outro condomínio.');
    }
  }

  async registrarEntrada(idVisita: number, idCondominio: number) {
    await this.assertVisitaDoCondominio(idVisita, idCondominio);
    return this.prisma.visitas.update({
      where: { id: Number(idVisita) },
      data: { data_entrada: new Date() },
      include: { pessoa: true, apartamento: true },
    });
  }

  async registrarSaida(idVisita: number, idCondominio: number) {
    await this.assertVisitaDoCondominio(idVisita, idCondominio);
    const visita = await this.prisma.visitas.update({
      where: { id: Number(idVisita) },
      data: { data_saida: new Date() },
      include: { pessoa: true, apartamento: true },
    });

    if (this.prisma.vagas) {
      await this.prisma.vagas.updateMany({
        where: { id_visita: Number(idVisita) },
        data: { ativo: 0 },
      });
    }

    return visita;
  }

  async listarPresenca(idCondominio: number) {
    return this.prisma.visitas.findMany({
      where: {
        id_condominio: Number(idCondominio),
        data_entrada: { not: null },
        data_saida: null,
      },
      include: {
        pessoa: true,
        apartamento: true,
      },
      orderBy: { data_entrada: 'desc' },
    });
  }

  async buscarPorPin(idCondominio: number, pin: string) {
    return this.prisma.visitas.findFirst({
      where: {
        id_condominio: Number(idCondominio),
        codigo_acesso: pin,
        liberado: 1,
        bloqueado: 0,
      },
      include: {
        pessoa: true,
        apartamento: true,
      },
    });
  }

  async listarVisitasCondominio(idCondominio: number, limit = 50) {
    return this.prisma.visitas.findMany({
      where: { id_condominio: Number(idCondominio) },
      include: {
        pessoa: true,
        apartamento: true,
      },
      orderBy: [{ data_hora_inicio: 'desc' }, { created_at: 'desc' }],
      take: limit,
    });
  }
}
