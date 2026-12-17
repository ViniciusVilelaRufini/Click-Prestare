import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { CrmStore } from '../crm.store';
import { DiagnosticoCrmApi } from '../diagnostico.service';
import type { PlacarDiagnostico } from '../crm.models';
import { CrmDiagnosticoIaComponent } from './crm-diagnostico-ia.component';

const PLACAR: PlacarDiagnostico = {
  periodo: { dias: 30, de: '2026-11-16T12:00:00.000Z', ate: '2026-12-16T12:00:00.000Z', cortado: false },
  definicoes: ['Sucesso: a pessoa respondeu "Resolveu".', 'Taxa de resolução: sucesso ÷ (sucesso + falha).'],
  origens: { chat: 12, painel: 5, chamado: 3, outra: 1 },
  fichas: [
    {
      ficha: 'aparelhos', execucoes: 21, comProblema: 9, sucesso: 6, falha: 2, semRetorno: 13, voltaram: 1, taxa: 0.75,
      achadoMaisComum: { codigo: 'online', titulo: 'comunicação', vezes: 7 },
      nuncaEncontra: [{ codigo: 'relogio', titulo: 'relógio', rodou: 40 }],
      maisFalhaAoRodar: [{ codigo: 'cadastros', titulo: 'cadastros do aparelho', naoVerificadoPct: 33.3 }],
    },
  ],
  correcoes: [
    { ficha: 'aparelhos', codigo: 'reiniciar_aparelho', titulo: 'Reiniciar o aparelho', oferecida: 8, aplicada: 5, falhou: 1, sucesso: 3, falha: 1, voltou: 1, taxa: 0.75 },
  ],
  condominios: [{ id: 3, nome: 'Boa Vista', execucoes: 21, comProblema: 9, chamadosAutomaticos: 2, achadoMaisComum: 'comunicação' }],
  aparelhos: [{ id: 7, nome: 'Facial Entrada', idCondominio: 3, condominio: 'Boa Vista', offline: 4, chamadosAutomaticos: 2 }],
  custo: {
    escopo: 'global',
    rekognition: [
      { dia: '2026-12-15', origem: 'varredura', imagens: 1500 },
      { dia: '2026-12-15', origem: 'ficha', imagens: 300 },
      { dia: '2026-12-14', origem: 'na_hora', imagens: 200 },
    ],
    estimativaUsd: 2,
    varreduras: 4,
    varredurasPorParada: { fim: 3, teto: 1, tempo: 0, teto_dia: 0, desligada: 0, erro: 0 },
  },
};

