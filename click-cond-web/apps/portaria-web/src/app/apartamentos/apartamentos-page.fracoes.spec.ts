import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { ApartamentosPageComponent } from './apartamentos-page.component';
import { ApartamentosApi } from './apartamentos.service';
import { VagasApi } from './vagas.service';
import { MoradoresApi } from '../moradores/moradores.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/** As frações ideais do condomínio precisam fechar em 100%; a tela avisa quando não fecham. */
function build(fracoes: (string | null)[]) {
  const lista = fracoes.map((fracao, i) => ({ id: i + 1, bloco: 'A', apto: String(101 + i), fracao, id_condominio: 1 }));
  TestBed.configureTestingModule({
    imports: [ApartamentosPageComponent],
    providers: [
      { provide: ApartamentosApi, useValue: { list: jest.fn(() => of(lista)) } },
      { provide: VagasApi, useValue: {} },
      { provide: MoradoresApi, useValue: {} },
      { provide: HttpClient, useValue: { get: jest.fn(() => of([])) } },
      { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }) } },
    ],
  });
  const f = TestBed.createComponent(ApartamentosPageComponent);
  f.detectChanges();
  return { f, tela: f.componentInstance, el: f.nativeElement as HTMLElement };
}
const aviso = (el: HTMLElement) => el.querySelector('[data-teste="aviso-fracoes"]')?.textContent?.replace(/\s+/g, ' ').trim();

describe('ApartamentosPage — soma das frações ideais', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('34 unidades de 0.025 somam 85%: avisa', () => {
    const { el } = build(Array(34).fill('0.025'));
    expect(aviso(el)).toBe('As frações ideais somam 85% (deveriam somar 100%).');
  });

  it('40 unidades de 0.025 fecham 100%: sem aviso (tolerância de 0,001)', () => {
    const { el } = build(Array(40).fill('0.025'));
    expect(aviso(el)).toBeUndefined();
  });

  it('aceita vírgula e ignora unidades sem fração; sem nenhuma fração não avisa', () => {
    expect(aviso(build(['0,5', '0,25', null]).el)).toBe('As frações ideais somam 75% (deveriam somar 100%).');
    TestBed.resetTestingModule();
    expect(aviso(build([null, null]).el)).toBeUndefined();
  });

  it('busca ativa: a lista é parcial, então não avisa', () => {
    const { f, tela, el } = build(Array(34).fill('0.025'));
    tela.search.set('101');
    f.detectChanges();
    expect(aviso(el)).toBeUndefined();
  });
});
