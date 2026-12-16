import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { TelaApi } from './tela-api.service';
import { TelaVisorStore } from './tela-visor.store';
import { TelaConsolesComponent } from './tela-consoles.component';
import type { SessaoTela } from './tela.models';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const min = (n: number) => new Date(AGORA.getTime() - n * 60_000).toISOString();

const CONSOLES = {
  acesso_direto: true,
  consoles: [
    { socketId: 'sock-1', tipo: 'funcionario_portaria', id: 9, nome: 'Carlos', rota: '/portaria/visitantes', desde: min(12) },
    { socketId: 'sock-2', tipo: 'sindico', id: 4, nome: 'Marta', rota: '/sindico', desde: min(3) },
  ],
};

const sessao = (extra: Partial<SessaoTela>): SessaoTela => ({
  id: 7, id_condominio: 3, forma: 'console', origem: 'prestare', id_conversa: null,
  alvo_tipo: 'funcionario_portaria', alvo_id: 9, alvo_nome: 'Carlos', alvo_socket: 'sock-1',
  operador_id: 1, operador_nome: 'Ana', status: 'ativa', controle: false,
  criada_em: min(1), inicio: min(1), teto_em: null, fim: null, encerrada_por: null, motivo_fim: null,
  ...extra,
});

describe('TelaConsolesComponent', () => {
  let api: Record<string, jest.Mock>;
  let store: TelaVisorStore;

  function render(consoles: any = CONSOLES, sessoes: SessaoTela[] = []) {
    api = {
      consoles: jest.fn(() => of(consoles)),
      sessoes: jest.fn(() => of(sessoes)),
      iniciar: jest.fn((_c: number, socketId: string) => of(sessao({ id: 20, alvo_socket: socketId }))),
      visor: jest.fn((sid: number) => of(sessao({ id: sid }))),
    };
    TestBed.configureTestingModule({
      imports: [TelaConsolesComponent],
      providers: [
        { provide: TelaApi, useValue: api },
        { provide: AuthService, useValue: { adminInfo: () => ({ id: 1, nome: 'Ana', role: 'admin' }) } },
      ],
    });
    store = TestBed.inject(TelaVisorStore);
    const fixture = TestBed.createComponent(TelaConsolesComponent);
    fixture.componentRef.setInput('idCondominio', 3);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends Element>(sel: string) => el.querySelector(sel) as T;
    const clicar = (sel: string) => {
      q<HTMLElement>(sel).click();
      fixture.detectChanges();
    };
    return { fixture, el, q, clicar };
  }

  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('lista os consoles abertos: nome, quem, tela atual e há quanto tempo', () => {
    const { el } = render();
    expect(api.consoles).toHaveBeenCalledWith(3);
    const linhas = Array.from(el.querySelectorAll('[data-console]'));
    expect(linhas.map((l) => l.getAttribute('data-console'))).toEqual(['sock-1', 'sock-2']);
    expect(linhas[0].textContent).toContain('Carlos');
    expect(linhas[0].textContent).toContain('Portaria');
    expect(linhas[0].textContent).toContain('/portaria/visitantes');
    expect(linhas[0].textContent).toContain('há 12 min');
    expect(linhas[1].textContent).toContain('Síndico');
  });

  it('sem console aberto, diz isso', () => {
    const { q } = render({ acesso_direto: true, consoles: [] });
    expect(q('[data-sem-console]')).not.toBeNull();
  });

  it('Ver tela inicia a sessão no console escolhido e abre o visor', () => {
    const { clicar } = render();
    clicar('[data-console="sock-2"] [data-ver-tela]');
    expect(api.iniciar).toHaveBeenCalledWith(3, 'sock-2', undefined);
    expect(store.aberta()?.id).toBe(20);
    expect(store.aberta()?.alvo_socket).toBe('sock-2');
  });

  it('403 da chave: mostra "Acesso direto desligado pelo síndico"', () => {
    const { clicar, q } = render();
    api.iniciar.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'o síndico desligou o acesso direto' } })));
    clicar('[data-console="sock-1"] [data-ver-tela]');
    expect(q('[data-erro-tela]').textContent).toContain('Acesso direto desligado pelo síndico');
    expect(store.aberta()).toBeNull();
  });

  it('chave desligada aparece como aviso', () => {
    const { q } = render({ ...CONSOLES, acesso_direto: false });
    expect(q('[data-chave-desligada]').textContent).toContain('Acesso direto desligado pelo síndico');
  });

  it('pedido do porteiro: aviso e Abrir tela abre o visor da sessão pedida', () => {
    const { clicar, q } = render(CONSOLES, [sessao({ id: 11, status: 'pedida', origem: 'porteiro', operador_id: null, operador_nome: null })]);
    expect(q('[data-pedido-tela]').textContent).toContain('Carlos pediu para o suporte ver a tela');
    clicar('[data-pedido-tela] [data-abrir-pedido]');
    expect(api.visor).toHaveBeenCalledWith(11);
    expect(api.iniciar).not.toHaveBeenCalled();
    expect(store.aberta()?.id).toBe(11);
  });

  it('sessão ativa minha: Voltar à tela; de outra operadora: em uso', () => {
    const { q, clicar } = render(CONSOLES, [
      sessao({ id: 12, alvo_socket: 'sock-1' }),
      sessao({ id: 13, alvo_socket: 'sock-2', operador_id: 5, operador_nome: 'Bia' }),
    ]);
    expect(q('[data-console="sock-2"] [data-ver-tela]')).toBeNull();
    expect(q('[data-console="sock-2"]').textContent).toContain('Em uso por Bia');
    clicar('[data-console="sock-1"] [data-ver-tela]');
    expect(api.visor).toHaveBeenCalledWith(12);
    expect(store.aberta()?.id).toBe(12);
  });

  it('atualiza a cada 10 s', () => {
    render();
    expect(api.consoles).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(10_000);
    expect(api.consoles).toHaveBeenCalledTimes(2);
    expect(api.sessoes).toHaveBeenCalledTimes(2);
  });
});
