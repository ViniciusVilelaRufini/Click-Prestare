import { Injectable, computed, inject, signal } from '@angular/core';
import { DETECTOR_CORPO, DetectorCorpo } from '../detector-corpo';
import { EstadoCamera } from '../fonte-camera';
import { FonteFacial } from '../fonte-facial';
import { FonteWebcam, lerWebcamSalva } from '../fonte-webcam';
import { medidasDaFonte } from '../recorte-rosto';
import { AvisosMonitoramentoService, CameraCadastrada, LeituraDaCamera } from './avisos.service';
import { Permanencia } from './permanencia';
import { relogioVigia } from './relogio-vigia';

export type CameraDoConsole = 'facial' | 'webcam';
type Quadro = HTMLCanvasElement | HTMLVideoElement;

export interface VistoPelaCamera {
  estado: EstadoCamera;
  /** null = sem análise neste momento. */
  pessoas: number | null;
  fonte: Quadro;
  /** false = este computador não tem como saber se a câmera caiu (sem agente aqui). */
  sabeSeCaiu: boolean;
}

const RITMO_MS = 1_000;
const REPETIR_MS = 15_000;
const NOTICIA_MS = 60_000;
/** Largura da foto do aviso. */
const LARGURA_FOTO = 960;

interface Conta {
  permanencia: Permanencia;
  foraDesde: number | null;
  ultimoEnvio: number;
  enviou: string;
  enviando: boolean;
}

const novaConta = (): Conta => ({ permanencia: new Permanencia(), foraDesde: null, ultimoEnvio: -Infinity, enviou: '', enviando: false });

/** A câmera tem alguma regra que depende deste console? */
export function temRegra(c: CameraCadastrada): boolean {
  return !!(c.id_area_social || c.avisar_parado || c.avisar_sem_imagem);
}

/**
 * Vigia do terminal facial e da webcam enquanto o console estiver aberto, em qualquer tela. Com o Monitoramento aberto
 * quem analisa é a página, que conta aqui o que viu; fora dela, a vigia abre as câmeras sozinha, uma leitura por
 * segundo. Só trabalha se houver regra de aviso nessas câmeras. (A câmera IP não passa por aqui: quem vigia é o agente.)
 */
@Injectable({ providedIn: 'root' })
export class VigiaService {
  private readonly avisos = inject(AvisosMonitoramentoService);
  private readonly carregarCorpo = inject(DETECTOR_CORPO);

  private readonly contas: Record<CameraDoConsole, Conta> = { facial: novaConta(), webcam: novaConta() };
  private readonly vigiando = signal<readonly CameraDoConsole[]>([]);
  /** Câmeras deste computador sendo vigiadas agora. */
  readonly ligadas = computed(() => this.vigiando());

  private pararRelogio: (() => void) | null = null;
  private paginaAberta = false;
  private proprias: Partial<Record<CameraDoConsole, { fonte: FonteFacial | FonteWebcam; tela: Quadro; detector: DetectorCorpo | null }>> = {};

  iniciar(): void {
    this.pararRelogio ??= relogioVigia(() => this.passo(), RITMO_MS);
  }

  parar(): void {
    this.pararRelogio?.();
    this.pararRelogio = null;
    this.soltarTudo();
    for (const c of ['facial', 'webcam'] as const) this.contas[c] = novaConta();
    this.vigiando.set([]);
  }

  /** A página do Monitoramento abriu: ela tem as câmeras (a webcam não abre duas vezes em todo navegador). */
  abrirPagina(): void {
    this.paginaAberta = true;
    this.soltarTudo();
  }

  fecharPagina(): void {
    this.paginaAberta = false;
  }

  cameraDe(tipo: CameraDoConsole): CameraCadastrada | null {
    return this.avisos.cadastro()?.cameras.find((c) => c.tipo === tipo && temRegra(c)) ?? null;
  }

  private passo(): void {
    if (this.paginaAberta) return;
    for (const tipo of ['facial', 'webcam'] as const) {
      if (!this.cameraDe(tipo) || (tipo === 'webcam' && lerWebcamSalva() === null)) this.soltar(tipo);
      else this.olhar(tipo);
    }
  }

  private olhar(tipo: CameraDoConsole): void {
    const p = (this.proprias[tipo] ??= this.abrir(tipo));
    const estado = p.fonte.estado();
    let pessoas: number | null = null;
    if (estado === 'ao_vivo' && p.detector) {
      try {
        pessoas = p.detector.analisar(p.tela, performance.now())?.corpos.length ?? null;
      } catch {
        /* um quadro ruim não derruba a vigia */
      }
    }
    this.informar(tipo, { estado, pessoas, fonte: p.tela, sabeSeCaiu: true });
  }

