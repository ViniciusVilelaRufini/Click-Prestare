import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { NaPortariaExpandidaComponent } from './na-portaria-expandida.component';
import { VisitantesService } from '../visitantes/visitantes.service';
import { InterfoneStore } from '../interfone/interfone.store';

/**
 * Gaveta "Dar baixa" (15/12): o mesmo painel "Na portaria agora" em modo baixa — linhas ricas, filtros e
 * lote; foco na busca, Enter com um resultado pede a confirmação, ordem por entrada mais recente.
 */
describe('NaPortariaExpandidaComponent — modo "Dar baixa"', () => {
  const AGORA = new Date('2026-12-01T18:00:00.000Z');
  const h = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000).toISOString();
  const pessoa = (id: number, extra: Record<string, unknown> = {}) =>
    ({
      id, nome: `P${id}`, noLocal: true, is_prestador: 0, apartamentosVisitados: [], id_apartamento: 10 + id,
      apartamentoAtual: `Apto ${id}`, data_entrada: h(-1), data_hora_termino: h(2), doc_identificacao: null, foto_pessoa: null,
      ...extra,
    }) as any;

  let service: any;

  function build(lista: any[], opts: { buscaInicial?: string; listarPessoas?: (t?: string) => any } = {}) {
    service = {
      listarPessoas: jest.fn(opts.listarPessoas ?? (() => of(lista))),
      checkOut: jest.fn(() => of({ ok: true })),
    };
    TestBed.configureTestingModule({
      imports: [NaPortariaExpandidaComponent],
      providers: [
        provideRouter([]),
        { provide: VisitantesService, useValue: service },
        { provide: InterfoneStore, useValue: { ativo: signal(false), ligar: jest.fn(), emChamada: signal(null), discando: signal(false), atendendo: signal(null) } },
      ],
    });
    const f = TestBed.createComponent(NaPortariaExpandidaComponent);
    f.componentRef.setInput('agora', AGORA);
    f.componentRef.setInput('modo', 'baixa');
    if (opts.buscaInicial) f.componentRef.setInput('buscaInicial', opts.buscaInicial);
    f.detectChanges();
    return f;
  }

  const busca = (f: any): HTMLInputElement => f.nativeElement.querySelector('input[type="search"]');
  const texto = (f: any): string => f.nativeElement.textContent.replace(/\s+/g, ' ');

  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  it('é um diálogo "Registrar saída" com quantos estão no local e quantos passaram do horário', () => {
    const f = build([pessoa(1), pessoa(2, { data_hora_termino: h(-1) })]);
    const dialogo: HTMLElement = f.nativeElement.querySelector('[role="dialog"]');
    expect(dialogo.getAttribute('aria-modal')).toBe('true');
    expect(texto(f)).toContain('Registrar saída');
    expect(texto(f)).toContain('Selecione quem está saindo');
    expect(texto(f)).toContain('2 no local');
    expect(texto(f)).toContain('1 passou do horário');
  });

  it('linhas ricas: tipo, unidade, entrada, tempo dentro, validade e documento mascarado', () => {
    const f = build([pessoa(1, { nome: 'Bia', doc_identificacao: '45346648852', apartamentoAtual: 'Bloco A · Apto 106' })]);
    const t = texto(f);
    expect(t).toContain('Bia');
    expect(t).toContain('Visitante');
    expect(t).toContain('Bloco A · Apto 106');
    expect(t).toContain('há 1 h');
    expect(t).toContain('liberado até');
    expect(t).toContain('***.***.*88-52');
    expect(t).not.toContain('45346648852');
  });

  it('ordem: atrasados primeiro, depois quem entrou por último', () => {
    const f = build([
      pessoa(1, { data_entrada: h(-3) }),
      pessoa(2, { data_entrada: h(-0.5) }),
      pessoa(3, { data_entrada: h(-4), data_hora_termino: h(-1) }),
    ]);
    expect(f.componentInstance.filtradas().map((l) => l.pessoa.id)).toEqual([3, 2, 1]);
  });

  it('foca a busca ao abrir e aplica a busca inicial (botão "Baixa" do cartão)', async () => {
    const f = build([pessoa(1, { nome: 'Ana' }), pessoa(2, { nome: 'Bruno' })], { buscaInicial: 'Bruno' });
    await f.whenStable();
    expect(document.activeElement).toBe(busca(f));
    expect(busca(f).value).toBe('Bruno');
    expect(f.componentInstance.filtradas().map((l) => l.pessoa.nome)).toEqual(['Bruno']);
  });

  it('Enter com exatamente um resultado pede a confirmação (não dá baixa direto) e foca o Confirmar', async () => {
    const f = build([pessoa(1, { nome: 'Ana' }), pessoa(2, { nome: 'Bruno' })]);
    const c = f.componentInstance;
    busca(f).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(c.confirmandoBaixa()).toBeNull(); // dois resultados: nada

    c.busca.set('bru');
    busca(f).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(c.confirmandoBaixa()).toBe(2);
    expect(service.checkOut).not.toHaveBeenCalled();
    await f.whenStable();
    expect((document.activeElement as HTMLElement)?.textContent?.trim()).toBe('Confirmar');
  });

  it('o foco não se perde: "Dar baixa" leva ao Confirmar; "Cancelar" volta para a busca; o lote leva ao Confirmar do lote', async () => {
    const f = build([pessoa(1, { data_hora_termino: h(-1) }), pessoa(2)]);
    await f.whenStable();
    const botao = (rotulo: string) =>
      [...f.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent.trim().startsWith(rotulo)) as HTMLButtonElement;
    (f.nativeElement.querySelector('button[aria-label="Dar baixa de P1"]') as HTMLButtonElement).click();
    await f.whenStable();
    expect((document.activeElement as HTMLElement).textContent?.trim()).toBe('Confirmar');
    botao('Cancelar').click();
    await f.whenStable();
    expect(document.activeElement).toBe(busca(f));
    botao('Dar baixa nos atrasados').click();
    await f.whenStable();
    expect((document.activeElement as HTMLElement).textContent?.trim()).toBe('Confirmar baixa (1)');
  });

  it('Esc com a confirmação aberta cancela só a confirmação (o dashboard não fecha a gaveta)', () => {
    const f = build([pessoa(1)]);
    const c = f.componentInstance;
    c.pedirBaixa(c.linhas()[0]);
    f.detectChanges();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    busca(f).dispatchEvent(esc);
    expect(c.confirmandoBaixa()).toBeNull();
    expect(esc.defaultPrevented).toBe(true);

    const esc2 = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    busca(f).dispatchEvent(esc2);
    expect(esc2.defaultPrevented).toBe(false);
  });

  it('a baixa registra a saída, avisa o dashboard, limpa a busca e volta o foco para ela', async () => {
    const f = build([pessoa(1, { nome: 'Ana' }), pessoa(2, { nome: 'Bruno' })], { buscaInicial: 'Ana' });
    const c = f.componentInstance;
    const alterou = jest.fn();
    c.alterou.subscribe(alterou);
    const [l] = c.filtradas();
    c.pedirBaixa(l);
    c.confirmarBaixa(l);
    expect(service.checkOut).toHaveBeenCalledWith(1);
    expect(alterou).toHaveBeenCalled();
    expect(c.mensagem()).toEqual({ tipo: 'ok', texto: 'Saída de Ana registrada.' });
    expect(c.busca()).toBe('');
    expect(c.linhas().map((x) => x.pessoa.id)).toEqual([2]);
    await f.whenStable();
    expect(document.activeElement).toBe(busca(f));
  });

  it('clique duplo no Confirmar não registra duas saídas', () => {
    const f = build([pessoa(1)]);
    const c = f.componentInstance;
    const resposta = new Subject<any>();
    service.checkOut.mockReturnValue(resposta);
    const [l] = c.linhas();
    c.pedirBaixa(l);
    c.confirmarBaixa(l);
    c.confirmarBaixa(l);
    expect(service.checkOut).toHaveBeenCalledTimes(1);
    resposta.next({ ok: true });
    resposta.complete();
    expect(c.processando()).toBeNull();
  });

  it('erro na baixa aparece e a pessoa continua na lista', () => {
    const f = build([pessoa(1)]);
    const c = f.componentInstance;
    service.checkOut.mockReturnValue(throwError(() => ({ status: 500 })));
    const [l] = c.linhas();
    c.pedirBaixa(l);
    c.confirmarBaixa(l);
    expect(c.mensagem()?.tipo).toBe('erro');
    expect(c.linhas().map((x) => x.pessoa.id)).toEqual([1]);
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="status"]')?.textContent).toContain('saída');
  });

  it('estados vazios: ninguém dentro / a busca não achou', () => {
    const vazio = build([]);
    expect(texto(vazio)).toContain('Ninguém está no condomínio agora.');
    TestBed.resetTestingModule();

    const f = build([pessoa(1)]);
    f.componentInstance.busca.set('fulano');
    f.detectChanges();
    expect(texto(f)).toContain('Nenhum resultado para "fulano".');
  });

  it("'453' (dígitos do CPF, que vem mascarado) é procurado no servidor e quem está dentro aparece", () => {
    jest.useFakeTimers();
    const bia = pessoa(1, { nome: 'Bia', doc_identificacao: '***.***.*88-52' });
    const ze = pessoa(2, { nome: 'Zé', doc_identificacao: '***.***.*11-22' });
    const f = build([], { listarPessoas: (t?: string) => of(t === '453' ? [bia] : [bia, ze]) });
    const c = f.componentInstance;
    const input = busca(f);
    input.value = '453';
    input.dispatchEvent(new Event('input'));
    expect(c.filtradas()).toEqual([]);
    jest.advanceTimersByTime(300);
    expect(service.listarPessoas).toHaveBeenCalledWith('453');
    expect(c.filtradas().map((l) => l.pessoa.nome)).toEqual(['Bia']);
  });

  it('lote dos atrasados continua com confirmação e falha parcial', async () => {
    const f = build([pessoa(1, { data_hora_termino: h(-1) }), pessoa(2, { data_hora_termino: h(-3) }), pessoa(3)]);
    const c = f.componentInstance;
    service.checkOut.mockImplementation((id: number) => (id === 2 ? throwError(() => ({ status: 500 })) : of({ ok: true })));
    f.detectChanges();
    expect(texto(f)).toContain('Dar baixa nos atrasados (2)');
    c.pedirBaixaLote();
    await c.confirmarBaixaLote();
    expect(c.linhas().map((l) => l.pessoa.id).sort()).toEqual([2, 3]);
    expect(c.mensagem()?.texto).toBe('1 saída registrada; 1 falhou. Tente de novo.');
  });
  describe('a confirmação não é pulada (revisão 15/12)', () => {
    const botao = (f: any, rotulo: string) =>
      [...f.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent.trim().startsWith(rotulo)) as HTMLButtonElement;

    it('clique duplo em "Dar baixa": o segundo clique (no Confirmar) não registra; depois de 400 ms, registra', () => {
      jest.useFakeTimers();
      const f = build([pessoa(1)]);
      (f.nativeElement.querySelector('button[aria-label="Dar baixa de P1"]') as HTMLButtonElement).click();
      f.detectChanges();
      botao(f, 'Confirmar').click();
      expect(service.checkOut).not.toHaveBeenCalled();
      jest.advanceTimersByTime(400);
      botao(f, 'Confirmar').click();
      expect(service.checkOut).toHaveBeenCalledTimes(1);
    });

    it('clique duplo em "Dar baixa nos atrasados" não registra o lote', () => {
      jest.useFakeTimers();
      const f = build([pessoa(1, { data_hora_termino: h(-1) })]);
      botao(f, 'Dar baixa nos atrasados').click();
      f.detectChanges();
      botao(f, 'Confirmar baixa').click();
      expect(service.checkOut).not.toHaveBeenCalled();
      expect(f.componentInstance.confirmandoLote()).toBe(true);
      jest.advanceTimersByTime(400);
      botao(f, 'Confirmar baixa').click();
      expect(service.checkOut).toHaveBeenCalledTimes(1);
    });

    it('Enter segurado: a repetição não abre nem confirma; um Enter novo depois de 400 ms confirma', () => {
      jest.useFakeTimers();
      const f = build([pessoa(1)]);
      const c = f.componentInstance;
      busca(f).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true }));
      expect(c.confirmandoBaixa()).toBeNull();
      busca(f).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(c.confirmandoBaixa()).toBe(1);
      f.detectChanges();
      jest.advanceTimersByTime(1_000);
      const repeticao = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
      botao(f, 'Confirmar').dispatchEvent(repeticao);
      expect(repeticao.defaultPrevented).toBe(true); // o navegador não gera o clique
      expect(service.checkOut).not.toHaveBeenCalled();
      botao(f, 'Confirmar').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(service.checkOut).toHaveBeenCalledTimes(1);
    });

    it('o Confirmar não fica onde estava o "Dar baixa" (o último botão da linha é o Cancelar)', () => {
      const f = build([pessoa(1)]);
      (f.nativeElement.querySelector('button[aria-label="Dar baixa de P1"]') as HTMLButtonElement).click();
      f.detectChanges();
      const botoes = [...f.nativeElement.querySelectorAll('li button')] as HTMLButtonElement[];
      expect(botoes[botoes.length - 1].textContent?.trim()).toBe('Cancelar');
    });
  });
  describe('lote no modo baixa: só os atrasados mostrados (revisão 15/12)', () => {
    it('com a busca, o lote age só nos atrasados da lista e o N acompanha; a confirmação lista os nomes', async () => {
      const f = build([
        pessoa(1, { nome: 'Ana Souza', data_hora_termino: h(-1) }),
        pessoa(2, { nome: 'Bruno Lima', data_hora_termino: h(-3) }),
        pessoa(3, { nome: 'Ana Prado' }),
      ]);
      const c = f.componentInstance;
      c.aoDigitar('ana');
      f.detectChanges();
      expect(texto(f)).toContain('Dar baixa nos atrasados (1)');
      c.pedirBaixaLote();
      f.detectChanges();
      expect(texto(f)).toContain('Confirmar baixa (1)');
      expect(texto(f)).toContain('Ana Souza');
      await c.confirmarBaixaLote();
      expect(service.checkOut.mock.calls.map((x: any[]) => x[0])).toEqual([1]);
      expect(c.linhas().map((l) => l.pessoa.id).sort()).toEqual([2, 3]);
    });

    it('mais de 5 atrasados: a confirmação não lista os nomes', () => {
      const f = build([1, 2, 3, 4, 5, 6].map((i) => pessoa(i, { nome: `Nome${i}`, data_hora_termino: h(-1) })));
      f.componentInstance.pedirBaixaLote();
      f.detectChanges();
      expect(texto(f)).toContain('Confirmar baixa (6)');
      expect(f.nativeElement.querySelector('[data-nomes-lote]')).toBeNull();
    });
  });
  describe('foco, fechar e confirmação pendente (revisão 15/12)', () => {
    it('erro na baixa devolve o foco ao Confirmar', async () => {
      const f = build([pessoa(1)]);
      const c = f.componentInstance;
      service.checkOut.mockReturnValue(throwError(() => ({ status: 500 })));
      const [l] = c.linhas();
      c.pedirBaixa(l);
      await f.whenStable();
      c.confirmarBaixa(l);
      await f.whenStable();
      expect((document.activeElement as HTMLElement).textContent?.trim()).toBe('Confirmar');
    });

    it('com uma baixa em curso a gaveta não fecha (X, clique fora e Esc)', () => {
      const f = build([pessoa(1)]);
      const c = f.componentInstance;
      const fechou = jest.fn();
      c.fechar.subscribe(fechou);
      service.checkOut.mockReturnValue(new Subject());
      c.confirmarBaixa(c.linhas()[0]);
      f.detectChanges();
      (f.nativeElement.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click();
      (f.nativeElement.querySelector('.ps-scrim') as HTMLElement).click();
      expect(fechou).not.toHaveBeenCalled();
      const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.dispatchEvent(esc);
      expect(esc.defaultPrevented).toBe(true); // o dashboard ignora o Esc já tratado
    });

    it('sem baixa em curso, X e clique fora fecham e o Esc segue para o dashboard', () => {
      const f = build([pessoa(1)]);
      const fechou = jest.fn();
      f.componentInstance.fechar.subscribe(fechou);
      (f.nativeElement.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click();
      expect(fechou).toHaveBeenCalledTimes(1);
      const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.dispatchEvent(esc);
      expect(esc.defaultPrevented).toBe(false);
    });

    it('Ficha e Ligar cancelam a confirmação aberta sem levar o foco para a busca', async () => {
      const f = build([pessoa(1), pessoa(2)]);
      const c = f.componentInstance;
      await f.whenStable();
      const [l1, l2] = c.linhas();
      c.pedirBaixa(l1);
      await f.whenStable();
      const fichaBtn = f.nativeElement.querySelector(`button[aria-label="Ver ficha de ${l2.pessoa.nome}"]`) as HTMLButtonElement;
      fichaBtn.focus();
      fichaBtn.click();
      await f.whenStable();
      expect(c.confirmandoBaixa()).toBeNull();
      expect(document.activeElement).not.toBe(busca(f));
      (TestBed.inject(InterfoneStore) as any).ativo.set(true);
      c.pedirBaixa(l1);
      c.ligar(l2);
      expect((TestBed.inject(InterfoneStore) as any).ligar).toHaveBeenCalled();
      expect(c.confirmandoBaixa()).toBeNull();
    });

    it('digitar na busca ou mudar um filtro cancela a confirmação aberta', () => {
      const f = build([pessoa(1), pessoa(2, { data_hora_termino: h(-1) })]);
      const c = f.componentInstance;
      const [l] = c.linhas();
      c.pedirBaixa(l);
      c.aoDigitar('p');
      expect(c.confirmandoBaixa()).toBeNull();
      c.pedirBaixa(l);
      c.definirTipo('prestador');
      expect(c.confirmandoBaixa()).toBeNull();
      c.pedirBaixa(l);
      c.alternarSoAtrasados();
      expect(c.confirmandoBaixa()).toBeNull();
      c.pedirBaixaLote();
      c.definirUnidade('Apto 2');
      expect(c.confirmandoLote()).toBe(false);
    });
  });
});
