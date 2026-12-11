import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from './jwt-payload.interface';
import { idUsuarioDoToken } from './usuario-do-token.util';
import { assertOperador, isOperador } from './tenant.util';
import { MSG_FUNCIONARIO_DESATIVADO, loginPortariaDesativadoNoCondominio } from './login-portaria-desativado.util';

/**
 * Uma das oito colunas de permissão da tabela `Funcionarios` — as mesmas que
 * o app lê com `getUserPermission(...)` para decidir o que mostrar na tela.
 */
export type PermissaoFuncionario =
  | 'areas_sociais'
  | 'comunicados'
  | 'ocorrencias'
  | 'manutencoes_programadas'
  | 'prestadores_servico'
  | 'agendar_mudanca'
  | 'cadastrar_visitante'
  | 'apartamentos';

/**
 * Token de funcionário do APP — o único papel que as flags de `Funcionarios`
 * limitam (ver `assertPermissaoFuncionario`). Síndico, morador e o operador
 * do console não dependem delas.
 */
export function ehFuncionarioDoApp(payload?: JwtPayload | null): payload is JwtPayload {
  if (!payload) return false;
  return (payload.typeAccess ?? payload.user?.typeAccess ?? '').toString().toLowerCase() === 'funcionario';
}

/**
 * Autorização de tenant "mobile-aware".
 *
 * Diferente do helper `assertSameTenant` (tenant.util.ts), que se auto-desliga
 * quando o JWT não tem `id_condominio` — e por isso NÃO protege a superfície
 * mobile (síndico e morador não carregam id_condominio no token) — este
 * serviço resolve o vínculo de verdade, consultando o banco quando preciso:
 *
 *  - Porteiro / portaria-web: id_condominio fixo no JWT → compara direto.
 *  - Síndico mobile: valida via Sindicos_Condominios.
 *  - Funcionário mobile: valida via Funcionarios (é da equipe do condomínio), nunca por e-mail.
 *  - Morador mobile: valida via Apartamentos_Users (tem apto no condomínio).
 *
 * Use `assertCondominio` quando o condomínio-alvo já é conhecido (veio da URL
 * ou do body), e `assertEntidade` passando o id_condominio carregado da
 * entidade que se quer ler/escrever.
 */
