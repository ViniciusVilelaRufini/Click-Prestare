import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../auth/auth.service';
import { CRIAR_SOCKET_TELA, EVENTO_REENTRADA, TelaSocketService } from './tela-socket.service';

/** Socket falso: guarda ouvintes, emissões e responde o ack com `respostas[evento]`. */
function socketFalso() {
  const ouvintes = new Map<string, Set<(d: any) => void>>();
  const emitidos: Array<{ evento: string; dados: any }> = [];
  const respostas: Record<string, any> = { 'tela:entrar': { ok: true }, 'tela:comando': { ok: true } };
  const s: any = {
    connected: false,
    on: jest.fn((ev: string, cb: any) => {
      if (!ouvintes.has(ev)) ouvintes.set(ev, new Set());
      ouvintes.get(ev)!.add(cb);
    }),
    off: jest.fn((ev: string, cb: any) => ouvintes.get(ev)?.delete(cb)),
    emit: jest.fn((evento: string, dados: any) => emitidos.push({ evento, dados })),
    timeout: jest.fn(() => ({
      emit: (evento: string, dados: any, ack: (err: any, r: any) => void) => {
        emitidos.push({ evento, dados });
        const r = respostas[evento];
        if (r === 'timeout') ack(new Error('timeout'), undefined);
        else ack(null, r);
      },
    })),
    disconnect: jest.fn(),
    disparar: (ev: string, d?: any) => ouvintes.get(ev)?.forEach((cb) => cb(d)),
  };
  return { s, emitidos, respostas };
}

describe('TelaSocketService', () => {
  let falso: ReturnType<typeof socketFalso>;
  let criar: jest.Mock;

  function servico() {
    falso = socketFalso();
    criar = jest.fn(async () => falso.s);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { token: 'tok-crm' } },
        { provide: CRIAR_SOCKET_TELA, useValue: criar },
      ],
    });
    return TestBed.inject(TelaSocketService);
  }

  afterEach(() => TestBed.resetTestingModule());

  it('conecta direto na API com o token do crm_admin, websocket e polling, e entra na sala', async () => {
    const svc = servico();
    const r = await svc.entrar(7);
    expect(r).toEqual({ ok: true });
    const [url, op] = criar.mock.calls[0];
    expect(url).toBe('http://localhost:3000');
    expect(op.path).toBe('/api/socket.io');
    expect(op.transports).toEqual(['websocket', 'polling']);
    const auth = jest.fn();
    op.auth(auth);
    expect(auth).toHaveBeenCalledWith({ token: 'tok-crm' });
    expect(falso.emitidos).toEqual([{ evento: 'tela:entrar', dados: { sid: 7 } }]);
  });

  it('ack que não volta vira erro, sem lançar', async () => {
    const svc = servico();
    falso.respostas['tela:entrar'] = 'timeout';
    expect(await svc.entrar(7)).toEqual({ ok: false, erro: 'O servidor não respondeu.' });
  });

  it('comando vai como tela:comando com o ack do servidor', async () => {
    const svc = servico();
    falso.respostas['tela:comando'] = { ok: false, erro: 'controle desligado' };
    const r = await svc.comando({ sid: 7, tipo: 'clicar', alvo: 12 });
    expect(r).toEqual({ ok: false, erro: 'controle desligado' });
    expect(falso.emitidos).toContainEqual({ evento: 'tela:comando', dados: { sid: 7, tipo: 'clicar', alvo: 12 } });
  });

  it('pedir snapshot novo: tela:entrar de novo (o servidor pede ao console), sem tirar a sala se falhar', async () => {
    const svc = servico();
    await svc.entrar(7);
    falso.respostas['tela:entrar'] = 'timeout';
    expect(await svc.pedirSnapshot(7)).toEqual({ ok: false, erro: 'O servidor não respondeu.' });
    expect(falso.emitidos.filter((e) => e.evento === 'tela:entrar')).toHaveLength(2);
    falso.respostas['tela:entrar'] = { ok: true };
    falso.s.disparar('connect'); // primeira conexão
    falso.s.disparar('connect'); // reconexão: a sala 7 continua aberta
    await new Promise((r) => setTimeout(r, 0));
    expect(falso.emitidos.filter((e) => e.evento === 'tela:entrar')).toHaveLength(3);
  });

  it('reconexão entra de novo nas salas abertas e avisa o visor', async () => {
    const svc = servico();
    const avisos: any[] = [];
    svc.on(EVENTO_REENTRADA, (d) => avisos.push(d));
    await svc.entrar(7);
    falso.s.disparar('connect'); // primeira conexão
    expect(falso.emitidos.filter((e) => e.evento === 'tela:entrar')).toHaveLength(1);
    falso.s.disparar('connect'); // reconexão
    await new Promise((r) => setTimeout(r, 0));
    expect(falso.emitidos.filter((e) => e.evento === 'tela:entrar')).toHaveLength(2);
    expect(avisos).toEqual([{ sid: 7, ok: true }]);
  });

  it('ouvinte registrado antes de conectar entra no socket; sair fecha o socket sem sala', async () => {
    const svc = servico();
    const cb = jest.fn();
    const tirar = svc.on('tela:estado', cb);
    await svc.entrar(7);
    falso.s.disparar('tela:estado', { sid: 7, status: 'ativa' });
    expect(cb).toHaveBeenCalledWith({ sid: 7, status: 'ativa' });
    tirar();
    svc.sair(7);
    expect(falso.s.emit).toHaveBeenCalledWith('tela:sair', { sid: 7 });
    expect(falso.s.disconnect).toHaveBeenCalled();
  });

  it('o visor saiu enquanto o socket abria: ao terminar de abrir, sem sala, desconecta', async () => {
    falso = socketFalso();
    let soltar!: (s: any) => void;
    criar = jest.fn(() => new Promise((r) => (soltar = r)));
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { token: 'tok-crm' } },
        { provide: CRIAR_SOCKET_TELA, useValue: criar },
      ],
    });
    const svc = TestBed.inject(TelaSocketService);
    const entrada = svc.entrar(7);
    svc.sair(7); // fechou o visor antes do socket existir
    soltar(falso.s);
    await entrada;
    expect(falso.s.disconnect).toHaveBeenCalled();
    // Abrir de novo cria outro socket (o antigo não ficou pendurado).
    const outro = socketFalso();
    criar.mockImplementation(async () => outro.s);
    await svc.entrar(8);
    expect(criar).toHaveBeenCalledTimes(2);
    expect(outro.s.disconnect).not.toHaveBeenCalled();
  });
});
