import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';

/** Varredura 30/11, tarefa 9: validação do formulário de morador dentro do drawer e unidade atual no detalhe. */
describe('MoradoresPageComponent — formulário', () => {
  afterEach(() => TestBed.resetTestingModule());

  const morador = {
    id: 5, nome: 'Ana', email: null, documento: null, telefone: null, data_nascimento: '1980-01-01', tipo: 'proprietario',
    bloco: 'B', apartamento: '202', id_apartamento: 8, id_condominio: 1, photo: null, foto_pessoa: null, foto_documento: null,
  };
  const apartamentos = [
    { id: 7, apto: '101', bloco: 'A' },
    { id: 8, apto: '202', bloco: 'B' },
  ];

  /** Componente zoneless: propriedades simples não agendam renderização, então marca e espera. */
  async function renderizar(fixture: { componentRef: { changeDetectorRef: { markForCheck(): void } }; whenStable(): Promise<unknown> }) {
    fixture.componentRef.changeDetectorRef.markForCheck();
    await fixture.whenStable();
  }

  function build() {
    const create = jest.fn(() => of({}));
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([morador])), create } },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of(apartamentos)) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return { fixture, tela: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, create };
  }

  it('recusa data inexistente (31/02) sem acionar a regra de menor', async () => {
    const { fixture, tela, el } = build();
    tela.abrirNovo();
    await renderizar(fixture);
    tela.onDataNascimentoMaskedChange('31/02/9999');
    await renderizar(fixture);
    expect(tela.novo.data_nascimento).toBe('');
    expect(tela.novo.tipo).not.toBe('dependente');
    expect(el.querySelector('[data-erro-nascimento]')?.textContent).toContain('Data de nascimento inválida.');
  });

  it('recusa data futura e aceita data válida', () => {
    const { tela } = build();
    tela.abrirNovo();
    tela.onDataNascimentoMaskedChange('01/01/2999');
    expect(tela.erroNascimento()).toBe('Data de nascimento inválida.');
    tela.onDataNascimentoMaskedChange('15/05/1985');
    expect(tela.erroNascimento()).toBeNull();
    expect(tela.novo.data_nascimento).toBe('1985-05-15');
  });

  it('o erro de salvar fica dentro do drawer, não na página atrás do scrim', async () => {
    const { fixture, tela, el } = build();
    tela.abrirNovo();
    tela.novo.nome = 'Fulano';
    tela.novo.id_apartamento = 0;
    await tela.salvar();
    await renderizar(fixture);
    const drawer = el.querySelector('.ps-drawer')!;
    expect(drawer.textContent).toContain('Nome e apartamento são obrigatórios.');
    const fora = Array.from(el.querySelectorAll('div')).filter(
      (d) => !drawer.contains(d) && d.textContent?.trim() === 'Nome e apartamento são obrigatórios.',
    );
    expect(fora.length).toBe(0);
  });

  it('e-mail sem domínio e telefone curto ganham mensagem no campo e bloqueiam o salvar', async () => {
    const { fixture, tela, el, create } = build();
    tela.abrirNovo();
    await renderizar(fixture);
    tela.novo.nome = 'Fulano';
    tela.novo.id_apartamento = 7;
    tela.novo.tipo = 'proprietario';
    tela.novo.email = 'abc@';
    tela.novo.telefone = '(12) 3';
    await tela.salvar();
    await renderizar(fixture);
    expect(el.querySelector('[data-erro-email]')?.textContent).toContain('E-mail inválido.');
    expect(el.querySelector('[data-erro-telefone]')?.textContent).toContain('Telefone inválido.');
    expect(create).not.toHaveBeenCalled();
  });

  it('o detalhe mostra a unidade atual selecionada', async () => {
    const { fixture, tela, el } = build();
    tela.selectedMorador.set(morador as any);
    await renderizar(fixture);
    const sel = el.querySelector('select') as HTMLSelectElement | null;
    const alvo = Array.from(el.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.textContent?.includes('Selecionar Unidade')));
    expect(alvo).toBeTruthy();
    expect(sel).toBeTruthy();
    expect(alvo!.options[alvo!.selectedIndex].value).toBe('8');
  });
});
