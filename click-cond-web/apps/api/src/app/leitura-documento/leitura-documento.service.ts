import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IaClient } from '../chat-ia/ia.client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { TenantAccessService } from '../auth/tenant-access.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { isOperador } from '../auth/tenant.util';
import { autorDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { COTA_DOCUMENTO_CONDOMINIO_DIA, consumirCotaDiaria, limiteCota } from '../common/cota-ia';
import { normalizarTipoVinculo } from '../common/tipo-vinculo.util';
import {
  extrairLeituraDocumento,
  INSTRUCAO_DOCUMENTO,
  PROMPT_DOCUMENTO,
  respostaDocumentoVazia,
  type RespostaLeituraDocumento,
  type TipoDocumento,
} from './ler-documento';

/** Prazo da chamada à IA; passou, a leitura volta vazia e o porteiro preenche à mão. */
export const PRAZO_LEITURA_DOCUMENTO_MS = 20000;
/** Tamanho máximo da foto do documento (decodificada ou lida do bucket). */
export const LIMITE_IMAGEM_DOCUMENTO = 5 * 1024 * 1024;
/**
 * Modelo de visão da leitura, com inferência só em sa-east-1 (on-demand regional): o documento
 * não sai do Brasil, então nada de perfil `global.`. Chamado pela Converse API. Sobrescreve:
 * DOCUMENTO_MODELO_ID (alternativas regionais com imagem, 17/12: google.gemma-3-27b-it,
 * mistral.mistral-large-3-675b-instruct, nvidia.nemotron-nano-12b-v2).
 */
export const MODELO_DOCUMENTO_PADRAO = 'qwen.qwen3-vl-235b-a22b';

const MSG_IMAGEM = 'Envie a foto do documento como imagem (jpeg, png ou webp).';
const MSG_TAMANHO = 'A foto passa de 5 MB.';
const MSG_PAPEL = 'Leitura de documento só no cadastro de dependente da sua unidade.';
const MSG_INDISPONIVEL = 'Leitura de documento indisponível';

/** Prefixos de perfil de inferência entre regiões: com eles a requisição pode sair de sa-east-1. */
const PERFIL_ENTRE_REGIOES = /^(global|us|us-gov|eu|apac|jp|au|ca|sa)\./i;
/** Id de modelo de base (`provedor.modelo`); ARN, perfil e qualquer outra forma ficam de fora. */
const ID_MODELO_PERMITIDO = /^[a-z0-9-]+\.[a-z0-9.:-]+$/;

const ROTULO_TIPO: Record<TipoDocumento, string> = { rg: 'RG', cnh: 'CNH', cin: 'CIN', outro: 'outro' };

/**
 * Modelo regional configurado, ou null (vazio, ARN, perfil entre regiões ou fora da forma
 * `provedor.modelo`): aí a rota responde 503.
 */
export function modeloDocumento(): string | null {
  const modelo = (process.env['DOCUMENTO_MODELO_ID'] ?? MODELO_DOCUMENTO_PADRAO).trim();
  if (!ID_MODELO_PERMITIDO.test(modelo) || modelo.startsWith('arn:')) return null;
  return PERFIL_ENTRE_REGIOES.test(modelo) ? null : modelo;
}

/** Tipo da imagem pelos primeiros bytes (jpeg, png ou webp); null para o resto. */
function tipoPelosBytes(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Leitura da foto do documento (RG, CNH, CIN) para preencher o cadastro. Não grava nada além de
 * uma linha de auditoria sem dados: a imagem e os campos lidos nunca vão a log nem ao audit_logs.
 */
@Injectable()
export class LeituraDocumentoService {
  private readonly logger = new Logger(LeituraDocumentoService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly auditoria: AuditoriaService,
    private readonly tenant: TenantAccessService,
    @Optional() private readonly ia?: IaClient,
  ) {
    this.estado = new EstadoCompartilhado(prisma);
  }

  async ler(
    idCondominio: number,
    user: JwtPayload,
    body: { imagem?: unknown; id_apartamento?: unknown },
  ): Promise<RespostaLeituraDocumento> {
    // 1. Tenant.
    await this.tenant.assertCondominio(idCondominio, user);

    // 2. Papel: operador, ou morador proprietário da unidade deste condomínio.
    const operador = isOperador(user);
    if (!operador) await this.exigirProprietario(idCondominio, user, body?.id_apartamento);

    // 3. Imagem.
    const { mimeType, data } = await this.imagemDoCorpo(idCondominio, body?.imagem, operador);

    // 4. Sem IA ou em contingência fora da AWS: o documento não sai; leitura vazia, sem cota.
    if (!this.ia?.isConfigured || this.ia.provedorAtual === 'gemini') return respostaDocumentoVazia();
    const modelo = modeloDocumento();
    if (!modelo) throw new ServiceUnavailableException(MSG_INDISPONIVEL);

    // 5. Cota só antes de chamar o modelo; fora do try para o 429 não virar leitura vazia.
    await consumirCotaDiaria(this.estado, [
      {
        prefixo: `documento-ia:cota:condominio:${idCondominio}`,
        limite: limiteCota('DOCUMENTO_IA_COTA_CONDOMINIO_DIA', COTA_DOCUMENTO_CONDOMINIO_DIA),
      },
    ]);

    // 6. IA: qualquer erro vira leitura vazia. O log leva só o nome do erro (a mensagem pode trazer a imagem).
    let resposta = respostaDocumentoVazia();
    try {
      const r = await this.ia.gerarComFerramentas(
        [{ role: 'user', parts: [{ text: PROMPT_DOCUMENTO }, { inlineData: { mimeType, data } }] }],
        [],
        INSTRUCAO_DOCUMENTO,
        { modelo, semThinking: true, maxTokens: 500, signal: AbortSignal.timeout(PRAZO_LEITURA_DOCUMENTO_MS) },
      );
      resposta = extrairLeituraDocumento(r?.texto ?? '');
    } catch (e: any) {
      this.logger.warn(`leitura de documento falhou (${e?.name ?? 'erro'})`);
    }

    // 7. Auditoria sem dados: só o tipo. Falha dela não derruba a resposta.
    const tipo = resposta.leitura.tipo;
    await this.auditoria
      .registrar({
        id_condominio: Number(idCondominio),
        usuario_nome: (user as any)?.nome ?? (user as any)?.user?.nome ?? (operador ? 'Portaria' : 'Morador'),
        ...autorDoToken(user),
        acao: 'DOCUMENTO_LIDO',
        modulo: 'leitura_documento',
        descricao: `Leu documento (${tipo ? ROTULO_TIPO[tipo] : 'não legível'})`,
        detalhes: { tipo },
      })
      .catch(() => undefined);
    return resposta;
  }

  /** true se `chave` é o foto_documento de algum cadastro deste condomínio (4 tabelas). */
  async fotoDocumentoDoCondominio(idCondominio: number, chave: string, valor: string = chave): Promise<boolean> {
    const candidatos = [...new Set([this.storage.normalizarUrl(valor), chave])];
    const where = { id_condominio: Number(idCondominio), foto_documento: { in: candidatos } };
    const p = this.prisma as any;
    for (const tabela of ['moradores', 'pessoas', 'visitantes', 'prestadores_servico']) {
      if ((await p[tabela].count({ where })) > 0) return true;
    }
    return false;
  }

  /** Mesma regra do insertFamiliar: só o proprietário da unidade cadastra dependente. */
  private async exigirProprietario(idCondominio: number, user: JwtPayload, idApartamento: unknown): Promise<void> {
    const idUser = idUsuarioDoToken(user);
    const idApto = Number(idApartamento);
    if (!idUser || !Number.isInteger(idApto) || idApto <= 0) throw new ForbiddenException(MSG_PAPEL);
    const vinculo = await this.prisma.apartamentos_Users.findFirst({
      where: { id_apto: idApto, id_user: idUser, apartamento: { id_condominio: Number(idCondominio) } },
      select: { tipo: true },
    });
    if (!vinculo || normalizarTipoVinculo(vinculo.tipo) !== 'proprietario') throw new ForbiddenException(MSG_PAPEL);
  }

  /**
   * (a) data URL jpeg/png/webp até 5 MB, para qualquer papel; (b) só operador: URL do bucket
   * (canônica ou assinada) ou chave crua que seja o foto_documento de um cadastro deste condomínio.
   */
  private async imagemDoCorpo(
    idCondominio: number,
    imagem: unknown,
    operador: boolean,
  ): Promise<{ mimeType: string; data: string }> {
    if (typeof imagem !== 'string' || !imagem.trim()) throw new BadRequestException(MSG_IMAGEM);
    const valor = imagem.trim();

    if (this.storage.isDataUrl(valor)) {
      const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(valor);
      if (!m) throw new BadRequestException(MSG_IMAGEM);
      const data = m[2].replace(/\s+/g, '');
      if (Math.floor((data.length * 3) / 4) > LIMITE_IMAGEM_DOCUMENTO) throw new BadRequestException(MSG_TAMANHO);
      return { mimeType: m[1].toLowerCase().replace('image/jpg', 'image/jpeg'), data };
    }

    if (!operador || valor.startsWith('data:')) throw new BadRequestException(MSG_IMAGEM);
    const chave = this.storage.chaveDoArquivo(valor) ?? (/^[\w./-]+$/.test(valor) ? valor : null);
    if (!chave || !(await this.fotoDocumentoDoCondominio(idCondominio, chave, valor))) {
      throw new BadRequestException(MSG_IMAGEM);
    }
    // null: não existe, passa do limite ou o storage está desligado — não dá para distinguir.
    const bytes = await this.storage.lerArquivoBytes(valor, LIMITE_IMAGEM_DOCUMENTO);
    const mimeType = bytes ? tipoPelosBytes(bytes) : null;
    if (!bytes || !mimeType) throw new BadRequestException(MSG_IMAGEM);
    return { mimeType, data: bytes.toString('base64') };
  }
}
