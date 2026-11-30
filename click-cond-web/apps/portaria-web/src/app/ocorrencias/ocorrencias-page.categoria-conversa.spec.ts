import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { OcorrenciasPageComponent } from './ocorrencias-page.component';
import { Ocorrencia, OcorrenciasApi } from './ocorrencias.service';
import { ConfirmService } from '../shared/confirm.service';

registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Categoria obrigatória no formulário, conversa só com morador, cartões que
 * filtram, rótulo único de status e autor da resposta.
 */
describe('OcorrenciasPageComponent — categoria, conversa, filtros e autor da resposta', () => {
  const base: Ocorrencia = {
    id: 5, descricao: 'Vazamento', status: 'Pendente', resposta: null, resposta_at: null,
    tipo: 2, tipoNome: 'Manutenção', created_at: '2026-11-10T10:00:00Z', publica: true,
    criadoPorNome: 'Maria', prazo: null, id_responsavel: null, responsavelNome: null,
  };

  function render(ocorrencias: Ocorrencia[] = [base]) {
    const api: any = {
      acesso: jest.fn(() => of({ operar: true, administrar: false, conversar: true })),
      list: jest.fn(() => of(ocorrencias)),
      categorias: jest.fn(() => of([
        { id: 9, nome: 'Dispositivos', prioridade: 1, sla_horas: 4 },
        { id: 2, nome: 'Manutenção', prioridade: 2, sla_horas: 48 },
      ])),
      funcionarios: jest.fn(() => of([])),
      listMessages: jest.fn(() => of([])),
      create: jest.fn(() => of({})),
    };
    TestBed.configureTestingModule({
      imports: [OcorrenciasPageComponent],
      providers: [
        provideRouter([]),
        { provide: OcorrenciasApi, useValue: api },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
      ],
    });
    const fixture = TestBed.createComponent(OcorrenciasPageComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, api, comp: fixture.componentInstance };
  }
  const botao = (el: HTMLElement, texto: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().includes(texto));

  afterEach(() => TestBed.resetTestingModule());

  it('formulário novo abre sem categoria e não registra só com a descrição', () => {
    const { fixture, el, api, comp } = render();
    expect(comp.novo.tipo).toBe(0);
    comp.alternarForm(true);
    // showForm é campo comum (na tela quem marca a view é o clique): o teste marca à mão.
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(el.querySelector('select[aria-label="Categoria da ocorrência"]')!.textContent).toContain('Selecione a categoria');
    comp.novo.descricao = 'Só a descrição';
    comp.registrar();
    expect(api.create).not.toHaveBeenCalled();
    comp.ngOnDestroy();
  });

  it('"Conversar" some em ocorrência do sistema e na concluída; fica na do morador', () => {
    const { el, comp } = render([
      { ...base, id: 1 },
      { ...base, id: 2, criadoPorNome: 'Sistema', tipoNome: 'Dispositivos' },
      { ...base, id: 3, status: 'Solucionado' },
    ]);
    expect(Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.includes('Conversar')).length).toBe(1);
    comp.ngOnDestroy();
  });

  it('o botão Categorias / SLA tem ícone de informação, não de lápis', () => {
    const { el, comp } = render();
    const d = botao(el, 'Categorias / SLA')!.querySelector('path')!.getAttribute('d')!;
    expect(d).not.toContain('M11 5H6a2');
    comp.ngOnDestroy();
  });

  it('selo e aba usam o mesmo rótulo "Em andamento"', () => {
    const { el, comp } = render([{ ...base, status: 'Ciente' }]);
    const selo = el.querySelector('.ps-panel .ps-tag')!.textContent!;
    expect(selo).toContain('Em andamento');
    expect(selo).not.toContain('Ciente');
    comp.ngOnDestroy();
  });

  it('cartão de contador filtra a lista como as abas', () => {
    const { fixture, el, comp } = render([
      { ...base, id: 1 }, { ...base, id: 2, status: 'Solucionado' },
    ]);
    (botao(el, 'Solucionadas') as HTMLElement).click();
    fixture.detectChanges();
    expect(comp.filtroStatus()).toBe('Solucionado');
    expect(comp.ocorrenciasFiltradas().map((o) => o.id)).toEqual([2]);
    comp.ngOnDestroy();
  });

  it('mostra o autor da resposta; ocorrência privada diz "Editar resposta"', () => {
    const { el, comp } = render([
      { ...base, id: 1, publica: true, resposta: 'Chamado o encanador', resposta_at: '2026-11-30T12:28:00Z',
        resposta_autor_nome: 'João Junior', resposta_autor_papel: 'porteiro' },
      { ...base, id: 2, publica: false, resposta: 'Ok' },
    ]);
    expect(el.textContent).toContain('por João Junior porteiro');
    expect(botao(el, 'Editar resposta pública')).toBeTruthy();
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Editar resposta')).toBe(true);
    comp.ngOnDestroy();
  });
});
