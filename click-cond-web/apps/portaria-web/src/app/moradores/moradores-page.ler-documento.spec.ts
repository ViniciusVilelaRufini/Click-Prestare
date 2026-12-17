import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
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
import { LerDocumentoComponent } from '../shared/ler-documento.component';
import type { RespostaLeituraDocumento } from '../shared/leitura-documento.util';

const FOTO = 'data:image/jpeg;base64,QUFBQQ==';

const r = (l: object, c = {}): RespostaLeituraDocumento => ({
  leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l },
  confianca: c,
});

describe('MoradoresPageComponent — Ler documento', () => {
  let fixture: ComponentFixture<MoradoresPageComponent>;
  let comp: MoradoresPageComponent;
  let el: HTMLElement;

  afterEach(() => TestBed.resetTestingModule());

  const ficha = {
    id: 5, nome: 'Bia Souza', email: null, documento: '529.982.247-25', telefone: null, data_nascimento: '1980-04-19',
    tipo: 'proprietario', bloco: 'A', apartamento: '101', id_apartamento: 7, id_condominio: 1,
    photo: null, foto_pessoa: null, foto_documento: 'https://arquivos/doc.jpg', tem_conta_app: false,
  } as any;

  async function montar() {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: MoradoresApi,
          useValue: {
            list: jest.fn(() => of([ficha])),
            get: jest.fn(() => of(ficha)),
            atividade: jest.fn(() => of({ visitas: [], encomendas: [], ocorrencias: [], acessos: [], stats: {} })),
          },
        },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    fixture = TestBed.createComponent(MoradoresPageComponent);
    comp = fixture.componentInstance;
    el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  }

  async function atualizar() {
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  function emitirLido(resposta: RespostaLeituraDocumento) {
    const botao = fixture.debugElement.query(By.directive(LerDocumentoComponent));
    (botao.componentInstance as LerDocumentoComponent).lido.emit(resposta);
  }

  const input = (sel: string) => el.querySelector(sel) as HTMLInputElement;
  const texto = (sel: string) => el.querySelector(sel)?.textContent?.trim() ?? null;

  it('preenche nome, CPF e nascimento vazios e destaca', async () => {
    await montar();
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    await atualizar();
    expect(el.querySelector('[data-testid="btn-ler-documento"]')?.textContent?.trim()).toBe('Ler documento');

    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' }, { nascimento: 'baixa' }));
    await atualizar();

    expect(input('[data-guia="morador-nome"]').value).toBe('Ana Souza');
    expect(input('[data-guia="morador-doc"]').value).toBe('529.982.247-25');
    expect(input('[data-guia="morador-nascimento"]').value).toBe('19/04/1980');
    expect(comp.novo.data_nascimento).toBe('1980-04-19');
    expect(texto('[data-testid="lido-doc-nome"]')).toBe('lido do documento — confira');
    expect(texto('[data-testid="lido-doc-documento"]')).toBe('lido do documento — confira');
    expect(texto('[data-testid="lido-doc-nascimento"]')).toBe('lido do documento — confira com atenção');
    expect(texto('[data-testid="resumo-ler-documento"]')).toBe('Preenchido do documento: nome, CPF, data de nascimento — confira.');
    expect(input('[data-guia="morador-nascimento"]').style.borderColor).toBe('var(--signal-warning)');
  });

  it('nascimento lido de menor passa pela regra de menor', async () => {
    await montar();
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    await atualizar();
    const spy = jest.spyOn(comp, 'onDataNascimentoMaskedChange');

    emitirLido(r({ nascimento: '2015-03-10' }));
    await atualizar();

    expect(spy).toHaveBeenCalledWith('10/03/2015');
    expect(comp.dataNascimentoMasked).toBe('10/03/2015');
    expect(comp.novo.data_nascimento).toBe('2015-03-10');
    expect(comp.novo.tipo).toBe('dependente');
  });

  it('editar morador com tudo preenchido: resumo "Nada a preencher…", nada muda', async () => {
    await montar();
    comp.abrirEditar(ficha);
    await atualizar();
    expect(comp.showForm).toBe(true);
    const antes = { ...comp.novo };

    emitirLido(r({ nome: 'BIA SOUZA', cpf: '52998224725', nascimento: '1980-04-19' }));
    await atualizar();

    expect(comp.novo).toEqual(antes);
    expect(comp.dataNascimentoMasked).toBe('19/04/1980');
    expect(texto('[data-testid="resumo-ler-documento"]')).toBe('Nada a preencher: os campos já estavam preenchidos.');
    expect(el.querySelector('[data-testid^="lido-doc-"]')).toBeNull();
    expect(el.querySelector('[data-testid^="diverge-doc-"]')).toBeNull();
  });

  it('CPF digitado diferente: mantém e mostra a divergência; editar o campo tira o aviso', async () => {
    await montar();
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    comp.novo.documento = '529.982.247-26';
    await atualizar();

    emitirLido(r({ cpf: '52998224725' }));
    await atualizar();
    expect(comp.novo.documento).toBe('529.982.247-26');
    expect(texto('[data-testid="diverge-doc-documento"]')).toBe('o documento diz outro valor — confira');

    const doc = input('[data-guia="morador-doc"]');
    doc.value = '52998224725';
    doc.dispatchEvent(new Event('input'));
    await atualizar();
    expect(el.querySelector('[data-testid="diverge-doc-documento"]')).toBeNull();
  });

  it('fechar o formulário zera os destaques e o resumo', async () => {
    await montar();
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    await atualizar();
    emitirLido(r({ nome: 'Ana Souza' }));
    await atualizar();
    expect(comp.camposLidos().has('nome')).toBe(true);
    comp.cancelarForm();
    comp.abrirNovo();
    await atualizar();
    expect(comp.camposLidos().size).toBe(0);
    expect(comp.resumoDocumento()).toBeNull();
  });
});
