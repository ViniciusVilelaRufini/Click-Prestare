import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CriarPessoaDto } from './dto/criar-pessoa.dto';
import { primeirosNomesBatem, sobrenomesBatem } from '../interfone/nome-falado';

/** O documento informado já é de outra Pessoa do condomínio (nome não bate). */
export const MSG_CPF_DE_OUTRA_PESSOA = 'CPF já cadastrado para outra pessoa';
/** O mesmo 409 para o morador do app, sem revelar que o documento existe no condomínio (ruling revisto 30/11). */
export const MSG_CPF_DE_OUTRA_PESSOA_MORADOR =
  'Não foi possível cadastrar com este documento. Confira os dados ou fale com a portaria.';

/**
 * O nome informado é o da Pessoa achada pelo documento? Mesma regra do
 * interfone (interfone-cadastro): documento + primeiro nome (grafia de fala,
 * sem acento), ou documento + 2 sobrenomes. Sem nome informado não há o que
 * comparar: vale o documento.
 */
export function nomeConfereComDocumento(nomeCadastro: string | null | undefined, nomeInformado: string | null | undefined): boolean {
  const informado = (nomeInformado ?? '').trim();
  const cadastro = (nomeCadastro ?? '').trim();
  if (!informado || !cadastro) return true;
  return primeirosNomesBatem(cadastro, informado) || sobrenomesBatem(informado, cadastro);
}

export interface OpcoesObterOuCriar {
  /**
   * Apartamentos do MORADOR que está registrando a visita. Presente só quando
   * o chamador é morador do app; operador (portaria/síndico/funcionário) não
   * manda. Com ele, uma Pessoa já existente só tem a identidade reescrita se
   * não tiver visita em apartamento fora desta lista.
   */
  aptosDoChamador?: number[];
}

/**
 * A Pessoa é uma linha só por (condomínio, documento), compartilhada por
 * todas as visitas de todos os apartamentos — e pelo mesmo rosto no terminal.
 * Morador só tem autoridade sobre os apartamentos dele: se a Pessoa tem visita
 * em outro, nome/fotos dela não são dele para trocar.
 */
export async function pessoaTemVisitaForaDosAptos(
  prisma: PrismaService,
  idPessoa: number,
  aptos: number[],
): Promise<boolean> {
  const n = await prisma.visitas.count({
    where: { id_pessoa: Number(idPessoa), id_apartamento: { notIn: aptos.map(Number) } },
  });
  return n > 0;
}

