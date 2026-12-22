import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FotoQualidadeService } from '../diagnostico/foto-qualidade.service';
import { ClienteColecao, ColecaoRekognition, TipoPessoaColecao, idExterno, lerIdExterno, nomeColecao } from '../diagnostico/rostos/colecao-rekognition';
import { RostosColecaoService } from '../diagnostico/rostos/rostos-colecao.service';
import { lerCadastros, saoMesmaPessoa } from '../diagnostico/rostos/vinculo-cadastros';
import { Unidade, unidadeDaPessoa } from './unidade-da-pessoa';

/** Semelhança (%) para dizer o nome e para dizer "provável" (calibrar com fotos reais). */
export const LIMIAR_CERTO = 97;
export const LIMIAR_PROVAVEL = 92;
/** Dois cadastros de gente diferente mais próximos que isto: não dá para escolher. */
export const FOLGA_ENTRE_PESSOAS = 2;

export interface PessoaReconhecida {
  /** `morador:12`: serve só para juntar a mesma pessoa vista por duas câmeras. */
  chave: string;
  tipo: string;
  nome: string;
  unidade: Unidade | null;
}
export interface RespostaIdentificar {
  estado: 'certo' | 'provavel' | 'nao_identificado' | 'indisponivel';
  pessoa?: PessoaReconhecida;
}
const NINGUEM: RespostaIdentificar = { estado: 'nao_identificado' };
const FORA: RespostaIdentificar = { estado: 'indisponivel' };

/** Quem a busca pode reconhecer: ninguém (null), todos, ou os cadastros do piloto. */
export function lerPermitidos(v: unknown): 'todos' | Set<string> | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (t === 'todos') return 'todos';
  const lista = t.split(',').map((x) => lerIdExterno(x.trim())).filter((x): x is { tipo: TipoPessoaColecao; id: number } => !!x);
  return lista.length ? new Set(lista.map((x) => idExterno(x.tipo, x.id))) : null;
}

/**
 * Monitoramento (22/12): de quem é o rosto que a câmera viu, pela coleção do próprio condomínio. O nome é só informação
 * para a portaria: nada abre nem bloqueia por ele. A imagem vive só nesta chamada e nunca é gravada nem vai a log.
 */
@Injectable()
export class IdentificarService {
  private readonly logger = new Logger(IdentificarService.name);
  /** Injetável (testes). */
  colecao: Pick<ClienteColecao, 'buscar'> = new ColecaoRekognition();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fotos: FotoQualidadeService,
    private readonly rostos: RostosColecaoService,
  ) {}

  private async permitidos(idCondominio: number): Promise<'todos' | Set<string> | null> {
    try {
      const c = await (this.prisma as any).condominios.findFirst({ where: { id: idCondominio, ativo: 1 }, select: { monitoramento_identificar: true } });
      return lerPermitidos(c?.monitoramento_identificar);
    } catch {
      return null;
    }
  }

  async ligado(idCondominio: number): Promise<boolean> {
    return (await this.permitidos(idCondominio)) !== null;
  }

  async identificar(idCondominio: number, jpeg: Buffer): Promise<RespostaIdentificar> {
    const permitidos = await this.permitidos(idCondominio);
    if (!permitidos) return FORA;
    if (!(await this.fotos.reservarAoVivo(idCondominio))) return FORA;
    try {
      const achados = await this.colecao.buscar(nomeColecao(idCondominio), jpeg, LIMIAR_PROVAVEL);
      return await this.decidir(idCondominio, achados.filter((a) => a.semelhanca >= LIMIAR_PROVAVEL), permitidos);
    } catch (e) {
      const nome = String((e as Error)?.name ?? 'Error');
      if (nome === 'ResourceNotFoundException') return NINGUEM; // condomínio sem nenhum rosto na coleção
      this.logger.warn(`identificação ao vivo falhou: ${nome}`);
      return FORA;
    }
  }

  private async decidir(idCondominio: number, achados: { faceId: string; semelhanca: number }[], permitidos: 'todos' | Set<string>): Promise<RespostaIdentificar> {
    if (!achados.length) return NINGUEM;
    const linhas: { face_id: string; pessoa_tipo: string; pessoa_id: number }[] = await (this.prisma as any).rostos_Colecao.findMany({
      where: { id_condominio: idCondominio, apagar: 0, face_id: { in: achados.map((a) => a.faceId) } },
      select: { face_id: true, pessoa_tipo: true, pessoa_id: true },
    });
    const donos = achados
      .flatMap((a) => {
        const l = linhas.find((x) => x.face_id === a.faceId);
        const quem = l && lerIdExterno(`${l.pessoa_tipo}:${l.pessoa_id}`);
        return quem ? [{ ...quem, semelhanca: a.semelhanca }] : [];
      })
      .sort((a, b) => b.semelhanca - a.semelhanca);
    if (!donos.length) return NINGUEM;
    const cadastros = await lerCadastros(this.prisma, idCondominio, donos);
    const [melhor, ...outros] = donos.flatMap((d) => {
      const c = cadastros.get(idExterno(d.tipo, d.id));
      return c ? [{ ...d, c }] : [];
    });
    if (!melhor) return NINGUEM;
    // Fora do piloto também conta aqui: parecido com dois, ninguém recebe o nome.
    if (outros.some((o) => melhor.semelhanca - o.semelhanca < FOLGA_ENTRE_PESSOAS && !saoMesmaPessoa(melhor.c, o.c))) return NINGUEM;
    const chave = idExterno(melhor.tipo, melhor.id);
    if (permitidos !== 'todos' && !permitidos.has(chave)) return NINGUEM;
    if (!(await this.rostos.podeSerReconhecida(melhor.tipo, melhor.id, idCondominio))) return NINGUEM;
    return {
      estado: melhor.semelhanca >= LIMIAR_CERTO ? 'certo' : 'provavel',
      pessoa: { chave, tipo: melhor.c.tipoTexto, nome: melhor.c.nome, unidade: await unidadeDaPessoa(this.prisma, idCondominio, melhor.tipo, melhor.id) },
    };
  }
}
