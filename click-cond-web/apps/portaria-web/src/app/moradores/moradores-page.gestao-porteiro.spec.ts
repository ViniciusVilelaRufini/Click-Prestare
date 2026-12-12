import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';

/** Dono 12/12: o porteiro de turno não remove, não importa e não exporta moradores (a API recusa). */
describe('MoradoresPageComponent — remover, importar e exportar', () => {
  afterEach(() => TestBed.resetTestingModule());

  const MORADOR = { id: 5, nome: 'Ana', id_apartamento: 3, bloco: 'A', apto: '101' };

  function build(token: string | null) {
    const api = { list: jest.fn(() => of([MORADOR])), remove: jest.fn(() => of({ ok: true })), exportExcel: jest.fn(() => of({ base64: '', filename: 'x' })) };
    const confirm = { ask: jest.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: api },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: confirm },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Dia' }), token } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, cmp: fixture.componentInstance, api, confirm };
  }
  const token = (typeAccess: string) => `x.${btoa(JSON.stringify({ typeAccess }))}.y`;
  const botoes = (el: HTMLElement) => ({
    exportar: !!el.querySelector('button[title^="Exportar cadastro"]'),
    importar: !!el.querySelector('button[title^="Importar moradores"]'),
    remover: !!el.querySelector('button[title^="Remover"]'),
  });

  it('porteiro de turno não vê Exportar, Importar nem Remover, e remover() não chama a API', async () => {
    const { el, cmp, api, confirm } = build(null);
    expect(botoes(el)).toEqual({ exportar: false, importar: false, remover: false });
    await cmp.remover(MORADOR as any);
    expect(confirm.ask).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
  });

  it('síndico vê os três', () => {
    expect(botoes(build(token('Sindico')).el)).toEqual({ exportar: true, importar: true, remover: true });
  });

  it('funcionário vê os três (a API confere a permissão "Apartamentos")', () => {
    expect(botoes(build(token('Funcionario')).el)).toEqual({ exportar: true, importar: true, remover: true });
  });
});
