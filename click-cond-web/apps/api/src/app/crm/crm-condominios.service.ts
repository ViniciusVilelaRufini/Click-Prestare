import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { momentoTrocaSenha } from '../auth/senha-alterada.util';
import { assertEmailNaoReservado } from '../common/email-reservado.util';
import { autorDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { usuarioTemVinculoEmOutroCondominio } from '../common/vinculos-usuario.util';
import { contaOrfaAutocriada, invalidarPosseDaConta } from '../common/adocao-conta.util';
import { MailService } from '../common/mail/mail.service';
import { StorageService } from '../common/storage/storage.service';
import { PASTA_FOTO_AVISO } from '../monitoramento/avisos/pasta-foto';
import { PREFIXOS_VARREDURA_FOTOS, apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FacialDeviceClientService } from '../facial/facial-device-client.service';
import { Molde3dService } from '../monitoramento/molde3d/molde3d.service';
import { FacialService } from '../facial/facial.service';
import { EMAIL_RE, proximoVencimento } from './crm-assinatura.util';

const MOTIVO_MAX = 500;
const MSG_EMAIL_DE_OUTRA_CONTA =
  'Este e-mail já pertence a outra conta. Confirme o endereço com o morador ou use outro e-mail.';
const MSG_LOGIN_DE_OUTRO_CADASTRO =
  'Este login também é usado por outro cadastro (outro morador, síndico ou funcionário). ' +
  'Corrigir aqui mudaria o acesso dessa outra pessoa. Peça ao titular que troque o e-mail pelo app, ' +
  'ou cadastre o morador de novo com o e-mail certo.';

/** "carlos@gmail.com" → "ca****@gmail.com" — a auditoria não guarda o e-mail inteiro. */
function mascararEmail(email: string): string {
  if (!email || !email.includes('@')) return email ? '****' : '';
  const [usuario, dominio] = email.split('@');
  if (usuario.length <= 2) return `${usuario.charAt(0)}*@${dominio}`;
  return `${usuario.substring(0, 2)}****@${dominio}`;
}

export interface VincularSindicoDto {
  nome: string;
  email: string;
  telefone?: string | null;
  documento?: string | null;
  substituirAtual?: boolean;
}

export interface CriarCondominioDto {
  nome: string;
  identificacao?: string | null;
  plano?: string | null;
  valorMensal?: number | null;
  diaVencimento?: number | null;
  /** Síndico inicial. Cria Users + Sindicos + vínculo, e devolve a senha gerada. */
  sindico?: {
    nome: string;
    email: string;
    telefone?: string | null;
    documento?: string | null;
    senha?: string | null;
  } | null;
  /** Geração de apartamentos em lote. Ex.: 2 blocos × 4 andares × 4 por andar. */
  apartamentos?: {
    blocos?: string[] | null;
    andares?: number | null;
    porAndar?: number | null;
  } | null;
}

/** O que a desativação congelou — devolvido para a UI confirmar o efeito. */
export interface ResumoDesativacao {
  moradores: number;
  funcionarios: number;
  terminais: number;
  apartamentos: number;
  /**
   * Decisão do dono (11/12): desativar tira TODOS os rostos dos aparelhos (contrato encerrado;
   * LGPD) — e os controles do Guarita. Os dados ficam no banco. Ausente nos specs antigos.
   */
  remocaoAparelhos?: {
    pedida: boolean;
    /** Resultado do pedido facial (roda em segundo plano), ou o motivo de não ter rodado. */
    facial?: unknown;
    /** Remoções de tag/controle do Guarita que entraram na fila. */
    guarita?: number;
    erro?: string;
  };
}

/** Valores gravados em `audit_logs` quando o condomínio é purgado (LGPD). */
const AUDITORIA_AUTOR_ANONIMIZADO = 'Anonimizado';
const AUDITORIA_DESCRICAO_ANONIMIZADA =
  'Registro anonimizado na exclusão definitiva do condomínio';

/**
 * Ciclo de vida comercial do condomínio no CRM: criação, desativação,
 * reativação e purga definitiva.
 *
 * A exclusão é deliberadamente em duas fases:
 *
 *   1. `desativar` corta o acesso na hora (o app já filtra `ativo = 0`, e aqui
 *      revogamos o token do agente local e desligamos os terminais) mas não
 *      apaga nada. Existe janela para desfazer.
 *   2. `purgar` remove de vez, e só aceita condomínio já desativado + o nome
 *      digitado por extenso. Antes de apagar qualquer linha, desprovisiona os
 *      rostos dos terminais — se a ordem se inverter, o sistema perde a lista
 *      de quem está gravado no aparelho e as pessoas continuam abrindo a porta
 *      do prédio para sempre, sem nada no banco para removê-las depois.
 *
 * Sobre contas: a cascata do banco cobre as 33 tabelas com `id_condominio`,
 * mas NÃO cobre `Users`. Apagar as contas junto é o que causou o incidente de
 * 30/06/2026 (um login que era síndico deste condomínio e funcionário de
 * outro foi destruído junto). Por isso a purga só apaga uma conta depois da
 * cascata, e apenas se ela tiver ficado sem nenhum vínculo em qualquer outro
 * condomínio.
 *
 * Sobre auditoria: `audit_logs` também fica fora da cascata (sem FK). A purga
 * anonimiza as linhas do condomínio — mantém data, ação, módulo e id da
 * entidade; apaga `detalhes`, e-mail e IP; troca autor e descrição por
 * marcadores — e só então grava a linha da própria exclusão, que permanece
 * íntegra. Desativar não anonimiza: o condomínio ainda pode ser reativado.
 */
@Injectable()
export class CrmCondominiosService {
  private readonly logger = new Logger(CrmCondominiosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly deviceClient: FacialDeviceClientService,
    // Global (StorageModule). Opcional para os specs antigos: sem ele, a purga não apaga as fotos.
    @Optional() private readonly storage?: StorageService,
    // Global (MailModule). Opcional para os specs antigos: a senha nova da conta órfã sai por ele.
    @Optional() private readonly mail?: MailService,
    // Exportado pelo FacialModule (importado pelo CrmModule). Desativar enfileira a remoção de
    // todos os rostos. Opcional para os specs antigos.
    @Optional() private readonly facial?: FacialService,
    // Molde 3D do Monitoramento. Opcional para os specs antigos.
    @Optional() private readonly moldes?: Molde3dService,
  ) {}

  // ════════════════════════ Criação ════════════════════════

  async criar(dto: CriarCondominioDto, operador: string) {
    const nome = (dto?.nome ?? '').trim();
    if (!nome) throw new BadRequestException('Informe o nome do condomínio.');
    // E-mail do síndico vira login da conta: o domínio das lápides de revogação é recusado.
    if (dto.sindico?.email) dto.sindico.email = dto.sindico.email.trim().toLowerCase();
    assertEmailNaoReservado(dto.sindico?.email);

    if (dto.sindico?.email) {
      const emailExistente = await this.prisma.users.findFirst({
        where: { OR: [{ email: dto.sindico.email }, { login: dto.sindico.email }] },
        select: { id: true },
      });
      // Login de portaria de outra pessoa: a mesma recusa (não diz que é de um porteiro).
      if (emailExistente || (await this.loginEmUsoNaPortaria(dto.sindico.email.trim()))) {
        throw new ConflictException(
          'Já existe uma conta com este e-mail. Cadastre o condomínio sem o acesso do síndico e use "Vincular síndico" no cadastro do cliente.',
        );
      }
    }

    const senhaSindico =
      dto.sindico?.senha?.trim() || this.gerarSenha();

    const resultado = await this.prisma.$transaction(async (tx) => {
      const cond = await tx.condominios.create({
        data: {
          nome,
          identificacao: dto.identificacao?.trim() || null,
          ativo: 1,
          // Criado pelo CRM já nasce aprovado: desativado depois é suspenso/churn, nunca "em análise".
          aprovado_em: new Date(),
        },
      });

      // Plano e mensalidade são da Prestare: vão para a assinatura, nunca para a cobrança
      // dos moradores (valor_condominio/categoria_padrao/dia_vencimento).
      const plano = dto.plano?.trim();
      if (plano) {
        const dataFim = proximoVencimento(Number(dto.diaVencimento ?? 10));
        await tx.assinaturas_Condominios.create({
          data: {
            id_condominio: cond.id,
            plano,
            valor: Number(dto.valorMensal ?? 0),
            data_ini: new Date(),
            data_fim: dataFim,
            email_user: dto.sindico?.email?.trim().toLowerCase() || 'sindico@clickprestare.com.br',
            plataforma: 'CRM',
            codigo: 'CRM-MANUAL',
            dias: 365,
          },
        });
        await tx.condominios.update({ where: { id: cond.id }, data: { vencimento: dataFim } });
      }

      // Apartamentos em lote. skipDuplicates protege a unique
      // (id_condominio, bloco, apto) se o operador repetir um bloco.
      const aptos = this.montarApartamentos(cond.id, dto.apartamentos);
      if (aptos.length) {
        await tx.apartamentos.createMany({ data: aptos, skipDuplicates: true });
      }

      let idUserSindico: number | null = null;
      if (dto.sindico?.nome && dto.sindico?.email) {
        const user = await this.criarContaSindico(tx, cond.id, {
          nome: dto.sindico.nome,
          email: dto.sindico.email,
          telefone: dto.sindico.telefone,
          documento: dto.sindico.documento,
          senha: senhaSindico,
        });
        idUserSindico = user.id;
      }

      return { cond, totalAptos: aptos.length, idUserSindico };
    });

    await this.auditoria.registrar({
      id_condominio: resultado.cond.id,
      usuario_nome: operador,
      acao: 'CREATE',
      modulo: 'crm-condominio',
      entidade_id: resultado.cond.id,
      descricao: `Condomínio "${nome}" criado pelo CRM`,
      detalhes: {
        apartamentos: resultado.totalAptos,
        sindico: dto.sindico?.email ?? null,
      },
    });

    return {
      id: resultado.cond.id,
      nome: resultado.cond.nome,
      apartamentosCriados: resultado.totalAptos,
      sindicoCriado: resultado.idUserSindico != null,
      // Devolvida uma única vez, para a UI mostrar/enviar ao síndico.
      senhaSindico: resultado.idUserSindico != null ? senhaSindico : null,
    };
  }

  /** Users (is_sindico 1, login = e-mail, bcrypt) + Sindicos + vínculo com o condomínio. */
  private async criarContaSindico(
    tx: any,
    idCondominio: number,
    s: { nome: string; email: string; telefone?: string | null; documento?: string | null; senha: string },
  ) {
    const user = await tx.users.create({
      data: {
        name: s.nome.trim(),
        email: s.email.trim(),
        login: s.email.trim(),
        password: await bcrypt.hash(s.senha, 10),
        phone: s.telefone?.trim() || null,
        cpf: s.documento?.trim() || null,
        is_sindico: 1,
      },
    });
    await tx.sindicos.create({
      data: {
        name: s.nome.trim(),
        email: s.email.trim(),
        phone: s.telefone?.trim() || null,
        doc_identification: s.documento?.trim() || null,
        id_user: user.id,
      },
    });
    await tx.sindicos_Condominios.create({
      data: { id_user: user.id, id_condominio: idCondominio },
    });
    return user as { id: number };
  }

  /**
   * Liga uma pessoa como síndico de um condomínio que já existe. Um síndico por condomínio:
   * trocar remove só o vínculo (Sindicos_Condominios) do anterior, a conta dele continua.
   * E-mail já cadastrado → liga a conta existente (sem tocar em moradores/apartamentos e sem senha).
   */
  async vincularSindico(
    idCondominio: number,
    dto: VincularSindicoDto,
    operador: JwtPayload | undefined,
  ) {
    const nome = (dto?.nome ?? '').trim();
    const email = (dto?.email ?? '').trim().toLowerCase();
    if (!nome) throw new BadRequestException('Informe o nome do síndico.');
    if (!email || email.length > 255 || !EMAIL_RE.test(email)) {
      throw new BadRequestException('Informe um e-mail válido.');
    }
    assertEmailNaoReservado(email);

    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { id: true, nome: true },
    });
    if (!cond) throw new NotFoundException('Condomínio não encontrado.');

    // Prioridade: e-mail primeiro, depois login (como no create de moradores).
    const colunasConta = { id: true, name: true, is_sindico: true, email: true, login: true, password: true } as const;
    const existente =
      (await this.prisma.users.findFirst({ where: { email }, select: colunasConta })) ??
      (await this.prisma.users.findFirst({ where: { login: email }, select: colunasConta }));
    if (!existente && (await this.loginEmUsoNaPortaria(email))) {
      throw new ConflictException(MSG_EMAIL_DE_OUTRA_CONTA);
    }

    const atual = await this.prisma.sindicos_Condominios.findFirst({
      where: { id_condominio: idCondominio },
      orderBy: { id: 'asc' },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (atual && existente && atual.id_user === existente.id) {
      throw new ConflictException('Essa pessoa já é síndica deste condomínio.');
    }
    const nomeAtual = atual?.user?.name ?? atual?.user?.email ?? 'síndico atual';
    if (atual && !dto.substituirAtual) {
      throw new ConflictException({
        message: `Este condomínio já tem síndico (${nomeAtual}). Confirme a substituição.`,
        code: 'SINDICO_EXISTENTE',
        nomeAtual,
      });
    }

    const senha = existente ? null : this.gerarSenha();
    // Conta com senha e sem vínculo em condomínio nenhum (a do /sindico/signup, sem prova de posse do e-mail):
    // ligar o papel de síndico a ela entregava o console a quem a criou. Só é ligada com senha nova enviada
    // ao e-mail da conta, sessões derrubadas e credenciais revogadas. O operador do CRM não recebe essa senha.
    const contaOrfa = !!existente && (await contaOrfaAutocriada(this.prisma as any, existente, idUsuarioDoToken(operador)));
    const senhaOrfa = contaOrfa ? this.gerarSenha() : null;
    let idUser: number;
    try {
      idUser = await this.prisma.$transaction(async (tx) => {
        if (atual) {
          // Só o vínculo de síndico deste condomínio; a conta do anterior continua.
          await tx.sindicos_Condominios.deleteMany({ where: { id_condominio: idCondominio } });
        }
        if (!existente) {
          const user = await this.criarContaSindico(tx, idCondominio, {
            nome,
            email,
            telefone: dto.telefone,
            documento: dto.documento,
            senha: senha as string,
          });
          return user.id;
        }
        if (senhaOrfa) {
          await invalidarPosseDaConta(
            tx,
            existente.id,
            await bcrypt.hash(senhaOrfa, 10),
            existente.is_sindico ? {} : { is_sindico: 1 },
          );
        } else if (!existente.is_sindico) {
          await tx.users.update({ where: { id: existente.id }, data: { is_sindico: 1 } });
        }
        const jaTemSindicos = await tx.sindicos.findFirst({
          where: { id_user: existente.id },
          select: { id: true },
        });
        if (!jaTemSindicos) {
          await tx.sindicos.create({
            data: {
              name: existente.name || nome,
              email,
              phone: dto.telefone?.trim() || null,
              doc_identification: dto.documento?.trim() || null,
              id_user: existente.id,
            },
          });
        }
        await tx.sindicos_Condominios.create({
          data: { id_user: existente.id, id_condominio: idCondominio },
        });
        return existente.id;
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        const alvo = [e?.meta?.target].flat().filter(Boolean).join(',');
        if (/email|login/i.test(alvo) && !/sindico|id_user|id_condominio/i.test(alvo)) {
          throw new ConflictException('Já existe outro usuário com este e-mail.');
        }
        throw new ConflictException('Essa pessoa já é síndica deste condomínio.');
      }
      throw e;
    }

    // A senha nova da conta órfã vai ao e-mail dela (o mesmo da busca). Falha no envio não desfaz o vínculo:
    // a posse anterior já caiu e o dono entra pelo "Esqueci a senha".
    let credenciaisEnviadas: boolean | undefined;
    if (senhaOrfa) {
      const destino = existente!.email || existente!.login || email;
      try {
        if (!this.mail) throw new Error('serviço de e-mail indisponível');
        await this.mail.sendForgotPassword(destino, senhaOrfa, 'Síndico');
        credenciaisEnviadas = true;
      } catch (err: any) {
        this.logger.warn(`Falha ao enviar a senha nova do síndico ${idUser}: ${err?.message ?? err}`);
        credenciaisEnviadas = false;
      }
    }

    await this.auditoria.registrar({
      id_condominio: idCondominio,
      usuario_nome:
        (operador as any)?.nome ?? (operador as any)?.user?.name ?? (operador as any)?.email ?? 'Admin CRM',
      acao: 'UPDATE',
      modulo: 'crm-condominio',
      entidade_id: idUser,
      descricao: `Síndico ${nome} vinculado a "${cond.nome}" pelo CRM`,
      detalhes: {
        email: mascararEmail(email),
        contaExistente: !!existente,
        anteriorRemovido: atual ? atual.id_user : null,
        ...(senhaOrfa && { senhaRedefinida: true }),
      },
    });

    return {
      id_user: idUser,
      contaExistente: !!existente,
      ...(credenciaisEnviadas !== undefined && { credenciais_enviadas: credenciaisEnviadas }),
      ...(existente ? { nomeConta: existente.name || nome } : {}),
      ...(senha ? { senhaSindico: senha } : {}),
      ...(atual ? { anteriorRemovido: { id_user: atual.id_user, nome: nomeAtual } } : {}),
    };
  }

  /**
   * Geração em lote de unidades num condomínio que já existe.
   * `skipDuplicates` deixa a operação repetível: rodar de novo para um bloco
   * novo não esbarra nas unidades já cadastradas.
   */
  async gerarApartamentos(
    idCondominio: number,
    cfg: { blocos: string[]; andares: number; porAndar: number },
    operador: string,
  ) {
    const cond = await this.prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { id: true, nome: true },
    });
    if (!cond) throw new NotFoundException('Condomínio não encontrado.');

    const linhas = this.montarApartamentos(idCondominio, cfg);
    if (!linhas.length) {
      throw new BadRequestException('Informe ao menos um bloco, os andares e as unidades por andar.');
    }

    const antes = await this.prisma.apartamentos.count({ where: { id_condominio: idCondominio } });
    await this.prisma.apartamentos.createMany({ data: linhas, skipDuplicates: true });
    const depois = await this.prisma.apartamentos.count({ where: { id_condominio: idCondominio } });
    const criados = depois - antes;

    await this.auditoria.registrar({
      id_condominio: idCondominio,
      usuario_nome: operador,
      acao: 'CREATE',
      modulo: 'apartamentos',
      entidade_id: idCondominio,
      descricao: `Gerou ${criados} unidade(s) em lote para "${cond.nome}" pelo CRM`,
      detalhes: { blocos: cfg.blocos, andares: cfg.andares, porAndar: cfg.porAndar, criados, repetidos: linhas.length - criados },
    });

    return { success: true, criados, repetidos: linhas.length - criados, total: depois };
  }

  /**
   * Redefine a senha do síndico do condomínio e devolve a nova em texto claro
   * — uma única vez, nesta resposta.
   *
   * Não existe "consultar a senha atual": o banco guarda bcrypt, que é
   * irreversível de propósito. Redefinir é a única operação possível, e é
   * também a mais segura: um vazamento do banco não entrega senha nenhuma.
   *
   * Se `novaSenha` vier vazia, uma é gerada. O hash é sempre bcrypt, nunca o
   * MD5 legado que ainda existe em contas antigas — o login aceita os dois e
   * migra no primeiro acesso, mas gravar MD5 novo seria andar para trás.
   */
  async redefinirSenhaSindico(
    idCondominio: number,
    novaSenha: string | null | undefined,
    operador: string,
  ) {
    const vinculo = await this.prisma.sindicos_Condominios.findFirst({
      where: { id_condominio: idCondominio },
      orderBy: { id: 'asc' },
      include: { user: { select: { id: true, name: true, email: true, login: true } } },
    });
    if (!vinculo?.user) {
      throw new NotFoundException('Este condomínio não tem síndico cadastrado.');
    }

    const senha = (novaSenha ?? '').trim() || this.gerarSenha();
    if (senha.length < 6) {
      throw new BadRequestException('A senha deve ter ao menos 6 caracteres.');
    }

    await this.prisma.users.update({
      where: { id: vinculo.user.id },
      // senha_alterada_em derruba os tokens emitidos antes (JwtStrategy).
      data: { password: await bcrypt.hash(senha, 10), senha_alterada_em: momentoTrocaSenha() },
    });

    await this.auditoria.registrar({
      id_condominio: idCondominio,
      usuario_nome: operador,
      acao: 'UPDATE',
      modulo: 'crm-condominio',
      entidade_id: vinculo.user.id,
      // A senha em si nunca entra na auditoria.
      descricao: `Senha do síndico ${vinculo.user.name ?? vinculo.user.email} redefinida pelo CRM`,
    });

    return {
      success: true,
      nome: vinculo.user.name,
      login: vinculo.user.login ?? vinculo.user.email,
      senha,
    };
  }

  /**
   * Suporte da Prestare: corrige o e-mail de acesso de um morador cadastrado
   * com o endereço digitado errado.
   *
   * Desde a varredura de segurança, síndico, funcionário e console não trocam
   * o `Users.email/login` da conta de outra pessoa (era tomada de conta). Sem
   * isto, "Enviar credenciais" e "Esqueci a senha" seguiam indo para o e-mail
   * errado. Aqui fica a única saída: só admin do CRM, com motivo e auditoria.
   *
   * Não gera nem envia senha: depois o morador usa "Esqueci a senha" ou a
   * portaria usa "Enviar credenciais", que agora chegam ao endereço certo.
   * As sessões antigas da conta caem pelo mesmo `senha_alterada_em` da
   * redefinição de senha (JwtStrategy recusa tokens com iat anterior).
   */
  async corrigirEmailAcessoMorador(
    idCondominio: number,
    idMorador: number,
    body: { email?: unknown; motivo?: unknown },
    admin: JwtPayload | undefined,
  ) {
    if ((admin as any)?.role !== 'crm_admin') {
      throw new ForbiddenException('Acesso restrito ao painel do CRM.');
    }

    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > 255 || !EMAIL_RE.test(email)) {
      throw new BadRequestException('Informe um e-mail válido.');
    }
    assertEmailNaoReservado(email);
    const motivo = typeof body?.motivo === 'string' ? body.motivo.trim() : '';
    if (!motivo) throw new BadRequestException('Informe o motivo da correção.');
    if (motivo.length > MOTIVO_MAX) {
      throw new BadRequestException(`O motivo deve ter no máximo ${MOTIVO_MAX} caracteres.`);
    }

    const morador = await this.prisma.moradores.findFirst({
      where: { id: idMorador, id_condominio: idCondominio },
      select: { id: true, nome: true, email: true, id_user: true },
    });
    if (!morador) throw new NotFoundException('Morador não encontrado neste condomínio.');

    // Conta à parte, não pela relação: morador legado com id_user = 0 faria a
    // relação obrigatória `user` estourar no Prisma.
    const conta = morador.id_user
      ? await this.prisma.users.findUnique({
          where: { id: morador.id_user },
          select: { id: true, email: true, login: true },
        })
      : null;
    const idUser = conta?.id ?? null;
    const emailAnterior = conta?.login ?? conta?.email ?? morador.email ?? '';

    // Vale também para morador sem conta: o cadastro não pode apontar para o
    // e-mail de login de outra pessoa.
    const outraConta = await this.prisma.users.findFirst({
      where: { ...(idUser ? { id: { not: idUser } } : {}), OR: [{ email }, { login: email }] },
      select: { id: true },
    });
    if (outraConta) throw new ConflictException(MSG_EMAIL_DE_OUTRA_CONTA);

    if (conta && (await this.contaTemOutroCadastro(conta, morador.id, idCondominio))) {
      throw new ConflictException(MSG_LOGIN_DE_OUTRO_CADASTRO);
    }
    // A conta passa a ter login = e-mail novo: não pode ser o login de portaria de outra pessoa.
    if (idUser && (await this.loginEmUsoNaPortaria(email))) {
      throw new ConflictException(MSG_EMAIL_DE_OUTRA_CONTA);
    }

    try {
      if (idUser) {
        await this.prisma.$transaction([
          this.prisma.users.update({
            where: { id: idUser },
            // senha_alterada_em: o mesmo corte de sessão da redefinição de senha.
            data: { email, login: email, senha_alterada_em: momentoTrocaSenha() },
          }),
          this.prisma.moradores.update({ where: { id: morador.id }, data: { email } }),
          // Link de "Esqueci a senha" pedido antes ainda valeria. 'funcionario'
          // fica de fora: lá id_conta é Funcionarios_Portaria.id, outra numeração.
          this.prisma.redefinicoes_Senha.updateMany({
            where: { id_conta: idUser, papel: { in: ['morador', 'sindico'] }, usado_em: null },
            data: { usado_em: new Date() },
          }),
        ]);
      } else {
        await this.prisma.moradores.update({ where: { id: morador.id }, data: { email } });
      }
    } catch (e: any) {
      // Corrida com outra conta gravando o mesmo e-mail: a unique do banco decide.
      if (e?.code === 'P2002') throw new ConflictException(MSG_EMAIL_DE_OUTRA_CONTA);
      throw e;
    }

    const autor = autorDoToken(admin);
    await this.auditoria.registrar({
      id_condominio: idCondominio,
      usuario_nome: (admin as any)?.nome ?? admin?.email ?? 'Admin CRM',
      usuario_email: admin?.email,
      autor_id: autor.autor_id,
      autor_tipo: autor.autor_tipo,
      acao: 'UPDATE',
      modulo: 'crm-morador',
      entidade_id: morador.id,
      descricao: `E-mail de acesso do morador ${morador.nome} corrigido pelo suporte (CRM)`,
      detalhes: {
        email_anterior: mascararEmail(emailAnterior),
        email_novo: mascararEmail(email),
        motivo,
        conta_atualizada: !!idUser,
        sessoes_encerradas: !!idUser,
      },
    });

    return { success: true, idMorador: morador.id, email, contaAtualizada: !!idUser };
  }

  /**
   * A conta tem qualquer cadastro além desta linha de morador? O saveMorador
   * reaproveita a Users pelo e-mail/CPF: um morador cadastrado com o e-mail de
   * outra pessoa fica ligado à conta DELA, e corrigir o login daqui entregaria
   * a conta dela (inclusive o papel de síndica de outro prédio) a quem pedir
   * "Esqueci a senha" no e-mail novo.
   */
  private async contaTemOutroCadastro(
    conta: { id: number; email: string | null; login: string | null },
    idMorador: number,
    idCondominio: number,
  ): Promise<boolean> {
    const logins = [...new Set([conta.login, conta.email].filter((v): v is string => !!v))];
    const [moradores, sindicos, sindicosCond, funcionarios, portaria] = await Promise.all([
      this.prisma.moradores.count({ where: { id_user: conta.id, id: { not: idMorador } } }),
      this.prisma.sindicos.count({ where: { id_user: conta.id } }),
      this.prisma.sindicos_Condominios.count({ where: { id_user: conta.id } }),
      this.prisma.funcionarios.count({ where: { id_user: conta.id } }),
      logins.length ? this.prisma.funcionarios_Portaria.count({ where: { login: { in: logins } } }) : 0,
    ]);
    if (moradores + sindicos + sindicosCond + funcionarios + portaria > 0) return true;
    // Cobre também a unidade (Apartamentos_Users) em outro condomínio.
    return usuarioTemVinculoEmOutroCondominio(this.prisma, conta.id, idCondominio);
  }

  /**
   * Funcionarios_Portaria.login é único só na própria tabela: um Users.login igual a ele mistura os
   * dois namespaces de login. Conferido antes de gravar login novo em Users.
   */
  private async loginEmUsoNaPortaria(login: string): Promise<boolean> {
    if (!login) return false;
    return (await this.prisma.funcionarios_Portaria.count({ where: { login } })) > 0;
  }

  /** Gera bloco × andar × unidade — ex.: bloco A, andar 3, unidade 2 → "302". */
  private montarApartamentos(
    idCondominio: number,
    cfg: CriarCondominioDto['apartamentos'],
  ): { id_condominio: number; bloco: string; apto: string }[] {
    if (!cfg) return [];
    const blocos = (cfg.blocos ?? []).map((b) => b.trim()).filter(Boolean);
    const andares = Number(cfg.andares ?? 0);
    const porAndar = Number(cfg.porAndar ?? 0);
    if (!blocos.length || andares <= 0 || porAndar <= 0) return [];

    // Teto de segurança: um dedo pesado no formulário não pode gerar 100 mil
    // linhas numa transação.
    const total = blocos.length * andares * porAndar;
    if (total > 2000) {
      throw new BadRequestException(
        `A combinação geraria ${total} apartamentos. Reduza os blocos, andares ou unidades por andar (máximo 2000).`,
      );
    }

    const linhas: { id_condominio: number; bloco: string; apto: string }[] = [];
    for (const bloco of blocos) {
      for (let andar = 1; andar <= andares; andar++) {
        for (let n = 1; n <= porAndar; n++) {
          linhas.push({
            id_condominio: idCondominio,
            bloco,
            apto: `${andar}${String(n).padStart(2, '0')}`,
          });
        }
      }
    }
    return linhas;
  }

  private gerarSenha(): string {
    const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(
      { length: 8 },
      () => alfabeto[Math.floor(Math.random() * alfabeto.length)],
    ).join('');
  }

  // ════════════════════ Desativação / reativação ════════════════════

  async desativar(id: number, motivo: string, operador: string): Promise<ResumoDesativacao> {
    const cond = await this.prisma.condominios.findUnique({ where: { id } });
    if (!cond) throw new NotFoundException('Condomínio não encontrado.');
    if (cond.ativo === 0) {
      throw new ConflictException('Este condomínio já está desativado.');
    }
    const justificativa = (motivo ?? '').trim();
    if (justificativa.length < 5) {
      throw new BadRequestException('Informe o motivo da desativação (mínimo 5 caracteres).');
    }

    const resumo = await this.contar(id);

    await this.prisma.$transaction([
      // ativo = 0 já derruba o agente para tudo que não é remoção: FacialService.resolveAgente
      // exige condomínio ativo, e o webhook_token dos terminais cai junto (ativo = 0 abaixo).
      // F1 (11/12): o agent_token FICA. resolveAgenteInativo o usa para entregar só as
      // remoções ao agente do condomínio desativado (zerado, a remoção nunca saía).
      // Reativar devolve o mesmo token, sem reconfigurar o agente em campo.
      this.prisma.condominios.update({
        where: { id },
        // Legado sem aprovado_em: desativar não pode virar "em análise" (autocadastro nunca aprovado).
        data: { ativo: 0, aprovado_em: cond.aprovado_em ?? new Date() },
      }),
      this.prisma.facial_Devices.updateMany({
        where: { id_condominio: id },
        data: { ativo: 0 },
      }),
    ]);

    resumo.remocaoAparelhos = await this.removerTodosDosAparelhos(id, operador);

    await this.auditoria.registrar({
      id_condominio: id,
      usuario_nome: operador,
      acao: 'DEACTIVATE',
      modulo: 'crm-condominio',
      entidade_id: id,
      descricao: `Condomínio "${cond.nome}" desativado — ${justificativa}`,
      detalhes: resumo,
    });

    return resumo;
  }

  /**
   * Decisão do dono (11/12): condomínio desativado = contrato encerrado. Todos os rostos (moradores,
   * funcionários, visitantes, pessoas e prestadores) saem dos aparelhos, sem apagar nada do banco.
   *
   * Roda DEPOIS de gravar `ativo = 0`: o caminho de remoção (DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO)
   * alcança o aparelho desligado de condomínio inativo, e o agente desse condomínio segue atendido
   * só para remoções (resolveAgenteInativo/pollCondominioInativo). `keepFaceId`: o face_id fica e o
   * status vira 'pending' — reativar devolve os rostos pelo tickSyncRetry. Nunca derruba a desativação.
   */
  private async removerTodosDosAparelhos(
    id: number,
    operador: string,
  ): Promise<NonNullable<ResumoDesativacao['remocaoAparelhos']>> {
    if (!this.facial) return { pedida: false, erro: 'serviço facial indisponível' };
    try {
      const facial = await this.facial.unsyncAllForCondominio(id, { keepFaceId: true });
      return { pedida: true, facial };
    } catch (e: any) {
      this.logger.error(`Desativação do condomínio ${id}: remoção dos rostos falhou: ${e?.message ?? e}`);
      return { pedida: false, erro: String(e?.message ?? e) };
    }
  }

  async reativar(id: number, operador: string) {
    const cond = await this.prisma.condominios.findUnique({ where: { id } });
    if (!cond) throw new NotFoundException('Condomínio não encontrado.');
    if (cond.ativo === 1) {
      throw new ConflictException('Este condomínio já está ativo.');
    }

    await this.prisma.$transaction([
      // reativar é também a aprovação do autocadastro: aprovado_em só é gravado na 1ª vez.
      this.prisma.condominios.update({
        where: { id },
        data: cond.aprovado_em ? { ativo: 1 } : { ativo: 1, aprovado_em: new Date() },
      }),
      this.prisma.facial_Devices.updateMany({
        where: { id_condominio: id },
        data: { ativo: 1 },
      }),
    ]);

    await this.auditoria.registrar({
      id_condominio: id,
      usuario_nome: operador,
      acao: 'REACTIVATE',
      modulo: 'crm-condominio',
      entidade_id: id,
      descricao: `Condomínio "${cond.nome}" reativado`,
    });

    // O agent_token é regerado sob demanda no próximo download de config.
    return { success: true, nome: cond.nome };
  }

  private async contar(id: number): Promise<ResumoDesativacao> {
    const [moradores, funcionarios, terminais, apartamentos] = await Promise.all([
      this.prisma.moradores.count({ where: { id_condominio: id } }),
      this.prisma.funcionarios.count({ where: { id_condominio: id } }),
      this.prisma.facial_Devices.count({ where: { id_condominio: id } }),
      this.prisma.apartamentos.count({ where: { id_condominio: id } }),
    ]);
    return { moradores, funcionarios, terminais, apartamentos };
  }

  // ════════════════════════ Purga ════════════════════════

  async purgar(
    id: number,
    confirmacaoNome: string,
    operador: string,
    opcoes?: { purgarHistoricoAcessos?: boolean },
  ) {
    const cond = await this.prisma.condominios.findUnique({ where: { id } });
    if (!cond) throw new NotFoundException('Condomínio não encontrado.');

    if (cond.ativo !== 0) {
      throw new ConflictException(
        'Desative o condomínio antes de excluir definitivamente. A desativação já corta o acesso e dá margem para desfazer.',
      );
    }
    if ((confirmacaoNome ?? '').trim() !== cond.nome.trim()) {
      throw new BadRequestException(
        'O nome digitado não confere com o nome do condomínio.',
      );
    }

    // fk_acfac_cond agora é RESTRICT (antes CASCADE): o Prisma vai recusar o
    // delete do condomínio se sobrar qualquer linha em Acessos_Facial. Conferir
    // ANTES de mexer em qualquer coisa — em especial antes de limparTerminais,
    // que é destrutivo, irreversível e não-transacional. Se abortarmos depois
    // dele, os rostos já foram apagados dos aparelhos e o condomínio continua
    // existindo: ninguém entra em lugar nenhum e nada foi resolvido.
    const totalAcessos = await this.prisma.acessos_Facial.count({
      where: { id_condominio: id },
    });
    const purgarHistorico = opcoes?.purgarHistoricoAcessos === true;
    if (totalAcessos > 0 && !purgarHistorico) {
      throw new ConflictException(
        `Este condomínio tem ${totalAcessos} evento(s) de acesso registrado(s) em Acessos_Facial e não pode ser excluído enquanto esse histórico existir. ` +
          'Para excluir mesmo assim, repita a operação enviando purgarHistoricoAcessos=true — isso apaga o histórico de acessos junto, de forma irreversível.',
      );
    }

    const resumo = await this.contar(id);

    // 1. Rostos fora dos terminais ANTES de tocar no banco.
    const facial = await this.limparTerminais(id);

    // 2. Contas candidatas — decididas antes, apagadas depois da cascata.
    const candidatos = await this.usuariosVinculados(id);
    const fotosDoCondominio = await this.fotosDoCondominio(id);

    // 3. A cascata do banco leva as tabelas com id_condominio — exceto
    // Acessos_Facial (RESTRICT) e Moradores: id_condominio é anulável e
    // fk_mor_cond é SET NULL, então o cadastro (nome, CPF, fotos, tag, QR)
    // sobrevivia órfão. Vagas, Moradores e (se pedido) o histórico saem
    // explicitamente na MESMA transação do
    // delete do condomínio (tudo ou nada). O histórico de acessos só quando
    // o operador pediu; senão o delete já teria sido recusado acima.
    await this.prisma.$transaction([
      // Vagas já morrem na cascata de fk_vaga_cond, mas fk_vaga_benef
      // (id_morador_beneficiario → Moradores) é RESTRICT e barraria o delete
      // dos Moradores logo abaixo: saem primeiro.
      this.prisma.vagas.deleteMany({ where: { id_condominio: id } }),
      this.prisma.moradores.deleteMany({ where: { id_condominio: id } }),
      ...(purgarHistorico && totalAcessos > 0
        ? [this.prisma.acessos_Facial.deleteMany({ where: { id_condominio: id } })]
        : []),
      // Sem FK para Condominios (a cascata não os alcança): conversas do assistente IA, trechos
      // indexados do RAG e fechamentos do livro caixa sobreviviam à exclusão definitiva.
      // Crm_Faturas e Crm_Disparos ficam de propósito: são o faturamento da Prestare.
      this.prisma.chat_Ia_Historico.deleteMany({ where: { id_condominio: id } }),
      this.prisma.rag_Embeddings.deleteMany({ where: { id_condominio: id } }),
      this.prisma.fechamentoMensal.deleteMany({ where: { id_condominio: id } }),
      this.prisma.condominios.delete({ where: { id } }),
    ]);

    // 4. Só agora: apaga as contas que ficaram sem QUALQUER vínculo.
    const contasRemovidas = await this.removerContasOrfas(candidatos);

    // 4b. Fotos dos cadastros apagados: só as que mais nada no banco referencia. C10 (12/12): antes só
    // as de morador; Pessoas, Visitantes, prestadores e o interfone caíam na cascata e o arquivo ficava.
    await apagarFotosSemReferencia(this.prisma, this.storage, fotosDoCondominio, [...PREFIXOS_VARREDURA_FOTOS, PASTA_FOTO_AVISO], this.logger);
    await this.moldes?.apagarDoCondominio(id);

    // 5. LGPD: audit_logs não tem FK, a cascata não a alcança. Anonimiza o que
    // já existe ANTES de gravar a linha da exclusão, para que essa (operador
    // do CRM + contagens) seja a única a ficar íntegra.
    const auditoriaAnonimizada = await this.anonimizarAuditoria(id);
    const auditoriaAnonimizacaoFalhou = auditoriaAnonimizada === null;

    // O resumo abaixo só pode carregar contagens, flags e nomes de terminal —
    // nada de nome, e-mail ou documento de morador: esta linha não é
    // anonimizada.
    await this.auditoria.registrar({
      id_condominio: id,
      usuario_nome: operador,
      acao: 'DELETE',
      modulo: 'crm-condominio',
      entidade_id: id,
      descricao:
        `Condomínio "${cond.nome}" excluído definitivamente pelo CRM` +
        (auditoriaAnonimizacaoFalhou
          ? ' — ATENÇÃO: a anonimização da auditoria falhou e precisa ser refeita'
          : ''),
      detalhes: {
        ...resumo,
        contasRemovidas,
        contasPreservadas: candidatos.length - contasRemovidas,
        terminaisLimpos: facial.limpos,
        terminaisComFalha: facial.falhas,
        historicoAcessosPurgado: purgarHistorico && totalAcessos > 0,
        eventosAcessoRemovidos: purgarHistorico ? totalAcessos : 0,
        auditoriaAnonimizada,
        auditoriaAnonimizacaoFalhou,
      },
    });

    return {
      success: true,
      nome: cond.nome,
      ...resumo,
      contasRemovidas,
      contasPreservadas: candidatos.length - contasRemovidas,
      terminaisLimpos: facial.limpos,
      terminaisComFalha: facial.falhas,
      /** Linhas de audit_logs anonimizadas; `null` quando a anonimização falhou. */
      auditoriaAnonimizada,
      auditoriaAnonimizacaoFalhou,
    };
  }

  /**
   * Tira os dados pessoais das linhas de auditoria de um condomínio já
   * purgado, mantendo a trilha: data, ação, módulo e id da entidade ficam.
   *
   * Devolve quantas linhas foram alteradas, ou `null` se falhou. Nunca lança:
   * quando isto roda o condomínio já foi apagado e não há o que desfazer — a
   * falha tem de chegar ao operador pelo retorno de `purgar` e pela linha da
   * exclusão, não derrubar a resposta.
   */
  private async anonimizarAuditoria(idCondominio: number): Promise<number | null> {
    try {
      const { count } = await this.prisma.auditLog.updateMany({
        where: { id_condominio: idCondominio },
        data: {
          usuario_nome: AUDITORIA_AUTOR_ANONIMIZADO, // NOT NULL: marcador
          usuario_email: null,
          // Contas sem outro vínculo são apagadas, mas as preservadas seguem
          // existindo: o id continuaria apontando para uma pessoa.
          autor_id: null,
          autor_tipo: null,
          ip: null,
          detalhes: null,
          descricao: AUDITORIA_DESCRICAO_ANONIMIZADA,
        },
      });
      return count;
    } catch (e: any) {
      this.logger.error(
        `Condomínio ${idCondominio} purgado, mas a anonimização de audit_logs falhou: ${e?.message}`,
      );
      return null;
    }
  }

  /**
   * Apaga todos os rostos gravados nos terminais do condomínio.
   * Best-effort por aparelho: um terminal offline não pode travar a exclusão,
   * mas volta na resposta para o operador saber que aquele equipamento ainda
   * tem gente cadastrada e precisa ser limpo na mão (ou reinicializado).
   */
  private async limparTerminais(idCondominio: number) {
    let limpos = 0;
    const falhas: string[] = [];

    const devices = await this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio },
    });

    for (const device of devices) {
      try {
        const ids = await this.deviceClient.listUserIds(device as any);
        if (ids.length) {
          await this.deviceClient.removeUsers(device as any, ids);
        }
        limpos++;
      } catch (e: any) {
        this.logger.error(
          `Falha ao limpar rostos do terminal ${device.id} (${device.nome}): ${e?.message}`,
        );
        falhas.push(device.nome ?? `#${device.id}`);
      }
    }

    return { limpos, falhas };
  }

  /**
   * URLs de foto de pessoas do condomínio (lidas antes do delete): moradores, Pessoas, Visitantes,
   * prestadores e as fotos do interfone, que a cascata leva junto. Tabela que falhar na leitura fica de
   * fora (a varredura diária de órfãos apaga o arquivo depois).
   */
  private async fotosDoCondominio(idCondominio: number): Promise<string[]> {
    const where = { id_condominio: idCondominio };
    const comFotos = { foto_pessoa: true, foto_documento: true } as const;
    const p: any = this.prisma;
    const leituras: Array<Promise<Array<Record<string, string | null>>>> = [
      p.moradores.findMany({ where, select: comFotos }),
      p.pessoas?.findMany({ where, select: comFotos }),
      p.visitantes?.findMany({ where, select: comFotos }),
      p.prestadores_servico?.findMany({ where, select: comFotos }),
      p.interfone_Chamadas?.findMany({ where: { ...where, foto: { not: null } }, select: { foto: true } }),
      p.interfone_Pedidos?.findMany({ where: { ...where, foto: { not: null } }, select: { foto: true } }),
      p.monitoramento_Avisos?.findMany({ where: { ...where, foto: { not: null } }, select: { foto: true } }),
    ];
    const urls = new Set<string>();
    for (const r of await Promise.allSettled(leituras.map((l) => Promise.resolve(l ?? [])))) {
      if (r.status !== 'fulfilled') {
        this.logger.warn(`Purga: fotos de uma tabela não lidas (ficam para a varredura): ${(r.reason as any)?.message ?? r.reason}`);
        continue;
      }
      for (const linha of r.value ?? []) {
        for (const u of Object.values(linha ?? {})) if (typeof u === 'string' && u) urls.add(u);
      }
    }
    return [...urls];
  }

  /** Todo Users com algum papel neste condomínio (síndico, morador, funcionário). */
  private async usuariosVinculados(idCondominio: number): Promise<number[]> {
    const [sindicos, moradores, funcionarios, aptoUsers] = await Promise.all([
      this.prisma.sindicos_Condominios.findMany({
        where: { id_condominio: idCondominio },
        select: { id_user: true },
      }),
      this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio },
        select: { id_user: true },
      }),
      this.prisma.funcionarios.findMany({
        where: { id_condominio: idCondominio },
        select: { id_user: true },
      }),
      this.prisma.apartamentos_Users.findMany({
        where: { apartamento: { id_condominio: idCondominio } },
        select: { id_user: true },
      }),
    ]);

    const ids = new Set<number>();
    for (const lista of [sindicos, moradores, funcionarios, aptoUsers]) {
      for (const r of lista as { id_user: number | null }[]) {
        if (r.id_user != null) ids.add(r.id_user);
      }
    }
    return [...ids];
  }

  /**
   * Apaga apenas as contas que, depois da cascata, não sobraram vinculadas a
   * nenhum condomínio. É aqui que mora a proteção contra o incidente de
   * shared-email: quem for síndico ou funcionário de outro prédio permanece.
   */
  private async removerContasOrfas(candidatos: number[]): Promise<number> {
    let removidas = 0;

    for (const idUser of candidatos) {
      const [sindico, morador, funcionario, aptoUser] = await Promise.all([
        this.prisma.sindicos_Condominios.count({ where: { id_user: idUser } }),
        // Linha órfã (id_condominio NULL, sobra de purga antiga via fk SET NULL) não é vínculo:
        // apagada a conta, a cascata de fk_mor_user leva a órfã junto.
        this.prisma.moradores.count({ where: { id_user: idUser, id_condominio: { not: null } } }),
        this.prisma.funcionarios.count({ where: { id_user: idUser } }),
        this.prisma.apartamentos_Users.count({ where: { id_user: idUser } }),
      ]);

      if (sindico + morador + funcionario + aptoUser > 0) continue;

      try {
        await this.prisma.users.delete({ where: { id: idUser } });
        removidas++;
      } catch (e: any) {
        // Uma conta que não sai (FK residual de outro módulo) não pode
        // derrubar a exclusão inteira — o condomínio já foi apagado.
        this.logger.warn(`Conta ${idUser} não pôde ser removida: ${e?.message}`);
      }
    }

    return removidas;
  }
}
