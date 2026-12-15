import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { AreasSociaisPageComponent } from './areas-sociais-page.component';
import { AgendamentoArea, AreasSociaisApi, ReservaDetalhe } from './areas-sociais.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/**
 * Dono, 15/12: "quero clicar no card da reserva e ampliar para ver mais
 * informações sobre qual é o morador". O card abre um painel (role=dialog)
 * com o titular, a unidade, a reserva inteira e as mesmas ações do card.
 */
function reserva(overrides: Partial<AgendamentoArea> = {}): AgendamentoArea {
  return {
    id: 1, nomeArea: 'Salão', status: 'pendente', bloco: 'A', apto: '106',
    data_criacao: '15/12/2026 às 14:41', data: '20/12/2099', horaDe: '18:00', horaAte: '22:00',
    criado_por: 'Portaria · João Junior', convidados: 25,
    ...overrides,
  };
}

function detalhe(overrides: Partial<ReservaDetalhe> = {}): ReservaDetalhe {
  return {
    ...reserva(),
    atualizado_em: '15/12/2026 às 14:41',
    confirmada_em_texto: null,
    lembrete_enviado_em: null,
    area: {
      id: 30, nome: 'Salão', capacidade: 40, precisa_autorizacao: true, precisa_pagamento: true,
      exige_confirmacao: false, facial_por_reserva: true, limite_mensal_apto: 2, regras: 'Som até 22h.',
    },
    titular: {
      id_morador: 900, nome: 'Maria Silva', tipo: 'proprietario', telefone: '11988887777',
      email: 'maria@x.com', foto_pessoa: null, vinculado_a_unidade: true,
    },
    outros_moradores: [{ nome: 'Pedro Silva', tipo: 'dependente' }],
    em_nome_da_unidade: true,
    ...overrides,
  };
}

function build(opts: { lista?: AgendamentoArea[]; api?: Record<string, unknown> } = {}) {
  const api = {
    listAreas: jest.fn(() => of([])),
    listAgendamentos: jest.fn(() => of(opts.lista ?? [reserva()])),
    getAgendamentoDetalhe: jest.fn(() => of(detalhe())),
    updateStatus: jest.fn(() => of({ success: true })),
    cancelar: jest.fn(() => of({ success: true })),
    confirmar: jest.fn(() => of({ success: true })),
    ...opts.api,
  };
  TestBed.configureTestingModule({
    imports: [AreasSociaisPageComponent],
    providers: [
      { provide: AreasSociaisApi, useValue: api },
      { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
      { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      { provide: AuthService, useValue: { porteiroInfo: signal(null), token: null } },
    ],
  });
  const f = TestBed.createComponent(AreasSociaisPageComponent);
  f.detectChanges();
  f.componentInstance.tab.set('reservas');
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, tela: f.componentInstance, api, el };
}

const painel = (el: HTMLElement) => el.querySelector('[data-detalhe-reserva]') as HTMLElement | null;
const abrir = (el: HTMLElement, i = 0) => (el.querySelectorAll('[data-abrir-reserva]')[i] as HTMLButtonElement).click();
const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));
function botaoEm(raiz: HTMLElement, texto: string) {
  return Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;
}

