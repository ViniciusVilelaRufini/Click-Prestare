import { TestBed } from '@angular/core/testing';
import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';
import { VisitantesService } from '../visitantes/visitantes.service';

// O jest não carrega os locales ESM do Angular; basta um locale 'pt' para o date pipe do cabeçalho.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Atalho "Dar baixa" (15/12): abre o painel "Na portaria agora" em modo baixa ("Registrar saída") em vez
 * da lista simples. Os estados vazios ("Ninguém está no condomínio agora." / "Nenhum resultado para…"),
 * a baixa e os erros são testados no componente (na-portaria-expandida.baixa.spec.ts); aqui, a ligação
 * com o dashboard.
 */
describe('DashboardPageComponent — Dar baixa', () => {
  const zeros = () => new Array<number>(24).fill(0);
  const ana = { id: 1, nome: 'Ana', noLocal: true, is_prestador: 0, apartamentosVisitados: [], data_entrada: '2026-12-15T12:00:00Z' };
  const bruno = { id: 2, nome: 'Bruno', noLocal: true, is_prestador: 0, apartamentosVisitados: [], data_entrada: '2026-12-15T12:00:00Z' };

  let visitantes: any;

  function build() {
    visitantes = { listarPessoas: jest.fn(() => of([ana, bruno])), checkOut: jest.fn(() => of({ ok: true })) };
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: VisitantesService, useValue: visitantes },
      ],
    });
    const f = TestBed.createComponent(DashboardPageComponent);
    const tela = f.componentInstance as any;
    tela.data.set({
      visitantesAtivos: 2, prestadoresAtivos: 0, ocorrenciasPendentes: 0, encomendasAguardando: 0, comunicadosRecentes: 0,
      totalApartamentos: 1, totalMoradores: 1, movimentoHoje: zeros(), ultimosEventos: [],
    });
    tela.loading.set(false);
    return { f, tela };
  }

  const gaveta = (f: any): HTMLElement | null => f.nativeElement.querySelector('app-na-portaria-expandida [role="dialog"]');

  afterEach(() => TestBed.resetTestingModule());

  it('o atalho abre a gaveta "Registrar saída" com as linhas do painel Na portaria agora', () => {
    const { f, tela } = build();
    tela.abrirModalBaixa();
    f.detectChanges();
    const g = gaveta(f);
    expect(g).not.toBeNull();
    expect(g!.textContent).toContain('Registrar saída');
    expect(g!.textContent).toContain('Ana');
    expect(g!.textContent).toContain('Bruno');
    expect(g!.querySelector('input[type="search"]')?.getAttribute('placeholder')).toBe('Nome, documento ou unidade');
  });

  it('o "Baixa" do cartão abre já buscando a pessoa', () => {
    const { f, tela } = build();
    tela.abrirBaixaDe(bruno);
    f.detectChanges();
    const input = gaveta(f)!.querySelector('input[type="search"]') as HTMLInputElement;
    expect(input.value).toBe('Bruno');
    expect(gaveta(f)!.textContent).not.toContain('Ana');
  });

  it('fechar (X) tira a gaveta da tela', () => {
    const { f, tela } = build();
    tela.abrirModalBaixa();
    f.detectChanges();
    (gaveta(f)!.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(tela.showBaixaModal()).toBe(false);
    expect(gaveta(f)).toBeNull();
  });

  it('Esc: a ficha aberta de dentro da gaveta fecha primeiro; a gaveta, no próximo Esc', () => {
    const { tela } = build();
    tela.abrirModalBaixa();
    tela.abrirFichaDoExpandido({ tipo: 'Visitante', detalhes: { id: 1 } });
    tela.onEscapePressed();
    expect(tela.eventoSelecionado()).toBeNull();
    expect(tela.showBaixaModal()).toBe(true);
    tela.onEscapePressed();
    expect(tela.showBaixaModal()).toBe(false);
  });

  it('saída registrada na gaveta recarrega o cartão Na portaria agora', () => {
    const { f, tela } = build();
    tela.abrirModalBaixa();
    f.detectChanges();
    visitantes.listarPessoas.mockClear();
    const painel = f.debugElement.query((d) => d.name === 'app-na-portaria-expandida').componentInstance;
    const [linha] = painel.linhas();
    painel.pedirBaixa(linha);
    painel.confirmarBaixa(linha);
    expect(visitantes.checkOut).toHaveBeenCalledWith(linha.pessoa.id);
    expect(visitantes.listarPessoas).toHaveBeenCalled();
  });
  it('fechar a gaveta recarrega os números e o cartão', () => {
    const { tela } = build();
    tela.abrirModalBaixa();
    const recarga = jest.spyOn(tela, 'aoAlterarPortaria');
    tela.fecharModalBaixa();
    expect(recarga).toHaveBeenCalled();
  });
});
