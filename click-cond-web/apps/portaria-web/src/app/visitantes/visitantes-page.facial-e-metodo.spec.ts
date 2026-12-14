import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * 14/12 (detalhe do visitante): o selo "Facial sincr." só com foto de rosto E synced; o card "Método"
 * conta as entradas pelo interfone (portaria virtual, porteiro, morador) como terceira categoria.
 */
describe('VisitantesPageComponent — selo do facial e método no detalhe (14/12)', () => {
  const detalhes = (foto: string | null) => ({
    visitante: {
      id: 1, id_pessoa: 1, nome: 'Fulano de Tal', foto_pessoa: foto, face_sync_status: 'synced', dias_semana: null,
      data_hora_inicio: null, data_hora_termino: null, is_visitante: 1, is_prestador: 0, id_apartamento: 10,
    },
    stats: {
      totalEntradas: 4, totalSaidas: 0, totalNegados: 0, primeiraVisita: null, ultimaVisita: null,
      acessosFaciais: 0, acessosPin: 2, tempoMedioMs: null, permanenciaCount: 0, apartamentosVisitados: [],
    },
    timeline: [
      { evento: 'entrada', timestamp: '2026-12-14T10:00:00.000Z', metodo: 'pin', metodoLabel: 'PIN / Manual', idVisitanteRegistro: 1 },
      { evento: 'entrada', timestamp: '2026-12-14T11:00:00.000Z', metodo: 'credencial', metodoLabel: 'QR Code / PIN', idVisitanteRegistro: 1 },
      { evento: 'entrada', timestamp: '2026-12-14T12:00:00.000Z', metodo: 'portaria_virtual', metodoLabel: 'Portaria virtual', idVisitanteRegistro: 1 },
      { evento: 'entrada', timestamp: '2026-12-14T13:00:00.000Z', metodo: 'morador_interfone', metodoLabel: 'Morador', idVisitanteRegistro: 1 },
    ],
  });

  function montar(foto: string | null) {
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of([])), detalhes: jest.fn(() => of(detalhes(foto))) } },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    const f = TestBed.createComponent(VisitantesPageComponent);
    f.componentInstance.detalhesData.set(detalhes(foto) as any);
    f.detectChanges();
    return f;
  }
  const texto = (f: any) => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');

  afterEach(() => TestBed.resetTestingModule());

  it('com foto de rosto e synced: mostra "Facial sincr."', () => {
    const f = montar('https://b.s3.amazonaws.com/visitantes/1-rosto.jpg');
    expect(texto(f)).toContain('Facial sincr.');
  });

  it('sem foto (synced da remoção do rosto): não mostra "Facial sincr."', () => {
    const f = montar(null);
    expect(texto(f)).toContain('Fulano de Tal');
    expect(texto(f)).not.toContain('Facial sincr.');
  });

  it('card Método: 0 facial · 2 PIN · 2 interfone (as 4 entradas)', () => {
    const f = montar(null);
    expect(texto(f)).toMatch(/0 facial ·\s*2 PIN ·\s*2 interfone/);
    expect(f.componentInstance.metodosDoDetalhe().interfone).toHaveLength(2);
  });
});
