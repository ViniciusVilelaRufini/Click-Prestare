import { Component, OnInit, inject, signal } from '@angular/core';
import { PwaInstalacaoService } from '../../core/pwa-instalacao.service';
import { ToqueInterfone } from '../../interfone/toque';

type EstadoPermissao = 'granted' | 'denied' | 'prompt' | 'desconhecido';

interface ItemPermissao {
  chave: 'microphone' | 'camera' | 'notifications';
  rotulo: string;
  estado: EstadoPermissao;
}

/**
 * Aba "Som do interfone" das Configurações (porteiro e síndico): testar o toque, volume, saída de áudio,
 * permissões do navegador e instalar o console como aplicativo. Os callbacks de promessa e de eventos do navegador
 * gravam em signal (sem zone.js).
 */
@Component({
  selector: 'app-som-interfone-config',
  standalone: true,
  templateUrl: './som-interfone-config.component.html',
})
export class SomInterfoneConfigComponent implements OnInit {
  readonly toque = inject(ToqueInterfone);
  readonly pwa = inject(PwaInstalacaoService);

  readonly permissoes = signal<ItemPermissao[]>([
    { chave: 'microphone', rotulo: 'Microfone', estado: 'desconhecido' },
    { chave: 'camera', rotulo: 'Câmera', estado: 'desconhecido' },
    { chave: 'notifications', rotulo: 'Notificações', estado: 'desconhecido' },
  ]);
  readonly saidas = signal<{ id: string; nome: string }[]>([]);
  readonly mensagem = signal<string | null>(null);

  ngOnInit(): void {
    void this.verificarPermissoes();
    void this.listarSaidas();
  }

  testarSom(): void {
    this.toque.testar();
  }

  aoMudarVolume(valor: string): void {
    this.toque.definirVolume(Number(valor) / 100);
  }

  async aoMudarSaida(id: string): Promise<void> {
    await this.toque.definirSaida(id);
  }

  async verificarPermissoes(): Promise<void> {
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
    const novo: ItemPermissao[] = [];
    for (const p of this.permissoes()) {
      let estado: EstadoPermissao =
        p.chave === 'notifications' && typeof Notification !== 'undefined'
          ? Notification.permission === 'default'
            ? 'prompt'
            : (Notification.permission as EstadoPermissao)
          : 'desconhecido';
      if (perms?.query) {
        try {
          const r = await perms.query({ name: p.chave as PermissionName });
          estado = r.state as EstadoPermissao;
        } catch {
          /* o navegador não conhece esta permissão: fica o que já temos */
        }
      }
      novo.push({ ...p, estado });
    }
    this.permissoes.set(novo);
  }

  /** Pede a permissão (dentro do clique). Microfone e câmera abrem e fecham o fluxo só para o navegador registrar. */
  async permitir(chave: ItemPermissao['chave']): Promise<void> {
    this.mensagem.set(null);
    try {
      if (chave === 'notifications') {
        await Notification.requestPermission();
      } else {
        const fluxo = await navigator.mediaDevices.getUserMedia(chave === 'microphone' ? { audio: true } : { video: true });
        fluxo.getTracks().forEach((t) => t.stop());
      }
    } catch {
      this.mensagem.set('O navegador não liberou. Clique no cadeado ao lado do endereço e permita manualmente.');
    }
    await this.verificarPermissoes();
    if (chave === 'microphone') await this.listarSaidas();
  }

  async instalar(): Promise<void> {
    await this.pwa.instalar();
  }

  rotuloEstado(e: EstadoPermissao): string {
    return e === 'granted' ? 'Permitido' : e === 'denied' ? 'Bloqueado' : e === 'prompt' ? 'Não pedido' : 'Não verificado';
  }

  private async listarSaidas(): Promise<void> {
    if (!this.toque.suportaSaida() || typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const todos = await navigator.mediaDevices.enumerateDevices();
      this.saidas.set(
        todos
          .filter((d) => d.kind === 'audiooutput')
          .map((d, i) => ({ id: d.deviceId, nome: d.label || `Saída ${i + 1}` })),
      );
    } catch {
      this.saidas.set([]);
    }
  }
}
