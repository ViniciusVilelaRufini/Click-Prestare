import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { MoradoresApi } from '../moradores/moradores.service';
import { EncomendasPageComponent } from './encomendas-page.component';
import { Encomenda, EncomendasApi } from './encomendas.service';

/** Task 15 (varredura 30/11): "Quem está retirando" sugere os moradores da unidade; Esc fecha o modal. */
describe('EncomendasPageComponent — retirada: sugestões e Esc', () => {
  const enc = (id: number, apto: string, bloco: string | null): Encomenda => ({
    id, descricao: 'Caixa', destinatario_apto: apto, destinatario_bloco: bloco,
    recebido_de: null, recebido_em: '2026-10-05T14:30:00', retirado_em: null, retirado_por: null,
    status: 'Aguardando',
  });
  const mor = (nome: string, apartamento: string, bloco: string | null) => ({ id: Math.random(), nome, apartamento, bloco }) as any;

  afterEach(() => TestBed.resetTestingModule());

  function montar() {
    const moradores = { list: jest.fn(() => of([
      mor('Ana Souza', '101', 'Bloco B'),
      mor('Beto Souza', '101', 'B'),
      mor('Carla Lima', '101', 'Bloco C'),
      mor('Dora Reis', '102', 'Bloco B'),
    ])) };
    TestBed.configureTestingModule({
      imports: [EncomendasPageComponent],
      providers: [
        provideRouter([]),
        { provide: EncomendasApi, useValue: { list: () => of([enc(1, '101', 'Bloco B'), enc(2, '102', 'Bloco B')]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: MoradoresApi, useValue: moradores },
      ],
    });
    const f = TestBed.createComponent(EncomendasPageComponent);
    f.detectChanges();
    return { f, tela: f.componentInstance, moradores };
  }

  it('sugere só os moradores da unidade da encomenda (sem repetir o nome)', () => {
    const { tela } = montar();
    tela.abrirRetirada(tela.encomendas()[0]);
    expect(tela.sugestoesRetirante().sort()).toEqual(['Ana Souza', 'Beto Souza']);
  });

  it('retirada em lote: moradores das unidades selecionadas', () => {
    const { tela } = montar();
    tela.selecionadas.set(new Set([1, 2]));
    tela.abrirRetiradaLote();
    expect(tela.sugestoesRetirante().sort()).toEqual(['Ana Souza', 'Beto Souza', 'Dora Reis']);
  });

  it('o campo traz o datalist e continua livre', async () => {
    const { f, tela } = montar();
    tela.abrirRetirada(tela.encomendas()[0]);
    f.detectChanges();
    await f.whenStable();
    const input = f.nativeElement.querySelector('#encomendas-page-quem-esta-retirando') as HTMLInputElement;
    expect(input.getAttribute('list')).toBe('encomendas-retirantes-da-unidade');
    const opcoes = Array.from(f.nativeElement.querySelectorAll('#encomendas-retirantes-da-unidade option')).map((o) => (o as HTMLOptionElement).value);
    expect(opcoes.sort()).toEqual(['Ana Souza', 'Beto Souza']);
  });

  it('placeholder do rastreio cabe e diz que é opcional', () => {
    const { f, tela } = montar();
    tela.showForm = true;
    f.componentRef.changeDetectorRef.detectChanges();
    const html = (f.nativeElement as HTMLElement).innerHTML;
    expect(html).toContain('placeholder="Código de rastreio (opcional)"');
  });

  it('Esc fecha o modal de retirada e depois o formulário', () => {
    const { tela } = montar();
    tela.showForm = true;
    tela.abrirRetirada(tela.encomendas()[0]);
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));
    esc();
    expect(tela.retirandoEncomenda()).toBeNull();
    expect(tela.showForm).toBe(true);
    esc();
    expect(tela.showForm).toBe(false);
  });

  it('Esc com a lista de sugestões aberta fecha só ela; o modal de retirada fica', async () => {
    const { f, tela } = montar();
    tela.abrirRetirada(tela.encomendas()[0]);
    f.detectChanges();
    await f.whenStable();
    const input = f.nativeElement.querySelector('#encomendas-page-quem-esta-retirando') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    const ev = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    input.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(tela.retirandoEncomenda()).not.toBeNull();
    // 2º Esc (lista já fechada) fecha o modal.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));
    expect(tela.retirandoEncomenda()).toBeNull();
  });
});
