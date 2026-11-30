import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { EncomendasPageComponent } from './encomendas-page.component';
import { Encomenda, EncomendasApi } from './encomendas.service';

describe('EncomendasPageComponent — busca por bloco + apartamento', () => {
  const enc = (id: number, bloco: string): Encomenda => ({
    id, descricao: 'Caixa', destinatario_apto: '101', destinatario_bloco: bloco,
    recebido_de: null, recebido_em: '2026-10-05T14:30:00', retirado_em: null, retirado_por: null,
    status: 'Aguardando',
  });
  afterEach(() => TestBed.resetTestingModule());

  it.each(['b 101', 'b101', 'Bloco B 101'])('"%s" acha só a encomenda do bloco B', (t) => {
    TestBed.configureTestingModule({
      imports: [EncomendasPageComponent],
      providers: [
        provideRouter([]),
        { provide: EncomendasApi, useValue: { list: () => of([enc(1, 'Bloco B'), enc(2, 'Bloco C')]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
      ],
    });
    const f = TestBed.createComponent(EncomendasPageComponent);
    f.detectChanges();
    f.componentInstance.busca.set(t);
    expect(f.componentInstance.encomendasFiltradas().map((e) => e.id)).toEqual([1]);
  });
});
