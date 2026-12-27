import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { EncomendasPageComponent } from './encomendas-page.component';
import { EncomendasApi } from './encomendas.service';
import { PilhaEncomendasComponent } from './pilha-encomendas.component';

describe('EncomendasPageComponent — várias de uma vez', () => {
  it('abre a gaveta; ao fechar com registros recarrega a lista e avisa', async () => {
    const list = jest.fn(() => of([]));
    TestBed.configureTestingModule({
      imports: [EncomendasPageComponent],
      providers: [provideRouter([]), { provide: EncomendasApi, useValue: { list } }, { provide: ApartamentosApi, useValue: { list: () => of([]) } }],
    });
    const f = TestBed.createComponent(EncomendasPageComponent);
    await f.whenStable();
    const gaveta = () => f.debugElement.query(By.directive(PilhaEncomendasComponent));
    expect(gaveta()).toBeNull();
    (f.nativeElement.querySelector('[data-guia="encomendas-pilha"]') as HTMLButtonElement).click();
    await f.whenStable();
    const antes = list.mock.calls.length;
    (gaveta().componentInstance as PilhaEncomendasComponent).fechada.emit({ registradas: 3, semAviso: 1 });
    await f.whenStable();
    expect(gaveta()).toBeNull();
    expect(list.mock.calls.length).toBe(antes + 1);
    expect(f.nativeElement.textContent).toContain('3 encomendas registradas. Em 1 ninguém foi avisado');
  });
});
