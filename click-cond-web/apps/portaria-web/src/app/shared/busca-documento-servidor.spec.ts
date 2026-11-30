import { signal } from '@angular/core';
import { Subject, of } from 'rxjs';
import { BuscaDocumentoNoServidor } from './busca-documento-servidor';

/**
 * A lista vem com o CPF mascarado (só os 4 finais): quem digita 3+ dígitos do
 * documento só acha a pessoa se o termo for procurado no servidor.
 */
describe('BuscaDocumentoNoServidor', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('menos de 3 dígitos não vai ao servidor', () => {
    const termo = signal('45');
    const buscar = jest.fn(() => of([{ id: 1 }]));
    const b = new BuscaDocumentoNoServidor(() => termo(), buscar);
    b.agendar('45');
    jest.advanceTimersByTime(1000);
    expect(buscar).not.toHaveBeenCalled();
    expect(b.doTermoAtual()).toEqual([]);
  });

  it("'453' vai ao servidor depois do debounce e o achado vale para o termo atual", () => {
    const termo = signal('453');
    const buscar = jest.fn(() => of([{ id: 1 }]));
    const b = new BuscaDocumentoNoServidor(() => termo(), buscar);
    b.agendar('453');
    jest.advanceTimersByTime(300);
    expect(buscar).toHaveBeenCalledWith('453');
    expect(b.doTermoAtual()).toEqual([{ id: 1 }]);
    termo.set('4530');
    expect(b.doTermoAtual()).toEqual([]);
  });

  it('resposta atrasada de um termo já trocado é descartada', () => {
    const termo = signal('453');
    const resposta = new Subject<{ id: number }[]>();
    const b = new BuscaDocumentoNoServidor(() => termo(), () => resposta);
    b.agendar('453');
    jest.advanceTimersByTime(300);
    termo.set('maria');
    resposta.next([{ id: 1 }]);
    expect(b.achados().itens).toEqual([]);
  });

  it('termo trocado antes do debounce: só o último vai', () => {
    const termo = signal('453');
    const buscar = jest.fn(() => of([]));
    const b = new BuscaDocumentoNoServidor(() => termo(), buscar);
    b.agendar('453');
    termo.set('4534');
    b.agendar('4534');
    jest.advanceTimersByTime(300);
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(buscar).toHaveBeenCalledWith('4534');
  });
});
