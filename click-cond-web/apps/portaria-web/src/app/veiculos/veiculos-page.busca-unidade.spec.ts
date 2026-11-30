import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { VeiculosPageComponent } from './veiculos-page.component';
import { VeiculosApi } from '../moradores/veiculos.service';
import { MoradoresApi } from '../moradores/moradores.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { GuaritaService } from '../guarita/guarita.service';

const v = (id: number, placa: string, bloco: string) => ({
  id, id_morador: id, id_condominio: 3, placa, cor: null, marca_modelo: null, id_tag: null, tag: null,
  morador: { id, nome: `Morador ${id}`, bloco, apartamento: '104' },
});

describe('Veículos — busca por unidade e placa', () => {
  function build() {
    TestBed.configureTestingModule({
      imports: [VeiculosPageComponent],
      providers: [
        { provide: VeiculosApi, useValue: { listAll: jest.fn(() => of([v(1, 'ABC1234', 'Bloco B'), v(2, 'XYZ9K88', 'Bloco C')])), listTags: jest.fn(() => of([])) } },
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
        { provide: GuaritaService, useValue: { listarGuaritas: () => of([]) } },
      ],
    });
    const f = TestBed.createComponent(VeiculosPageComponent);
    f.detectChanges();
    return f.componentInstance;
  }
  afterEach(() => TestBed.resetTestingModule());

  it.each(['b 104', 'b104', 'Bloco B 104'])('"%s" acha só o carro do bloco B', (t) => {
    const tela = build();
    tela.busca.set(t);
    expect(tela.veiculosFiltrados().map((x) => x.id)).toEqual([1]);
  });

  it('placa com hífen acha a placa sem hífen', () => {
    const tela = build();
    tela.busca.set('abc-1234');
    expect(tela.veiculosFiltrados().map((x) => x.id)).toEqual([1]);
  });
});
