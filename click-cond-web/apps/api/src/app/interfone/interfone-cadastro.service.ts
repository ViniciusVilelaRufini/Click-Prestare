import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { erroDocumento } from '../common/documento.util';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { VisitantesService } from '../visitantes/visitantes.service';
import type { CreateVisitanteDto } from '../visitantes/visitantes.service';

/** Marca da visita cadastrada pela portaria virtual (Visitas.categorias; o app mostra como etiqueta). */
export const CATEGORIA_PORTARIA_VIRTUAL = 'Portaria virtual';
/** Teto da foto do facial copiada para o cadastro (o snapshot tem poucas centenas de KB). */
const FOTO_MAX_BYTES = 5 * 1024 * 1024;
/** A janela da visita nunca começa a menos disto do fim (autorizar às 23:59:59 ainda vale). */
const JANELA_MIN_MS = 60_000;

/** Tipo da imagem pelos primeiros bytes (só os que o upload aceita); null para o resto. */
function tipoDaImagem(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Janela da visita cadastrada ao autorizar: de agora (segundo cheio) até 23:59:59 de hoje em
 * Brasília. Datas em ISO com Z (o `create` as lê como instante, não como hora local).
 */
export function janelaAteOFimDoDia(agoraMs: number): { inicio: Date; fim: Date } {
  const fim = new Date(Math.floor(intervaloHojeBrasilia(new Date(agoraMs)).fim.getTime() / 1000) * 1000);
  const agora = Math.floor(agoraMs / 1000) * 1000;
  return { inicio: new Date(Math.min(agora, fim.getTime() - JANELA_MIN_MS)), fim };
}

/**
 * Cadastro do visitante que a portaria virtual atendeu (decisão do dono de 28/11): quando o morador
 * autoriza um pedido com `cadastrar = 1`, cria a Pessoa e a Visita na unidade pelo mesmo
 * `VisitantesService.create` que o app usa — bloqueio, PIN, auditoria, aviso aos outros moradores
 * e o rosto no facial (sync da Pessoa) vêm dele, nada é reescrito aqui.
 *
 * - Em nome do morador que autorizou (`user`; o token montado é o de morador do app, o vínculo com
 *   a unidade já foi conferido pelo pedido). Janela agora → 23:59:59 de Brasília, liberada.
 * - Foto: a da câmera do facial, copiada do bucket (a do interfone é apagada em 90 dias e a do
 *   visitante segue a retenção dos visitantes).
 * - Documento dito à IA: a Pessoa do condomínio com o mesmo documento é reaproveitada (o mesmo
 *   rosto). CPF/CNPJ com dígito errado (a IA ouviu mal) cadastra sem documento.
 * - Marca: `categorias = 'Portaria virtual'`.
 * - `auth_status` fica nulo (pré-autorização com janela própria): `'autorizado'` com a resposta do
 *   morador é a autorização remota, que vale 10 min e uma entrada (common/janela-visita.ts) — o
 *   oposto de "até o fim do dia". A autorização fica no próprio pedido (estado, quem, quando).
 * - Só com a migração Pessoas/Visitas ligada; sem ela, não cadastra (nunca escreve em Visitantes).
 *
 * Idempotente: só cadastra pedido `autorizado`, com `cadastrar = 1` e sem `id_visita` (o segundo
 * aparelho que autoriza nem chega aqui: a troca do pedido é condicional). Nunca lança: devolve o id
 * da Visita ou null.
 */
@Injectable()
export class InterfoneCadastroService {
  private readonly logger = new Logger(InterfoneCadastroService.name);
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Pedidos sendo cadastrados agora (memória desta réplica). */
  private readonly emAndamento = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly visitantes: VisitantesService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  async cadastrarDoPedido(idPedido: number): Promise<number | null> {
    if (!Number.isInteger(idPedido) || idPedido <= 0 || this.emAndamento.has(idPedido)) return null;
    this.emAndamento.add(idPedido);
    try {
      return await this.cadastrar(idPedido);
    } catch (e: any) {
      // Sem o nome do visitante no log.
      this.logger.warn(`Interfone: cadastro da visita do pedido ${idPedido} falhou: ${e?.message ?? e}`);
      return null;
    } finally {
      this.emAndamento.delete(idPedido);
    }
  }

  private async cadastrar(idPedido: number): Promise<number | null> {
    const p = await this.prisma.interfone_Pedidos.findUnique({
      where: { id: idPedido },
      include: { chamada: { select: { foto: true } } },
    });
    if (!p) return null;
    if (p.id_visita) return p.id_visita;
    if (p.estado !== 'autorizado' || p.cadastrar !== 1 || !p.respondido_por_id) return null;
    if (!pessoasMigrationEnabled(this.prisma)) {
      this.logger.warn(`Interfone: pedido ${p.id} autorizado sem cadastro — migração Pessoas/Visitas desligada.`);
      return null;
    }

    const { inicio, fim } = janelaAteOFimDoDia(this.agora());
    const servico = p.tipo === 'servico';
    const documento = p.documento && !erroDocumento(p.documento) ? p.documento : undefined;
    const dto: CreateVisitanteDto = {
      nome: p.nome_falado,
      doc_identificacao: documento,
      foto_pessoa: await this.fotoComoDataUrl(p.foto ?? p.chamada?.foto ?? null),
      id_apartamento: p.id_apartamento,
      id_condominio: p.id_condominio,
      is_visitante: servico ? 0 : 1,
      is_prestador: servico ? 1 : 0,
      data_hora_inicio: inicio.toISOString(),
      data_hora_termino: fim.toISOString(),
      categorias: CATEGORIA_PORTARIA_VIRTUAL,
    };
    const nome = (p.respondido_por_nome ?? '').trim() || 'Morador';
    // O morador do app que autorizou (o pedido conferiu o vínculo dele com a unidade).
    const morador: JwtPayload = {
      sub: p.respondido_por_id,
      nome,
      typeAccess: 'Morador',
      user: { id: p.respondido_por_id, typeAccess: 'Morador' },
    };
    const v: any = await this.visitantes.create(dto, morador);
    const idVisita = Number(v?.id);
    if (!Number.isInteger(idVisita) || idVisita <= 0) return null;
    const r = await this.prisma.interfone_Pedidos.updateMany({ where: { id: p.id, id_visita: null }, data: { id_visita: idVisita } });
    if (r.count !== 1) this.logger.warn(`Interfone: pedido ${p.id} já tinha visita quando o cadastro ${idVisita} terminou.`);
    return idVisita;
  }

  /** A foto do facial (no bucket) como data URL, para o `create` subir na pasta dos visitantes. */
  private async fotoComoDataUrl(foto: string | null): Promise<string | undefined> {
    if (!foto || !this.storage) return undefined;
    try {
      const bytes = await this.storage.lerArquivoBytes(foto, FOTO_MAX_BYTES);
      const tipo = bytes?.length ? tipoDaImagem(bytes) : null;
      return bytes && tipo ? `data:${tipo};base64,${bytes.toString('base64')}` : undefined;
    } catch (e: any) {
      this.logger.warn(`Interfone: foto do pedido não lida para o cadastro: ${e?.message ?? e}`);
      return undefined;
    }
  }
}
