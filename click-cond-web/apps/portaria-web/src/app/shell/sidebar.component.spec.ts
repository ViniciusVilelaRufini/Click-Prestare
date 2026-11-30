import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { SidebarComponent } from './sidebar.component';
import { AuthService } from '../auth/auth.service';
import { NetworkStatusService } from '../core/network-status.service';
import { ThemeService } from '../shared/theme.service';
import { InterfoneStore } from '../interfone/interfone.store';
import { ConfirmService } from '../shared/confirm.service';

describe('SidebarComponent — itens do menu por papel', () => {
  let info: any;
  const interfoneAtivo = signal(false);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: () => info } },
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: interfoneAtivo } },
      ],
    });
    interfoneAtivo.set(false);
  });

  const visiveis = () => {
    const s = TestBed.runInInjectionContext(() => new SidebarComponent());
    return s.menu.flatMap((g) => g.items).filter((i) => s.mostraNoMenu(i.path)).map((i) => i.path);
  };

  it('porteiro vê Configurações (troca da própria senha), mas não Financeiro nem Relatórios', () => {
    info = { id_condominio: 1, nome: 'Porteiro', turno: 'Noturno' };
    const paths = visiveis();
    expect(paths).toContain('/configuracoes');
    expect(paths).not.toContain('/financeiro');
    expect(paths).not.toContain('/relatorios');
  });

  it('Interfone fica logo abaixo do Dashboard e só aparece com o interfone ativo (porteiro com o módulo ligado)', () => {
    info = { id_condominio: 1, nome: 'Porteiro', turno: 'Noturno' };
    expect(visiveis()).not.toContain('/interfone');
    interfoneAtivo.set(true);
    const paths = visiveis();
    expect(paths.slice(0, 2)).toEqual(['/dashboard', '/interfone']);
  });

  it('síndico vê todos os itens', () => {
    info = { id_condominio: 1, nome: 'Síndico', turno: 'Síndico' };
    expect(visiveis()).toEqual(expect.arrayContaining(['/configuracoes', '/financeiro', '/relatorios']));
  });
});

describe('SidebarComponent — estado de conexão', () => {
  it('reflete o estado real da rede, não um rótulo fixo', () => {
    const rede = { hasConnectionIssue: signal(false) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: () => null } },
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
        { provide: NetworkStatusService, useValue: rede },
        { provide: InterfoneStore, useValue: { ativo: signal(false) } },
      ],
    });
    const s = TestBed.runInInjectionContext(() => new SidebarComponent());
    expect(s.semConexao()).toBe(false);
    rede.hasConnectionIssue.set(true);
    expect(s.semConexao()).toBe(true);
  });
});

describe('SidebarComponent — Sair pede confirmação', () => {
  function montar(resposta: boolean) {
    const logout = jest.fn();
    const ask = jest.fn().mockResolvedValue(resposta);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ turno: 'Diurno' }), logout } },
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: signal(false) } },
        { provide: ConfirmService, useValue: { ask } },
      ],
    });
    return { logout, ask, s: TestBed.runInInjectionContext(() => new SidebarComponent()) };
  }

  it('confirmando, encerra o turno', async () => {
    const { s, logout, ask } = montar(true);
    await s.sair();
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ message: 'Encerrar o turno neste computador?' }));
    expect(logout).toHaveBeenCalled();
  });

  it('cancelando, a sessão segue aberta', async () => {
    const { s, logout } = montar(false);
    await s.sair();
    expect(logout).not.toHaveBeenCalled();
  });
});
