import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/**
 * Task 15 (varredura 30/11): o editor de funcionário usava rótulos de prestador ("Foto do prestador",
 * categorias de serviço, "Unidade de destino" para um porteiro), os chips de dia tinham dois padrões
 * opostos e o Esc não fechava o drawer.
 */
describe('PrestadoresPageComponent — editor de funcionário e Esc', () => {
  afterEach(() => TestBed.resetTestingModule());

  const porteiro = { id: 1, nome: 'Zé Porteiro', telefone: null, email: 'ze@x.com', categorias: 'Elétrica', id_condominio: 1, hasPortariaAccess: true, loginPortariaProprio: true, dias_semana: 'seg,ter' };
  const encanador = { id: 2, nome: 'João Encanador', telefone: null, email: null, categorias: 'Hidráulica', id_condominio: 1, hasPortariaAccess: false, dias_semana: 'seg' };

  function render() {
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        { provide: PrestadoresApi, useValue: { list: () => of([porteiro, encanador]), create: jest.fn(() => of({ id: 3 })), update: jest.fn(() => of({})), remove: jest.fn(), clearFoto: jest.fn() } },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        // Sessão de síndico: só ele abre o editor de funcionário (12/12).
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'S', turno: 'Síndico', id_condominio: 1 }), token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjcsImlkX2NvbmRvbWluaW8iOjEsInR5cGVBY2Nlc3MiOiJTaW5kaWNvIn0.x' } },
      ],
    });
    const fixture = TestBed.createComponent(PrestadoresPageComponent);
    fixture.detectChanges();
    const atualizar = () => {
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
    };
    return { atualizar, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));

  it('editar funcionário com acesso ao sistema: sem "Foto do prestador", sem categorias de serviço e sem unidade de destino', () => {
    const { atualizar, cmp, el } = render();
    cmp.abrirEditar(porteiro as any);
    atualizar();
    const texto = (el.querySelector('.ps-drawer') as HTMLElement).textContent ?? '';
    expect(texto).toContain('Editar funcionário');
    expect(texto).toContain('Foto do funcionário');
    expect(texto).not.toMatch(/Foto do prestador/i);
    expect(texto).not.toContain('Elétrica');
    expect(texto).not.toContain('Unidade de destino');
  });

  it('funcionário sem acesso ao sistema (profissional do condomínio) mantém categorias e unidade', () => {
    const { atualizar, cmp, el } = render();
    cmp.abrirEditar(encanador as any);
    atualizar();
    const texto = (el.querySelector('.ps-drawer') as HTMLElement).textContent ?? '';
    expect(texto).toContain('Elétrica');
    expect(texto).toContain('Unidade de destino');
    expect(texto).not.toMatch(/Foto do prestador/i);
  });

  it('chips de dia: marcado = preenchido (aria-pressed), desmarcado = vazado, nenhum com "•"', () => {
    const { atualizar, cmp, el } = render();
    cmp.abrirEditar(encanador as any);
    atualizar();
    const chips = Array.from(el.querySelectorAll('.ps-dia-chip')) as HTMLElement[];
    expect(chips.map((c) => c.textContent?.trim())).toEqual(['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false', 'false']);
    expect(chips.every((c) => !(c.textContent ?? '').includes('•') && !c.querySelector('.rounded-full'))).toBe(true);
  });

  it('Esc fecha o drawer do funcionário', () => {
    const { cmp } = render();
    cmp.abrirEditar(encanador as any);
    expect(cmp.showForm).toBe(true);
    esc();
    expect(cmp.showForm).toBe(false);
  });

  it('Esc fecha o detalhe do funcionário', () => {
    const { cmp } = render();
    cmp.detalhesPrestador.set(encanador as any);
    esc();
    expect(cmp.detalhesPrestador()).toBeNull();
  });
});
