import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { NaPortariaExpandidaComponent } from './na-portaria-expandida.component';
import { VisitantesService } from '../visitantes/visitantes.service';
import { InterfoneStore } from '../interfone/interfone.store';

/** Painel expandido "Na portaria agora" (01/12): lista completa, baixa (uma e em lote), ficha e ligar. */
describe('NaPortariaExpandidaComponent', () => {
  const AGORA = new Date('2026-12-01T18:00:00.000Z');
  const h = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000).toISOString();
  const pessoa = (id: number, extra: Record<string, unknown> = {}) =>
    ({
      id, nome: `P${id}`, noLocal: true, is_prestador: 0, apartamentosVisitados: [], id_apartamento: 10 + id,
      apartamentoAtual: `Apto ${id}`, data_entrada: h(-1), data_hora_termino: h(2), doc_identificacao: null, foto_pessoa: null,
      ...extra,
    }) as any;

  let service: any;
  let interfone: any;

  function build(lista: any[], opts: { interfoneAtivo?: boolean } = {}) {
    service = {
      listarPessoas: jest.fn(() => of(lista)),
      checkOut: jest.fn(() => of({ ok: true })),
    };
    interfone = { ativo: signal(opts.interfoneAtivo ?? false), ligar: jest.fn(async () => undefined), emChamada: signal(null), discando: signal(false), atendendo: signal(null) };
    TestBed.configureTestingModule({
      imports: [NaPortariaExpandidaComponent],
      providers: [
        provideRouter([]),
        { provide: VisitantesService, useValue: service },
        { provide: InterfoneStore, useValue: interfone },
      ],
    });
    const f = TestBed.createComponent(NaPortariaExpandidaComponent);
    f.componentRef.setInput('agora', AGORA);
    f.detectChanges();
    return f;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('carrega ao abrir e lista só quem está dentro', () => {
    const f = build([pessoa(1), pessoa(2, { noLocal: false })]);
    const c = f.componentInstance;
    expect(service.listarPessoas).toHaveBeenCalled();
    expect(c.carregando()).toBe(false);
    expect(c.linhas().map((l) => l.pessoa.id)).toEqual([1]);
    expect(f.nativeElement.textContent).toContain('P1');
  });

  it('erro ao carregar aparece (não fica em branco)', () => {
    service = null;
    TestBed.configureTestingModule({
      imports: [NaPortariaExpandidaComponent],
      providers: [
        provideRouter([]),
        { provide: VisitantesService, useValue: { listarPessoas: () => throwError(() => ({ status: 500 })), checkOut: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: signal(false), ligar: jest.fn(), emChamada: signal(null), discando: signal(false), atendendo: signal(null) } },
      ],
    });
    const f = TestBed.createComponent(NaPortariaExpandidaComponent);
    f.componentRef.setInput('agora', AGORA);
    f.detectChanges();
    expect(f.componentInstance.erro()).toBeTruthy();
  });

  it('dar baixa pede confirmação, registra a saída (a mesma ação de hoje) e avisa o painel', () => {
    const f = build([pessoa(1), pessoa(2)]);
    const c = f.componentInstance;
    const alterou = jest.fn();
    c.alterou.subscribe(alterou);
    const [l1] = c.linhas();
    c.pedirBaixa(l1);
    expect(service.checkOut).not.toHaveBeenCalled();
    expect(c.confirmandoBaixa()).toBe(l1.pessoa.id);
    c.confirmarBaixa(l1);
    expect(service.checkOut).toHaveBeenCalledWith(l1.pessoa.id);
    expect(c.linhas().map((l) => l.pessoa.id)).not.toContain(l1.pessoa.id);
    expect(alterou).toHaveBeenCalled();
    expect(c.mensagem()?.tipo).toBe('ok');
  });

  it('baixa em lote só nos atrasados, com confirmação mostrando quantos', async () => {
    const f = build([pessoa(1, { data_hora_termino: h(-1) }), pessoa(2, { data_hora_termino: h(-3) }), pessoa(3)]);
    const c = f.componentInstance;
    expect(c.atrasados().length).toBe(2);
    c.pedirBaixaLote();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('2 pessoas');
    await c.confirmarBaixaLote();
    expect(service.checkOut).toHaveBeenCalledTimes(2);
    expect(service.checkOut.mock.calls.map((x: any[]) => x[0]).sort()).toEqual([1, 2]);
    expect(c.linhas().map((l) => l.pessoa.id)).toEqual([3]);
    expect(c.mensagem()?.texto).toContain('2');
  });

  it('lote com falha parcial diz quantas falharam e mantém quem não saiu', async () => {
    const f = build([pessoa(1, { data_hora_termino: h(-1) }), pessoa(2, { data_hora_termino: h(-3) })]);
    const c = f.componentInstance;
    service.checkOut.mockImplementation((id: number) => (id === 2 ? throwError(() => ({ status: 500 })) : of({ ok: true })));
    c.pedirBaixaLote();
    await c.confirmarBaixaLote();
    expect(c.linhas().map((l) => l.pessoa.id)).toEqual([2]);
    expect(c.mensagem()?.tipo).toBe('erro');
    expect(c.mensagem()?.texto).toContain('1');
  });

  it('ligar para a unidade só com o interfone ligado, pela store do interfone', () => {
    const f = build([pessoa(1, { apartamentosVisitados: [{ id: 77, label: 'Bloco B · Apto 202', noLocal: true }] })], { interfoneAtivo: true });
    const c = f.componentInstance;
    const [l] = c.linhas();
    expect(c.podeLigar(l)).toBe(true);
    c.ligar(l);
    expect(interfone.ligar).toHaveBeenCalledWith(77, 'Bloco B · Apto 202');
    interfone.ativo.set(false);
    expect(c.podeLigar(l)).toBe(false);
  });

  it('ver ficha emite o evento no formato da ficha do dashboard', () => {
    const f = build([pessoa(1)]);
    const c = f.componentInstance;
    const ficha = jest.fn();
    c.abrirFicha.subscribe(ficha);
    c.verFicha(c.linhas()[0]);
    expect(ficha).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'Visitante', detalhes: expect.objectContaining({ id: 1 }) }));
  });

  it('filtros: só atrasados e busca', () => {
    const f = build([pessoa(1, { nome: 'Ana', data_hora_termino: h(-1) }), pessoa(2, { nome: 'Bruno' })]);
    const c = f.componentInstance;
    c.soAtrasados.set(true);
    expect(c.filtradas().map((l) => l.pessoa.nome)).toEqual(['Ana']);
    c.soAtrasados.set(false);
    c.busca.set('bru');
    expect(c.filtradas().map((l) => l.pessoa.nome)).toEqual(['Bruno']);
  });

  it('carregamento: enquanto a lista não chega, mostra "Carregando"', () => {
    const pendente = new Subject<any[]>();
    TestBed.configureTestingModule({
      imports: [NaPortariaExpandidaComponent],
      providers: [
        provideRouter([]),
        { provide: VisitantesService, useValue: { listarPessoas: () => pendente, checkOut: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: signal(false), ligar: jest.fn(), emChamada: signal(null), discando: signal(false), atendendo: signal(null) } },
      ],
    });
    const f = TestBed.createComponent(NaPortariaExpandidaComponent);
    f.componentRef.setInput('agora', AGORA);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Carregando');
    pendente.next([]);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Ninguém está no condomínio agora');
  });
  it('modo painel: o lote segue agindo em todos os atrasados, mesmo com busca', async () => {
    const f = build([pessoa(1, { nome: 'Ana', data_hora_termino: h(-1) }), pessoa(2, { nome: 'Bruno', data_hora_termino: h(-3) })]);
    const c = f.componentInstance;
    c.busca.set('ana');
    c.pedirBaixaLote();
    await c.confirmarBaixaLote();
    expect(service.checkOut).toHaveBeenCalledTimes(2);
    expect(f.nativeElement.querySelector('[data-nomes-lote]')).toBeNull();
  });
  describe('recarga atrasada não traz de volta quem saiu (revisão 15/12)', () => {
    it('GET que saiu antes da baixa e chega depois não devolve a pessoa', () => {
      const f = build([pessoa(1), pessoa(2)]);
      const c = f.componentInstance;
      const emVoo = new Subject<any[]>();
      service.listarPessoas.mockReturnValueOnce(emVoo);
      c.carregar();
      const [l1] = c.linhas();
      c.confirmarBaixa(l1);
      emVoo.next([pessoa(1), pessoa(2)]);
      expect(c.linhas().map((l) => l.pessoa.id)).toEqual([2]);
    });

    it('só a resposta do último GET vale', () => {
      const f = build([]);
      const c = f.componentInstance;
      const primeiro = new Subject<any[]>();
      const segundo = new Subject<any[]>();
      service.listarPessoas.mockReturnValueOnce(primeiro).mockReturnValueOnce(segundo);
      c.carregar();
      c.carregar();
      segundo.next([pessoa(2)]);
      primeiro.next([pessoa(1), pessoa(2)]);
      expect(c.linhas().map((l) => l.pessoa.id)).toEqual([2]);
      expect(c.carregando()).toBe(false);
    });

    it('Atualizar fica desabilitado enquanto uma baixa está em curso', () => {
      const f = build([pessoa(1)]);
      const c = f.componentInstance;
      service.checkOut.mockReturnValue(new Subject());
      c.confirmarBaixa(c.linhas()[0]);
      f.detectChanges();
      const atualizar = [...f.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent.trim() === 'Atualizar') as HTMLButtonElement;
      expect(atualizar.disabled).toBe(true);
    });
  });
});
