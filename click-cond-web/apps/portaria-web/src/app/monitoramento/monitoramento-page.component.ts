import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE, isLocalHost } from '../shared/api.config';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from '../shared/rosto-guia/detector-rosto';
import { LIMITES_GUIA, RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Cena, IdCamera } from './cena';
import { LeituraCorpos } from './corpo';
import { DETECTOR_CORPO, DetectorCorpo } from './detector-corpo';
import { EstadoCamera, ROTULO_ESTADO } from './fonte-camera';
import { FonteFacial } from './fonte-facial';
import { FonteWebcam } from './fonte-webcam';
import { Presenca, textoDaMudanca } from './presenca';
import { Visao3dComponent } from './visao-3d.component';

const INTERVALO_ANALISE_MS = 300;
/** Corpo inteiro é pesado: uma câmera de cada vez, em rodízio. */
const INTERVALO_CORPO_MS = 120;
const MAX_MOVIMENTOS = 50;
/** Só neste navegador: a webcam que a pessoa deixou ligada volta sozinha na próxima visita. */
const CHAVE_WEBCAM = 'ps.monitoramento.webcam';

interface Movimento {
  id: number;
  quando: Date;
  camera: string;
  texto: string;
}

/**
 * Monitoramento: as câmeras do condomínio lado a lado, com contagem de pessoas em frente a cada uma.
 *
 * A análise roda no navegador: conta rostos e corpos (de costas também), não diz de quem são. Nenhuma imagem
 * é gravada e o movimento vive só enquanto a tela está aberta.
 */
@Component({
  selector: 'app-monitoramento-page',
  standalone: true,
  imports: [DatePipe, Visao3dComponent],
  templateUrl: './monitoramento-page.component.html',
})
export class MonitoramentoPageComponent implements AfterViewInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly carregarDetector = inject(DETECTOR_ROSTO);
  private readonly carregarCorpo = inject(DETECTOR_CORPO);

  private readonly telaFacial = viewChild.required<ElementRef<HTMLCanvasElement>>('telaFacial');
  private readonly telaWebcam = viewChild.required<ElementRef<HTMLVideoElement>>('telaWebcam');

  readonly facial = new FonteFacial((sinal) => this.fotoDaNuvem(sinal));
  readonly webcam = new FonteWebcam();
  readonly rotulo = ROTULO_ESTADO;

  readonly rostos = signal<Record<IdCamera, RostoNoQuadro[]>>({ facial: [], webcam: [] });
  /** null = sem detector de corpo ou câmera fora do ar. */
  readonly corpos = signal<Record<IdCamera, LeituraCorpos | null>>({ facial: null, webcam: null });
  /** Quem está de costas só aparece no corpo; quem está colado na câmera, às vezes só no rosto. */
  readonly contagem = computed(() => ({
    facial: Math.max(this.rostos().facial.length, this.corpos().facial?.corpos.length ?? 0),
    webcam: Math.max(this.rostos().webcam.length, this.corpos().webcam?.corpos.length ?? 0),
  }));
  readonly movimentos = signal<Movimento[]>([]);
  readonly analise = signal<'carregando' | 'ligada' | 'indisponivel'>('carregando');
  readonly aoVivo = computed(() => [this.facial, this.webcam].filter((c) => c.estado() === 'ao_vivo').length);

  readonly noAr = computed(() => ({ facial: this.facial.estado() === 'ao_vivo', webcam: this.webcam.estado() === 'ao_vivo' }));
  /** Molde 3D do local. Por enquanto só o piloto, servido no console local; sem ele a tela segue só com as câmeras. */
  readonly cena = signal<Cena | null>(null);

  private readonly presenca: Record<IdCamera, Presenca> = { facial: new Presenca(), webcam: new Presenca() };
  private timer: ReturnType<typeof setInterval> | null = null;
  private timerCorpo: ReturnType<typeof setInterval> | null = null;
  private detectoresCorpo: DetectorCorpo[] = [];
  private destruida = false;
  private proximoId = 1;

  ngAfterViewInit(): void {
    this.ligarFacial();
    const salva = lerWebcamSalva();
    if (salva !== null) void this.ligarWebcam(salva);
    void this.ligarAnalise();
    void this.ligarCorpos();
    void this.carregarCena();
  }

  ngOnDestroy(): void {
    this.destruida = true;
    if (this.timer) clearInterval(this.timer);
    if (this.timerCorpo) clearInterval(this.timerCorpo);
    this.detectoresCorpo.forEach((d) => d.fechar());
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

  private async carregarCena(): Promise<void> {
    if (!isLocalHost()) return;
    try {
      const r = await fetch('/monitoramento-piloto.json');
      if (r.ok && r.headers.get('content-type')?.includes('json')) this.cena.set(await r.json());
    } catch {
      /* sem molde: só as câmeras */
    }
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

  private async ligarCorpos(): Promise<void> {
    const dets = [await this.carregarCorpo().catch(() => null), await this.carregarCorpo().catch(() => null)];
    const prontos = dets.filter((d): d is DetectorCorpo => !!d);
    if (this.destruida || prontos.length < 2) {
      prontos.forEach((d) => d.fechar());
      return;
    }
    this.detectoresCorpo = prontos;
    let vez = 0;
    this.timerCorpo = setInterval(() => {
      vez ^= 1;
      if (vez) this.analisarCorpo(prontos[0], 'facial', this.facial.estado(), this.telaFacial().nativeElement);
      else this.analisarCorpo(prontos[1], 'webcam', this.webcam.estado(), this.telaWebcam().nativeElement);
    }, INTERVALO_CORPO_MS);
  }

  private analisarCorpo(det: DetectorCorpo, id: IdCamera, estado: EstadoCamera, fonte: HTMLCanvasElement | HTMLVideoElement): void {
    let leitura: LeituraCorpos | null = null;
    if (estado === 'ao_vivo') {
      try {
        leitura = det.analisar(fonte, performance.now());
      } catch {
        return; // um quadro ruim não derruba a análise
      }
    }
    if (leitura || this.corpos()[id]) this.corpos.update((c) => ({ ...c, [id]: leitura }));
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
    const mudou = this.presenca[id].ler(this.contagem()[id]);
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
