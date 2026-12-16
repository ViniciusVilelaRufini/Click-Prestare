import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of, throwError } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';
import { SaudeService } from '../saude/saude.service';

/** Selo "Foto a refazer" (R14): ids do grupo `foto_a_refazer` do painel Saúde, numa chamada ao abrir a lista. */
describe('MoradoresPageComponent — selo Foto a refazer', () => {
  afterEach(() => TestBed.resetTestingModule());

  const m = (id: number) => ({
    id, nome: `M${id}`, email: null, documento: null, telefone: null, data_nascimento: '1980-01-01',
    tipo: 'proprietario', bloco: 'A', apartamento: '101', id_apartamento: 7, id_condominio: 1,
    photo: null, foto_pessoa: 'f.jpg', foto_documento: null, face_sync_status: 'synced',
  });

  function render(painel: any) {
    const saude = { painel: jest.fn(() => (painel instanceof Error ? throwError(() => painel) : of(painel))) };
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([m(1), m(2)])) } },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: SaudeService, useValue: saude },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, saude };
  }

  const selos = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('[data-selo-foto-a-refazer]')).map((s) => s.closest('[class]')?.textContent ?? '');

  it('selo Foto a refazer na lista, só nos ids do grupo', () => {
    const { el, saude } = render({
      geradoEm: 'x', ultimaVarreduraEm: null, varreduraLigada: true,
      grupos: [{ tipo: 'foto_a_refazer', titulo: 'Foto nova pedida ao morador', total: 1, itens: [{ chave: 'foto_a_refazer:morador:2', tipo: 'foto_a_refazer', titulo: 'M2', texto: '', alvo: { tipo: 'morador', id: 2 }, ficha: 'pessoa', acao: 'conversar' }] }],
    });
    expect(saude.painel).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('[data-selo-foto-a-refazer]').length).toBeGreaterThan(0);
    expect(el.textContent).toContain('Foto a refazer');
    // O selo fica na linha do M2 e nunca na do M1.
    for (const linha of Array.from(el.querySelectorAll('[data-selo-foto-a-refazer]'))) {
      const nome = linha.parentElement?.querySelector('p')?.textContent?.trim();
      expect(nome).toBe('M2');
    }
    expect(selos(el).length).toBeGreaterThan(0);
  });

  it('erro na leitura do painel → sem selo e a lista segue', () => {
    const { el } = render(new Error('x'));
    expect(el.querySelectorAll('[data-selo-foto-a-refazer]').length).toBe(0);
    expect(el.textContent).toContain('M1');
  });
});
