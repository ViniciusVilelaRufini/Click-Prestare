import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from '../auth/auth.service';
import { InterfoneApi } from './interfone.api';

/** 14/12: o encerrar do F5 precisa sobreviver ao descarregamento da página (keepalive, mesma origem). */
describe('InterfoneApi.encerrarAoSair', () => {
  const fetchOriginal = (globalThis as any).fetch;
  afterEach(() => {
    (globalThis as any).fetch = fetchOriginal;
    TestBed.resetTestingModule();
  });

  function montar(token: string | null) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), { provide: AuthService, useValue: { token } }],
    });
    return TestBed.inject(InterfoneApi);
  }

  it('POST keepalive na mesma origem com o token da sessão', () => {
    const fetch = jest.fn(() => Promise.resolve({ ok: true }));
    (globalThis as any).fetch = fetch;
    montar('tok123').encerrarAoSair(41);
    expect(fetch).toHaveBeenCalledWith('/api/interfone/portaria/chamadas/41/encerrar', expect.objectContaining({
      method: 'POST',
      keepalive: true,
      headers: expect.objectContaining({ Authorization: 'Bearer tok123' }),
    }));
  });

  it('nunca lança: fetch ausente ou rejeitado', async () => {
    (globalThis as any).fetch = undefined;
    expect(() => montar('t').encerrarAoSair(1)).not.toThrow();
    TestBed.resetTestingModule();
    (globalThis as any).fetch = jest.fn(() => Promise.reject(new Error('rede')));
    expect(() => montar('t').encerrarAoSair(1)).not.toThrow();
    await Promise.resolve();
  });
});
