import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { sugestoesDaFala } from './fala-escutada';
import { iaAtende } from './ia-portao';
import { InterfoneService } from './interfone.service';

/** Estado da escuta mostrado ao porteiro: "IA ouvindo", "escuta indisponível", "escuta encerrada". */
export type EstadoEscuta = 'ouvindo' | 'indisponivel' | 'encerrada';

/** Teto do trecho que o serviço de voz manda (a janela dele é de 600 caracteres). */
export const TRECHO_MAX = 1000;

/** Motivo do fim (serviço de voz) → estado no painel do porteiro. */
const ESTADO_DO_FIM: Record<string, EstadoEscuta> = {
  lotada: 'indisponivel',
  erro: 'indisponivel',
  tempo: 'encerrada',
  porteiro: 'encerrada',
  chamada: 'encerrada',
};

/** Espera antes de reconferir um fim por `erro` com a chamada ainda atendida (o visitante pode ter desligado). */
export const RECONFERIR_ERRO_MS = 1_500;

/** Por quanto tempo um fim de escuta é lembrado para descartar trechos atrasados. */
const FIM_LEMBRADO_MS = 10 * 60_000;

interface ChamadaEscuta {
  id_condominio: number;
  tipo: string;
  estado: string;
  atendida_por_tipo?: string | null;
  atendida_por_id?: number | null;
  condominio?: { central_contratada?: number | null; ia_portao_ativa?: number | null } | null;
}

/** Facial atendido pelo porteiro em condomínio da portaria virtual — sem olhar o estado. */
function noEscopo(c: ChamadaEscuta): boolean {
  const uid = Number(c.atendida_por_id);
  return (
    c.atendida_por_tipo === 'portaria' &&
    Number.isInteger(uid) &&
    uid > 0 &&
    ['facial_unidade', 'facial_portaria'].includes(c.tipo) &&
    iaAtende(c)
  );
}

/** A escuta pode existir nesta chamada agora? */
export function escutaPermitida(c: ChamadaEscuta): boolean {
  return c.estado === 'atendida' && c.atendida_por_tipo === 'portaria' && ['facial_unidade', 'facial_portaria'].includes(c.tipo) && iaAtende(c);
}

/**
 * Escuta da IA na chamada do porteiro (serviço de voz → API). Nada é gravado: o trecho vira, no máximo,
 * uma sugestão de nome/CPF emitida só na sala `porteiro:<atendida_por_id>`; nenhum trecho vai para log,
 * auditoria ou outra sala. Fora do escopo (escutaPermitida) nada é emitido.
 */
@Injectable()
export class InterfoneEscutaService {
  /** Público para os testes zerarem a espera. */
  reconferirErroMs = RECONFERIR_ERRO_MS;
  /** Chamadas cuja escuta terminou (id → quando): trecho atrasado depois do fim é descartado. */
  private readonly fins = new Map<number, number>();

  constructor(
    private readonly nucleo: InterfoneService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async inicio(id: number): Promise<{ ok: true } | { ok: false; motivo: 'fora_do_escopo' }> {
    const c = await this.chamada(id);
    if (!escutaPermitida(c)) return { ok: false, motivo: 'fora_do_escopo' };
    this.fins.delete(id);
    this.emitirEstado(c, id, 'ouvindo');
    return { ok: true };
  }

  async trecho(id: number, texto: unknown): Promise<{ ok: true }> {
    if (typeof texto !== 'string' || texto.length > TRECHO_MAX) throw new BadRequestException('Trecho inválido.');
    const c = await this.chamada(id);
    if (!escutaPermitida(c) || this.terminou(id)) return { ok: true };
    const s = sugestoesDaFala(texto);
    const dados: { id: number; nome?: string; cpf?: string } = { id };
    if (s.nome) dados.nome = s.nome;
    if (s.cpf) dados.cpf = s.cpf;
    if (dados.nome || dados.cpf) this.realtime.emitirPorteiro(Number(c.atendida_por_id), 'interfone:sugestao', dados);
    return { ok: true };
  }

  async fim(id: number, motivo: unknown): Promise<{ ok: true }> {
    const mapeado = typeof motivo === 'string' && Object.prototype.hasOwnProperty.call(ESTADO_DO_FIM, motivo) ? ESTADO_DO_FIM[motivo] : null;
    if (!mapeado) throw new BadRequestException('Motivo inválido.');
    let c = await this.chamada(id);
    if (!noEscopo(c)) return { ok: true };
    this.lembrarFim(id);
    let estado: EstadoEscuta = mapeado;
    // O snoop pode cair antes da origem quando o visitante desliga: o `erro` chega com a chamada ainda
    // atendida e o encerramento logo atrás. Reconfere uma vez para mostrar "escuta encerrada".
    if (motivo === 'erro' && c.estado === 'atendida' && this.reconferirErroMs >= 0) {
      await new Promise<void>((r) => setTimeout(r, this.reconferirErroMs).unref?.());
      c = (await this.nucleo.carregar(id)) ?? c;
    }
    if (c.estado !== 'atendida') estado = 'encerrada';
    this.emitirEstado(c, id, estado);
    return { ok: true };
  }

  private async chamada(id: number) {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    return c;
  }

  private emitirEstado(c: ChamadaEscuta, id: number, estado: EstadoEscuta): void {
    this.realtime.emitirPorteiro(Number(c.atendida_por_id), 'interfone:escuta', { id, estado });
  }

  private terminou(id: number): boolean {
    const t = this.fins.get(id);
    return t !== undefined && Date.now() - t < FIM_LEMBRADO_MS;
  }

  private lembrarFim(id: number): void {
    const agora = Date.now();
    for (const [k, t] of this.fins) if (agora - t >= FIM_LEMBRADO_MS) this.fins.delete(k);
    this.fins.set(id, agora);
  }
}
