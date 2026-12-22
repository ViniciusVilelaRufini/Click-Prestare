import { Component, inject, computed, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { ehPorteiro, ROTAS_SO_SINDICO } from '../auth/papel';
import { NetworkStatusService } from '../core/network-status.service';
import { ThemeService } from '../shared/theme.service';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { InterfoneStore } from '../interfone/interfone.store';
import { ConfirmService } from '../shared/confirm.service';
import { DeliveryAlertasService } from '../delivery/delivery-alertas.service';

interface NavItem {
  label: string;
  path: string;
  icon: string;
}

interface NavGroup {
  category: string;
  items: NavItem[];
}

/**
 * Âncoras do tutorial (Ajuda → passo a passo) nos itens do menu: `data-guia="<valor>"` no link.
 * O teste estático dos roteiros (ajuda/guia) aceita estes valores como âncoras existentes.
 */
export const ANCORAS_MENU: Readonly<Record<string, string>> = {
  '/dashboard': 'menu-dashboard',
  '/interfone': 'menu-interfone',
  '/monitoramento': 'menu-monitoramento',
  '/visitantes': 'menu-visitantes',
  '/prestadores': 'menu-prestadores',
  '/encomendas': 'menu-encomendas',
  '/delivery': 'menu-delivery',
  '/ocorrencias': 'menu-ocorrencias',
  '/moradores': 'menu-moradores',
  '/apartamentos': 'menu-apartamentos',
  '/veiculos': 'menu-veiculos',
  '/prestadores/cadastro': 'menu-funcionarios',
  '/comunicados': 'menu-comunicados',
  '/areas-sociais': 'menu-areas-sociais',
  '/assembleias': 'menu-assembleias',
  '/financeiro': 'menu-financeiro',
  '/documentos': 'menu-documentos',
  '/relatorios': 'menu-relatorios',
  '/configuracoes': 'menu-configuracoes',
};

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, SlideIndicatorDirective],
  templateUrl: './sidebar.component.html',
  styles: [`
    .ps-nav-grp {
      margin: 14px 0 6px;
      padding: 0 12px;
    }
    .ps-nav-grp:first-of-type {
      margin-top: 4px;
    }
    .ps-nav-item {
      position: relative;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 12px;
      height: 34px;
      padding: 0 12px;
      font-size: 14px;
      color: var(--ink-muted);
      transition: color 0.2s;
    }
    .ps-nav-item:hover {
      color: var(--ink);
    }
    .ps-nav-item.on {
      color: var(--on-brand);
    }
    .ps-nav-svg {
      width: 17px;
      height: 17px;
    }
    .ps-slide-ind {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      height: 34px;
      opacity: 0;
      background: var(--brand);
      z-index: 0;
      transition: top 0.32s cubic-bezier(0.2, 0.8, 0.2, 1), height 0.32s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s;
    }
  `],
})
export class SidebarComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private theme = inject(ThemeService);
  private readonly rede = inject(NetworkStatusService);
  /** Estado real da conexão (navegador + última resposta da API). */
  readonly semConexao = this.rede.hasConnectionIssue;
  readonly isLight = this.theme.isLight;
  @Output() linkClicked = new EventEmitter<void>();

  /** Sair pede confirmação: um clique sem querer derrubava o turno (e o aparelho confiável do síndico). */
  async sair(): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Sair do console',
      message: 'Encerrar o turno neste computador?',
      confirmLabel: 'Sair',
      variant: 'primary',
    });
    if (ok) this.auth.logout();
  }

  private readonly alertasDelivery = inject(DeliveryAlertasService);
  readonly deliveryPendentes = this.alertasDelivery.pendentes;

  constructor() {
    // Contador e aviso do Delivery valem em qualquer tela do console.
    this.alertasDelivery.iniciar();
  }

  readonly isPorteiro = computed(() => ehPorteiro(this.auth.porteiroInfo()));
  /** Interfone ligado para este login (porteiro de condomínio com o módulo contratado e ativo). */
  private readonly interfone = inject(InterfoneStore);

  /** Âncora do passo a passo da Ajuda para o item do menu (null = item sem âncora). */
  ancoraMenu(path: string): string | null {
    return ANCORAS_MENU[path] ?? null;
  }

  /**
   * O porteiro não vê as telas que o guard recusa a ele (ROTAS_SO_SINDICO). Configurações aparece: ele abre a
   * tela para trocar a própria senha, e ela só mostra a aba "Segurança e Perfil".
   */
  mostraNoMenu(path: string): boolean {
    if (path === '/interfone') return this.interfone.ativo();
    return !this.isPorteiro() || !ROTAS_SO_SINDICO.includes(path.replace(/^\//, ''));
  }

  toggleTheme() {
    this.theme.toggleTheme();
  }

  /** Abre a escolha de condomínio (síndico com mais de um vínculo). */
  trocarCondominio() {
    this.linkClicked.emit();
    this.router.navigate(['/selecionar-condominio']);
  }


  readonly menu: NavGroup[] = [
    {
      category: 'Principal',
      items: [
        { label: 'Dashboard', path: '/dashboard', icon: '◉' },
        { label: 'Interfone', path: '/interfone', icon: '☏' },
        { label: 'Monitoramento', path: '/monitoramento', icon: '◎' }
      ]
    },
    {
      category: 'Operação',
      items: [
        { label: 'Visitantes', path: '/visitantes', icon: '◆' },
        { label: 'Prestadores', path: '/prestadores', icon: '✦' },
        { label: 'Encomendas', path: '/encomendas', icon: '⬚' },
        { label: 'Delivery', path: '/delivery', icon: 'D' },
        { label: 'Ocorrências', path: '/ocorrencias', icon: '!' }
      ]
    },
    {
      category: 'Gestão',
      items: [
        { label: 'Moradores', path: '/moradores', icon: '✪' },
        { label: 'Apartamentos', path: '/apartamentos', icon: '▣' },
        { label: 'Veículos', path: '/veiculos', icon: '▤' },
        { label: 'Funcionários', path: '/prestadores/cadastro', icon: '✦' }
      ]
    },
    {
      category: 'Serviços',
      items: [
        { label: 'Comunicados', path: '/comunicados', icon: '✎' },
        { label: 'Áreas Sociais', path: '/areas-sociais', icon: '◈' },
        { label: 'Assembleias', path: '/assembleias', icon: '§' }
      ]
    },
    {
      category: 'Administrativo',
      items: [
        { label: 'Financeiro', path: '/financeiro', icon: '$' },
        { label: 'Documentos', path: '/documentos', icon: '▭' },
        { label: 'Relatórios', path: '/relatorios', icon: '▦' },
        { label: 'Configurações', path: '/configuracoes', icon: '✱' }
      ]
    }
  ];
}