  private abrir(tipo: CameraDoConsole) {
    const facial = tipo === 'facial';
    const tela = facial ? document.createElement('canvas') : Object.assign(document.createElement('video'), { muted: true, playsInline: true });
    // Fora da página, só o agente deste computador: pela nuvem seriam fotos sem parar.
    const fonte = facial ? new FonteFacial(null) : new FonteWebcam();
    const p = { fonte, tela, detector: null as DetectorCorpo | null };
    if (fonte instanceof FonteFacial) fonte.iniciar(tela as HTMLCanvasElement);
    else void fonte.iniciar(tela as HTMLVideoElement, lerWebcamSalva() ?? '');
    void this.carregarCorpo()
      .catch(() => null)
      .then((d) => {
        if (this.proprias[tipo] !== p) return d?.fechar();
        p.detector = d;
      });
    return p;
  }

  private soltar(tipo: CameraDoConsole): void {
    const p = this.proprias[tipo];
    if (p) {
      delete this.proprias[tipo];
      p.fonte.parar();
      p.detector?.fechar();
    }
    if (this.vigiando().includes(tipo)) this.vigiando.update((l) => l.filter((x) => x !== tipo));
    this.contas[tipo].permanencia.zerar();
    this.contas[tipo].foraDesde = null;
  }

  private soltarTudo(): void {
    this.soltar('facial');
    this.soltar('webcam');
  }

  /** O que a câmera mostra agora. Chamado a cada leitura, pela página ou pela própria vigia. */
  informar(tipo: CameraDoConsole, v: VistoPelaCamera, agora = Date.now()): void {
    const camera = this.cameraDe(tipo);
    const conta = this.contas[tipo];
    const vigiando = !!camera && v.estado === 'ao_vivo' && v.pessoas !== null;
    if (vigiando !== this.vigiando().includes(tipo)) this.vigiando.update((l) => (vigiando ? [...l, tipo] : l.filter((x) => x !== tipo)));
    if (!camera) return;
    if (v.estado === 'ao_vivo') conta.foraDesde = null;
    else {
      conta.permanencia.zerar();
      // Desligada de propósito ou abrindo não é câmera caída.
      if (v.estado === 'sem_sinal' && v.sabeSeCaiu) conta.foraDesde ??= agora;
      else if (v.estado === 'desligada') conta.foraDesde = null;
      if (conta.foraDesde === null) return;
      return this.enviar(camera, conta, 'fora', { sem_imagem_ms: agora - conta.foraDesde }, null, agora);
    }
    if (v.pessoas === null) return;
    const ha = conta.permanencia.ler(v.pessoas > 0, agora);
    this.enviar(camera, conta, ha === null ? 'vazia' : 'pessoa', { pessoa: ha !== null, ha_ms: ha ?? 0 }, v.fonte, agora);
  }

  private enviar(camera: CameraCadastrada, conta: Conta, situacao: string, l: LeituraDaCamera, fonte: Quadro | null, agora: number): void {
    const espera = situacao === 'pessoa' ? REPETIR_MS : NOTICIA_MS;
    if (conta.enviando || (situacao === conta.enviou && agora - conta.ultimoEnvio < espera)) return;
    conta.enviando = true;
    conta.enviou = situacao;
    conta.ultimoEnvio = agora;
    void this.avisos
      .leitura(camera.id, l)
      .then(async (r) => {
        const foto = r?.quer_foto && r.aviso && fonte ? fotoDe(fonte) : null;
        if (foto && r.aviso) await this.avisos.enviarFoto(r.aviso, foto);
      })
      .catch(() => undefined)
      .finally(() => (conta.enviando = false));
  }
}

/** Quadro atual em JPEG. Só sai do computador quando a API abriu um aviso e pediu. */
function fotoDe(fonte: Quadro): string | null {
  try {
    const { w, h } = medidasDaFonte(fonte);
    if (!w || !h) return null;
    const c = document.createElement('canvas');
    c.width = Math.min(LARGURA_FOTO, w);
    c.height = Math.round((c.width * h) / w);
    c.getContext('2d')?.drawImage(fonte, 0, 0, c.width, c.height);
    const foto = c.toDataURL('image/jpeg', 0.8);
    return foto.startsWith('data:image/jpeg') ? foto : null;
  } catch {
    return null;
  }
}
