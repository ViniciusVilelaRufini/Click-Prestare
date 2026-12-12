import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { RevogarAcessosDoMoradorService } from '../moradores/revogar-acessos-do-morador.service';
import { GuaritaOperacoesService } from '../guarita/guarita-operacoes.service';
import { PrismaService } from '../prisma/prisma.service';
import { TenantAccessService } from '../auth/tenant-access.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { assertStaff } from '../auth/tenant.util';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { WalletService } from '../wallet/wallet.service';
import { revogarCredenciaisSemUnidade } from '../credenciais/credencial-morador-vigencia.util';

import { casaNomePessoa, casaUnidade } from '../common/busca-unidade.util';
import { chaveUnidade, normalizarBloco, rotuloBloco } from '../common/rotulo-bloco.util';
export interface CreateApartamentoDto {
  bloco?: string;
  apto: string;
  fracao?: string;
  qtd_vagas?: number;
  id_condominio: number;
}

/** Tamanho máximo do termo de busca de unidades. */
const BUSCA_MAX = 100;

@Injectable()
export class ApartamentosService {
  private readonly logger = new Logger(ApartamentosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantAccessService,
    private readonly auditoria: AuditoriaService,
    // Módulo Guarita: a unidade que some tira do Guarita os dispositivos de
    // quem morava nela. Opcional (specs antigos instanciam sem).
    @Optional() private readonly guarita?: GuaritaOperacoesService,
    // Carteira: unidade apagada anula os passes de quem ficou sem unidade. Opcional (specs antigos).
    @Optional() private readonly wallet?: WalletService,
    // F5 (11/12): revogação dos acessos de quem morava na unidade excluída. Resolvida sob demanda (o
    // serviço mora no AuthModule, que importa este módulo). Opcional: specs antigos instanciam sem.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** F5: o RevogarAcessosDoMoradorService, se registrado. */
  private revogador(): RevogarAcessosDoMoradorService | null {
    try {
      return this.moduleRef?.get(RevogarAcessosDoMoradorService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Rejeita unidades inválidas/fantasma no cadastro. "Apto 000 Bloco
   * Condominio" já entrou uma vez no banco e recebeu cobrança do job de
   * recorrência, poluindo a inadimplência — esta validação impede repetir.
   */
  private assertAptoValido(apto?: string | null, bloco?: string | null) {
    const aptoNorm = (apto ?? '').trim();
    const blocoNorm = (bloco ?? '').trim().toLowerCase();
    if (!aptoNorm) {
      throw new BadRequestException('Informe o número do apartamento.');
    }
    if (/^0+$/.test(aptoNorm)) {
      throw new BadRequestException(`"${aptoNorm}" não é um número de apartamento válido.`);
    }
    if (blocoNorm === 'condominio' || blocoNorm === 'condomínio') {
      throw new BadRequestException('"Condomínio" não pode ser usado como nome de bloco — informe o bloco real da unidade.');
    }
  }

  async findAll(idCondominio: number, search?: string) {
    if (!this.prisma.isConnected) {
      const mocks = [
        { id: 1, bloco: 'A', apto: '101', fracao: '0.0125', id_condominio: Number(idCondominio), qtdMoradores: 3 },
        { id: 2, bloco: 'A', apto: '102', fracao: '0.0125', id_condominio: Number(idCondominio), qtdMoradores: 2 },
        { id: 3, bloco: 'A', apto: '201', fracao: '0.0125', id_condominio: Number(idCondominio), qtdMoradores: 4 },
        { id: 4, bloco: 'B', apto: '101', fracao: '0.0150', id_condominio: Number(idCondominio), qtdMoradores: 1 },
        { id: 5, bloco: 'B', apto: '102', fracao: '0.0150', id_condominio: Number(idCondominio), qtdMoradores: 5 },
      ];

      if (search) return mocks.filter((a) => casaUnidade(search.slice(0, BUSCA_MAX), a.bloco, a.apto));
      return mocks;
    }

    const list = await this.prisma.apartamentos.findMany({
      where: {
        id_condominio: Number(idCondominio),
      },
      include: {
        users: { select: { id_user: true, user: { select: { name: true } } } },
      },
    });
    // A busca é feita aqui, e não com `contains` no banco: "b 104" é bloco B + apto 104 (nunca casaria
    // como um texto só) e, em memória, "%" e "_" não viram curinga e devolvem tudo. São poucas centenas
    // de unidades por condomínio.
    const termo = String(search ?? '').slice(0, BUSCA_MAX).trim();
    // Também pelo nome do morador (12/12, interfone do console: "vinicius" acha a unidade dele). Só os nomes
    // que casaram voltam, para a tela mostrar quem foi achado; a busca por bloco/apto não expõe nomes.
    const nomesQueCasam = (a: (typeof list)[number]): string[] => {
      if (!termo) return [];
      const nomes = a.users.map((u) => (u.user?.name ?? '').trim()).filter((n) => n && casaNomePessoa(termo, n));
      return [...new Set(nomes)].sort((x, y) => x.localeCompare(y, 'pt'));
    };
    const achadas = termo
      ? list.filter((a) => casaUnidade(termo, a.bloco, a.apto) || nomesQueCasam(a).length > 0)
      : list.slice();

    achadas.sort((a, b) => {
      if (a.bloco === b.bloco) {
        return (a.apto ?? '').localeCompare(b.apto ?? '', 'pt', { numeric: true });
      }
      return (a.bloco ?? '').localeCompare(b.bloco ?? '');
    });

    return achadas.map((a) => ({
      id: a.id,
      bloco: a.bloco,
      apto: a.apto,
      fracao: a.fracao,
      qtd_vagas: a.qtd_vagas ?? 0,
      id_condominio: a.id_condominio,
      // Contagem canônica = usuários distintos vinculados (Apartamentos_Users), igual ao modal/app.
      qtdMoradores: new Set(a.users.map((u) => u.id_user)).size,
      ...(termo && nomesQueCasam(a).length ? { moradoresEncontrados: nomesQueCasam(a) } : {}),
    }));
  }

  async findOne(id: number, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      return { id, bloco: 'A', apto: '101', fracao: null, id_condominio: 1, qtdMoradores: 2 };
    }

    const a = await this.prisma.apartamentos.findUnique({ where: { id: Number(id) } });
    if (!a) throw new NotFoundException(`Apartamento ${id} não encontrado`);
    await this.tenant.assertEntidade(a.id_condominio, user, `apartamento #${id}`);
    return a;
  }

  /**
   * A operadora (token `crm_admin`) age de propósito fora de qualquer tenant:
   * é ela quem cadastra as unidades do cliente pelo CRM. As checagens de
   * síndico/funcionário e de vínculo com o condomínio não se aplicam a ela —
   * quem autoriza é o CrmAdminGuard, na porta da rota.
   *
   * A checagem fica aqui, e não afrouxando assertStaff, porque aquele helper é
   * compartilhado por uma dezena de services de tenant: mexer nele abriria
   * agenda, áreas sociais e afins de uma vez só.
   *
   * A claim sozinha não basta — a mesma função está montada na rota de tenant,
   * sem o guard; só o CrmController passa `viaCrm`.
   */
  private viaOperadora(user?: JwtPayload, opcoes: { viaCrm?: boolean } = {}): boolean {
    return opcoes.viaCrm === true && (user as any)?.role === 'crm_admin';
  }

  async create(dto: CreateApartamentoDto, user?: JwtPayload, opcoes: { viaCrm?: boolean } = {}) {
    if (!this.viaOperadora(user, opcoes)) {
      assertStaff(user, 'cadastrar apartamento');
      await this.tenant.assertCondominio(dto.id_condominio, user);
      // assertStaff so garante "nao e morador". A flag e o que o sindico
      // desliga quando nao quer aquele funcionario mexendo em unidades.
      await this.tenant.assertPermissaoFuncionario(dto.id_condominio, 'apartamentos', user);
    }
    this.assertAptoValido(dto.apto, dto.bloco);
    if (!this.prisma.isConnected) {
      return {
        id: Date.now(),
        bloco: dto.bloco ?? null,
        apto: dto.apto,
        fracao: dto.fracao ?? null,
        id_condominio: dto.id_condominio,
        created_at: new Date(),
        updated_at: new Date(),
      };
    }

    // "Bloco A"/"A", "Lote 12"/"12" e "0101"/"101" são a mesma unidade: o @@unique do banco só pega texto idêntico.
    const doCondominio = await this.prisma.apartamentos.findMany({
      where: { id_condominio: Number(dto.id_condominio) },
      select: { id: true, bloco: true, apto: true },
    });
    const chaveNova = chaveUnidade(dto.bloco, dto.apto);
    const repetida = doCondominio.find((u) => chaveUnidade(u.bloco, u.apto) === chaveNova);
    if (repetida) {
      const nome = [repetida.bloco, repetida.apto].filter((x) => (x ?? '').toString().trim()).join(' ');
      throw new ConflictException(`Essa unidade já existe (${nome}).`);
    }

    try {
      return await this.prisma.apartamentos.create({
        data: {
          bloco: dto.bloco ?? null,
          apto: dto.apto,
          fracao: dto.fracao ?? null,
          qtd_vagas: Number(dto.qtd_vagas) || 0,
          id_condominio: dto.id_condominio,
        },
      });
    } catch (err: any) {
      // Existe `@@unique([id_condominio, bloco, apto])`, então duplicata é
      // barrada no banco — mas o erro cru do Prisma subia como 500 e a tela
      // mostrava um texto técnico. O operador precisa saber que a unidade já
      // existe, não que houve falha no servidor.
      if (err?.code === 'P2002') {
        const label = dto.bloco ? `Apto ${dto.apto} ${rotuloBloco(dto.bloco)}` : `Apto ${dto.apto}`;
        throw new BadRequestException(`${label} já está cadastrado neste condomínio.`);
      }
      this.logger.error(
        `[apartamentos.create] Falha: ${err?.message ?? err}`,
        err?.stack,
      );
      throw new BadRequestException(
        `Não foi possível cadastrar o apartamento. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }
  }

  async update(id: number, dto: Partial<CreateApartamentoDto>, user?: JwtPayload, opcoes: { viaCrm?: boolean } = {}) {
    if (!this.viaOperadora(user, opcoes)) assertStaff(user, 'editar apartamento');
    if (!this.prisma.isConnected) {
      return { success: true, id };
    }

    const atual = await this.prisma.apartamentos.findUnique({
      where: { id: Number(id) },
      select: { apto: true, bloco: true, id_condominio: true },
    });
    if (!atual) throw new NotFoundException(`Apartamento ${id} não encontrado`);
    if (!this.viaOperadora(user, opcoes)) {
      await this.tenant.assertEntidade(atual.id_condominio, user, `apartamento #${id}`);
      await this.tenant.assertPermissaoFuncionario(atual.id_condominio, 'apartamentos', user);
    }

    // Valida o estado FINAL da unidade (campo enviado ou valor atual) —
    // impede transformar uma unidade válida em fantasma via update parcial.
    if (dto.apto !== undefined || dto.bloco !== undefined) {
      this.assertAptoValido(dto.apto ?? atual.apto, dto.bloco ?? atual.bloco);
    }

    // Campo limpo (vazio/null) mantem o valor atual; so um inteiro >= 0 e gravado (antes virava 0 sem avisar).
    let qtdVagas: number | undefined;
    if (dto.qtd_vagas !== undefined && dto.qtd_vagas !== null && (dto.qtd_vagas as unknown) !== '') {
      qtdVagas = Number(dto.qtd_vagas);
      if (!Number.isInteger(qtdVagas) || qtdVagas < 0) {
        throw new BadRequestException('Quantidade de vagas inválida: informe um número inteiro igual ou maior que zero.');
      }
    }
    try {
      // Unidade e cadastro dos moradores dela na mesma transação: ou os dois mudam, ou nenhum.
      return await this.prisma.$transaction(async (tx) => {
        const atualizado = await tx.apartamentos.update({
          where: { id: Number(id) },
          data: {
            ...(dto.bloco !== undefined && { bloco: dto.bloco }),
            ...(dto.apto !== undefined && { apto: dto.apto }),
            ...(dto.fracao !== undefined && { fracao: dto.fracao }),
            ...(qtdVagas !== undefined && { qtd_vagas: qtdVagas }),
          },
        });
        await this.propagarRenomeParaMoradores(tx, Number(id), atual, atualizado);
        return atualizado;
      });
    } catch (err: any) {
      // Renomear para uma unidade que já existe cai no unique e caía aqui
      // como "não encontrado" — mensagem que manda o operador procurar o
      // problema no lugar errado. A existência já foi conferida acima.
      if (err?.code === 'P2002') {
        const apto = dto.apto ?? atual.apto;
        const bloco = dto.bloco ?? atual.bloco;
        const label = bloco ? `Apto ${apto} ${rotuloBloco(bloco)}` : `Apto ${apto}`;
        throw new BadRequestException(`${label} já está cadastrado neste condomínio.`);
      }
      this.logger.error(
        `[apartamentos.update] Falha ao atualizar ${id}: ${err?.message ?? err}`,
        err?.stack,
      );
      throw new BadRequestException(
        `Não foi possível salvar o apartamento. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }
  }

  /**
   * A unidade de cada linha de Moradores é o bloco/apto gravados nela (lista, edição, encomendas).
   * Renomeada a unidade, as linhas que estavam nela recebem o texto novo — sem isto deixavam de casar
   * com o vínculo. Linhas dos moradores vinculados: mesma chave do cadastro de moradores (bloco
   * normalizado, "Bloco A" = "A"; apto sem espaços nem caixa). Linhas sem conta (id_user nulo): só
   * pelo texto antigo EXATO, deste condomínio — "A"/101 e "Bloco A"/101 podem ser unidades diferentes.
   * A única equivalência é bloco nulo = '' (o cadastro grava `bloco || null`).
   */
  private async propagarRenomeParaMoradores(
    tx: any,
    idApto: number,
    antes: { apto: string | null; bloco: string | null; id_condominio: number },
    depois: { apto: string | null; bloco: string | null },
  ) {
    const chave = (bloco: string | null | undefined, apto: string | null | undefined) =>
      `${normalizarBloco(bloco)}|${(apto ?? '').trim().toLowerCase()}`;
    const chaveAntiga = chave(antes.bloco, antes.apto);
    if (chaveAntiga === chave(depois.bloco, depois.apto)) return;
    const vinculos: { id_user: number }[] = await tx.apartamentos_Users.findMany({
      where: { id_apto: idApto },
      select: { id_user: true },
    });
    const idsUsers = [...new Set(vinculos.map((v) => v.id_user))];
    const semBloco = (b: string | null | undefined) => b == null || b === '';
    const blocoAntigoIgual = (b: string | null) => (semBloco(antes.bloco) ? semBloco(b) : b === antes.bloco);
    const linhas: { id: number; id_user: number | null; bloco: string | null; apartamento: string | null }[] =
      await tx.moradores.findMany({
        where: {
          id_condominio: antes.id_condominio,
          OR: [
            ...(idsUsers.length > 0 ? [{ id_user: { in: idsUsers } }] : []),
            semBloco(antes.bloco)
              ? { id_user: null, apartamento: antes.apto, OR: [{ bloco: null }, { bloco: '' }] }
              : { id_user: null, bloco: antes.bloco, apartamento: antes.apto },
          ],
        },
        select: { id: true, id_user: true, bloco: true, apartamento: true },
      });
    const ids = linhas
      .filter((l) =>
        l.id_user == null
          ? blocoAntigoIgual(l.bloco) && l.apartamento === antes.apto
          : chave(l.bloco, l.apartamento) === chaveAntiga,
      )
      .map((l) => l.id);
    if (ids.length === 0) return;
    await tx.moradores.updateMany({
      where: { id: { in: ids } },
      data: { bloco: depois.bloco ?? null, apartamento: depois.apto ?? null },
    });
  }

  /**
   * Remove a unidade. Vínculos de morador, vagas, agendamentos de área e
   * mudanças são `onDelete: Cascade` e somem junto, em silêncio. Visitas
   * (caminho migrado) é a exceção: é `RESTRICT` — histórico de acesso físico
   * não pode sumir em cascata — então a remoção é recusada explicitamente
   * quando há visitas, em vez de deixar o delete estourar.
   *
   * Como não dá para desfazer o que cascateia, a exclusão passa a contar o
   * que vai levar embora e devolver isso na resposta, além de registrar na
   * auditoria. Sem esse rastro, "sumiram as vagas do 101" era impossível de
   * explicar depois — o módulo inteiro não tinha auditoria nenhuma, sendo o
   * único com uma operação em cascata desse tamanho.
   */
  async remove(id: number, user?: JwtPayload, opcoes: { viaCrm?: boolean } = {}) {
    if (!this.viaOperadora(user, opcoes)) assertStaff(user, 'remover apartamento');
    if (!this.prisma.isConnected) return { success: true };
    const atual = await this.prisma.apartamentos.findUnique({
      where: { id: Number(id) },
      select: { id_condominio: true, apto: true, bloco: true },
    });
    if (!atual) throw new NotFoundException(`Apartamento ${id} não encontrado`);
    if (!this.viaOperadora(user, opcoes)) {
      await this.tenant.assertEntidade(atual.id_condominio, user, `apartamento #${id}`);
      await this.tenant.assertPermissaoFuncionario(atual.id_condominio, 'apartamentos', user);
    }

    const migrado = pessoasMigrationEnabled(this.prisma);
    const [moradores, visitantes, vagas, agendamentos, mudancas] = await Promise.all([
      this.prisma.apartamentos_Users.count({ where: { id_apto: Number(id) } }),
      migrado
        ? this.prisma.visitas.count({ where: { id_apartamento: Number(id) } })
        : this.prisma.visitantes.count({ where: { id_apartamento: Number(id) } }),
      this.prisma.vagas.count({ where: { id_apartamento: Number(id) } }),
      this.prisma.areas_Sociais_Agendamentos.count({ where: { id_apartamento: Number(id) } }),
      this.prisma.mudancas.count({ where: { id_apartamento: Number(id) } }),
    ]);
    const arrastados = { moradores, visitantes, vagas, agendamentos, mudancas };

    // Visitas → Apartamentos é RESTRICT (histórico de acesso físico não pode
    // sumir em cascata, mesma política de Acessos_Facial). Diferente de
    // Visitantes → Apartamentos, que era CASCADE. Sem esta recusa explícita,
    // o .delete() abaixo estoura P2003 e o operador recebe um erro técnico
    // sem explicação nem caminho a seguir.
    if (migrado && visitantes > 0) {
      throw new ConflictException(
        `Este apartamento tem ${visitantes} visita(s) no histórico e não pode ser removido. ` +
          `O histórico de acesso não pode ser apagado em cascata.`,
      );
    }

    // Quem estava vinculado — a cascata leva o vínculo, mas o cadastro do
    // morador guarda bloco/apto em texto (usado por encomendas). Capturado
    // antes do delete para limpar depois.
    const vinculados = moradores > 0
      ? await this.prisma.apartamentos_Users.findMany({
          where: { id_apto: Number(id) },
          select: { id_user: true },
        })
      : [];

    // Módulo Guarita: tags dos moradores desta unidade, lidas ANTES do delete
    // (depois a unidade e o vínculo somem e o morador fica sem unidade).
    const tagsGuarita: number[] = [];
    if (this.guarita && vinculados.length > 0) {
      // Bloco vazio no Prestare aparece como null OU '' (os dois valem aqui).
      const semBloco = !String(atual.bloco ?? '').trim();
      const moradoresDaUnidade = await this.prisma.moradores.findMany({
        where: {
          id_condominio: atual.id_condominio,
          id_user: { in: [...new Set(vinculados.map((v) => v.id_user))] },
          apartamento: atual.apto,
          ...(semBloco ? { OR: [{ bloco: null }, { bloco: '' }] } : { bloco: atual.bloco }),
        },
        select: { id: true },
      });
      for (const m of moradoresDaUnidade) tagsGuarita.push(...(await this.guarita.tagsDoMorador(m.id)));
    }

    try {
      await this.prisma.apartamentos.delete({ where: { id: Number(id) } });
    } catch (err: any) {
      // O catch respondia sempre "não encontrado", mascarando a causa real —
      // mesmo padrão que escondia a violação de chave estrangeira em
      // visitantes. A existência já foi conferida acima.
      this.logger.error(
        `[apartamentos.remove] Falha ao excluir ${id}: ${err?.message ?? err}`,
        err?.stack,
      );
      throw new BadRequestException(
        `Não foi possível remover o apartamento. (${err?.code ?? err?.name ?? 'erro'})`,
      );
    }

    // Sem isto o ex-morador seguia "morando" no 101 para as encomendas: push
    // e contador casam por bloco/apto em texto, e um 101 recriado herdava ele.
    const idsUsers = [...new Set(vinculados.map((v) => v.id_user))];
    if (idsUsers.length > 0) {
      await this.prisma.moradores.updateMany({
        where: {
          id_condominio: atual.id_condominio,
          id_user: { in: idsUsers },
          apartamento: atual.apto,
          bloco: atual.bloco,
        },
        data: { bloco: null, apartamento: null },
      });
      // Quem ficou sem unidade neste condomínio perde o QR do app e o passe da carteira.
      await revogarCredenciaisSemUnidade(this.prisma as any, this.wallet, idsUsers, atual.id_condominio, this.logger);
      // F5 (11/12): o que cada um cadastrou para esta unidade (vagas, convites, veículos, prestadores) é
      // revogado; falha fica em Revogacoes_Pendentes para o tick refazer.
      const revogador = this.revogador();
      for (const idUser of idsUsers) {
        await revogador?.revogarUnidadesPerdidas(idUser, atual.id_condominio, [Number(id)], 'unidade excluída');
      }
    }

    const label = atual.bloco ? `Apto ${atual.apto} ${rotuloBloco(atual.bloco)}` : `Apto ${atual.apto}`;
    await this.auditoria.registrar({
      id_condominio: atual.id_condominio,
      usuario_nome: user?.nome ?? 'Sistema',
      acao: 'DELETE',
      modulo: 'apartamentos',
      entidade_id: Number(id),
      descricao:
        `Removeu ${label} e, em cascata, ${moradores} vínculo(s) de morador, ` +
        `${visitantes} visita(s), ${vagas} vaga(s), ${agendamentos} reserva(s) e ${mudancas} mudança(s)`,
      detalhes: { apartamento: { id: Number(id), apto: atual.apto, bloco: atual.bloco }, arrastados },
    });

    const guarita_remocoes =
      tagsGuarita.length && this.guarita ? await this.guarita.enfileirarRemocoes(tagsGuarita, user?.nome ?? 'Sistema') : 0;
    return tagsGuarita.length ? { success: true, arrastados, guarita_remocoes } : { success: true, arrastados };
  }

  /**
   * O que a sessão pode fazer com as unidades, pela mesma regra de create/update/remove/importBulk:
   * síndico, ou funcionário (inclusive no console por QR) com a flag `apartamentos`. A tela usa
   * para esconder os botões; a API continua decidindo em cada rota.
   */
  async acesso(idCondominio: number, user?: JwtPayload): Promise<{ gerenciar: boolean }> {
    try {
      assertStaff(user, 'gerenciar apartamentos');
      await this.tenant.assertPermissaoFuncionario(idCondominio, 'apartamentos', user);
      return { gerenciar: true };
    } catch (e) {
      if (e instanceof ForbiddenException) return { gerenciar: false };
      throw e;
    }
  }

  async importBulk(idCondominio: number, linhas: any[], user?: JwtPayload) {
    assertStaff(user, 'importar apartamentos em massa');
    await this.tenant.assertCondominio(idCondominio, user);
    // Mesma flag do cadastro unitário: sem ela, o funcionário criava unidades pela importação.
    await this.tenant.assertPermissaoFuncionario(idCondominio, 'apartamentos', user);
    const criados = [];
    const ignorados: { apto: string; bloco: string | null; motivo: string }[] = [];
    // Chaves das unidades já existentes e das criadas nesta planilha: "Bloco A"/101 = A/101.
    const chaves = new Set<string>();
    if (this.prisma.isConnected) {
      const existentes = await this.prisma.apartamentos.findMany({
        where: { id_condominio: Number(idCondominio) },
        select: { bloco: true, apto: true },
      });
      for (const u of existentes) chaves.add(chaveUnidade(u.bloco, u.apto));
    }
    for (const item of linhas) {
      const apto = item.apto?.toString() || item.lote?.toString();
      if (!apto) continue;
      const bloco = item.bloco?.toString() || item.quadra?.toString() || null;
      const fracao = item.fracao?.toString() || null;

      // Import em massa não aborta por uma linha inválida — pula e reporta.
      try {
        this.assertAptoValido(apto, bloco);
      } catch (err: any) {
        ignorados.push({ apto, bloco, motivo: err?.message ?? 'Unidade inválida' });
        continue;
      }

      try {
        if (this.prisma.isConnected) {
          const chave = chaveUnidade(bloco, apto);
          if (chaves.has(chave)) {
            ignorados.push({ apto, bloco, motivo: 'Unidade já cadastrada' });
            continue;
          }
          chaves.add(chave);

          const novo = await this.prisma.apartamentos.create({
            data: {
              bloco,
              apto,
              fracao,
              id_condominio: Number(idCondominio),
            },
          });
          criados.push(novo);
        } else {
          criados.push({
            id: Date.now() + Math.random(),
            bloco,
            apto,
            fracao,
            id_condominio: Number(idCondominio),
          });
        }
      } catch (err: any) {
        console.log('Erro ao importar apartamento:', apto, err?.message);
      }
    }
    return { ok: true, total: criados.length, criados, ignorados };
  }
}