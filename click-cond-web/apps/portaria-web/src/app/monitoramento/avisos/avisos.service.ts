import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { ehPorteiro } from '../../auth/papel';
import { SinalDelivery } from '../../delivery/delivery-alertas.service';
import { API_BASE } from '../../shared/api.config';
import { RealtimeService } from '../../shared/realtime.service';

export type TipoAviso = 'area_fechada' | 'parado' | 'sem_imagem' | 'carona';

export interface Aviso {
  id: number;
  id_camera: number | null;
  camera_nome: string;
  tipo: TipoAviso;
  texto: string;
  foto: string | null;
  situacao: 'aberto' | 'ok' | 'ocorrencia' | 'voltou' | 'sem_resposta';
  criado_em: string;
  resolvido_em: string | null;
  resolvido_por: string | null;
}

export interface CameraCadastrada {
  id: number;
  tipo: 'ip' | 'facial' | 'webcam';
  nome: string;
  fabricante: 'dahua' | 'hikvision' | null;
  canal: number;
  id_area_social: number | null;
  area_nome: string | null;
  avisar_parado: number;
  parado_seg: number;
  parado_de: string;
  parado_ate: string;
  avisar_sem_imagem: number;
  avisar_carona: number;
  id_device_passagem: number | null;
  sem_imagem_desde: string | null;
  visto_em: string | null;
  /** Só para o síndico. */
  ip?: string;
  porta?: number;
  api_user?: string | null;
  tem_senha?: boolean;
}

export interface CadastroCameras {
  pode_editar: boolean;
  cameras: CameraCadastrada[];
  areas: { id: number; nome: string }[];
  faciais: { id: number; nome: string }[];
}

export interface LeituraDaCamera {
  pessoa?: boolean;
  ha_ms?: number;
  sem_imagem_ms?: number;
}

const INTERVALO_MS = 60_000;
/** As regras mudam pouco: relê o cadastro a cada tantas consultas. */
const CONSULTAS_POR_CADASTRO = 5;

/** Avisos do Monitoramento em qualquer tela do console: o tempo real acelera, a consulta garante. */
@Injectable({ providedIn: 'root' })
export class AvisosMonitoramentoService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly sinal = inject(SinalDelivery);

  readonly abertos = signal<Aviso[]>([]);
  readonly cadastro = signal<CadastroCameras | null>(null);
  /** Muda quando algum aviso nasce ou fecha: quem mostra o histórico relê. */
  readonly versao = signal(0);

  private timer: ReturnType<typeof setInterval> | null = null;
  private pararDeOuvir: (() => void) | null = null;
  /** Avisos que já tocaram. null = ainda não leu: o que já estava aberto aparece sem som. */
  private conhecidos: Set<number> | null = null;
  private sessao = 0;
  private pedido = 0;
  private consultas = 0;

  iniciar(): void {
    this.parar();
    if (!this.auth.porteiroInfo()?.id_condominio) return;
    this.timer = setInterval(() => void this.consultar(), INTERVALO_MS);
    if (ehPorteiro(this.auth.porteiroInfo())) this.pararDeOuvir = this.realtime.on('monitoramento:aviso', () => void this.carregar());
    void this.consultar();
  }

  parar(): void {
    this.sessao++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.pararDeOuvir?.();
    this.pararDeOuvir = null;
    this.conhecidos = null;
    this.consultas = 0;
    this.abertos.set([]);
    this.cadastro.set(null);
  }

  private get rota(): string {
    return `${API_BASE}/condominios/${this.auth.porteiroInfo()?.id_condominio}/monitoramento`;
  }

  private async consultar(): Promise<void> {
    if (this.consultas++ % CONSULTAS_POR_CADASTRO === 0) void this.carregarCadastro();
    await this.carregar();
  }

  async carregar(): Promise<void> {
    const [sessao, pedido] = [this.sessao, ++this.pedido];
    try {
      const lista = await firstValueFrom(this.http.get<Aviso[]>(`${this.rota}/avisos`, { params: { abertos: '1' } }));
      if (sessao !== this.sessao || pedido !== this.pedido || !Array.isArray(lista)) return;
      const novo = this.conhecidos && lista.some((a) => !this.conhecidos?.has(a.id));
      this.conhecidos = new Set([...(this.conhecidos ?? []), ...lista.map((a) => a.id)]);
      this.abertos.set(lista);
      this.versao.update((v) => v + 1);
      if (novo) this.sinal.tocar();
    } catch (e) {
      // API sem estas rotas (ainda não publicada) ou login sem acesso: para de perguntar.
      const s = (e as HttpErrorResponse)?.status;
      if (sessao === this.sessao && (s === 404 || s === 403)) this.parar();
    }
  }

  async carregarCadastro(): Promise<void> {
    const sessao = this.sessao;
    const c = await firstValueFrom(this.http.get<CadastroCameras>(`${this.rota}/cameras`)).catch(() => null);
    if (c && Array.isArray(c.cameras) && sessao === this.sessao) this.cadastro.set(c);
  }

  historico(): Promise<Aviso[]> {
    return firstValueFrom(this.http.get<Aviso[]>(`${this.rota}/avisos`));
  }

  async resolver(id: number, corpo: { acao: 'ok' } | { acao: 'ocorrencia'; tipo: number; descricao: string }): Promise<void> {
    try {
      await firstValueFrom(this.http.post(`${this.rota}/avisos/${id}/resolver`, corpo));
    } finally {
      await this.carregar(); // também quando outro porteiro resolveu antes
    }
  }

  leitura(idCamera: number, l: LeituraDaCamera): Promise<{ aviso: number | null; quer_foto: boolean }> {
    return firstValueFrom(this.http.post<{ aviso: number | null; quer_foto: boolean }>(`${this.rota}/cameras/${idCamera}/leitura`, l));
  }

  enviarFoto(idAviso: number, foto: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.rota}/avisos/${idAviso}/foto`, { foto }));
  }

  async salvarCamera(id: number | null, dados: Record<string, unknown>): Promise<void> {
    await firstValueFrom(id === null ? this.http.post(`${this.rota}/cameras`, dados) : this.http.patch(`${this.rota}/cameras/${id}`, dados));
    await this.carregarCadastro();
  }

  async removerCamera(id: number): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.rota}/cameras/${id}`));
    await this.carregarCadastro();
  }
}
