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
import { type AuditoriaAcao, AuditoriaService } from '../auditoria/auditoria.service';
import { TenantAccessService } from '../auth/tenant-access.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { isOperador } from '../auth/tenant.util';
import { autorDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { COTA_DOCUMENTO_CONDOMINIO_DIA, consumirCotaDiaria, limiteCota } from '../common/cota-ia';
import { normalizarTipoVinculo } from '../common/tipo-vinculo.util';
import { detectarMime } from '../chat-ia/anexo-ia';
import { reduzirParaIa } from './reduzir-imagem';
import { extrairLeituraPrestador, INSTRUCAO_PRESTADOR, prestadorVazio, PROMPT_PRESTADOR, type LeituraPrestador } from './ler-prestador';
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
const MSG_NAO_ABRIU = 'Não consegui abrir a foto do documento.';

/** Formatos que a leitura aceita (pelos bytes; pdf e o resto ficam de fora). */
const IMAGENS_ACEITAS = new Set(['image/jpeg', 'image/png', 'image/webp']);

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

/** Imagem jpeg, png ou webp pelos bytes (o mesmo detector do anexo do chat); null para pdf e o resto. */
function imagemPelosBytes(b: Buffer): string | null {
  const mime = detectarMime(b);
  return mime && IMAGENS_ACEITAS.has(mime) ? mime : null;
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

    // 3. Imagem (bytes conferidos: jpeg, png ou webp).
    const bytes = await this.imagemDoCorpo(idCondominio, body?.imagem, operador);

    const lida = await this.perguntarSobreFoto(idCondominio, bytes, PROMPT_DOCUMENTO, INSTRUCAO_DOCUMENTO);
    if (lida === null) return respostaDocumentoVazia();
    const resposta = lida ? extrairLeituraDocumento(lida) : respostaDocumentoVazia();

    // 7. Auditoria sem dados: só o tipo. Falha dela não derruba a resposta.
    const tipo = resposta.leitura.tipo;
    await this.auditar(idCondominio, user, operador, 'DOCUMENTO_LIDO', `Leu documento (${tipo ? ROTULO_TIPO[tipo] : 'não legível'})`, { tipo });
    return resposta;
  }

  /** Crachá ou ordem de serviço, para preencher o cadastro do prestador. Só a portaria; a foto não é guardada. */
  async lerPrestador(idCondominio: number, user: JwtPayload, body: { imagem?: unknown }): Promise<LeituraPrestador> {
    await this.tenant.assertCondominio(idCondominio, user);
    if (!isOperador(user)) throw new ForbiddenException('Leitura de crachá só na portaria.');
    if (!this.storage.isDataUrl(String(body?.imagem ?? '').trim())) throw new BadRequestException(MSG_IMAGEM);
    const bytes = await this.imagemDoCorpo(idCondominio, body.imagem, true);
    const lida = await this.perguntarSobreFoto(idCondominio, bytes, PROMPT_PRESTADOR, INSTRUCAO_PRESTADOR);
    if (lida === null) return prestadorVazio();
    const leitura = extrairLeituraPrestador(lida);
    const campos = Object.entries(leitura).filter(([, v]) => v).map(([k]) => k);
    await this.auditar(idCondominio, user, true, 'CRACHA_LIDO', `Leu crachá ou ordem de serviço (${campos.length ? 'legível' : 'não legível'})`, { campos });
    return leitura;
  }

  private async auditar(idCondominio: number, user: JwtPayload, operador: boolean, acao: AuditoriaAcao, descricao: string, detalhes: object): Promise<void> {
    await this.auditoria
      .registrar({
        id_condominio: Number(idCondominio),
        usuario_nome: (user as any)?.nome ?? (user as any)?.user?.nome ?? (operador ? 'Portaria' : 'Morador'),
        ...autorDoToken(user),
        acao,
        modulo: 'leitura_documento',
        descricao,
        detalhes,
      })
      .catch(() => undefined);
  }

  /** Texto cru do modelo; '' quando a chamada falhou; null quando não há IA que possa ver a foto. */
  private async perguntarSobreFoto(idCondominio: number, bytes: Buffer, prompt: string, instrucao: string): Promise<string | null> {
    // 4. Sem IA ou em contingência fora da AWS: a foto não sai; leitura vazia, sem cota.
    if (!this.ia?.isConfigured || this.ia.provedorAtual === 'gemini') return null;
    const modelo = modeloDocumento();
    if (!modelo) throw new ServiceUnavailableException(MSG_INDISPONIVEL);

    // 4b. Cópia reduzida só em memória (a Converse aceita até 3,75 MB); não abriu: 400 sem cota.
    let reduzida: Buffer;
    try {
      reduzida = await reduzirParaIa(bytes);
    } catch (e: any) {
      this.logger.warn(`leitura de documento: redução falhou (${e?.name})`);
      throw new BadRequestException(MSG_NAO_ABRIU);
    }

    // 5. Cota só antes de chamar o modelo; fora do try para o 429 não virar leitura vazia.
    await consumirCotaDiaria(this.estado, [
      {
        prefixo: `documento-ia:cota:condominio:${idCondominio}`,
        limite: limiteCota('DOCUMENTO_IA_COTA_CONDOMINIO_DIA', COTA_DOCUMENTO_CONDOMINIO_DIA),
      },
    ]);

    // 6. IA: qualquer erro vira leitura vazia. O log leva só o nome do erro (a mensagem pode trazer a imagem).
    try {
      const r = await this.ia.gerarComFerramentas(
        [
          {
            role: 'user',
            parts: [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: reduzida.toString('base64') } }],
          },
        ],
        [],
        instrucao,
        { modelo, semThinking: true, maxTokens: 500, signal: AbortSignal.timeout(PRAZO_LEITURA_DOCUMENTO_MS) },
      );
      return r?.texto ?? '';
    } catch (e: any) {
      this.logger.warn(`leitura de documento falhou (${e?.name ?? 'erro'})`);
      return '';
    }
  }

  /** true se `chave` é o foto_documento de algum cadastro deste condomínio (4 tabelas). */
  async fotoDocumentoDoCondominio(idCondominio: number, chave: string, valor: string = chave): Promise<boolean> {
    const semBarra = chave.replace(/^\/+/, '');
    const candidatos = [...new Set([this.storage.normalizarUrl(valor), semBarra, this.storage.urlPublicaDaChave(semBarra)])];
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
   * Nos dois casos os bytes decidem o formato (o rótulo da data URL tem de bater com eles).
   */
  private async imagemDoCorpo(idCondominio: number, imagem: unknown, operador: boolean): Promise<Buffer> {
    if (typeof imagem !== 'string' || !imagem.trim()) throw new BadRequestException(MSG_IMAGEM);
    const valor = imagem.trim();

    if (this.storage.isDataUrl(valor)) {
      const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(valor);
      if (!m) throw new BadRequestException(MSG_IMAGEM);
      const data = m[2].replace(/\s+/g, '');
      if (Math.floor((data.length * 3) / 4) > LIMITE_IMAGEM_DOCUMENTO) throw new BadRequestException(MSG_TAMANHO);
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length > LIMITE_IMAGEM_DOCUMENTO) throw new BadRequestException(MSG_TAMANHO);
      const rotulo = m[1].toLowerCase().replace('image/jpg', 'image/jpeg');
      if (imagemPelosBytes(bytes) !== rotulo) throw new BadRequestException(MSG_IMAGEM);
      return bytes;
    }

    if (!operador || valor.startsWith('data:')) throw new BadRequestException(MSG_IMAGEM);
    const chave = this.storage.chaveDoArquivo(valor) ?? (/^[\w./-]+$/.test(valor) ? valor : null);
    if (!chave || !(await this.fotoDocumentoDoCondominio(idCondominio, chave, valor))) {
      throw new BadRequestException(MSG_IMAGEM);
    }
    // null: não existe, passa do limite ou o storage está desligado — não dá para distinguir.
    // Outro erro do S3 (acesso negado, rede): 400 em vez de 500, antes da cota.
    let bytes: Buffer | null;
    try {
      bytes = await this.storage.lerArquivoBytes(valor, LIMITE_IMAGEM_DOCUMENTO);
    } catch (e: any) {
      this.logger.warn(`leitura de documento: S3 falhou (${e?.name ?? 'erro'})`);
      throw new BadRequestException(MSG_NAO_ABRIU);
    }
    if (!bytes || !imagemPelosBytes(bytes)) throw new BadRequestException(MSG_IMAGEM);
    return bytes;
  }
}
