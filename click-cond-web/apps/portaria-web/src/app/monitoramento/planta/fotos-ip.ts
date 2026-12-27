import { signal } from '@angular/core';
import { EstadoCamera } from '../fonte-camera';
import { LIVEVIEW_LOCAL } from '../fonte-facial';

/** O navegador abre poucas conexões por endereço: as câmeras se revezam, com folga para o vídeo do facial. */
const AO_MESMO_TEMPO = 4;
const RITMO_MS = 300;
const PRAZO_MS = 8_000;
const NOVA_TENTATIVA_MS = 5_000;
const SEM_AGENTE_MS = 30_000;
const DESCANSO_MS = 120;

export interface CameraIpNaTela {
  id: number;
  nome: string;
  canvas: HTMLCanvasElement;
  estado: EstadoCamera;
  motivo: string;
}

/** Imagem das câmeras IP, uma foto atrás da outra pelo agente deste computador. Não passa pela nuvem. */
export class FotosIp {
  readonly cameras = signal<CameraIpNaTela[]>([]);
  /** Chamado a cada imagem nova já desenhada. */
  aoQuadro: ((id: number, canvas: HTMLCanvasElement) => void) | null = null;

  /** Quantas imagens já chegaram de cada câmera. */
  readonly quadros = new Map<number, number>();

  private readonly vez = new Map<number, { quando: number; ocupada: boolean }>();
  private controle: AbortController | null = null;

  /** Troca a lista de câmeras; as que continuam não perdem a imagem. */
  atualizar(lista: { id: number; nome: string }[]): void {
    const antes = new Map(this.cameras().map((c) => [c.id, c]));
    this.cameras.set(lista.map(({ id, nome }) => ({ ...(antes.get(id) ?? { id, canvas: Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), estado: 'conectando' as const, motivo: '' }), nome })));
    for (const id of this.vez.keys()) if (!lista.some((c) => c.id === id)) this.vez.delete(id);
    for (const { id } of lista) if (!this.vez.has(id)) this.vez.set(id, { quando: 0, ocupada: false });
    if (lista.length && !this.controle) {
      this.controle = new AbortController();
      for (let i = 0; i < AO_MESMO_TEMPO; i++) void this.trabalhar(this.controle.signal);
    } else if (!lista.length) this.parar();
  }

  parar(): void {
    this.controle?.abort();
    this.controle = null;
    this.vez.forEach((v) => (v.ocupada = false));
  }

  private async trabalhar(sinal: AbortSignal): Promise<void> {
    while (!sinal.aborted) {
      const agora = Date.now();
      const [id, vez] = [...this.vez].filter(([, v]) => !v.ocupada && v.quando <= agora).sort((a, b) => a[1].quando - b[1].quando)[0] ?? [];
      if (id === undefined || !vez || document.hidden) {
        await new Promise((r) => setTimeout(r, DESCANSO_MS));
        continue;
      }
      vez.ocupada = true;
      const espera = await this.fotografar(id, sinal);
      if (sinal.aborted) return;
      vez.quando = Date.now() + espera;
      vez.ocupada = false;
    }
  }

  /** Devolve quanto esperar até a próxima. */
  private async fotografar(id: number, sinal: AbortSignal): Promise<number> {
    const prazo = new AbortController();
    const abortar = () => prazo.abort();
    const t = setTimeout(abortar, PRAZO_MS);
    sinal.addEventListener('abort', abortar);
    const comecou = Date.now();
    try {
      const r = await fetch(`${LIVEVIEW_LOCAL.replace('/liveview', '/snapshot')}?camera=${id}`, { signal: prazo.signal, cache: 'no-store' });
      if (!r.ok) {
        this.mudar(id, 'sem_sinal', r.status === 503 ? 'O agente ainda não conhece esta câmera.' : 'A câmera não mandou imagem. Confira a energia, a rede e a senha dela.');
        return NOVA_TENTATIVA_MS;
      }
      const img = await createImageBitmap(await r.blob());
      const canvas = this.cameras().find((c) => c.id === id)?.canvas;
      if (canvas && !sinal.aborted) {
        if (canvas.width !== img.width || canvas.height !== img.height) Object.assign(canvas, { width: img.width, height: img.height });
        canvas.getContext('2d')?.drawImage(img, 0, 0);
        this.mudar(id, 'ao_vivo', '');
        this.quadros.set(id, (this.quadros.get(id) ?? 0) + 1);
        this.aoQuadro?.(id, canvas);
      }
      img.close();
      return Math.max(0, RITMO_MS - (Date.now() - comecou));
    } catch {
      if (sinal.aborted) return 0;
      if (prazo.signal.aborted) {
        this.mudar(id, 'sem_sinal', 'A câmera demorou demais para responder.');
        return NOVA_TENTATIVA_MS;
      }
      this.mudar(id, 'desligada', 'A imagem ao vivo aparece no computador da portaria, onde o agente da Prestare está instalado.');
      return SEM_AGENTE_MS;
    } finally {
      clearTimeout(t);
      sinal.removeEventListener('abort', abortar);
    }
  }

  private mudar(id: number, estado: EstadoCamera, motivo: string): void {
    const c = this.cameras().find((x) => x.id === id);
    if (c && (c.estado !== estado || c.motivo !== motivo)) this.cameras.update((l) => l.map((x) => (x.id === id ? { ...x, estado, motivo } : x)));
  }
}
