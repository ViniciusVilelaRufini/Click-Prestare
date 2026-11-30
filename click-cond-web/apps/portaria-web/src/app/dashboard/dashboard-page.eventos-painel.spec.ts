import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';

/**
 * Varredura do console 30/11: o painel de eventos não tinha filtro de Dispositivos, a busca
 * diferenciava acento, "Todos" e "Visitantes" mostravam quantidades diferentes e o rodapé
 * "Exibindo 15 de 62" não dava como ver o resto.
 */
describe('DashboardPageComponent — painel de eventos', () => {
  function build(): any {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    return TestBed.createComponent(DashboardPageComponent).componentInstance;
  }
  const ev = (tipo: string, n: number, extra: any = {}) => ({
    tipo, descricao: `${tipo} ${n}`, quando: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), detalhes: {}, ...extra,
  });
  const poe = (tela: any, ultimosEventos: any[]) => {
    ultimosEventos.sort((a, b) => b.quando.localeCompare(a.quando));
    tela.data.set({ ...(tela.data() ?? {}), ultimosEventos });
  };

  it('filtro "Dispositivo" mostra só eventos de dispositivo', () => {
    const tela = build();
    poe(tela, [ev('Visitante', 1), ev('Dispositivo', 2), ev('Dispositivo', 3)]);
    tela.filtroEvento.set('Dispositivo');
    expect(tela.eventosFiltrados().map((e: any) => e.tipo)).toEqual(['Dispositivo', 'Dispositivo']);
  });

  it('a busca ignora acento e maiúsculas nos dois sentidos', () => {
    const tela = build();
    poe(tela, [ev('Visitante', 1, { descricao: 'Lézbo Silva entrou' }), ev('Visitante', 2, { descricao: 'Outro' })]);
    tela.buscaTexto.set('lezbo');
    expect(tela.eventosFiltrados().length).toBe(1);
    tela.buscaTexto.set('LÉZBO');
    expect(tela.eventosFiltrados().length).toBe(1);
  });

  it('"Todos" e "Visitantes" respeitam o mesmo limite de 15', () => {
    const tela = build();
    poe(tela, Array.from({ length: 20 }, (_, i) => ev('Visitante', i)));
    tela.filtroEvento.set('Todos');
    expect(tela.eventosFiltrados().length).toBe(15);
    tela.filtroEvento.set('Visitante');
    expect(tela.eventosFiltrados().length).toBe(15);
  });

  it('"Carregar mais" revela o resto já carregado, de 15 em 15, e o total reflete o filtro', () => {
    const tela = build();
    poe(tela, Array.from({ length: 20 }, (_, i) => ev('Visitante', i)));
    expect(tela.totalEventosFiltro()).toBe(20);
    expect(tela.temMaisEventos()).toBe(true);
    tela.carregarMaisEventos();
    expect(tela.eventosFiltrados().length).toBe(20);
    expect(tela.temMaisEventos()).toBe(false);
  });

  it('trocar o filtro volta o limite para 15', () => {
    const tela = build();
    poe(tela, Array.from({ length: 20 }, (_, i) => ev('Visitante', i)));
    tela.carregarMaisEventos();
    tela.escolherFiltroEvento('Visitante');
    expect(tela.eventosFiltrados().length).toBe(15);
  });
});
