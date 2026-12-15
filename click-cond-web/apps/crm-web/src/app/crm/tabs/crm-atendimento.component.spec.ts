import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of } from 'rxjs';
import { CrmApi } from '../crm.service';
import { CrmStore } from '../crm.store';
import { ToastService } from '../../shared/toast.service';
import { CrmAtendimentoComponent } from './crm-atendimento.component';

const AGORA = new Date('2026-12-15T12:00:00.000Z');
const min = (n: number) => new Date(AGORA.getTime() - n * 60_000).toISOString();

const RESUMOS = [
  { id: 2, id_condominio: 3, condominio_nome: 'Boa Vista', aberta_por_tipo: 'funcionario_portaria', aberta_por_nome: 'Carlos', status: 'aberta', atendente_nome: null, rota: '/portaria/facial', criada_em: min(30), atualizada_em: min(5), esperando_desde: min(12), nao_lidas: 2, causa: null },
  { id: 1, id_condominio: 4, condominio_nome: 'Jardins', aberta_por_tipo: 'sindico', aberta_por_nome: 'Marta', status: 'resolvida', atendente_nome: 'Ana', rota: null, criada_em: min(90), atualizada_em: min(80), esperando_desde: null, nao_lidas: 0, causa: 'outro' },
];

const resumo = (id: number, extra: object) => ({ ...RESUMOS[0], id, ...extra });

const DETALHE = (id: number, textos: string[] = ['preciso de ajuda'], status = 'aberta') => ({
  conversa: { id, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 9, aberta_por_nome: 'Carlos', status, atendente_id: null, atendente_nome: null, contexto: { rota: '/portaria/facial' }, causa: null, como_resolveu: null, criada_em: min(30), atualizada_em: min(5), resolvida_em: null },
  mensagens: textos.map((t, i) => ({ id: i + 1, id_conversa: id, autor_tipo: 'porteiro', autor_nome: 'Carlos', texto: t, criada_em: min(10), lida_em: null })),
});

describe('CrmAtendimentoComponent', () => {
  let api: Record<string, jest.Mock>;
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
    TestBed.configureTestingModule({
      imports: [CrmAtendimentoComponent],
      providers: [
        { provide: CrmApi, useValue: api },
        { provide: CrmStore, useValue: store },
        { provide: ToastService, useValue: { trigger: jest.fn() } },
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
});
