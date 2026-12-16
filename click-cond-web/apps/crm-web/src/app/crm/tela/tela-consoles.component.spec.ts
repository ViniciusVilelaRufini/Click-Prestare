import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { TelaApi } from './tela-api.service';
import { TelaVisorStore } from './tela-visor.store';
import { CONFIRMA_DESLIGAR_PC, CONFIRMA_LIGAR_PC, TelaConsolesComponent } from './tela-consoles.component';
import type { PcComAjudante, PcsTela, SessaoTela } from './tela.models';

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

const pc = (extra: Partial<PcComAjudante> = {}): PcComAjudante => ({
  sessao: 1, maquina: 'PORTARIA-01', usuario: 'porteiro', livre: true, bloqueada: false, desde: min(30), sessao_aberta: null, ...extra,
});
const PCS_DESLIGADO: PcsTela = { acesso_direto: true, habilitada: false, agente_com_tela: true, pcs: [] };
const PCS_UM: PcsTela = { acesso_direto: true, habilitada: true, agente_com_tela: true, pcs: [pc()] };

describe('TelaConsolesComponent', () => {
  let api: Record<string, jest.Mock>;
  let store: TelaVisorStore;

  function render(consoles: any = CONSOLES, sessoes: SessaoTela[] = [], pcs: PcsTela | 'erro' = PCS_DESLIGADO) {
    api = {
      consoles: jest.fn(() => of(consoles)),
      sessoes: jest.fn(() => of(sessoes)),
      pcs: jest.fn(() => (pcs === 'erro' ? throwError(() => ({ status: 500 })) : of(pcs))),
      iniciarPc: jest.fn((_c: number, s: number) => of(sessao({ id: 30, forma: 'pc', alvo_socket: `pc:portaria-01:${s}` }))),
      pcLiberada: jest.fn((_c: number, ligado: boolean) => of({ pc_liberada: ligado })),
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

  describe('Computadores (tela inteira)', () => {
    let confirmar: jest.SpyInstance;
    beforeEach(() => {
      confirmar = jest.spyOn(window, 'confirm').mockReturnValue(true);
    });
    afterEach(() => confirmar.mockRestore());

    const caixa = (q: <T extends Element>(s: string) => T) => q<HTMLInputElement>('[data-pc-liberada]');
    const mudar = (fixture: any, c: HTMLInputElement, ligado: boolean) => {
      c.checked = ligado;
      c.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };

    it('desligado: só o interruptor e "Tela inteira não liberada neste condomínio", sem lista nem botão', () => {
      const { q, el } = render(CONSOLES, [sessao({ id: 11, status: 'pedida', origem: 'porteiro', operador_id: null, operador_nome: null })]);
      expect(api.pcs).toHaveBeenCalledWith(3);
      expect(caixa(q).checked).toBe(false);
      expect(q('[data-pc-nao-liberada]').textContent).toContain('Tela inteira não liberada neste condomínio');
      expect(el.querySelectorAll('[data-pc]')).toHaveLength(0);
      expect(q('[data-ver-pc]')).toBeNull();
      expect(q('[data-ver-pc-pedido]')).toBeNull();
    });

    it('lista vazia', () => {
      const { q } = render(CONSOLES, [], { ...PCS_UM, pcs: [] });
      expect(caixa(q).checked).toBe(true);
      expect(q('[data-sem-pc]')).not.toBeNull();
    });

    it('lista os PCs: máquina, usuário, livre/bloqueada; Ver tela inteira inicia a sessão de PC e abre o visor', () => {
      const { el, q, clicar } = render(CONSOLES, [], { ...PCS_UM, pcs: [pc(), pc({ sessao: 2, maquina: 'PORTARIA-02', usuario: 'ana', bloqueada: true })] });
      const linhas = Array.from(el.querySelectorAll('[data-pc]'));
      expect(linhas).toHaveLength(2);
      expect(linhas[0].textContent).toContain('PORTARIA-01');
      expect(linhas[0].textContent).toContain('porteiro');
      expect(linhas[0].querySelector('[data-pc-situacao]')!.textContent).toContain('livre');
      expect(linhas[1].querySelector('[data-pc-situacao]')!.textContent).toContain('bloqueada');
      clicar('[data-pc="2"] [data-ver-pc]');
      expect(api.iniciarPc).toHaveBeenCalledWith(3, 2, undefined, undefined);
      expect(store.aberta()?.forma).toBe('pc');
      expect(q('[data-erro-pc]')).toBeNull();
    });

    it('PC com sessão minha aberta: Voltar à tela abre o visor dela; de outra operadora: em uso', () => {
      const { q, clicar } = render(
        CONSOLES,
        [sessao({ id: 40, forma: 'pc', alvo_socket: 'pc:portaria-01:1' }), sessao({ id: 41, forma: 'pc', alvo_socket: 'pc:portaria-02:2', operador_id: 5, operador_nome: 'Bia' })],
        { ...PCS_UM, pcs: [pc({ sessao_aberta: 40 }), pc({ sessao: 2, maquina: 'PORTARIA-02', sessao_aberta: 41 })] },
      );
      expect(q('[data-pc="2"]').textContent).toContain('Em uso por Bia');
      expect(q('[data-pc="1"] [data-ver-pc]').textContent).toContain('Voltar à tela');
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(api.visor).toHaveBeenCalledWith(40);
      expect(api.iniciarPc).not.toHaveBeenCalled();
    });

    it('403 do iniciar-pc: chave do síndico, use o pedido do porteiro', () => {
      const { q, clicar } = render(CONSOLES, [], PCS_UM);
      api.iniciarPc.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'o síndico desligou o acesso direto' } })));
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(q('[data-erro-pc]').textContent).toContain('Acesso direto desligado pelo síndico');
      expect(q('[data-erro-pc]').textContent).toContain('use o pedido do porteiro');
      expect(store.aberta()).toBeNull();
    });

    it('pedido do porteiro com um PC: Ver tela inteira do PC já vem com ele e manda o pedido e a conversa', () => {
      const { clicar } = render(CONSOLES, [sessao({ id: 11, status: 'pedida', origem: 'porteiro', id_conversa: 77, operador_id: null, operador_nome: null })], PCS_UM);
      clicar('[data-pedido-tela] [data-ver-pc-pedido]');
      expect(api.iniciarPc).toHaveBeenCalledWith(3, 1, 11, 77);
      expect(store.aberta()?.id).toBe(30);
    });

    it('pedido do porteiro com dois PCs: escolhe o PC antes', () => {
      const { q, fixture } = render(
        CONSOLES,
        [sessao({ id: 11, status: 'pedida', origem: 'porteiro', operador_id: null, operador_nome: null })],
        { ...PCS_UM, pcs: [pc(), pc({ sessao: 2, maquina: 'PORTARIA-02' })] },
      );
      const botao = q<HTMLButtonElement>('[data-ver-pc-pedido]');
      expect(botao.disabled).toBe(true);
      const sel = q<HTMLSelectElement>('[data-pc-pedido]');
      sel.value = '2';
      sel.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(botao.disabled).toBe(false);
      botao.click();
      fixture.detectChanges();
      expect(api.iniciarPc).toHaveBeenCalledWith(3, 2, 11, null);
    });

    it('ligar o interruptor pede confirmação e chama o PATCH', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_DESLIGADO);
      api.pcs.mockReturnValue(of(PCS_UM));
      mudar(fixture, caixa(q), true);
      expect(confirmar).toHaveBeenCalledWith(CONFIRMA_LIGAR_PC);
      expect(CONFIRMA_LIGAR_PC).toContain('O porteiro sempre vê a faixa e pode encerrar.');
      expect(api.pcLiberada).toHaveBeenCalledWith(3, true);
      expect(caixa(q).checked).toBe(true);
      expect(q('[data-pc="1"]')).not.toBeNull();
    });

    it('desligar pede confirmação (avisa que as sessões de PC caem) e esconde a lista', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_UM);
      api.pcs.mockReturnValue(of(PCS_DESLIGADO));
      mudar(fixture, caixa(q), false);
      expect(confirmar).toHaveBeenCalledWith(CONFIRMA_DESLIGAR_PC);
      expect(CONFIRMA_DESLIGAR_PC).toContain('sessões de PC abertas');
      expect(api.pcLiberada).toHaveBeenCalledWith(3, false);
      expect(q('[data-ver-pc]')).toBeNull();
      expect(q('[data-pc-nao-liberada]')).not.toBeNull();
    });

    it('confirmação cancelada: o interruptor volta e nada é chamado', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_DESLIGADO);
      confirmar.mockReturnValue(false);
      mudar(fixture, caixa(q), true);
      expect(api.pcLiberada).not.toHaveBeenCalled();
      expect(caixa(q).checked).toBe(false);
    });

    it('erro no PATCH volta o interruptor e mostra a mensagem', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_UM);
      api.pcLiberada.mockReturnValue(throwError(() => ({ status: 500, error: { message: 'falhou ao gravar' } })));
      mudar(fixture, caixa(q), false);
      expect(caixa(q).checked).toBe(true);
      expect(q('[data-erro-pc]').textContent).toContain('falhou ao gravar');
      expect(q('[data-pc="1"]')).not.toBeNull();
    });

    // ------------------------------------------------------------ revisão T7-8

    it('403 com codigo tela_pc_nao_liberada: "não liberada" (vale o código, não o texto)', () => {
      const { q, clicar } = render(CONSOLES, [], PCS_UM);
      api.iniciarPc.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'texto novo qualquer', codigo: 'tela_pc_nao_liberada' } })));
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(q('[data-erro-pc]').textContent).toContain('Tela inteira do computador não liberada neste condomínio');
    });

    it('403 com codigo acesso_direto_desligado: chave do síndico, use o pedido do porteiro', () => {
      const { q, clicar } = render(CONSOLES, [], PCS_UM);
      api.iniciarPc.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'x', codigo: 'acesso_direto_desligado' } })));
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(q('[data-erro-pc]').textContent).toContain('use o pedido do porteiro');
    });

    it('403 sem codigo: só o texto exato da API casa "não liberada"', () => {
      const { q, clicar } = render(CONSOLES, [], PCS_UM);
      api.iniciarPc.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'tela inteira do computador não liberada neste condomínio' } })));
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(q('[data-erro-pc]').textContent).toContain('Tela inteira do computador não liberada neste condomínio');
    });

    it('403 genérico (outro motivo): mostra a mensagem da API, sem falar da chave do síndico', () => {
      const { q, clicar } = render(CONSOLES, [], PCS_UM);
      api.iniciarPc.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'Sem permissão para este condomínio.' } })));
      clicar('[data-pc="1"] [data-ver-pc]');
      expect(q('[data-erro-pc]').textContent).toContain('Sem permissão para este condomínio.');
      expect(q('[data-erro-pc]').textContent).not.toContain('síndico');
    });

    it('403 no PATCH do interruptor: mostra a mensagem da API (não a da chave do síndico)', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_DESLIGADO);
      api.pcLiberada.mockReturnValue(throwError(() => ({ status: 403, error: { message: 'Só a Prestare liga a tela inteira.' } })));
      mudar(fixture, caixa(q), true);
      expect(q('[data-erro-pc]').textContent).toContain('Só a Prestare liga a tela inteira.');
      expect(q('[data-erro-pc]').textContent).not.toContain('síndico');
      expect(caixa(q).checked).toBe(false);
    });

    it('resposta de pcs que saiu antes do PATCH não reverte o interruptor; o carregar do PATCH roda mesmo com outro em voo', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_DESLIGADO);
      const velha = new Subject<PcsTela>();
      api.pcs.mockReturnValueOnce(velha.asObservable());
      jest.advanceTimersByTime(10_000); // carregar do timer: pcs em voo
      const chamadasAntes = api.pcs.mock.calls.length;
      api.pcs.mockReturnValue(of(PCS_UM));
      mudar(fixture, caixa(q), true);
      expect(api.pcs.mock.calls.length).toBe(chamadasAntes + 1);
      expect(caixa(q).checked).toBe(true);
      expect(q('[data-pc="1"]')).not.toBeNull();
      // a resposta velha (desligado) chega depois: ignorada
      velha.next(PCS_DESLIGADO);
      velha.complete();
      fixture.detectChanges();
      expect(caixa(q).checked).toBe(true);
      expect(q('[data-pc="1"]')).not.toBeNull();
    });

    it('falha ao carregar os PCs: "Não foi possível carregar os computadores", não "não liberada"', () => {
      const { q, fixture } = render(CONSOLES, [], PCS_UM);
      api.pcs.mockReturnValue(throwError(() => ({ status: 500 })));
      jest.advanceTimersByTime(10_000);
      fixture.detectChanges();
      expect(q('[data-erro-pcs]').textContent).toContain('Não foi possível carregar os computadores');
      expect(q('[data-pc-nao-liberada]')).toBeNull();
      // voltou: some o aviso
      api.pcs.mockReturnValue(of(PCS_UM));
      jest.advanceTimersByTime(10_000);
      fixture.detectChanges();
      expect(q('[data-erro-pcs]')).toBeNull();
    });

    it('falha ao carregar os PCs na primeira vez também não diz "não liberada"', () => {
      const { q } = render(CONSOLES, [], 'erro');
      expect(q('[data-erro-pcs]').textContent).toContain('Não foi possível carregar os computadores');
      expect(q('[data-pc-nao-liberada]')).toBeNull();
    });
  });
});