@Injectable()
export class PessoasService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /**
   * Normaliza para comparação/armazenamento de `doc_identificacao`.
   *
   * Só dígitos (`\D`) é destrutivo além de CPF: RG e passaporte têm dígito
   * verificador alfabético ("AB123456", "45.123.890-X"). Duas pessoas
   * diferentes com documentos assim — "AB123456" e "CD123456" — normalizavam
   * para o mesmo "123456", colidiam no `@@unique([id_condominio,
   * doc_identificacao])` e `obterOuCriar` fundia os dois humanos numa única
   * `Pessoa` (mesmo rosto, mesma autorização de porta, pra gente diferente).
   *
   * Mantém letras e dígitos, derruba só pontuação/espaço, e maiúsculiza —
   * "ab123456", "AB.123.456" e "AB123456" continuam comparando igual, mas
   * "AB123456" nunca mais colide com "CD123456".
   */
  static normalizarDoc(doc?: string | null): string | null {
    if (!doc) return null;
    const limpo = doc.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    return limpo.length > 0 ? limpo : null;
  }

  async buscarPessoas(idCondominio: number, search?: string) {
    const docLimpo = PessoasService.normalizarDoc(search);
    return this.prisma.pessoas.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(search
          ? {
              OR: [
                { nome: { startsWith: search } },
                ...(docLimpo ? [{ doc_identificacao: { equals: docLimpo } }] : []),
              ],
            }
          : {}),
      },
      orderBy: { nome: 'asc' },
      take: 50,
    });
  }

  private async atualizarSeNecessario(existente: any, dto: CriarPessoaDto, opts?: OpcoesObterOuCriar) {
    // Identidade compartilhada com outro apartamento: o morador anexa a visita
    // dele à Pessoa como ela está, sem trocar nome/fotos de quem o vizinho
    // autorizou (e cujo rosto está no terminal).
    if (
      opts?.aptosDoChamador &&
      (await pessoaTemVisitaForaDosAptos(this.prisma, existente.id, opts.aptosDoChamador))
    ) {
      return existente;
    }
    const updateData: any = {};
    if (dto.telefone && !existente.telefone) updateData.telefone = dto.telefone;
    // Nome: propaga a correção (ex.: "Vinicius dd" -> "Vinicius Vilela").
    // Diferente de telefone/face_id, nome NÃO é "preenche só se faltar" —
    // sem isso, reregistrar com o nome corrigido devolvia o nome antigo em
    // toda parte que lê a Pessoa (lista, auditoria, terminal, a própria
    // resposta do create), e o app publicado manda nome_anterior/id_anterior
    // justamente esperando essa correção (visitantes.controller.ts:378-379).
    const nomeNovo = dto.nome?.trim();
    if (nomeNovo && nomeNovo !== existente.nome) updateData.nome = nomeNovo;
    // Foto (pessoa e documento): sempre que o operador manda uma nova, ela
    // substitui a anterior. "Preenche só se faltar" fazia reregistrar com
    // foto atualizada subir o arquivo e jogar a URL fora, deixando o rosto
    // velho no terminal facial. foto_documento nunca era escrito aqui.
    if (dto.foto_pessoa) updateData.foto_pessoa = dto.foto_pessoa;
    if (dto.foto_documento) updateData.foto_documento = dto.foto_documento;
    if (dto.face_id && !existente.face_id) updateData.face_id = dto.face_id;

    if (Object.keys(updateData).length > 0) {
      return this.prisma.pessoas.update({
        where: { id: existente.id },
        data: updateData,
      });
    }
    return existente;
  }

  /**
   * Fotos da Pessoa que `obterOuCriar` reaproveitaria para este dto (mesma
   * ordem: id_pessoa, documento, face_id) — é o que o cliente pode reenviar
   * como URL do bucket. Pessoa nova: nenhuma.
   */
  async fotosDaPessoaExistente(idCondominio: number, dto: CriarPessoaDto): Promise<unknown[]> {
    const select = { foto_pessoa: true, foto_documento: true } as const;
    const docLimpo = PessoasService.normalizarDoc(dto.doc_identificacao);
    const candidatos = [
      dto.id_pessoa ? { id: Number(dto.id_pessoa) } : null,
      docLimpo ? { doc_identificacao: docLimpo } : null,
      dto.face_id ? { face_id: dto.face_id } : null,
    ].filter(Boolean) as object[];
    for (const where of candidatos) {
      const p = await this.prisma.pessoas.findFirst({ where: { ...where, id_condominio: Number(idCondominio) }, select });
      if (p) return [p.foto_pessoa, p.foto_documento];
    }
    return [];
  }

  /**
   * CPF de outra pessoa não reescreve nome nem foto: o documento só identifica
   * a Pessoa se o nome também conferir (nomeConfereComDocumento). Senão 409 —
   * antes o cadastro com o CPF digitado errado (ou de outro) trocava o nome e
   * o rosto do titular, e o terminal passava a abrir para o rosto novo.
   */
  private assertMesmaPessoaDoDocumento(existente: { nome?: string | null }, dto: CriarPessoaDto, opts?: OpcoesObterOuCriar): void {
    if (!nomeConfereComDocumento(existente?.nome, dto?.nome)) {
      // `aptosDoChamador` só vem quando quem cadastra é o morador do app: para ele, a mensagem
      // não diz que o documento já existe.
      throw new ConflictException(opts?.aptosDoChamador ? MSG_CPF_DE_OUTRA_PESSOA_MORADOR : MSG_CPF_DE_OUTRA_PESSOA);
    }
  }

  /**
   * A Pessoa achada pelo documento informado. CPF dito à portaria virtual (`doc_origem = 'ia'`, decisão
   * do dono 11/12), não conferido por ninguém:
   * - nome confere → é ela: reaproveita e zera o selo (agora o documento foi digitado por gente);
   * - nome NÃO confere → o dono verdadeiro ganha: a Pessoa da IA perde o documento (auditado, sem o
   *   CPF no texto) e devolve null — quem chama segue criando a Pessoa com o documento. Nunca 409.
   * Documento digitado por gente (`doc_origem` null): 409 quando o nome não confere, como sempre.
   */
  private async pessoaDoDocumento(existente: any, dto: CriarPessoaDto, opts?: OpcoesObterOuCriar): Promise<any> {
    if (existente?.doc_origem === 'ia') {
      if (nomeConfereComDocumento(existente.nome, dto?.nome)) {
        const conferida = await this.prisma.pessoas.update({ where: { id: existente.id }, data: { doc_origem: null } });
        return this.atualizarSeNecessario({ ...existente, ...conferida, doc_origem: null }, dto, opts);
      }
      await this.prisma.pessoas.update({ where: { id: existente.id }, data: { doc_identificacao: null, doc_origem: null } });
      await this.auditoria?.registrar({
        id_condominio: Number(existente.id_condominio),
        usuario_nome: 'Sistema / Portaria',
        acao: 'PESSOA_DOC_IA_TRANSFERIDO',
        modulo: 'visitantes',
        entidade_id: existente.id,
        descricao: `O documento dito à portaria virtual (IA) pela Pessoa ${existente.id} foi cadastrado para outra pessoa com outro nome: a Pessoa ${existente.id} ficou sem documento.`,
        detalhes: { id_pessoa_ia: existente.id, motivo: 'documento_cadastrado_pelo_dono' },
      });
      return null;
    }
    this.assertMesmaPessoaDoDocumento(existente, dto, opts);
    return this.atualizarSeNecessario(existente, dto, opts);
  }

  async obterOuCriar(idCondominio: number, dto: CriarPessoaDto, opts?: OpcoesObterOuCriar): Promise<any> {
    if (dto.id_pessoa) {
      const existente = await this.prisma.pessoas.findFirst({
        where: { id: Number(dto.id_pessoa), id_condominio: Number(idCondominio) },
      });
      if (existente) return existente;
    }

    const docLimpo = PessoasService.normalizarDoc(dto.doc_identificacao);

    if (docLimpo) {
      const existentePorDoc = await this.prisma.pessoas.findFirst({
        where: {
          id_condominio: Number(idCondominio),
          doc_identificacao: docLimpo,
        },
      });

      if (existentePorDoc) {
        const dela = await this.pessoaDoDocumento(existentePorDoc, dto, opts);
        if (dela) return dela;
      }
    }

    // Regra herdada da heuristica antiga de agrupamento: mesmo rosto = mesma
    // pessoa. Sem isto, visitante sem CPF (o sistema aceita) vira uma Pessoa
    // nova a cada visita e o terminal acumula varias faces do mesmo humano —
    // o problema que esta migracao existe para resolver.
    if (dto.face_id) {
      const existentePorFace = await this.prisma.pessoas.findFirst({
        where: {
          id_condominio: Number(idCondominio),
          face_id: dto.face_id,
        },
      });

      if (existentePorFace) {
        return this.atualizarSeNecessario(existentePorFace, dto, opts);
      }
    }

    try {
      return await this.prisma.pessoas.create({
        data: {
          id_condominio: Number(idCondominio),
          nome: dto.nome.trim(),
          doc_identificacao: docLimpo,
          doc_origem: null,
          telefone: dto.telefone ?? null,
          foto_pessoa: dto.foto_pessoa ?? null,
          foto_documento: dto.foto_documento ?? null,
          tipo_pessoa: dto.tipo_pessoa ?? 'visitante',
          face_id: dto.face_id ?? null,
        },
      });
    } catch (err: any) {
      // `@@unique([id_condominio, doc_identificacao])` (Task 1) faz duas
      // criações concorrentes do mesmo documento colidirem aqui em vez de
      // gerarem duas Pessoas. Sem este catch, a segunda requisição veria o
      // P2002 cru do Prisma como 500 em vez de ganhar a Pessoa que a
      // primeira acabou de criar.
      if (err?.code === 'P2002' && docLimpo) {
        const criadaPelaOutraRequisicao = await this.prisma.pessoas.findFirst({
          where: {
            id_condominio: Number(idCondominio),
            doc_identificacao: docLimpo,
          },
        });
        if (criadaPelaOutraRequisicao) {
          const dela = await this.pessoaDoDocumento(criadaPelaOutraRequisicao, dto, opts);
          if (dela) return dela;
          // Era a Pessoa da IA com outro nome: o documento já saiu dela; cria a do dono verdadeiro.
          return this.obterOuCriar(idCondominio, dto, opts);
        }
      }
      throw err;
    }
  }

  /**
   * `idPessoa` vem do path (`GET /condominios/:idCondominio/pessoas/:idPessoa/historico`)
   * sem relação alguma com o `:idCondominio` da mesma rota — sem esta
   * checagem, um operador do condomínio A lia nome, documento, telefone e
   * todas as visitas de uma pessoa do condomínio B só trocando o id na URL
   * (IDOR cross-tenant).
   */
  async obterHistorico(idCondominio: number, idPessoa: number) {
    const pessoa = await this.prisma.pessoas.findUnique({
      where: { id: Number(idPessoa) },
      select: { id: true, id_condominio: true },
    });
    if (!pessoa) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }
    if (pessoa.id_condominio !== Number(idCondominio)) {
      throw new ForbiddenException('Acesso negado: esta pessoa pertence a outro condomínio.');
    }

    return this.prisma.visitas.findMany({
      where: { id_pessoa: Number(idPessoa) },
      include: {
        apartamento: { select: { id: true, bloco: true, apto: true } },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  /**
   * Confere que a Pessoa existe antes de escrever nela.
   *
   * Sem isso, um `id` inexistente (digitado errado, já excluído, de outro
   * ambiente) deixava o P2025 do Prisma escapar cru do `update` e virar 500
   * — em vez do 404 que o chamador (rota HTTP, sync facial) já sabe tratar.
   */
  private async assertPessoaExiste(idPessoa: number): Promise<void> {
    const existente = await this.prisma.pessoas.findUnique({
      where: { id: Number(idPessoa) },
      select: { id: true },
    });
    if (!existente) {
      throw new NotFoundException('Cadastro do visitante não encontrado.');
    }
  }

  async atualizarBiometria(idPessoa: number, faceId: string, status = 'synced', erro: string | null = null) {
    await this.assertPessoaExiste(idPessoa);
    return this.prisma.pessoas.update({
      where: { id: Number(idPessoa) },
      data: {
        face_id: faceId,
        face_enrolled_at: new Date(),
        face_sync_status: status,
        face_sync_error: erro,
      },
    });
  }

  async bloquearPessoa(idPessoa: number, bloquear: boolean) {
    await this.assertPessoaExiste(idPessoa);
    return this.prisma.pessoas.update({
      where: { id: Number(idPessoa) },
      data: {
        bloqueado: bloquear ? 1 : 0,
      },
    });
  }
}
