import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { authGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { ToastService } from '../shared/toast.service';

describe('authGuard — rotas restritas ao síndico', () => {
  const navigate = jest.fn();

  function executar(info: { turno: string | null } | null, path: string, url = `/${path}`, warning = jest.fn()) {
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { navigate } },
        { provide: ToastService, useValue: { warning } },
        { provide: AuthService, useValue: { isLoggedIn: () => !!info, porteiroInfo: () => info } },
      ],
    });
    return TestBed.runInInjectionContext(() =>
      authGuard({ routeConfig: { path } } as any, { url } as any),
    );
  }

  beforeEach(() => navigate.mockReset());

  it.each(['terminais-faciais', 'financeiro', 'relatorios'])(
    'porteiro é redirecionado para /dashboard em /%s',
    (rota) => {
      expect(executar({ turno: 'Diurno' }, rota)).toBe(false);
      expect(navigate).toHaveBeenCalledWith(['/dashboard']);
    },
  );

  // Rodada 3 (M10): o porteiro abre Configurações para trocar a própria senha (a tela só lhe mostra essa aba).
  it('porteiro entra em /configuracoes', () => {
    expect(executar({ turno: 'Diurno' }, 'configuracoes')).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('porteiro barrado recebe o aviso "Seu perfil não tem acesso a esta tela."', () => {
    const aviso = jest.fn();
    expect(executar({ turno: 'Diurno' }, 'financeiro', undefined, aviso)).toBe(false);
    expect(aviso).toHaveBeenCalledWith('Seu perfil não tem acesso a esta tela.');
  });

  it('síndico não recebe aviso', () => {
    const aviso = jest.fn();
    expect(executar({ turno: 'Síndico' }, 'financeiro', undefined, aviso)).toBe(true);
    expect(aviso).not.toHaveBeenCalled();
  });

  it('porteiro do app (QR) também é barrado', () => {
    expect(executar({ turno: 'Porteiro (App)' }, 'terminais-faciais')).toBe(false);
  });

  it.each(['configuracoes', 'terminais-faciais', 'financeiro', 'relatorios'])(
    'síndico entra em /%s',
    (rota) => {
      expect(executar({ turno: 'Síndico' }, rota)).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
    },
  );

  it('porteiro continua entrando nas telas operacionais', () => {
    expect(executar({ turno: 'Diurno' }, 'visitantes')).toBe(true);
  });

  it('sem sessão manda para o login', () => {
    expect(executar(null, 'dashboard')).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
