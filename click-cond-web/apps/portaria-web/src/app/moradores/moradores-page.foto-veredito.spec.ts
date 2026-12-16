import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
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
import { FotoVereditoComponent } from '../shared/foto-veredito.component';
import { FotoVereditoService } from '../shared/foto-veredito.service';

/** Entrega 4, Task 5: veredito da foto na hora, ao lado da prévia, sem travar o Salvar. */
describe('MoradoresPageComponent — foto conferida na hora', () => {
  const FOTO = 'data:image/jpeg;base64,QUFBQQ==';

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function renderizar(fixture: { componentRef: { changeDetectorRef: { markForCheck(): void } }; whenStable(): Promise<unknown> }) {
    fixture.componentRef.changeDetectorRef.markForCheck();
    await fixture.whenStable();
  }

  function build(conferir: jest.Mock) {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: FotoVereditoService, useValue: { conferir } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return { fixture, tela: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  function nascidoHa(anos: number): string {
    const d = new Date();
    d.setFullYear(d.getFullYear() - anos);
    d.setDate(d.getDate() - 10);
    return d.toISOString().slice(0, 10);
  }

  it('Moradores com data de nascimento de 15 anos passa menor=true ao componente', async () => {
    const conferir = jest.fn(() => of({ estado: 'boa', texto: 'ok' }));
    const { fixture, tela } = build(conferir);
    tela.abrirNovo();
    tela.novo.data_nascimento = nascidoHa(15);
    tela.fotoPessoaBase64.set(FOTO);
    await renderizar(fixture);
    const veredito = fixture.debugElement.query(By.directive(FotoVereditoComponent));
    expect(veredito).not.toBeNull();
    const cmp = veredito.componentInstance as FotoVereditoComponent;
    expect(cmp.menor).toBe(true);
    expect(cmp.para).toBe('morador');
    expect(cmp.foto).toBe(FOTO);
    expect(conferir).not.toHaveBeenCalled();
  });

  it('adulto: menor=false e a foto vai à conferência', async () => {
    const conferir = jest.fn(() => of({ estado: 'boa', texto: 'ok' }));
    const { fixture, tela } = build(conferir);
    tela.abrirNovo();
    tela.novo.data_nascimento = nascidoHa(40);
    tela.fotoPessoaBase64.set(FOTO);
    await renderizar(fixture);
    const cmp = fixture.debugElement.query(By.directive(FotoVereditoComponent)).componentInstance as FotoVereditoComponent;
    expect(cmp.menor).toBe(false);
  });

  it('o botão Salvar da tela de Moradores continua habilitado com veredito ruim', async () => {
    jest.useFakeTimers();
    const conferir = jest.fn(() => of({ estado: 'ruim', motivo: 'escura', texto: 'Foto escura: tire num lugar mais claro.' }));
    const { fixture, tela, el } = build(conferir);
    tela.abrirNovo();
    tela.novo.data_nascimento = nascidoHa(40);
    tela.fotoPessoaBase64.set(FOTO);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    jest.advanceTimersByTime(500);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(conferir).toHaveBeenCalledWith(FOTO, 'morador');
    expect(el.querySelector('[data-foto-veredito="ruim"]')?.textContent).toContain('Foto escura');
    const salvar = el.querySelector('[data-guia="morador-salvar"]') as HTMLButtonElement;
    expect(salvar).not.toBeNull();
    expect(salvar.disabled).toBe(false);
    expect(tela.novo.foto_pessoa ?? '').not.toContain('ruim');
  });
});
