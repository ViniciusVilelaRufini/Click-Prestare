import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { EncomendasPageComponent } from './encomendas-page.component';
import { Encomenda, EncomendasApi } from './encomendas.service';

/** Dono 01/12: pacote liberado pelo interfone aparece nas Encomendas com o selo, a foto da chamada e a observação. */
describe('EncomendasPageComponent — pacote liberado pelo interfone', () => {
  const FOTO = 'https://s3.example/interfone/500.jpg?X-Amz-Signature=1';
  const OBS = 'Entregue na unidade — liberado pelo interfone: Portão social. Autorizado por Ana Lima (morador). Entregador: Rodrigo.';
  const enc = (over: Partial<Encomenda>): Encomenda => ({
    id: 1, descricao: 'Caixa', destinatario_apto: '101', destinatario_bloco: 'A',
    recebido_de: null, recebido_em: '2026-12-01T14:30:00', retirado_em: null, retirado_por: null,
    status: 'Aguardando', ...over,
  });
  const doInterfone = enc({
    id: 2, descricao: 'Entrega pelo interfone — Mercado Livre', recebido_de: 'Mercado Livre', status: 'Retirada',
    retirado_por: 'Ana Lima', retirado_em: '2026-12-01T14:30:00', id_chamada_interfone: 500, observacao: OBS,
    entrada_interfone: { foto: FOTO, portao: 'Portão social' },
  });

  function montar(lista: Encomenda[]) {
    TestBed.configureTestingModule({
      imports: [EncomendasPageComponent],
      providers: [
        provideRouter([]),
        { provide: EncomendasApi, useValue: { list: () => of(lista) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
      ],
    });
    const fixture = TestBed.createComponent(EncomendasPageComponent);
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, tela: fixture.componentInstance };
  }

  it('tabela: selo "Interfone", a foto da chamada no lugar da do volume e a observação', () => {
    const { el } = montar([doInterfone, enc({})]);
    const linhas = Array.from(el.querySelectorAll('table tbody tr')) as HTMLElement[];
    const linha = linhas.find((l) => l.textContent?.includes('Mercado Livre'))!;
    const comum = linhas.find((l) => l.textContent?.includes('Caixa'))!;
    expect(linha.textContent).toContain('Interfone');
    expect(linha.querySelector('a.ps-enc-foto img')?.getAttribute('src')).toBe(FOTO);
    expect(linha.textContent).toContain(OBS);
    expect(comum.textContent).not.toContain('Interfone');
  });

  it('foto do volume (quando há) vale mais; sem nenhuma, sem imagem', () => {
    const { tela } = montar([]);
    expect(tela.fotoDaEncomenda({ ...doInterfone, foto_volume: 'https://cdn/v.jpg' })).toBe('https://cdn/v.jpg');
    expect(tela.fotoDaEncomenda(doInterfone)).toBe(FOTO);
    expect(tela.fotoDaEncomenda({ ...doInterfone, entrada_interfone: { foto: null, portao: null } })).toBeNull();
    expect(tela.fotoDaEncomenda(enc({}))).toBeNull();
  });
});
