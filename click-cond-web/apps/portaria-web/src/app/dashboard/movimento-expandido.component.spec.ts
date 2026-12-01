import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { MovimentoExpandidoComponent } from './movimento-expandido.component';
import { DashboardApi, EventoMovimento, MovimentoHoje } from './dashboard.service';
import { InterfoneStore } from '../interfone/interfone.store';

/** Painel expandido "Movimento de hoje" (01/12). */
describe('MovimentoExpandidoComponent', () => {
  const zeros = () => new Array<number>(24).fill(0);
  const comHora = (h: number, v: number) => { const a = zeros(); a[h] = v; return a; };
  const ev = (extra: Partial<EventoMovimento>): EventoMovimento => ({
    chave: 'f:1', quando: '2026-12-01T13:00:00.000Z', direcao: 'entrada', categoria: 'visitante', metodo: 'facial',
    metodoLabel: 'Reconhecimento facial', nome: 'Fulano', ...extra,
  });
  const DADOS: MovimentoHoje = {
    dia: '2026-12-01',
    horaAtual: 15,
    entradas: { visitante: comHora(10, 2), prestador: comHora(9, 1), entregador: comHora(11, 1), morador: comHora(8, 5) },
    saidas: { visitante: comHora(12, 1), prestador: zeros(), entregador: zeros(), morador: zeros() },
    ontem: { visitante: comHora(10, 1), prestador: zeros(), entregador: zeros(), morador: zeros() },
    media7d: { visitante: comHora(10, 2), prestador: zeros(), entregador: zeros(), morador: zeros() },
    eventos: [
      ev({ chave: 'f:5', nome: 'Ana', categoria: 'visitante', metodo: 'facial', foto: 'f1', unidade: 'Apto 101' }),
      ev({ chave: 've:7', nome: 'Bruno Prestador', categoria: 'prestador', metodo: 'manual', idVisita: 7 }),
      ev({ chave: 'f:6', nome: 'Entregador', categoria: 'entregador', metodo: 'interfone' }),
      ev({ chave: 'f:8', nome: 'Carla Moradora', categoria: 'morador', metodo: 'facial' }),
      ev({ chave: 'vs:9', nome: 'Ana', categoria: 'visitante', direcao: 'saida', metodo: 'manual' }),
    ],
    truncado: false,
    fotos: { f1: 'https://s3/ana.jpg' },
    topUnidades: [{ idApartamento: 3, unidade: 'Apto 101', total: 2 }],
  };

  let api: any;
  let interfone: any;

  function build(resposta: any = of(DADOS), opts: { interfoneAtivo?: boolean } = {}) {
    api = { movimentoHoje: jest.fn(() => resposta) };
    interfone = { ativo: signal(opts.interfoneAtivo ?? false), ligar: jest.fn(async () => undefined) };
    TestBed.configureTestingModule({
      imports: [MovimentoExpandidoComponent],
      providers: [provideRouter([]), { provide: DashboardApi, useValue: api }, { provide: InterfoneStore, useValue: interfone }],
    });
    const f = TestBed.createComponent(MovimentoExpandidoComponent);
    f.detectChanges();
    return f;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('carrega ao abrir só com visitantes (o número do topo é o do cartão); o chip de moradores aparece porque há dado', () => {
    const f = build();
    const c = f.componentInstance;
    expect(api.movimentoHoje).toHaveBeenCalledTimes(1);
    expect(c.temMoradores()).toBe(true);
    expect(c.categorias()).toEqual(['visitante']);
    expect(c.comparacao()?.entradas).toBe(2);
    expect(c.eventosFiltrados().map((e) => e.chave)).toEqual(['f:5', 'vs:9']);
    expect(f.nativeElement.textContent).toContain('Ana');
    expect(f.nativeElement.textContent).toContain('entradas de visitantes');
  });

  it('o porteiro amplia os tipos pelos chips e o rótulo diz quais estão somados', () => {
    const f = build();
    const c = f.componentInstance;
    c.alternarCategoria('prestador');
    c.alternarCategoria('entregador');
    f.detectChanges();
    expect(c.comparacao()?.entradas).toBe(4);
    expect(c.eventosFiltrados().map((e) => e.chave)).toEqual(['f:5', 've:7', 'f:6', 'vs:9']);
    expect(f.nativeElement.textContent).toContain('entradas de visitantes, prestadores e entregadores');
  });

  it('ligar o tipo morador soma no gráfico, na comparação e na linha do tempo', () => {
    const c = build().componentInstance;
    c.alternarCategoria('morador');
    expect(c.comparacao()?.entradas).toBe(7);
    expect(c.eventosFiltrados().map((e) => e.chave)).toContain('f:8');
    // Não deixa ficar sem nenhum tipo.
    for (const t of ['visitante', 'prestador', 'entregador', 'morador'] as const) c.alternarCategoria(t);
    expect(c.categorias().length).toBeGreaterThan(0);
  });

  it('filtros de direção, método e busca', () => {
    const c = build().componentInstance;
    c.categorias.set(['visitante', 'prestador', 'entregador']);
    c.direcao.set('saida');
    expect(c.eventosFiltrados().map((e) => e.chave)).toEqual(['vs:9']);
    c.direcao.set('todas');
    c.metodo.set('interfone');
    expect(c.eventosFiltrados().map((e) => e.chave)).toEqual(['f:6']);
    c.metodo.set('todos');
    c.busca.set('bruno');
    expect(c.eventosFiltrados().map((e) => e.chave)).toEqual(['ve:7']);
    expect(c.metodosDisponiveis().map((m) => m.valor)).toEqual(['facial', 'manual', 'interfone']);
  });

  it('clicar numa passagem abre a ficha (o mesmo formato da gaveta de "Últimos eventos")', () => {
    const c = build().componentInstance;
    const ficha = jest.fn();
    c.abrirFicha.subscribe(ficha);
    c.abrir(c.eventosFiltrados()[0]);
    expect(ficha).toHaveBeenCalledWith(expect.objectContaining({
      tipo: 'Acesso Facial',
      detalhes: expect.objectContaining({ nome: 'Ana', fotoPessoa: 'https://s3/ana.jpg' }),
    }));
  });

  it('foto da passagem vem do mapa de fotos', () => {
    const c = build().componentInstance;
    expect(c.fotoDe(c.eventosFiltrados()[0])).toBe('https://s3/ana.jpg');
    expect(c.fotoDe(c.eventosFiltrados()[1])).toBeNull();
  });

  it('carregando e erro tratados', () => {
    const pendente = new Subject<MovimentoHoje>();
    const f = build(pendente);
    expect(f.nativeElement.textContent).toContain('Carregando');
    pendente.error({ status: 500 });
    f.detectChanges();
    expect(f.componentInstance.erro()).toBeTruthy();
    expect(f.nativeElement.textContent).toContain('Tentar de novo');
  });

  it('dia sem passagens mostra o vazio', () => {
    const f = build(of({ ...DADOS, eventos: [], topUnidades: [] }));
    expect(f.nativeElement.textContent).toContain('Nenhuma entrada ou saída');
  });

  it('ligar para uma das unidades do top, com o interfone ligado', () => {
    const c = build(of(DADOS), { interfoneAtivo: true }).componentInstance;
    c.ligar(DADOS.topUnidades[0]);
    expect(interfone.ligar).toHaveBeenCalledWith(3, 'Apto 101');
  });

  it('erro numa recarga não apaga os dados que já estão na tela', () => {
    const f = build();
    const c = f.componentInstance;
    api.movimentoHoje.mockReturnValue(throwError(() => ({ status: 502 })));
    c.carregar();
    expect(c.dados()).not.toBeNull();
  });
});
