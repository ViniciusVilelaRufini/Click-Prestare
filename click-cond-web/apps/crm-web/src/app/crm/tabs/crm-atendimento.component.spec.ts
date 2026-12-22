import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { CrmApi } from '../crm.service';
import { CrmStore } from '../crm.store';
import { ToastService } from '../../shared/toast.service';
import { CrmAtendimentoComponent } from './crm-atendimento.component';
import { TelaApi } from '../tela/tela-api.service';
import { TelaVisorStore } from '../tela/tela-visor.store';
import { AuthService } from '../../auth/auth.service';

const AGORA = new Date('2026-12-15T12:00:00.000Z');
const min = (n: number) => new Date(AGORA.getTime() - n * 60_000).toISOString();

const RESUMOS = [
  { id: 2, id_condominio: 3, condominio_nome: 'Boa Vista', aberta_por_tipo: 'funcionario_portaria', aberta_por_nome: 'Carlos', status: 'aberta', atendente_nome: null, rota: '/portaria/facial', criada_em: min(30), atualizada_em: min(5), esperando_desde: min(12), nao_lidas: 2, causa: null },
  { id: 1, id_condominio: 4, condominio_nome: 'Jardins', aberta_por_tipo: 'sindico', aberta_por_nome: 'Marta', status: 'resolvida', atendente_nome: 'Ana', rota: null, criada_em: min(90), atualizada_em: min(80), esperando_desde: null, nao_lidas: 0, causa: 'outro' },
];

const resumo = (id: number, extra: object) => ({ ...RESUMOS[0], id, ...extra });

const SESSAO_TELA = {
  id: 11, id_condominio: 3, forma: 'console', origem: 'porteiro', id_conversa: 2,
  alvo_tipo: 'funcionario_portaria', alvo_id: 9, alvo_nome: 'Carlos', alvo_socket: 'sock-1',
  operador_id: null, operador_nome: null, status: 'pedida', controle: false,
  criada_em: min(2), inicio: null, teto_em: null, fim: null, encerrada_por: null, motivo_fim: null,
};
const CONSOLE_CARLOS = { socketId: 'sock-1', tipo: 'funcionario_portaria', id: 9, nome: 'Carlos', rota: '/portaria', desde: min(20) };

const DETALHE = (id: number, textos: string[] = ['preciso de ajuda'], status = 'aberta') => ({
  conversa: { id, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 9, aberta_por_nome: 'Carlos', status, atendente_id: null, atendente_nome: null, contexto: { rota: '/portaria/facial' }, causa: null, como_resolveu: null, criada_em: min(30), atualizada_em: min(5), resolvida_em: null },
  mensagens: textos.map((t, i) => ({ id: i + 1, id_conversa: id, autor_tipo: 'porteiro', autor_nome: 'Carlos', texto: t, criada_em: min(10), lida_em: null })),
});

