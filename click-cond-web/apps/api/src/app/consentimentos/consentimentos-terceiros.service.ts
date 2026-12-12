import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { POLITICA_VERSAO } from './consentimentos.service';
import { PessoasService } from '../pessoas/pessoas.service';

export type TipoPessoaTerceiro = 'visitante' | 'prestador';

export interface AlvoTerceiro {
  idCondominio: number;
  tipoPessoa: TipoPessoaTerceiro;
  idPessoa: number;
  doc?: string | null;
}

export interface DeclaracaoTerceiro extends AlvoTerceiro {
  /** O titular autorizou o uso da biometria facial. */
  biometria: boolean;
  /** O titular declarou ser maior de 18 anos. */
  maiorIdade: boolean;
  /** Users.id de quem colheu; nulo para o porteiro, que não tem conta. */
  declaradoPorId?: number | null;
  declaradoPorNome?: string | null;
  /** C06 (12/12): chamada do interfone e pedido ao morador em que a declaração foi colhida. */
  idChamada?: number | null;
  idPedido?: number | null;
  /** C06 (12/12): prova do sim dito à portaria virtual (JSON curto, falas mascaradas). */
  prova?: string | null;
  /**
   * C06 (12/12): versão do texto que o titular ouviu (ex.: a das perguntas da voz). Sem ela, a da
   * política do app (POLITICA_VERSAO).
   */
  versao?: string | null;
}

/** A versão gravada: a do texto ouvido, quando válida (cabe em VARCHAR 20); senão a da política. */
function versaoDaDeclaracao(v: string | null | undefined): string {
  return typeof v === 'string' && /^[\w.-]{1,20}$/.test(v) ? v : POLITICA_VERSAO;
}

function inteiroPositivo(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) > 0;
}

/**
 * Consentimento biométrico de quem NÃO tem conta no sistema.
 *
 * Morador e síndico passam pela tela de aceite do app e são cobertos por
 * `ConsentimentosService`. Visitante e prestador não passam por tela nenhuma:
 * quem cadastra é que declara ter colhido a autorização do titular, e sem essa
 * declaração o rosto não vai para o terminal.
 *
 * Tabela append-only, como a dos usuários: revogar é INSERT novo.
 */
