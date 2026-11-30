import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { InterfoneApi } from './interfone.api';
import { InterfoneStore } from './interfone.store';
import { SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import { InterfoneApiStub, RealtimeStub, SipVozFalso, ToqueFalso } from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

/**
 * Depois do login o GET interfone/portaria/hoje saía 2 vezes: o do iniciar() e outro quando o socket,
 * que o próprio painel acabou de abrir, emitia o primeiro 'connect' (não é reconexão).
 */
describe('InterfoneStore — recarga do dia sem duplicar', () => {
  let store: InterfoneStore;
  let api: InterfoneApiStub;
  let rt: RealtimeStub;

  function montar(conectadoAntes: boolean) {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
      ],
    });
    store = TestBed.inject(InterfoneStore);
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    rt.conectado.set(conectadoAntes);
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('o primeiro connect do socket recém-aberto não refaz o GET; a reconexão seguinte refaz', () => {
    montar(false);
    store.iniciar();
    expect(api.hoje).toHaveBeenCalledTimes(1);
    rt.emitir('connect', undefined); // conexão inicial
    expect(api.hoje).toHaveBeenCalledTimes(1);
    rt.emitir('connect', undefined); // reconexão de verdade
    expect(api.hoje).toHaveBeenCalledTimes(2);
  });

  it('socket já conectado antes de iniciar: todo connect é reconexão e recarrega', () => {
    montar(true);
    store.iniciar();
    rt.emitir('connect', undefined);
    expect(api.hoje).toHaveBeenCalledTimes(2);
  });
});
