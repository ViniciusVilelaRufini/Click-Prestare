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

  /** Grava a declaração. Sempre INSERT — nunca UPDATE. */
  async registrar(dados: DeclaracaoTerceiro) {
    const doc = ConsentimentosTerceirosService.normalizarDoc(dados.doc);

    await this.prisma.consentimentos_Terceiros.create({
      data: {
        id_condominio: dados.idCondominio,
        tipo_pessoa: dados.tipoPessoa,
        id_pessoa: dados.idPessoa,
        doc,
        versao: POLITICA_VERSAO,
        aceito: dados.biometria ? 1 : 0,
        maior_idade: dados.maiorIdade ? 1 : 0,
        declarado_por_id: dados.declaradoPorId ?? null,
        declarado_por_nome: dados.declaradoPorNome ?? null,
        registrado_em: new Date(),
      },
    });

    this.logger.log(
      `Declaração de biometria (${dados.tipoPessoa} ${dados.idPessoa}, cond ${dados.idCondominio}): ` +
        `biometria=${dados.biometria}, maior_idade=${dados.maiorIdade}, por=${dados.declaradoPorNome ?? '-'}`,
    );

    return { ok: true, versao: POLITICA_VERSAO };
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