@Injectable()
export class TenantAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Garante que o usuário autenticado tem vínculo com `idCondominio`.
   * Sem payload (uso interno/sistema) não bloqueia.
   */
  async assertCondominio(idCondominio: number, payload?: JwtPayload): Promise<void> {
    if (!payload) return;

    const condId = Number(idCondominio);
    if (!condId || Number.isNaN(condId)) {
      throw new ForbiddenException('Acesso negado: condomínio inválido.');
    }

    // Token do CRM (sub = crm_admins.id) não pertence a condomínio nenhum: o sub dele não pode ser lido
    // como Users.id no ramo do morador. A operadora entra pelas rotas /crm (CrmAdminGuard).
    if ((payload as any).role === 'crm_admin') {
      throw new ForbiddenException('Acesso negado: sessão sem vínculo com este condomínio.');
    }
    // Operador da central (sub = Central_Operadores.id): mesma razão. Ele só entra pelas rotas /central.
    if (payload.papel === 'operador_central') {
      throw new ForbiddenException('Acesso negado: sessão sem vínculo com este condomínio.');
    }

    // Porteiro/portaria-web: condomínio fixo no token.
    if (payload.id_condominio) {
      if (payload.id_condominio !== condId) {
        throw new ForbiddenException('Acesso negado: condomínio inválido para esta sessão.');
      }
      return;
    }

    const userId = Number(payload.user?.id ?? payload.sub);
    if (!userId) {
      throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');
    }

    // Banco indisponível: não dá pra confirmar vínculo → nega por segurança.
    if (!this.prisma.isConnected) {
      throw new ForbiddenException('Acesso negado: não foi possível validar o vínculo.');
    }

    // Condomínio desativado no CRM derruba o vínculo: as consultas de vínculo abaixo exigem
    // `condominio.ativo = 1`, o mesmo corte que a web faz no login.
    const tipo = (payload.typeAccess ?? payload.user?.typeAccess ?? (payload as any).role ?? '').toString().toLowerCase();

    // M1 (11/12): não há papel "admin/superadmin/administrador" que libere todos os condomínios. Nenhum emissor de
    // token gera esses valores; o bypass era código morto que daria poder total a qualquer token futuro com eles.

    if (tipo === 'sindico' || (payload as any).is_sindico === 1 || payload.user?.is_sindico === 1) {
      const vinc = await this.prisma.sindicos_Condominios.findFirst({
        where: { id_user: userId, id_condominio: condId, condominio: { ativo: 1 } },
        select: { id: true },
      });
      if (vinc) return;

      // Não há fallback pela tabela Sindicos: ela guarda os dados pessoais do
      // síndico (nome, CPF, telefone) e NÃO tem id_condominio — quem liga
      // síndico a condomínio é só Sindicos_Condominios. A consulta que existia
      // aqui era impossível por construção e o Prisma a rejeitaria em runtime,
      // devolvendo 500 no lugar do 403 desta linha.
      throw new ForbiddenException('Acesso negado: você não administra este condomínio.');
    }

    // Funcionário mobile: o vínculo dele é ser da EQUIPE do condomínio, não
    // morar nele. Sem este ramo ele caía na regra do morador abaixo e levava
    // 403 em tudo que passa por aqui — inclusive o módulo financeiro inteiro.
    // Em produção, 4 dos 6 funcionários não têm apartamento (só passavam os
    // que por acaso também eram morador ou síndico).
    if (
      tipo === 'funcionario' ||
      tipo === 'porteiro' ||
      tipo === 'prestador' ||
      (payload as any).is_funcionario === 1 ||
      payload.user?.is_funcionario === 1
    ) {
      if (payload.id_condominio === condId) return;

      const vincFunc = await this.prisma.funcionarios.findFirst({
        where: { id_user: userId, id_condominio: condId, condominio: { ativo: 1 } },
        select: { id: true },
      });
      // Não há fallback por e-mail (Users.email = Funcionarios_Portaria.email): o e-mail de Users não é
      // verificado — o /sindico/signup é público —, então qualquer um que criasse conta com o e-mail de
      // um porteiro e obtivesse um token de funcionário em QUALQUER condomínio (o próprio, por exemplo)
      // passava a acessar o condomínio desse porteiro. O vínculo do funcionário do app é a linha em
      // Funcionarios, que o loginFuncionario e o cadastro do porteiro já criam.
      if (!vincFunc) throw new ForbiddenException('Acesso negado: você não trabalha neste condomínio.');

      // Login de portaria desativado na aba "Equipe da portaria": enquanto inativo, o vínculo de equipe daqui não
      // vale. Quem entrou neste ramo só pela flag is_funcionario (token de morador) segue para a regra do morador.
      if (!(await loginPortariaDesativadoNoCondominio(this.prisma, userId, condId))) return;
      if (ehFuncionarioDoApp(payload) || tipo === 'porteiro' || tipo === 'prestador') {
        throw new ForbiddenException(MSG_FUNCIONARIO_DESATIVADO);
      }
    }

    // Morador mobile: precisa ter ao menos um apartamento neste condomínio.
    const vinc = await this.prisma.apartamentos_Users.findFirst({
      where: { id_user: userId, apartamento: { id_condominio: condId, condominio: { ativo: 1 } } },
      select: { id_apto: true },
    });
    if (!vinc) {
      throw new ForbiddenException('Acesso negado: você não pertence a este condomínio.');
    }
  }

  /**
   * As oito flags de permissão da tabela `Funcionarios`. São exatamente as
   * que o app grava na sessão e consulta com `getUserPermission(...)`.
   */
  static readonly PERMISSOES: readonly PermissaoFuncionario[] = [
    'areas_sociais',
    'comunicados',
    'ocorrencias',
    'manutencoes_programadas',
    'prestadores_servico',
    'agendar_mudanca',
    'cadastrar_visitante',
    'apartamentos',
  ];

  /**
   * Exige que o FUNCIONÁRIO tenha a permissão do módulo ligada.
   *
   * A tabela `Funcionarios` tem um flag por área (`cadastrar_visitante`,
   * `prestadores_servico`, `ocorrencias`, `areas_sociais`…). O app respeita
   * esses flags — `getUserPermission('prestadores_servico') == 1` decide se o
   * botão aparece — mas o servidor nunca os consultava: eles eram enviados no
   * login e checados só na tela. Ou seja, autorização de cliente, que não é
   * autorização: bastava chamar a rota direto para contornar.
   *
   * Em produção isso não era teórico — há funcionário com os dois flags em 0,
   * deliberadamente restringido pelo síndico, que mesmo assim conseguia
   * cadastrar visitante e mexer em prestador pela API.
   *
   * Só se aplica a token de funcionário do APP. Morador e síndico têm regras
   * próprias, e o operador do console (Funcionarios_Portaria) é outra
   * entidade — a portaria existe para fazer exatamente isso.
   */
  async assertPermissaoFuncionario(
    idCondominio: number,
    permissao: PermissaoFuncionario,
    payload?: JwtPayload,
  ): Promise<void> {
    if (!ehFuncionarioDoApp(payload)) return;
    // F14 (11/12): banco fora NEGA o funcionário (falha fechada), como o assertOperadorCom.
    // Síndico e console saíram na linha de cima e não dependem disto.
    if (!this.prisma.isConnected) {
      throw new ForbiddenException('Acesso negado: não foi possível conferir a permissão do seu perfil.');
    }

    const userId = Number(payload.user?.id ?? payload.sub);
    if (!userId) throw new ForbiddenException('Acesso negado: sessão sem usuário válido.');

    const func = await this.prisma.funcionarios.findFirst({
      where: { id_user: userId, id_condominio: Number(idCondominio) },
      // Só a flag pedida: buscar um conjunto fixo era o bug — as seis colunas
      // de fora vinham undefined e caíam no `?? 0`, negando quem tinha acesso.
      select: { [permissao]: true } as Record<PermissaoFuncionario, true>,
    });
    if (!func) {
      throw new ForbiddenException('Acesso negado: você não trabalha neste condomínio.');
    }
    if (await loginPortariaDesativadoNoCondominio(this.prisma, userId, Number(idCondominio))) {
      throw new ForbiddenException(MSG_FUNCIONARIO_DESATIVADO);
    }
    // A flag pode chegar como 1, "1" ou true conforme o driver.
    const valor = (func as Record<string, unknown>)[permissao];
    if (valor !== true && Number(valor ?? 0) !== 1) {
      throw new ForbiddenException(
        'Acesso negado: seu perfil não tem permissão para esta área. Fale com o síndico.',
      );
    }
  }

  /**
   * `assertOperador` + a flag da ficha (auditoria IDOR 11/12, causa comum).
   *
   * `assertOperador` aceita qualquer funcionário do app como se fosse o console; as flags de `Funcionarios` eram
   * cobradas rota a rota e esquecidas em várias. Aqui as duas coisas andam juntas:
   *  - síndico e operador do console com login de portaria (sem typeAccess de funcionário) passam como hoje;
   *  - funcionário do app (inclusive a sessão de console aberta pelo QR, que carrega typeAccess 'Funcionario')
   *    só passa com a flag ligada na ficha daquele condomínio;
   *  - morador e sessão sem papel de operador: 403.
   * Diferente de `assertPermissaoFuncionario`, banco indisponível NEGA o funcionário (falha fechada).
   */
  async assertOperadorCom(
    idCondominio: number | null | undefined,
    permissao: PermissaoFuncionario,
    payload: JwtPayload | undefined,
    contexto = 'ação',
  ): Promise<void> {
    assertOperador(payload, contexto);
    if (!ehFuncionarioDoApp(payload)) return;
    if (!this.prisma.isConnected) {
      throw new ForbiddenException('Acesso negado: não foi possível conferir a permissão do seu perfil.');
    }
    if (idCondominio == null || !Number(idCondominio)) {
      throw new ForbiddenException(`Acesso negado: ${contexto} sem condomínio definido.`);
    }
    await this.assertPermissaoFuncionario(Number(idCondominio), permissao, payload);
  }

  /** Versão booleana de `assertOperadorCom`, para recortar dado pessoal em vez de recusar a leitura. */
  async podeOperadorCom(
    idCondominio: number | null | undefined,
    permissao: PermissaoFuncionario,
    payload: JwtPayload | undefined,
  ): Promise<boolean> {
    if (!isOperador(payload)) return false;
    try {
      await this.assertOperadorCom(idCondominio, permissao, payload);
      return true;
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  }

  /**
   * Recorte de ocorrências privadas para os leitores DERIVADOS (chat, linha do tempo, painel):
   * `null` = vê todas (síndico, operador do console, funcionário do app COM a flag `ocorrencias`);
   * número = só as públicas e as que esse Users.id abriu — o mesmo recorte de
   * `OcorrenciasService.findAll` para o funcionário do app SEM a flag.
   */
  async recorteOcorrenciasPrivadas(idCondominio: number, payload?: JwtPayload): Promise<number | null> {
    if (!ehFuncionarioDoApp(payload)) return null;
    try {
      await this.assertPermissaoFuncionario(idCondominio, 'ocorrencias', payload);
      return null;
    } catch (e) {
      if (e instanceof ForbiddenException) return idUsuarioDoToken(payload) ?? -1;
      throw e;
    }
  }

  /**
   * Atalho semântico para validar a posse de uma entidade já carregada:
   * passe o `id_condominio` da entidade (morador, encomenda, etc.).
   */
  async assertEntidade(
    entidadeCondId: number | null | undefined,
    payload?: JwtPayload,
    contexto = 'recurso',
  ): Promise<void> {
    if (entidadeCondId == null) {
      // Só barra se houver um usuário a quem responsabilizar.
      if (payload) throw new ForbiddenException(`Acesso negado: ${contexto} sem condomínio definido.`);
      return;
    }
    await this.assertCondominio(entidadeCondId, payload);
  }
}
