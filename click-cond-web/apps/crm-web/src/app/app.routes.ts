import { Route } from '@angular/router';
import { authGuard } from './auth/auth.guard';

export const appRoutes: Route[] = [
  {
    path: 'login',
    loadComponent: () =>
      import('./auth/login-page.component').then((m) => m.LoginPageComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    loadComponent: () =>
      import('./shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'painel' },
      {
        // Shell do CRM: navegação, status de conexão, drawer e toasts.
        // Cada aba é uma rota filha lazy — dá deep-link, preserva a aba no F5
        // e garante que os pollings de cada aba morram no ngOnDestroy.
        path: 'painel',
        loadComponent: () =>
          import('./crm/crm-page.component').then((m) => m.CrmPageComponent),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'overview' },
          {
            path: 'overview',
            loadComponent: () => import('./crm/tabs/crm-overview.component').then((m) => m.CrmOverviewComponent),
          },
          {
            path: 'clientes',
            loadComponent: () => import('./crm/tabs/crm-clientes.component').then((m) => m.CrmClientesComponent),
          },
          {
            path: 'faturamento',
            loadComponent: () => import('./crm/tabs/crm-faturamento.component').then((m) => m.CrmFaturamentoComponent),
          },
          {
            path: 'impostos',
            loadComponent: () => import('./crm/tabs/crm-impostos.component').then((m) => m.CrmImpostosComponent),
          },
          {
            path: 'automacoes',
            loadComponent: () => import('./crm/tabs/crm-automacoes.component').then((m) => m.CrmAutomacoesComponent),
          },
          {
            path: 'relatorios',
            loadComponent: () => import('./crm/tabs/crm-relatorios.component').then((m) => m.CrmRelatoriosComponent),
          },
          {
            path: 'marketing',
            loadComponent: () => import('./crm/tabs/crm-marketing.component').then((m) => m.CrmMarketingComponent),
          },
          {
            path: 'whatsapp',
            loadComponent: () => import('./crm/tabs/crm-whatsapp.component').then((m) => m.CrmWhatsappComponent),
          },
          {
            path: 'atendimento',
            loadComponent: () => import('./crm/tabs/crm-atendimento.component').then((m) => m.CrmAtendimentoComponent),
          },
          {
            path: 'chamados',
            loadComponent: () => import('./crm/tabs/crm-chamados.component').then((m) => m.CrmChamadosComponent),
          },
          {
            path: 'superlogica',
            loadComponent: () => import('./crm/tabs/crm-superlogica.component').then((m) => m.CrmSuperlogicaComponent),
          },
          {
            path: 'interfone',
            loadComponent: () => import('./crm/tabs/crm-interfone.component').then((m) => m.CrmInterfoneComponent),
          },
          {
            path: 'monitoramento-3d',
            loadComponent: () => import('./crm/tabs/crm-monitoramento-3d.component').then((m) => m.CrmMonitoramento3dComponent),
          },
          {
            path: 'qualidade-ia',
            loadComponent: () => import('./crm/tabs/crm-qualidade-ia.component').then((m) => m.CrmQualidadeIaComponent),
          },
          {
            path: 'diagnostico-ia',
            loadComponent: () => import('./crm/tabs/crm-diagnostico-ia.component').then((m) => m.CrmDiagnosticoIaComponent),
          },
          {
            path: 'central-operadores',
            loadComponent: () =>
              import('./crm/tabs/crm-central-operadores.component').then((m) => m.CrmCentralOperadoresComponent),
          },
          {
            path: 'configuracoes',
            loadComponent: () => import('./crm/tabs/crm-configuracoes.component').then((m) => m.CrmConfiguracoesComponent),
          },
        ],
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
