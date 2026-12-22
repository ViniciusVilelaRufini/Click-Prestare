import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from '../shared/rosto-guia/detector-rosto';
import { LIMITES_GUIA, RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { EstadoCamera, ROTULO_ESTADO } from './fonte-camera';
import { FonteFacial } from './fonte-facial';
import { FonteWebcam } from './fonte-webcam';
import { Presenca, textoDaMudanca } from './presenca';

const INTERVALO_ANALISE_MS = 300;
const MAX_MOVIMENTOS = 50;
/** Só neste navegador: a webcam que a pessoa deixou ligada volta sozinha na próxima visita. */
const CHAVE_WEBCAM = 'ps.monitoramento.webcam';

type IdCamera = 'facial' | 'webcam';
interface Movimento {
  id: number;
  quando: Date;
  camera: string;
  texto: string;
}

/**
 * Monitoramento: as câmeras do condomínio lado a lado, com contagem de pessoas em frente a cada uma.
 *
 * A análise roda no navegador (o mesmo detector das fotos de rosto): conta rostos, não diz de quem são. Nenhuma imagem
 * é gravada e o movimento vive só enquanto a tela está aberta.
 */
@Component({
  selector: 'app-monitoramento-page',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './monitoramento-page.component.html',
})
export class MonitoramentoPageComponent implements AfterViewInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly carregarDetector = inject(DETECTOR_ROSTO);

  private readonly telaFacial = viewChild.required<ElementRef<HTMLCanvasElement>>('telaFacial');
  private readonly telaWebcam = viewChild.required<ElementRef<HTMLVideoElement>>('telaWebcam');

  readonly facial = new FonteFacial((sinal) => this.fotoDaNuvem(sinal));
  readonly webcam = new FonteWebcam();
  readonly rotulo = ROTULO_ESTADO;

  readonly rostos = signal<Record<IdCamera, RostoNoQuadro[]>>({ facial: [], webcam: [] });
  readonly movimentos = signal<Movimento[]>([]);
  readonly analise = signal<'carregando' | 'ligada' | 'indisponivel'>('carregando');
  readonly aoVivo = computed(() => [this.facial, this.webcam].filter((c) => c.estado() === 'ao_vivo').length);

  private readonly presenca: Record<IdCamera, Presenca> = { facial: new Presenca(), webcam: new Presenca() };
  private timer: ReturnType<typeof setInterval> | null = null;
  private destruida = false;
  private proximoId = 1;

  ngAfterViewInit(): void {
    this.ligarFacial();
    const salva = lerWebcamSalva();
    if (salva !== null) void this.ligarWebcam(salva);
    void this.ligarAnalise();
  }

  ngOnDestroy(): void {
    this.destruida = true;
    if (this.timer) clearInterval(this.timer);
    this.facial.parar();
    this.webcam.parar();
  }

  ligarFacial(): void {
    this.facial.iniciar(this.telaFacial().nativeElement);
  }

  async ligarWebcam(id = ''): Promise<void> {
    if (await this.webcam.iniciar(this.telaWebcam().nativeElement, id)) salvarWebcam(this.webcam.escolhido());
  }

  desligarWebcam(): void {
    this.webcam.parar();
    salvarWebcam(null);
  }

  ampliar(quadro: HTMLElement): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void quadro.requestFullscreen?.().catch(() => undefined);
  }

  pontoOk(e: EstadoCamera): boolean {
    return e === 'ao_vivo';
  }

  pessoas(n: number): string {
    return n === 0 ? 'Ninguém em frente' : n === 1 ? '1 pessoa em frente' : `${n} pessoas em frente`;
  }

  private async ligarAnalise(): Promise<void> {
    const det = await this.carregarDetector().catch(() => null);
    if (this.destruida) return;
    this.analise.set(det ? 'ligada' : 'indisponivel');
    if (!det) return;
    this.timer = setInterval(() => {
      this.analisar(det, 'facial', 'Facial', this.facial.estado(), this.telaFacial().nativeElement);
      this.analisar(det, 'webcam', 'Webcam', this.webcam.estado(), this.telaWebcam().nativeElement);
    }, INTERVALO_ANALISE_MS);
  }

  private analisar(
    det: DetectorRostoNavegador,
    id: IdCamera,
    nome: string,
    estado: EstadoCamera,
    fonte: HTMLCanvasElement | HTMLVideoElement,
  ): void {
    if (estado !== 'ao_vivo') {
      // Câmera caiu: não é "a pessoa saiu". Zera sem registrar movimento.
      this.presenca[id].zerar();
      if (this.rostos()[id].length) this.rostos.update((r) => ({ ...r, [id]: [] }));
      return;
    }
    let achados: RostoNoQuadro[];
    try {
      achados = det.analisarVideo(fonte, performance.now()).rostos.filter((r) => r.confianca >= LIMITES_GUIA.confiancaMin);
    } catch {
      return; // um quadro ruim não derruba a análise
    }
    if (achados.length || this.rostos()[id].length) this.rostos.update((r) => ({ ...r, [id]: achados }));
    const mudou = this.presenca[id].ler(achados.length);
    if (!mudou) return;
    const novo = { id: this.proximoId++, quando: new Date(), camera: nome, texto: textoDaMudanca(mudou) };
    this.movimentos.update((l) => [novo, ...l].slice(0, MAX_MOVIMENTOS));
  }

  private async fotoDaNuvem(sinal: AbortSignal): Promise<Blob> {
    const id = this.auth.porteiroInfo()?.id_condominio;
    if (!id) throw new Error('sem condomínio na sessão');
    const r = await firstValueFrom(
      this.http
        .post<{ foto: string }>(`${API_BASE}/facial/snapshot`, {}, { params: { id_condominio: String(id) } })
        .pipe(takeUntil(fromEvent(sinal, 'abort'))),
    );
    return (await fetch(r.foto)).blob();
  }
}

/** null = a pessoa não deixou a webcam ligada. */
function lerWebcamSalva(): string | null {
  try {
    return localStorage.getItem(CHAVE_WEBCAM);
  } catch {
    return null;
  }
}

function salvarWebcam(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(CHAVE_WEBCAM);
    else localStorage.setItem(CHAVE_WEBCAM, id);
  } catch {
    /* navegador sem armazenamento: só não lembra */
  }
}
