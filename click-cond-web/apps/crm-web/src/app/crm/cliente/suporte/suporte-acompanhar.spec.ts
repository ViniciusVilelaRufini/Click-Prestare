import { Observable, of, throwError } from 'rxjs';
import { acompanharPedido, INTERVALO_POLL_SUPORTE_MS } from './suporte-acompanhar';

const ped = (status: string): any => ({ id: 'p', status });

describe('acompanharPedido', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('desiste após 5 erros seguidos e chama aoDesistir uma vez', () => {
    const consultar = jest.fn((): Observable<any> => throwError(() => new Error('x')));
    const aoDesistir = jest.fn();
    acompanharPedido(consultar, jest.fn(), aoDesistir);
    jest.advanceTimersByTime(INTERVALO_POLL_SUPORTE_MS * 10);
    expect(consultar).toHaveBeenCalledTimes(5);
    expect(aoDesistir).toHaveBeenCalledTimes(1);
  });

  it('um sucesso zera a contagem de erros', () => {
    let n = 0;
    const consultar = jest.fn((): Observable<any> => (++n % 5 === 0 ? of(ped('entregue')) : throwError(() => new Error('x'))));
    const aoDesistir = jest.fn();
    acompanharPedido(consultar, jest.fn(), aoDesistir);
    jest.advanceTimersByTime(INTERVALO_POLL_SUPORTE_MS * 12);
    expect(aoDesistir).not.toHaveBeenCalled();
    expect(consultar.mock.calls.length).toBeGreaterThan(5);
  });

  it('para ao finalizar e o parador cancela', () => {
    const consultar = jest.fn((): Observable<any> => of(ped('concluido')));
    const aoAtualizar = jest.fn();
    acompanharPedido(consultar, aoAtualizar);
    jest.advanceTimersByTime(INTERVALO_POLL_SUPORTE_MS * 5);
    expect(consultar).toHaveBeenCalledTimes(1);
    const c2 = jest.fn((): Observable<any> => of(ped('entregue')));
    const parar = acompanharPedido(c2, jest.fn());
    parar();
    jest.advanceTimersByTime(INTERVALO_POLL_SUPORTE_MS * 3);
    expect(c2).not.toHaveBeenCalled();
  });
});
