import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../auth/auth.service';
import { SinalDelivery } from '../../delivery/delivery-alertas.service';
import { RealtimeService } from '../../shared/realtime.service';
import { AvisosMonitoramentoService } from './avisos.service';

const aviso = (id: number) => ({ id, texto: 'x', situacao: 'aberto' });
const vazio = { pode_editar: false, cameras: [], areas: [], faciais: [] };

describe('AvisosMonitoramentoService', () => {
  let info: any;
  let chegou: () => void;
  const tocar = jest.fn();
  const parou = jest.fn();
  let http: HttpTestingController;
  let s: AvisosMonitoramentoService;

  beforeEach(() => {
    jest.useFakeTimers();
    tocar.mockClear();
    parou.mockClear();
    info = { id_condominio: 5, turno: 'Diurno' };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => info } },
        { provide: SinalDelivery, useValue: { tocar } },
        { provide: RealtimeService, useValue: { on: (_: string, cb: () => void) => { chegou = cb; return parou; } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    s = TestBed.inject(AvisosMonitoramentoService);
  });
  afterEach(() => {
    s.parar();
    jest.useRealTimers();
  });

  const lista = () => http.expectOne((r) => r.url.endsWith('/condominios/5/monitoramento/avisos') && r.params.get('abertos') === '1');
  const cadastro = () => http.expectOne((r) => r.url.endsWith('/monitoramento/cameras'));
  const responder = async (l: any[]) => { lista().flush(l); await jest.advanceTimersByTimeAsync(0); };

  it('o que já estava aberto aparece sem som; o novo toca uma vez', async () => {
    s.iniciar();
    cadastro().flush(vazio);
    await responder([aviso(1)]);
    expect(s.abertos()).toHaveLength(1);
    expect(tocar).not.toHaveBeenCalled();
    chegou();
    await responder([aviso(2), aviso(1)]);
    expect(tocar).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(60_000); // sem o tempo real, a consulta garante
    await responder([aviso(2), aviso(1)]);
    expect(tocar).toHaveBeenCalledTimes(1);
  });

  it('API sem as rotas: para de perguntar, sem erro', async () => {
    s.iniciar();
    cadastro().flush('', { status: 404, statusText: 'x' });
    lista().flush('', { status: 404, statusText: 'x' });
    await jest.advanceTimersByTimeAsync(300_000);
    http.expectNone(() => true);
    expect(parou).toHaveBeenCalled();
    expect(s.cadastro()).toBeNull();
  });

  it('internet caiu: mantém o que mostra e tenta de novo', async () => {
    s.iniciar();
    cadastro().flush(vazio);
    await responder([aviso(1)]);
    await jest.advanceTimersByTimeAsync(60_000);
    lista().error(new ProgressEvent('x'));
    await jest.advanceTimersByTimeAsync(60_000);
    expect(s.abertos()).toHaveLength(1);
    await responder([]);
    expect(s.abertos()).toHaveLength(0);
  });

  it('resposta do condomínio anterior não aparece no novo', async () => {
    s.iniciar();
    cadastro().flush(vazio);
    const velha = lista();
    info = { id_condominio: 6, turno: 'Diurno' };
    s.iniciar();
    velha.flush([aviso(1)]);
    await jest.advanceTimersByTimeAsync(0);
    expect(s.abertos()).toEqual([]);
  });

  it('sem condomínio na sessão, nada', () => {
    info = null;
    s.iniciar();
    http.expectNone(() => true);
  });
});