describe('CrmDiagnosticoIaComponent', () => {
  let api: { placar: jest.Mock; daOcorrencia: jest.Mock };

  function render(placar: jest.Mock) {
    api = { placar, daOcorrencia: jest.fn() };
    TestBed.configureTestingModule({
      imports: [CrmDiagnosticoIaComponent],
      providers: [
        { provide: DiagnosticoCrmApi, useValue: api },
        { provide: CrmStore, useValue: { clientes: signal([{ id: 3, nome: 'Boa Vista' }, { id: 4, nome: 'Jardins' }]) } },
      ],
    });
    const fixture = TestBed.createComponent(CrmDiagnosticoIaComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, q: <T extends Element>(s: string) => el.querySelector(s) as T };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('renderiza fichas, correções e custo', () => {
    const { el, q } = render(jest.fn(() => of(PLACAR)));
    expect(api.placar).toHaveBeenCalledWith(30, null);
    const ficha = q('[data-ficha="aparelhos"]').textContent ?? '';
    expect(ficha).toContain('21');
    expect(ficha).toContain('75%');
    expect(ficha).toContain('comunicação');
    const corr = q('[data-correcao="aparelhos|reiniciar_aparelho"]').textContent ?? '';
    expect(corr).toContain('Reiniciar o aparelho');
    expect(corr).toContain('8');
    expect(corr).toContain('75%');
    expect(q('[data-nunca-encontra]').textContent).toContain('relógio');
    expect(q('[data-falha-ao-rodar]').textContent).toContain('33,3%');
    expect(q('[data-cond="3"]').textContent).toContain('Boa Vista');
    expect(q('[data-aparelho="7"]').textContent).toContain('Facial Entrada');
    expect(q('[data-origens]').textContent).toContain('12');
    const custo = q('[data-custo]').textContent ?? '';
    expect(custo).toContain('1500');
    expect(custo).toContain('US$ 2.00');
    expect(custo).toContain('R$ 11,00');
    expect(custo).toContain('Varreduras');
    expect(q('[data-definicoes]').textContent).toContain('Taxa de resolução');
    expect(el.textContent).toContain('Só números. Mudar roteiro, prompt ou regra é decisão da Prestare.');
    expect(q('[data-cortado]')).toBeNull();
  });

  it('trocar período chama a API com dias', () => {
    const { fixture, q } = render(jest.fn(() => of(PLACAR)));
    q<HTMLButtonElement>('[data-periodo="7"]').click();
    fixture.detectChanges();
    expect(api.placar).toHaveBeenLastCalledWith(7, null);
    q<HTMLButtonElement>('[data-periodo="90"]').click();
    expect(api.placar).toHaveBeenLastCalledWith(90, null);
    const sel = q<HTMLSelectElement>('select[data-condominio]');
    expect(sel.textContent).toContain('Jardins');
    sel.value = '4';
    sel.dispatchEvent(new Event('change'));
    expect(api.placar).toHaveBeenLastCalledWith(90, 4);
  });

  it('cortado mostra aviso', () => {
    const { q } = render(jest.fn(() => of({ ...PLACAR, periodo: { ...PLACAR.periodo, cortado: true } })));
    expect(q('[data-cortado]').textContent).toContain('50.000');
  });

  it('com condomínio escolhido o custo é da varredura do condomínio e o reconhecimento fica sem valor', () => {
    const { rekognition: _r, estimativaUsd: _e, ...custo } = PLACAR.custo;
    const { q } = render(jest.fn(() => of({ ...PLACAR, custo: { ...custo, escopo: 'condominio' } })));
    const texto = q('[data-custo]').textContent ?? '';
    expect(texto).toContain('Varreduras deste condomínio');
    expect(texto).toContain('O custo do reconhecimento das fotos é global');
    expect(texto).not.toContain('US$');
    expect(q('[data-custo-rekognition]')).toBeNull();
  });

  it('erro mostra aviso e permite tentar de novo', () => {
    const placar = jest.fn().mockReturnValueOnce(throwError(() => new Error('x'))).mockReturnValue(of(PLACAR));
    const { fixture, q } = render(placar);
    expect(q('[data-erro]').textContent).toContain('Não foi possível');
    q<HTMLButtonElement>('[data-erro] button').click();
    fixture.detectChanges();
    expect(q('[data-ficha="aparelhos"]')).toBeTruthy();
  });

  it('origem salvar aparece como "Foto salva" no custo do Rekognition', () => {
    const custo = { ...PLACAR.custo, rekognition: [...(PLACAR.custo.rekognition ?? []), { dia: '2026-12-15', origem: 'salvar', imagens: 42 }] };
    const { q } = render(jest.fn(() => of({ ...PLACAR, custo })));
    const tabela = q('[data-custo]').textContent ?? '';
    expect(tabela).toContain('Foto salva');
    expect(q('[data-dia="2026-12-15"]').textContent).toContain('42');
  });

  it('custo do Rekognition mostra as colunas "Coleção: guardar rosto", "Coleção: procurar duplicado" e "Foto trocada (comparação)"', () => {
    const extra = ['indexar', 'buscar', 'comparar'].map((origem) => ({ dia: '2026-12-15', origem, imagens: 3 }));
    const custo = { ...PLACAR.custo, rekognition: [...(PLACAR.custo.rekognition ?? []), ...extra] };
    const { q } = render(jest.fn(() => of({ ...PLACAR, custo })));
    const tabela = q('[data-custo]').textContent ?? '';
    expect(tabela).toContain('Coleção: guardar rosto');
    expect(tabela).toContain('Coleção: procurar duplicado');
    expect(tabela).toContain('Foto trocada (comparação)');
  });
});