describe('CrmAtendimentoComponent', () => {
  let api: Record<string, jest.Mock>;
  let telaApi: Record<string, jest.Mock>;
  let store: { clientes: ReturnType<typeof signal>; abrirCliente: jest.Mock; abaPedidaDrawer: ReturnType<typeof signal<string | null>>; atendimentoMudou: ReturnType<typeof signal<number>> };

  function render() {
    api = {
      atendimentoLista: jest.fn(() => of(RESUMOS)),
      atendimentoCausas: jest.fn(() => of(['aparelho_facial', 'agente_local', 'internet_rede', 'cadastro_foto', 'regra_acesso', 'app_conta', 'interfone', 'console', 'duvida_de_uso', 'outro'])),
      atendimentoDetalhe: jest.fn((id: number) => of(DETALHE(id))),
      atendimentoResponder: jest.fn(() => of({})),
      atendimentoLidas: jest.fn(() => of({ ok: true })),
      atendimentoAssumir: jest.fn(() => of({})),
      atendimentoResolver: jest.fn(() => of({})),
    };
    store = { clientes: signal([{ id: 3, nome: 'Boa Vista' }]), abrirCliente: jest.fn(), abaPedidaDrawer: signal<string | null>(null), atendimentoMudou: signal(0) };
    telaApi = {
      consoles: jest.fn(() => of({ acesso_direto: true, consoles: [] })),
      sessoes: jest.fn(() => of([])),
      iniciar: jest.fn((_c: number, socketId: string, idConversa?: number) => of({ ...SESSAO_TELA, id: 20, alvo_socket: socketId, id_conversa: idConversa ?? null })),
      visor: jest.fn((sid: number) => of({ ...SESSAO_TELA, id: sid })),
    };
    TestBed.configureTestingModule({
      imports: [CrmAtendimentoComponent],
      providers: [
        { provide: CrmApi, useValue: api },
        { provide: CrmStore, useValue: store },
        { provide: ToastService, useValue: { trigger: jest.fn() } },
        { provide: TelaApi, useValue: telaApi },
        { provide: AuthService, useValue: { adminInfo: () => ({ id: 1, nome: 'Ana', role: 'admin' }) } },
      ],
    });
    const fixture = TestBed.createComponent(CrmAtendimentoComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends Element>(sel: string) => el.querySelector(sel) as T;
    const clicar = (sel: string) => {
      q<HTMLElement>(sel).click();
      fixture.detectChanges();
    };
    const digitar = (sel: string, valor: string) => {
      const c = q<HTMLInputElement>(sel);
      c.value = valor;
      c.dispatchEvent(new Event(c.tagName === 'SELECT' ? 'change' : 'input'));
      fixture.detectChanges();
    };
    return { fixture, el, q, clicar, digitar };
  }

  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('lista abertas primeiro, com condomínio, quem abriu, tela e tempo esperando', () => {
    const { el } = render();
    const linhas = Array.from(el.querySelectorAll('[data-conversa]'));
    expect(linhas.map((l) => l.getAttribute('data-conversa'))).toEqual(['2', '1']);
    const primeira = linhas[0].textContent!;
    expect(primeira).toContain('Boa Vista');
    expect(primeira).toContain('Carlos');
    expect(primeira).toContain('/portaria/facial');
    expect(primeira).toContain('12 min');
  });

  describe('tela do console', () => {
    it('Ver tela: console de quem abriu aberto → inicia a sessão com a conversa e abre o visor', () => {
      const { el, clicar } = render();
      telaApi['consoles'].mockReturnValue(of({ acesso_direto: true, consoles: [{ ...CONSOLE_CARLOS, id: 99, socketId: 'outro' }, CONSOLE_CARLOS] }));
      clicar('[data-conversa="2"]');
      expect(telaApi['consoles']).toHaveBeenCalledWith(3);
      const botao = el.querySelector<HTMLButtonElement>('[data-ver-tela]')!;
      expect(botao.disabled).toBe(false);
      clicar('[data-ver-tela]');
      expect(telaApi['iniciar']).toHaveBeenCalledWith(3, 'sock-1', 2);
      expect(TestBed.inject(TelaVisorStore).aberta()?.id).toBe(20);
    });

    it('console de quem abriu fechado → Ver tela desabilitado com o motivo', () => {
      const { el, clicar } = render();
      telaApi['consoles'].mockReturnValue(of({ acesso_direto: true, consoles: [{ ...CONSOLE_CARLOS, id: 99 }] }));
      clicar('[data-conversa="2"]');
      const botao = el.querySelector<HTMLButtonElement>('[data-ver-tela]')!;
      expect(botao.disabled).toBe(true);
      expect(botao.getAttribute('title')).toContain('não está aberto');
    });

    it('403 da chave do síndico aparece na conversa', () => {
      const { el, clicar } = render();
      telaApi['consoles'].mockReturnValue(of({ acesso_direto: false, consoles: [CONSOLE_CARLOS] }));
      telaApi['iniciar'].mockReturnValue(throwError(() => ({ status: 403, error: { message: 'o síndico desligou o acesso direto' } })));
      clicar('[data-conversa="2"]');
      clicar('[data-ver-tela]');
      expect(el.querySelector('[data-erro-tela]')!.textContent).toContain('Acesso direto desligado pelo síndico');
      expect(TestBed.inject(TelaVisorStore).aberta()).toBeNull();
    });

    it('pedido do porteiro: aviso na lista e na conversa; Abrir tela abre o visor da sessão pedida', () => {
      const { el, clicar } = render();
      telaApi['sessoes'].mockReturnValue(of([SESSAO_TELA]));
      telaApi['consoles'].mockReturnValue(of({ acesso_direto: true, consoles: [CONSOLE_CARLOS] }));
      clicar('[data-conversa="2"]');
      expect(el.querySelector('[data-conversa="2"] [data-pede-tela]')).not.toBeNull();
      expect(el.querySelector('[data-pedido-tela]')!.textContent).toContain('pediu para o suporte ver a tela');
      clicar('[data-abrir-pedido]');
      expect(telaApi['visor']).toHaveBeenCalledWith(11);
      expect(telaApi['iniciar']).not.toHaveBeenCalled();
      expect(TestBed.inject(TelaVisorStore).aberta()?.id).toBe(11);
    });
  });

  it('selos de estado e ordem: pediu atendente primeiro entre as abertas', () => {
    const { el, fixture } = render();
    api['atendimentoLista'].mockReturnValue(of([
      resumo(10, { ia_ativa: true }),
      RESUMOS[1],
      resumo(11, { ia_ativa: false, pediu_atendente_em: min(2) }),
      resumo(12, { status: 'em_atendimento', atendente_nome: 'Ana', ia_ativa: false }),
    ]));
    jest.advanceTimersByTime(3000);
    fixture.detectChanges();
    const ordem = Array.from(el.querySelectorAll('[data-conversa]')).map((l) => l.getAttribute('data-conversa'));
    expect(ordem).toEqual(['11', '10', '12', '1']);
    const selo = (id: number) => el.querySelector(`[data-conversa="${id}"] [data-estado]`)!.textContent!.trim();
    expect(selo(10)).toBe('IA atendendo');
    expect(selo(11)).toBe('Pediu atendente');
    expect(selo(12)).toBe('Em atendimento · Ana');
    expect(selo(1)).toBe('Resolvida');
  });

  it('conversa arquivada pela portaria mostra o selo na lista e no detalhe', () => {
    const { el, fixture, clicar } = render();
    api['atendimentoLista'].mockReturnValue(of([resumo(20, { status: 'resolvida', arquivada_em: min(3) }), RESUMOS[0]]));
    api['atendimentoDetalhe'].mockImplementation((id: number) => {
      const d: any = DETALHE(id, ['oi'], 'resolvida');
      d.conversa.arquivada_em = min(3);
      return of(d);
    });
    jest.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(el.querySelector('[data-conversa="20"] [data-arquivada]')!.textContent).toContain('Arquivada pela portaria');
    expect(el.querySelector(`[data-conversa="${RESUMOS[0].id}"] [data-arquivada]`)).toBeNull();
    clicar('[data-conversa="20"]');
    expect(el.querySelector('[data-arquivada-detalhe]')!.textContent).toContain('Arquivada pela portaria');
  });

  it('mensagem da IA identificada e guia mostra o título do roteiro', () => {
    const { el, clicar } = render();
    api['atendimentoDetalhe'].mockImplementation((id: number) => {
      const d = DETALHE(id, ['oi']);
      d.mensagens.push(
        { id: 5, id_conversa: id, autor_tipo: 'ia', autor_nome: 'IA', tipo: 'texto', texto: 'Posso ajudar', criada_em: min(9), lida_em: null } as any,
        { id: 6, id_conversa: id, autor_tipo: 'ia', autor_nome: 'IA', tipo: 'guia', texto: '', dados: { roteiro_id: 'receber-encomenda' }, criada_em: min(8), lida_em: null } as any,
      );
      return of(d);
    });
    clicar('[data-conversa="2"]');
    const m = el.querySelector('[data-mensagens]')!;
    expect(m.querySelector('[data-autor="ia"]')!.textContent).toContain('Assistente Prestare (IA)');
    expect(m.querySelector('[data-guia]')!.textContent).toContain('Iniciou o passo a passo: Receber uma encomenda');
  });

  it('guia com texto da IA: mostra o balão da IA E a linha "Iniciou o passo a passo"', () => {
    const { el, clicar } = render();
    api['atendimentoDetalhe'].mockImplementation((id: number) => {
      const d = DETALHE(id, ['oi']);
      d.mensagens.push({
        id: 7, id_conversa: id, autor_tipo: 'ia', autor_nome: 'IA', tipo: 'guia', texto: 'Vou te mostrar na tela, passo a passo.',
        dados: { roteiro_id: 'receber-encomenda' }, criada_em: min(8), lida_em: null,
      } as any);
      return of(d);
    });
    clicar('[data-conversa="2"]');
    const m = el.querySelector('[data-mensagens]')!;
    const ia = m.querySelectorAll('[data-autor="ia"]');
    expect(ia).toHaveLength(1);
    expect(ia[0].textContent).toContain('Assistente Prestare (IA)');
    expect(ia[0].textContent).toContain('Vou te mostrar na tela, passo a passo.');
    expect(m.querySelector('[data-guia]')!.textContent).toContain('Iniciou o passo a passo: Receber uma encomenda');
  });

  it('estado vazio', () => {
    const { fixture, el } = render();
    api['atendimentoLista'].mockReturnValue(of([]));
    jest.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(el.querySelector('[data-conversa]')).toBeNull();
    expect(el.textContent).toContain('Nenhum pedido de ajuda no momento');
  });

  it('consulta a lista a cada 3 s e para ao destruir', () => {
    const { fixture } = render();
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(3000);
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(6000);
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(4);
    fixture.destroy();
    jest.advanceTimersByTime(9000);
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(4);
  });

  it('abrir uma conversa mostra as mensagens e marca como lidas; texto com HTML aparece literal', () => {
    const { el, clicar } = render();
    api['atendimentoDetalhe'].mockImplementation((id: number) => of(DETALHE(id, ['<img src=x onerror=alert(1)> oi'])));
    clicar('[data-conversa="2"]');
    expect(api['atendimentoDetalhe']).toHaveBeenCalledWith(2);
    expect(el.querySelector('[data-mensagens]')!.textContent).toContain('<img src=x onerror=alert(1)> oi');
    expect(el.querySelector('[data-mensagens] img')).toBeNull();
    expect(api['atendimentoLidas']).toHaveBeenCalledWith(2);
    expect(store.atendimentoMudou()).toBe(1);
  });

  it('assumir, responder e resolver avisam o menu para atualizar o selo', () => {
    const { clicar, digitar } = render();
    clicar('[data-conversa="2"]');
    let antes = store.atendimentoMudou();
    clicar('[data-assumir]');
    expect(store.atendimentoMudou()).toBeGreaterThan(antes);
    antes = store.atendimentoMudou();
    digitar('[data-texto]', 'ok');
    clicar('[data-enviar]');
    expect(store.atendimentoMudou()).toBeGreaterThan(antes);
    antes = store.atendimentoMudou();
    clicar('[data-resolver]');
    digitar('[data-causa]', 'outro');
    digitar('[data-como]', 'Reiniciei o agente');
    clicar('[data-confirmar]');
    expect(store.atendimentoMudou()).toBeGreaterThan(antes);
    antes = store.atendimentoMudou();
  });

  it('com conversa aberta, a consulta a cada 3 s também recarrega as mensagens', () => {
    const { clicar } = render();
    clicar('[data-conversa="2"]');
    const antes = api['atendimentoDetalhe'].mock.calls.length;
    jest.advanceTimersByTime(3000);
    expect(api['atendimentoDetalhe'].mock.calls.length).toBe(antes + 1);
  });

  it('mostra o contexto da abertura (versão, navegador e erros) só por interpolação', () => {
    const { el, clicar } = render();
    api['atendimentoDetalhe'].mockImplementation((id: number) => {
      const d = DETALHE(id);
      (d.conversa as any).contexto = { rota: '/x', versao_console: 'main-ABC123', navegador: 'Chrome 130', erros: ['GET /api/a → 500', '<img src=x onerror=alert(1)>'] };
      return of(d);
    });
    clicar('[data-conversa="2"]');
    const c = el.querySelector('[data-contexto]')!;
    expect(c.textContent).toContain('Contexto da abertura');
    expect(c.querySelector('[data-ctx-versao]')!.textContent).toBe('main-ABC123');
    expect(c.querySelector('[data-ctx-navegador]')!.textContent).toBe('Chrome 130');
    expect(c.querySelector('[data-ctx-erros]')!.textContent).toContain('GET /api/a → 500');
    expect(c.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(c.querySelector('img')).toBeNull();
  });

  it('o tick de 3 s não empilha requisição enquanto a anterior (lista e detalhe) está em andamento', () => {
    const { clicar } = render();
    clicar('[data-conversa="2"]');
    const pendente = new Subject<any>();
    api['atendimentoLista'].mockClear();
    api['atendimentoDetalhe'].mockClear();
    api['atendimentoLista'].mockReturnValue(pendente);
    const pendDet = new Subject<any>();
    api['atendimentoDetalhe'].mockReturnValue(pendDet);
    jest.advanceTimersByTime(3000);
    jest.advanceTimersByTime(3000);
    jest.advanceTimersByTime(3000);
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(1);
    expect(api['atendimentoDetalhe']).toHaveBeenCalledTimes(1);
    pendente.next(RESUMOS); pendente.complete();
    pendDet.next(DETALHE(2)); pendDet.complete();
    jest.advanceTimersByTime(3000);
    expect(api['atendimentoLista']).toHaveBeenCalledTimes(2);
    expect(api['atendimentoDetalhe']).toHaveBeenCalledTimes(2);
  });

  it('Assumir chama a rota', () => {
    const { clicar } = render();
    clicar('[data-conversa="2"]');
    clicar('[data-assumir]');
    expect(api['atendimentoAssumir']).toHaveBeenCalledWith(2);
  });

  it('responder envia o texto e limpa o campo', () => {
    const { clicar, digitar, q } = render();
    clicar('[data-conversa="2"]');
    digitar('[data-texto]', '  Reinicie o agente ');
    clicar('[data-enviar]');
    expect(api['atendimentoResponder']).toHaveBeenCalledWith(2, 'Reinicie o agente');
    expect(q<HTMLTextAreaElement>('[data-texto]').value).toBe('');
  });

  it('Resolver abre o formulário com as causas e só confirma com causa e texto de 5 a 500', () => {
    const { clicar, digitar, q, el } = render();
    clicar('[data-conversa="2"]');
    clicar('[data-resolver]');
    const opcoes = Array.from(el.querySelectorAll('[data-causa] option')).map((o) => o.textContent!.trim());
    expect(opcoes).toEqual(expect.arrayContaining(['Aparelho facial', 'Agente local', 'Internet / rede', 'Cadastro / foto', 'Regra de acesso', 'App / conta', 'Interfone', 'Console', 'Dúvida de uso', 'Outro']));
    expect(el.textContent).toContain('Como foi resolvido');
    const confirmar = () => q<HTMLButtonElement>('[data-confirmar]');
    expect(confirmar().disabled).toBe(true);
    digitar('[data-causa]', 'agente_local');
    expect(confirmar().disabled).toBe(true);
    digitar('[data-como]', 'abcd');
    expect(confirmar().disabled).toBe(true);
    digitar('[data-como]', 'x'.repeat(501));
    expect(confirmar().disabled).toBe(true);
    digitar('[data-como]', 'Reiniciei o agente');
    expect(confirmar().disabled).toBe(false);
    clicar('[data-confirmar]');
    expect(api['atendimentoResolver']).toHaveBeenCalledWith(2, { causa: 'agente_local', como_resolveu: 'Reiniciei o agente' });
  });

  it('"Abrir Suporte do condomínio" abre o drawer do condomínio já na aba Suporte', () => {
    const { clicar } = render();
    clicar('[data-conversa="2"]');
    clicar('[data-abrir-suporte]');
    expect(store.abrirCliente).toHaveBeenCalledWith({ id: 3, nome: 'Boa Vista' });
    expect(store.abaPedidaDrawer()).toBe('suporte');
  });

  it('mensagem vazia ou resolvida não mostra o formulário de resposta', () => {
    const { clicar, el } = render();
    api['atendimentoDetalhe'].mockImplementation((id: number) => of(DETALHE(id, ['x'], 'resolvida')));
    clicar('[data-conversa="1"]');
    expect(el.querySelector('[data-enviar]')).toBeNull();
    expect(el.querySelector('[data-resolver]')).toBeNull();
  });

  describe('diagnóstico da IA', () => {
    const EXEC = {
      id: 'ex1', ficha: 'pessoa', rotulo: 'Rosto de Maria (apto 12)', achados: [], duracaoMs: 10,
      verificacoes: [
        { codigo: 'a', titulo: 'Foto', estado: 'ok', texto: 'Foto aceita' },
        { codigo: 'b', titulo: 'Terminal', estado: 'problema', texto: 'Rosto não chegou no terminal' },
        { codigo: 'c', titulo: 'Agente', estado: 'alerta', texto: 'Agente lento' },
        { codigo: 'd', titulo: 'Rekognition', estado: 'nao_verificado', texto: '' },
      ],
      correcoes: [
        { id: 'c1', codigo: 'reenviar', titulo: 'Reenviar rosto', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' },
        { id: 'c2', codigo: 'regravar', titulo: 'Regravar rosto', autonomia: 'confirmar', soSindico: true, estado: 'oferecida' },
        { id: 'c3', codigo: 'g', titulo: 'Passo a passo', autonomia: 'guia', soSindico: false, roteiroId: 'receber-encomenda', estado: 'oferecida' },
        { id: 'c4', codigo: 's', titulo: 'Ressincronizar', autonomia: 'sozinha', soSindico: false, estado: 'aplicada', texto: 'Rosto reenviado' },
      ],
    };
    function comDiag(execucao: object, comoString = false) {
      const r = render();
      api['atendimentoCorrigir'] = jest.fn(() => of({ ok: true, texto: 'Rosto reenviado ao terminal', estado: 'aplicada' }));
      api['atendimentoDetalhe'].mockImplementation((id: number) => {
        const d = DETALHE(id, ['oi']);
        d.mensagens.push({ id: 9, id_conversa: id, autor_tipo: 'ia', autor_nome: 'IA', tipo: 'diagnostico', texto: 'Olhei o cadastro.', dados: comoString ? JSON.stringify({ execucao }) : { execucao }, criada_em: min(5), lida_em: null } as any);
        return of(d);
      });
      r.clicar('[data-conversa="2"]');
      return r;
    }

    it('renderiza título, linhas com símbolos e correção aplicada', () => {
      const { el } = comDiag(EXEC);
      const bloco = el.querySelector('[data-diagnostico]')!;
      expect(bloco.querySelector('[data-diag-titulo]')!.textContent).toContain('Rosto de Maria (apto 12)');
      const linhas = Array.from(bloco.querySelectorAll('[data-diag-linha]')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
      // Problemas e alertas primeiro (mesma ordem do console), sem corte.
      expect(linhas).toEqual(['✗Rosto não chegou no terminal', '!Agente lento', '✓Foto aceita', '—Rekognition: não consegui verificar']);
      expect(bloco.querySelector('[data-correcao-resultado]')!.textContent).toContain('✓ feito: Rosto reenviado');
      expect(bloco.querySelector('[data-resolveu]')).toBeNull();
    });

    it('aceita dados como string JSON', () => {
      const { el } = comDiag(EXEC, true);
      expect(el.querySelector('[data-diagnostico]')).not.toBeNull();
    });

    it('I1 (20/12): correção com texto de confirmação abre caixa de perigo (sem window.confirm); Cancelar não chama a API, Confirmar manda confirmado', () => {
      const confirmacao = 'A foto de Carla Dias sai do cadastro e o rosto sai dos faciais.';
      const { el, fixture } = comDiag({
        ...EXEC,
        correcoes: [{ id: 'c9', codigo: 'tirar_foto:31:pessoa:40', titulo: 'Tirar a foto de Carla Dias', autonomia: 'confirmar', soSindico: false, estado: 'oferecida', confirmacao }],
      });
      const nativo = jest.spyOn(window, 'confirm');
      try {
        el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
        fixture.detectChanges();
        expect(nativo).not.toHaveBeenCalled();
        const caixa = el.querySelector('[role="dialog"]')!;
        expect(caixa.getAttribute('aria-modal')).toBe('true');
        expect(caixa.getAttribute('aria-label')).toBe('Tirar a foto de Carla Dias');
        expect(el.querySelector('[data-confirma-texto]')!.textContent).toContain(confirmacao);
        expect(document.activeElement).toBe(el.querySelector('[data-cancelar-correcao]'));
        expect(api['atendimentoCorrigir']).not.toHaveBeenCalled();

        el.querySelector<HTMLButtonElement>('[data-cancelar-correcao]')!.click();
        fixture.detectChanges();
        expect(el.querySelector('[role="dialog"]')).toBeNull();
        expect(api['atendimentoCorrigir']).not.toHaveBeenCalled();

        el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
        fixture.detectChanges();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(el.querySelector('[role="dialog"]')).toBeNull();
        expect(api['atendimentoCorrigir']).not.toHaveBeenCalled();

        el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
        fixture.detectChanges();
        el.querySelector<HTMLButtonElement>('[data-confirmar-correcao]')!.click();
        fixture.detectChanges();
        expect(api['atendimentoCorrigir']).toHaveBeenCalledWith(2, 'c9', true);
        expect(el.querySelector('[role="dialog"]')).toBeNull();
      } finally {
        nativo.mockRestore();
      }
    });

    it('confirmar chama o endpoint do CRM sem clique duplo; operadora vê soSindico', () => {
      const { el, fixture } = comDiag(EXEC);
      const botoes = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-correcao]'));
      expect(botoes.map((b) => b.textContent!.trim())).toEqual(['Reenviar rosto', 'Regravar rosto']);
      botoes[0].click();
      botoes[0].click();
      fixture.detectChanges();
      expect(api['atendimentoCorrigir']).toHaveBeenCalledTimes(1);
      expect(api['atendimentoCorrigir']).toHaveBeenCalledWith(2, 'c1');
      const res = Array.from(el.querySelectorAll('[data-correcao-resultado]')).map((x) => x.textContent!.trim());
      expect(res).toContain('✓ feito: Rosto reenviado ao terminal');
    });

    it('guia aparece só como texto, sem botão', () => {
      const { el } = comDiag(EXEC);
      const g = el.querySelector('[data-correcao-guia]')!;
      expect(g.tagName).not.toBe('BUTTON');
      expect(g.textContent).toContain('sugeriu o passo a passo: Receber uma encomenda');
      expect(el.querySelectorAll('[data-diagnostico] button').length).toBe(2);
    });

    it('ordena problemas primeiro e mostra todas, sem corte em 7', () => {
      const muitas = Array.from({ length: 9 }, (_, i) => ({ codigo: `v${i}`, titulo: `V${i}`, estado: 'ok', texto: `ok ${i}` }));
      muitas.push({ codigo: 'p', titulo: 'P', estado: 'problema', texto: 'quebrado' });
      const { el } = comDiag({ ...EXEC, verificacoes: muitas });
      const linhas = Array.from(el.querySelectorAll('[data-diag-linha]')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
      expect(linhas).toHaveLength(10);
      expect(linhas[0]).toBe('✗quebrado');
      expect(linhas[1]).toBe('✓ok 0');
    });

    it('mostra o detalhe técnico em texto pequeno abaixo da linha, quando houver', () => {
      const comDetalhe = {
        ...EXEC,
        verificacoes: [
          { codigo: 'e', titulo: 'Entrada: último erro', estado: 'problema', texto: 'Entrada registrou um erro.', detalhe: 'ECONNREFUSED 10.0.0.5:80' },
          { codigo: 'a', titulo: 'Foto', estado: 'ok', texto: 'Foto aceita' },
        ],
      };
      const { el } = comDiag(comDetalhe);
      const detalhes = Array.from(el.querySelectorAll('[data-diag-detalhe]'));
      expect(detalhes).toHaveLength(1);
      expect(detalhes[0].textContent).toContain('ECONNREFUSED 10.0.0.5:80');
      expect(detalhes[0].previousElementSibling!.hasAttribute('data-diag-linha')).toBe(true);
    });

    it('erro de rede ou 5xx no POST de correção devolve o botão; 4xx mantém o erro no lugar', () => {
      const { el, fixture } = comDiag(EXEC);
      api['atendimentoCorrigir'].mockReturnValueOnce(throwError(() => ({ status: 0, error: null })));
      el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('[data-correcao]')).map((b) => b.textContent!.trim())).toContain('Reenviar rosto');
      api['atendimentoCorrigir'].mockReturnValueOnce(throwError(() => ({ status: 503, error: { message: 'fora' } })));
      el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('[data-correcao]')).map((b) => b.textContent!.trim())).toContain('Reenviar rosto');
      api['atendimentoCorrigir'].mockReturnValueOnce(throwError(() => ({ status: 409, error: { message: 'Conversa arquivada pela portaria.' } })));
      el.querySelector<HTMLButtonElement>('[data-correcao]')!.click();
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('[data-correcao]')).map((b) => b.textContent!.trim())).not.toContain('Reenviar rosto');
      expect(Array.from(el.querySelectorAll('[data-correcao-resultado]')).map((x) => x.textContent!.trim())).toContain('Conversa arquivada pela portaria.');
      expect(api['atendimentoCorrigir']).toHaveBeenCalledTimes(3);
    });

    it('verificações e correções sem id/codigo são ignoradas', () => {
      const { el } = comDiag({
        ...EXEC,
        verificacoes: [...EXEC.verificacoes, { titulo: 'sem código', estado: 'problema', texto: 'x' }, null],
        correcoes: [...EXEC.correcoes, { codigo: 'sem_id', titulo: 'Sem id', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' }, null],
      });
      expect(el.querySelectorAll('[data-diag-linha]')).toHaveLength(4);
      expect(Array.from(el.querySelectorAll('[data-correcao]')).map((b) => b.textContent!.trim())).toEqual(['Reenviar rosto', 'Regravar rosto']);
    });

    it('mostra Resolveu? só quando o dado existe', () => {
      const { el } = comDiag({ ...EXEC, resolveu: true });
      expect(el.querySelector('[data-resolveu]')!.textContent).toContain('Resolveu? Sim');
    });
  });
});