@Injectable()
export class ConsentimentosTerceirosService {
  private readonly logger = new Logger(ConsentimentosTerceirosService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * A MESMA normalização da Pessoa (PessoasService.normalizarDoc): letras e
   * dígitos, sem pontuação, maiúsculas. "123.456.789-00" e "12345678900" são
   * a mesma pessoa; "AB123456" e "CD123456" (RG com letra) não — só dígitos
   * fundia os dois (onda DADOS, item 6). CPF continua igual ao que já está
   * gravado (só dígitos).
   */
  static normalizarDoc(doc?: string | null): string | null {
    return PessoasService.normalizarDoc(doc);
  }

  /**
   * A declaração mais recente sobre este titular, procurada pelo DOCUMENTO e
   * pelo par (tipo, id) — fica a mais recente das duas.
   *
   * O documento junta as visitas: `Visitantes` grava uma linha por visita, e a
   * pessoa que volta na semana seguinte é a mesma — obrigá-la a declarar de
   * novo a cada entrada transformaria a caixa em ruído. O (tipo, id) cobre a
   * declaração feita antes do documento existir (cadastro sem documento,
   * completado depois): só pelo documento ela sumia.
   */
  private async ultima(alvo: AlvoTerceiro) {
    const doc = ConsentimentosTerceirosService.normalizarDoc(alvo.doc);
    const buscas: object[] = [];
    if (doc) buscas.push({ doc });
    // O par (tipo, id) só vale para linhas sem documento: com documento diferente é outra pessoa
    // (ids de Visita, Pessoa e prestadores_servico se misturam) — revisão I2.
    if (alvo.idPessoa) buscas.push({ tipo_pessoa: alvo.tipoPessoa, id_pessoa: alvo.idPessoa, ...(doc ? { doc: null } : {}) });
    if (buscas.length === 0) return null;

    return this.prisma.consentimentos_Terceiros.findFirst({
      where: { id_condominio: alvo.idCondominio, OR: buscas },
      orderBy: [{ registrado_em: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * O titular autorizou o uso da biometria facial?
   *
   * Exige as DUAS coisas: autorização e maioridade declarada. São requisitos
   * independentes — o contrato veda biometria de menor de 18 ainda que o
   * responsável autorize, então uma não supre a outra.
   *
   * Responde `false` quando não há registro: ausência de consentimento não é
   * consentimento.
   */
  async autorizouBiometria(alvo: AlvoTerceiro): Promise<boolean> {
    if (!alvo?.idCondominio || !alvo?.idPessoa) return false;
    const ultima = await this.ultima(alvo);
    return ultima?.aceito === 1 && ultima?.maior_idade === 1;
  }

  /** Estado atual, para a tela mostrar o que já foi declarado. */
  async consultar(alvo: AlvoTerceiro) {
    const ultima = await this.ultima(alvo);
    return {
      declarado: !!ultima,
      biometria: ultima?.aceito === 1,
      maiorIdade: ultima?.maior_idade === 1,
      registrado_em: ultima?.registrado_em ?? null,
      declarado_por: ultima?.declarado_por_nome ?? null,
    };
  }

  /**
   * Lente segurança-LGPD (12/12): a prova é JSON (provaDoConsentimento) — nunca fatiada (o slice(0, 500) a
   * deixava ilegível). Cabe em 500 e lê → grava; senão a declaração grava sem ela, com log sem o conteúdo.
   */
  private provaQueCabe(prova: unknown): prova is string {
    if (typeof prova !== 'string' || !prova.trim()) return false;
    let lida = false;
    try {
      const o = JSON.parse(prova);
      lida = !!o && typeof o === 'object';
    } catch {
      lida = false;
    }
    if (prova.length <= 500 && lida) return true;
    this.logger.warn(`Declaração: prova do consentimento descartada (${prova.length > 500 ? `${prova.length} caracteres` : 'JSON ilegível'}).`);
    return false;
  }

  /** Grava a declaração. Sempre INSERT — nunca UPDATE. */
  async registrar(dados: DeclaracaoTerceiro) {
    const doc = ConsentimentosTerceirosService.normalizarDoc(dados.doc);

    await this.prisma.consentimentos_Terceiros.create({
      data: {
        id_condominio: dados.idCondominio,
        tipo_pessoa: dados.tipoPessoa,
        id_pessoa: dados.idPessoa,
        doc,
        versao: versaoDaDeclaracao(dados.versao),
        aceito: dados.biometria ? 1 : 0,
        maior_idade: dados.maiorIdade ? 1 : 0,
        declarado_por_id: dados.declaradoPorId ?? null,
        declarado_por_nome: dados.declaradoPorNome ?? null,
        registrado_em: new Date(),
        // Só quando veio: a API antiga (sem as colunas) nunca recebe estes campos.
        ...(inteiroPositivo(dados.idChamada) ? { id_chamada: dados.idChamada } : {}),
        ...(inteiroPositivo(dados.idPedido) ? { id_pedido: dados.idPedido } : {}),
        ...(this.provaQueCabe(dados.prova) ? { prova: dados.prova } : {}),
      },
    });

    this.logger.log(
      `Declaração de biometria (${dados.tipoPessoa} ${dados.idPessoa}, cond ${dados.idCondominio}): ` +
        `biometria=${dados.biometria}, maior_idade=${dados.maiorIdade}, por=${dados.declaradoPorNome ?? '-'}`,
    );

    return { ok: true, versao: versaoDaDeclaracao(dados.versao) };
  }

  // ===================== Convite por link =====================
  //
  // O visitante aceita, na página pública do convite, o uso da foto para o
  // reconhecimento facial e declara ser maior de idade. Nesse momento ainda
  // não existe Pessoa: o registro nasce com `id_pessoa = -idConvite` (marca
  // "pendente deste convite"). A busca de consentimento é por CPF (`ultima`),
  // então vale assim que a Pessoa for criada. Se a visita não for confirmada
  // — recusa ou expiração —, o registro é apagado junto com a foto, como a
  // página promete.

  async registrarConvite(p: { idCondominio: number; idConvite: number; tipoPessoa: TipoPessoaTerceiro; doc: string | null }) {
    return this.registrar({
      idCondominio: p.idCondominio,
      tipoPessoa: p.tipoPessoa,
      idPessoa: -Number(p.idConvite),
      doc: p.doc,
      biometria: true,
      maiorIdade: true,
      declaradoPorNome: 'Próprio titular (convite por link)',
    });
  }

  async conviteAutorizouBiometria(idConvite: number): Promise<boolean> {
    const r = await this.prisma.consentimentos_Terceiros.findFirst({
      where: { id_pessoa: -Number(idConvite), aceito: 1, maior_idade: 1 },
      select: { id: true },
    });
    return !!r;
  }

  async vincularConvite(idConvite: number, idPessoa: number) {
    await this.prisma.consentimentos_Terceiros.updateMany({
      where: { id_pessoa: -Number(idConvite) },
      data: { id_pessoa: Number(idPessoa) },
    });
  }

  async descartarConvite(idConvite: number) {
    await this.prisma.consentimentos_Terceiros.deleteMany({
      where: { id_pessoa: -Number(idConvite) },
    });
  }
}
