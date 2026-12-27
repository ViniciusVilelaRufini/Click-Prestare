import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Lado maior da imagem guardada: dá para ler a planta de perto e carrega rápido. */
const LADO_MAX = 2600;

/** Imagens das plantas, baixadas com a sessão de quem está logado e mostradas por endereços que só valem nesta aba. */
export class Plantas {
  readonly enderecos = signal<Record<string, string>>({});
  private readonly pedidas = new Set<string>();
  private fechada = false;

  constructor(private readonly http: HttpClient, private readonly rota: () => string | null) {}

  /** Baixa o que faltar. Se falhar, tenta de novo na próxima vez que alguém pedir. */
  async buscar(ids: string[]): Promise<void> {
    await Promise.all(
      ids.filter((id) => !this.pedidas.has(id)).map(async (id) => {
        this.pedidas.add(id);
        const b = await firstValueFrom(this.http.get(`${this.rota()}/planta/${id}`, { responseType: 'blob' })).catch(() => null);
        if (b) this.por(id, b);
        else this.pedidas.delete(id);
      }),
    );
  }

  async enviar(arquivo: Blob): Promise<{ id: string; larg: number; alto: number }> {
    const img = await createImageBitmap(arquivo);
    const k = Math.min(1, LADO_MAX / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.fillStyle = '#fff'; // planta em PNG transparente ficaria preta
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    const imagem = c.toDataURL('image/jpeg', 0.88);
    const { id } = await firstValueFrom(this.http.post<{ id: string }>(`${this.rota()}/planta`, { imagem }));
    this.pedidas.add(id);
    this.por(id, await new Promise<Blob>((ok, erro) => c.toBlob((b) => (b ? ok(b) : erro(new Error('imagem'))), 'image/jpeg', 0.88)));
    return { id, larg: c.width, alto: c.height };
  }

  fechar(): void {
    this.fechada = true;
    Object.values(this.enderecos()).forEach((u) => URL.revokeObjectURL(u));
    this.enderecos.set({});
  }

  private por(id: string, b: Blob): void {
    if (!this.fechada) this.enderecos.update((e) => ({ ...e, [id]: URL.createObjectURL(b) }));
  }
}