describe('AreasSociaisPageComponent — detalhe da reserva', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('o card é um botão acessível que abre o painel (dialog) com o titular e a reserva', () => {
    const { f, api, el } = build();
    const gatilho = el.querySelector('[data-abrir-reserva]') as HTMLButtonElement;
    expect(gatilho.tagName).toBe('BUTTON');
    expect(gatilho.getAttribute('aria-haspopup')).toBe('dialog');
    expect(gatilho.getAttribute('aria-label')).toContain('Salão');
    expect(painel(el)).toBeNull();

    abrir(el);
    f.detectChanges();

    expect(api.getAgendamentoDetalhe).toHaveBeenCalledWith(1);
    const p = painel(el)!;
    expect(p.getAttribute('role')).toBe('dialog');
    expect(p.getAttribute('aria-modal')).toBe('true');
    const titulo = p.querySelector('#' + p.getAttribute('aria-labelledby'));
    expect(titulo?.textContent).toContain('Maria Silva');
    const texto = p.textContent!;
    expect(texto).toContain('Proprietário');
    expect(texto).toContain('Bloco A · Apto 106');
    expect(texto).toContain('(11) 98888-7777');
    expect(texto).toContain('maria@x.com');
    expect(texto).toContain('Pedro Silva');
    expect(texto).toContain('Dependente');
    expect(texto).toContain('20/12/2099');
    expect(texto).toContain('18:00 – 22:00');
    expect(texto).toContain('25 de 40');
    expect(texto).toContain('Portaria · João Junior');
    expect(texto).toContain('15/12/2026 às 14:41');
    expect(texto).toContain('Som até 22h.');
    expect(texto).toMatch(/taxa/i);
    // Telefone e e-mail clicáveis.
    expect(p.querySelector('a[href="tel:11988887777"]')).toBeTruthy();
    expect(p.querySelector('a[href="mailto:maria@x.com"]')).toBeTruthy();
  });

  it('nunca mostra CPF nem documento no painel', () => {
    const { f, el } = build();
    abrir(el);
    f.detectChanges();
    expect(painel(el)!.textContent).not.toMatch(/CPF|documento/i);
  });

  it('avisa quando a reserva foi feita pela administração em nome da unidade', () => {
    const { f, el } = build();
    abrir(el);
    f.detectChanges();
    expect(painel(el)!.textContent).toMatch(/em nome da unidade/i);
  });

  it('janela do facial: pendente libera só depois de aprovada; aprovada mostra o horário', () => {
    const pend = build();
    abrir(pend.el);
    pend.f.detectChanges();
    expect(painel(pend.el)!.textContent).toMatch(/facial[^]*quando a reserva for aprovada/i);
    TestBed.resetTestingModule();

    const apr = build({
      lista: [reserva({ status: 'aprovado' })],
      api: { getAgendamentoDetalhe: jest.fn(() => of(detalhe({ status: 'aprovado' }))) },
    });
    abrir(apr.el);
    apr.f.detectChanges();
    expect(painel(apr.el)!.textContent).toMatch(/moradores com rosto cadastrado entram pelo facial do espaço[^]*20\/12\/2099[^]*18:00 às 22:00/);
  });

  it('abre na hora com o que o card tem, mostra "carregando" e depois o titular', () => {
    const resposta = new Subject<ReservaDetalhe>();
    const { f, el } = build({ api: { getAgendamentoDetalhe: jest.fn(() => resposta) } });
    abrir(el);
    f.detectChanges();
    expect(painel(el)!.textContent).toContain('Salão');
    expect(painel(el)!.querySelector('[role="status"]')?.textContent).toMatch(/Carregando/);
    resposta.next(detalhe());
    f.detectChanges();
    expect(painel(el)!.textContent).toContain('Maria Silva');
    expect(painel(el)!.querySelector('[role="status"]')).toBeNull();
  });

  it('erro ao carregar: mostra a mensagem e "Tentar de novo" busca de novo', () => {
    const { f, api, el } = build({
      api: { getAgendamentoDetalhe: jest.fn(() => throwError(() => ({ error: { message: 'Acesso negado' } }))) },
    });
    abrir(el);
    f.detectChanges();
    expect(painel(el)!.textContent).toContain('Acesso negado');
    api.getAgendamentoDetalhe.mockReturnValue(of(detalhe()));
    botaoEm(painel(el)!, 'Tentar de novo')!.click();
    f.detectChanges();
    expect(api.getAgendamentoDetalhe).toHaveBeenCalledTimes(2);
    expect(painel(el)!.textContent).toContain('Maria Silva');
  });

  it('X e Esc fecham o painel', () => {
    const { f, el } = build();
    abrir(el);
    f.detectChanges();
    (painel(el)!.querySelector('[data-detalhe-fechar]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(painel(el)).toBeNull();

    abrir(el);
    f.detectChanges();
    esc();
    f.detectChanges();
    expect(painel(el)).toBeNull();
  });

  it('os botões de ação do card não abrem o painel', () => {
    const { f, api, el } = build();
    botaoEm(el, 'Aprovar')!.click();
    f.detectChanges();
    expect(painel(el)).toBeNull();
    expect(api.getAgendamentoDetalhe).not.toHaveBeenCalled();
  });

  it('Aprovar dentro do painel: chama a API, o status do painel muda e o detalhe é relido', () => {
    const { f, api, el } = build();
    abrir(el);
    f.detectChanges();
    api.getAgendamentoDetalhe.mockReturnValue(of(detalhe({ status: 'aprovado', aprovado_por_nome: 'João Junior', aprovado_em: '15/12/2026 às 15:00' })));
    botaoEm(painel(el)!, 'Aprovar')!.click();
    f.detectChanges();
    expect(api.updateStatus).toHaveBeenCalledWith(1, true, '');
    expect(api.getAgendamentoDetalhe).toHaveBeenCalledTimes(2);
    expect(painel(el)!.textContent).toMatch(/Aprovada por João Junior/);
    expect(botaoEm(painel(el)!, 'Aprovar')).toBeUndefined();
    expect(botaoEm(painel(el)!, 'Cancelar reserva')).toBeTruthy();
  });

  it('ação recusada pela API dentro do painel: a mensagem aparece no próprio painel (o aviso da página fica atrás do fundo escuro)', () => {
    const { f, el } = build({
      api: { updateStatus: jest.fn(() => throwError(() => ({ error: { message: 'Esta reserva já foi cancelada.' }, status: 409 }))) },
    });
    abrir(el);
    f.detectChanges();
    botaoEm(painel(el)!, 'Aprovar')!.click();
    f.detectChanges();
    const alerta = painel(el)!.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain('Esta reserva já foi cancelada.');
  });

  it('Recusar dentro do painel abre o motivo por cima; Esc fecha só o motivo', () => {
    const { f, el } = build();
    abrir(el);
    f.detectChanges();
    botaoEm(painel(el)!, 'Recusar')!.click();
    f.detectChanges();
    expect(el.querySelector('[aria-label="Recusar reserva"]')).toBeTruthy();
    esc();
    f.detectChanges();
    expect(el.querySelector('[aria-label="Recusar reserva"]')).toBeNull();
    expect(painel(el)).toBeTruthy();
  });

  it('resposta atrasada de outra reserva não substitui o painel aberto', () => {
    const primeira = new Subject<ReservaDetalhe>();
    const { f, api, el } = build({
      lista: [reserva({ id: 1 }), reserva({ id: 2, nomeArea: 'Churrasqueira' })],
      api: { getAgendamentoDetalhe: jest.fn((id: number) => (id === 1 ? primeira : of(detalhe({ id: 2, nomeArea: 'Churrasqueira', titular: { ...detalhe().titular!, nome: 'Carlos Lima' } })))) },
    });
    abrir(el, 0);
    f.detectChanges();
    esc();
    f.detectChanges();
    abrir(el, 1);
    f.detectChanges();
    primeira.next(detalhe());
    f.detectChanges();
    expect(api.getAgendamentoDetalhe).toHaveBeenCalledWith(2);
    expect(painel(el)!.textContent).toContain('Carlos Lima');
    expect(painel(el)!.textContent).not.toContain('Maria Silva');
  });

  it('sem contato liberado (ou sem cadastro): nada de rótulo vazio, iniciais no lugar da foto', () => {
    const t = { ...detalhe().titular!, telefone: null, email: null, foto_pessoa: null };
    const { f, el } = build({ api: { getAgendamentoDetalhe: jest.fn(() => of(detalhe({ titular: t }))) } });
    abrir(el);
    f.detectChanges();
    const p = painel(el)!;
    expect(p.textContent).not.toMatch(/Telefone|E-mail|Não cadastrado/);
    expect(p.textContent).toContain('Sem contato disponível');
    expect(p.querySelector('img')).toBeNull();
    expect(p.textContent).toContain('MS');
  });

  it('foto do titular que não carrega cai nas iniciais', () => {
    const t = { ...detalhe().titular!, foto_pessoa: 'https://bucket/quebrada.jpg' };
    const { f, el } = build({ api: { getAgendamentoDetalhe: jest.fn(() => of(detalhe({ titular: t }))) } });
    abrir(el);
    f.detectChanges();
    const img = painel(el)!.querySelector('[data-detalhe-avatar] img') as HTMLImageElement;
    expect(img).toBeTruthy();
    img.dispatchEvent(new Event('error'));
    f.detectChanges();
    expect(painel(el)!.querySelector('[data-detalhe-avatar] img')).toBeNull();
    expect(painel(el)!.querySelector('[data-detalhe-avatar]')!.textContent).toContain('MS');
  });

  it('abrir o painel limpa o erro de uma ação anterior (era de outra reserva)', () => {
    const { f, el } = build({
      lista: [reserva({ id: 1 }), reserva({ id: 2, nomeArea: 'Churrasqueira' })],
      api: { updateStatus: jest.fn(() => throwError(() => ({ error: { message: 'Esta reserva já foi cancelada.' } }))) },
    });
    botaoEm(el, 'Aprovar')!.click();
    f.detectChanges();
    expect(el.textContent).toContain('Esta reserva já foi cancelada.');
    abrir(el, 1);
    f.detectChanges();
    expect(painel(el)!.textContent).not.toContain('Esta reserva já foi cancelada.');
  });

  describe('quem cancelou', () => {
    const cancelada = (over: Partial<ReservaDetalhe>) => {
      const { f, el } = build({
        lista: [reserva({ status: 'cancelado' })],
        api: { getAgendamentoDetalhe: jest.fn(() => of(detalhe({ status: 'cancelado', ...over }))) },
      });
      f.componentInstance.filtroReservas.set('todas');
      f.detectChanges();
      abrir(el);
      f.detectChanges();
      return painel(el)!.textContent!;
    };

    it('nome gravado na última escrita (aprovado_em = atualizado_em) vale mesmo sem motivo', () => {
      expect(cancelada({ aprovado_por_nome: 'João Junior', aprovado_em: '16/12/2026 às 09:00', atualizado_em: '16/12/2026 às 09:00', motivo_recusa: null }))
        .toContain('Cancelada por João Junior em 16/12/2026 às 09:00');
    });

    it('nome antigo (a última escrita foi outra): só a data', () => {
      const t = cancelada({ aprovado_por_nome: 'Síndica Ana', aprovado_em: '15/12/2026 às 15:00', atualizado_em: '20/12/2026 às 18:00', motivo_recusa: null });
      expect(t).toContain('Cancelada em 20/12/2026 às 18:00');
      expect(t).not.toContain('Cancelada por Síndica Ana');
    });

    it('marcador "Cancelado pelo Síndico" não vira nome de pessoa', () => {
      const t = cancelada({ aprovado_por_nome: 'Cancelado pelo Síndico', aprovado_em: '16/12/2026 às 09:00', atualizado_em: '16/12/2026 às 09:00' });
      expect(t).toContain('Cancelada pelo síndico em 16/12/2026 às 09:00');
      expect(t).not.toContain('Cancelada por Cancelado');
    });
  });

  describe('foco', () => {
    it('fechar depois que o card saiu da lista leva o foco para a lista', () => {
      const { f, el } = build();
      abrir(el);
      f.detectChanges();
      botaoEm(painel(el)!, 'Recusar')!.click();
      f.detectChanges();
      const dialogo = el.querySelector('[aria-label="Recusar reserva"]') as HTMLElement;
      botaoEm(dialogo, 'Recusar')!.click();
      f.detectChanges();
      // Recusada sai do filtro "Ativas": o card que abriu o painel não existe mais.
      expect(el.querySelector('[data-abrir-reserva]')).toBeNull();
      (painel(el)!.querySelector('[data-detalhe-fechar]') as HTMLButtonElement).click();
      f.detectChanges();
      expect(document.activeElement).toBe(el.querySelector('[data-lista-reservas]'));
    });

    it('fechar o motivo da recusa devolve o foco ao painel', () => {
      const { f, el } = build();
      document.body.appendChild(el);
      abrir(el);
      f.detectChanges();
      botaoEm(painel(el)!, 'Recusar')!.click();
      f.detectChanges();
      botaoEm(el.querySelector('[aria-label="Recusar reserva"]') as HTMLElement, 'Voltar')!.click();
      f.detectChanges();
      expect(document.activeElement).toBe(painel(el));
      el.remove();
    });
  });

  it('reserva sem titular (conta excluída) explica em vez de ficar em branco', () => {
    const { f, el } = build({ api: { getAgendamentoDetalhe: jest.fn(() => of(detalhe({ titular: null }))) } });
    abrir(el);
    f.detectChanges();
    expect(painel(el)!.textContent).toMatch(/sem titular/i);
  });
});
