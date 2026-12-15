import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { SidebarComponent } from './sidebar.component';
import { AuthService } from '../auth/auth.service';
import { ThemeService } from '../shared/theme.service';
import { InterfoneStore } from '../interfone/interfone.store';
import { DeliveryAlertasService } from '../delivery/delivery-alertas.service';

describe('Sidebar — contador do Delivery', () => {
  const pendentes = signal(3);
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, nome: 'Síndico', turno: 'Síndico' }), temMultiplosCondominios: () => false, condominioNome: () => 'Cond' } },
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: signal(false) } },
        { provide: DeliveryAlertasService, useValue: { pendentes, iniciar: jest.fn() } },
      ],
    });
  });

  const link = () => {
    const f = TestBed.createComponent(SidebarComponent);
    f.detectChanges();
    const a = Array.from<HTMLAnchorElement>(f.nativeElement.querySelectorAll('a')).find((x) => x.getAttribute('href') === '/delivery');
    return a!;
  };

  it('mostra o número de entregas pedindo ação', () => {
    pendentes.set(3);
    const tag = link().querySelector('.ps-tag');
    expect(tag?.textContent?.trim()).toBe('3');
    expect(tag?.getAttribute('aria-label')).toBe('3 entregas pedindo ação');
  });

  it('sem pendentes não mostra o contador', () => {
    pendentes.set(0);
    expect(link().querySelector('.ps-tag')).toBeNull();
  });
});
