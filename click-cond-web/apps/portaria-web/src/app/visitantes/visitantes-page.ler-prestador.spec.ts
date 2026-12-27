import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { LerPrestadorComponent } from '../shared/ler-prestador.component';

describe('VisitantesPageComponent — crachá ou ordem de serviço', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function montar(modo: 'visitante' | 'prestador') {
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: () => of([]), detalhes: () => of(null), buscarPessoa: () => of(null) } },
        { provide: ActivatedRoute, useValue: { data: of({ modo }), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        { provide: RealtimeService, useValue: { connect: () => null, disconnect: jest.fn() } },
        { provide: ApartamentosApi, useValue: { list: () => of([{ id: 106, bloco: 'A', apto: '106' }]) } },
      ],
    });
    const f = TestBed.createComponent(VisitantesPageComponent);
    await f.whenStable();
    f.componentInstance.abrirNovo();
    f.changeDetectorRef.markForCheck();
    f.detectChanges();
    await f.whenStable();
    return { f, comp: f.componentInstance, leitor: () => f.debugElement.query(By.directive(LerPrestadorComponent)) };
  }

  it('prestador: preenche nome, serviço, empresa e unidade, e fechar limpa o resumo', async () => {
    const { f, comp, leitor } = await montar('prestador');
    comp.fotoCracha.set('data:image/jpeg;base64,QQ==');
    (leitor().componentInstance as LerPrestadorComponent).lido.emit({ nome: 'Carlos Lima', empresa: 'NET', servico: 'Internet', numero_os: null, apto: '106', bloco: 'A' });
    await f.whenStable();
    expect(comp.novo.nome).toBe('Carlos Lima');
    expect(comp.novo.id_apartamento).toBe(106);
    expect([...comp.categoriasSelecionadas()]).toEqual(['Internet', 'Empresa: NET']);
    expect(comp.novo.foto_documento).toBeFalsy();
    expect(comp.fotoCracha()).toBeNull();
    expect(f.nativeElement.querySelector('[data-testid="resumo-ler-cracha"]')?.textContent).toContain('nome, serviço, empresa, unidade');
    comp.cancelarForm();
    expect(comp.resumoCracha()).toBeNull();
  });

  it('visitante comum não mostra o botão do crachá', async () => {
    expect((await montar('visitante')).leitor()).toBeNull();
  });
});
