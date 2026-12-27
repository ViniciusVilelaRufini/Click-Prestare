import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { CrmStore } from './crm.store';
import { AuthService } from '../auth/auth.service';
import { ClienteDrawerComponent } from './cliente/cliente-drawer.component';
import { ToastContainerComponent } from '../shared/ui/toast-container.component';
import { SkeletonComponent } from '../shared/ui/skeleton.component';
import { iniciais } from './crm-format';
import { WhatsappApi } from './whatsapp.service';
import { CrmApi } from './crm.service';
import { VisorTelaComponent } from './tela/visor-tela.component';
import { VisorPcComponent } from './tela/visor-pc.component';
import { TelaVisorStore } from './tela/tela-visor.store';

interface ItemNav {
  rota: string;
  label: string;
  labelCurto: string;
  icone: string;
}

/**
 * Shell do painel do CRM (layout "Verdant"): cabeçalho com saudação, busca
 * global e ações circulares; rail de ícones flutuante no desktop e barra de
 * pílulas rolável no mobile. Também hospeda o drawer de cliente e os toasts.
 * Cada aba é uma rota filha lazy sob /painel — ver app.routes.ts.
 * O estado compartilhado entre abas vive no CrmStore.
 */
@Component({
  selector: 'app-crm-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ClienteDrawerComponent,
    ToastContainerComponent,
    SkeletonComponent,
    VisorTelaComponent,
    VisorPcComponent,
  ],
  templateUrl: './crm-page.component.html',
})
export class CrmPageComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  readonly store = inject(CrmStore);
  readonly telaVisor = inject(TelaVisorStore);
  private readonly router = inject(Router);

  readonly iniciais = iniciais;

  /** Termo digitado na busca global do cabeçalho. */
  readonly termoBusca = signal('');

  /** Primeiro nome do admin logado — usado na saudação. */
  readonly primeiroNome = computed(
    () => (this.auth.adminInfo()?.nome || 'Gestor').trim().split(/\s+/)[0],
  );

  /** Quantidade de sinais no radar de risco (ponto vermelho do sino). */
  readonly totalAlertas = computed(() => this.store.overview()?.alertas?.length ?? 0);

  /** Itens de navegação (mesma fonte para sidebar e barra mobile). */
  readonly navItens: ItemNav[] = [
    {
      rota: 'overview',
      label: 'Visão geral',
      labelCurto: 'Visão geral',
      icone: 'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z',
    },
    {
      rota: 'clientes',
      label: 'Clientes',
      labelCurto: 'Clientes',
      icone: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
    },
    {
      rota: 'faturamento',
      label: 'Faturamento',
      labelCurto: 'Faturamento',
      icone: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z',
    },
    {
      rota: 'impostos',
      label: 'Impostos',
      labelCurto: 'Impostos',
      icone:
        'M9 14.25l6-6m4.5-3.493V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0c1.1.128 1.907 1.077 1.907 2.185zM9.75 9h.008v.008H9.75V9zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 4.5h.008v.008h-.008V13.5zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z',
    },
    {
      rota: 'automacoes',
      label: 'Automações',
      labelCurto: 'Automações',
      icone: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9',
    },
    {
      rota: 'relatorios',
      label: 'Relatórios',
      labelCurto: 'Relatórios',
      icone: 'M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
    },
    {
      rota: 'marketing',
      label: 'Marketing',
      labelCurto: 'Marketing',
      icone: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
    },
    {
      rota: 'whatsapp',
      label: 'WhatsApp',
      labelCurto: 'WhatsApp',
      icone: 'M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z',
    },
    {
      rota: 'atendimento',
      label: 'Atendimento',
      labelCurto: 'Atendimento',
      icone: 'M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM12 21a9 9 0 10-8.012-4.9L3 21l4.9-.988A8.96 8.96 0 0012 21z',
    },
    {
      rota: 'chamados',
      label: 'Chamados',
      labelCurto: 'Chamados',
      icone: 'M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z',
    },
    {
      rota: 'superlogica',
      label: 'Superlógica',
      labelCurto: 'Superlógica',
      icone: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4',
    },
    {
      rota: 'interfone',
      label: 'Interfone',
      labelCurto: 'Interfone',
      icone:
        'M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106a1.125 1.125 0 00-1.173.417l-.97 1.293a12.035 12.035 0 01-7.143-7.143l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z',
    },
    {
      rota: 'monitoramento-3d',
      label: 'Monitoramento 3D',
      labelCurto: '3D',
      icone: 'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
    },
    {
      rota: 'qualidade-ia',
      label: 'Qualidade da portaria virtual',
      labelCurto: 'Qualidade IA',
      icone: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z',
    },
    {
      rota: 'diagnostico-ia',
      label: 'Diagnóstico da IA',
      labelCurto: 'Diagnóstico',
      icone: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
    },
    {
      rota: 'central-operadores',
      label: 'Operadores da central',
      labelCurto: 'Central',
      icone:
        'M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z',
    },
    {
      rota: 'configuracoes',
      label: 'Configurações',
      labelCurto: 'Config.',
      icone: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
    },
  ];

  private waApi = inject(WhatsappApi);
  /** Não lidas do WhatsApp comercial, para o selo no menu. */
  naoLidasWa = signal(0);
  private waTimer?: ReturnType<typeof setInterval>;

  private crmApi = inject(CrmApi);
  /** Selo do menu "Atendimento": não lidas se houver, senão conversas abertas. */
  atendimentosAbertos = signal(0);
  private atendTimer?: ReturnType<typeof setInterval>;

  constructor() {
    // Operador abriu/respondeu/resolveu no Atendimento: atualiza o selo sem esperar o intervalo.
    effect(() => {
      if (this.store.atendimentoMudou() > 0) this.atualizarAtendimentos();
    });
  }

  ngOnInit(): void {
    this.store.carregarTudo();
    this.store.iniciarHealthPolling();
    this.atualizarNaoLidasWa();
    this.waTimer = setInterval(() => this.atualizarNaoLidasWa(), 30_000);
    this.atualizarAtendimentos();
    this.atendTimer = setInterval(() => this.atualizarAtendimentos(), 15_000);
  }

  private atualizarAtendimentos(): void {
    this.crmApi.atendimentoContagem().subscribe({ next: (r) => this.atendimentosAbertos.set(r.nao_lidas > 0 ? r.nao_lidas : r.abertas), error: () => undefined });
  }

  private atualizarNaoLidasWa(): void {
    this.waApi.naoLidas().subscribe({ next: (r) => this.naoLidasWa.set(r.total), error: () => undefined });
  }

  ngOnDestroy(): void {
    this.store.pararHealthPolling();
    clearInterval(this.waTimer);
    clearInterval(this.atendTimer);
  }

  carregar(): void {
    this.store.carregar();
  }

  verificarConexao(): void {
    this.store.verificarConexao();
  }

  /** Busca global: publica o termo no store e leva para o diretório de clientes. */
  buscar(): void {
    this.store.buscaGlobal.set(this.termoBusca().trim());
    this.store.fecharCliente();
    this.router.navigate(['/painel/clientes']);
  }

  /** Trocar de aba fecha o drawer para não sobrepor a nova tela. */
  onTrocarAba(): void {
    this.store.fecharCliente();
  }
}
