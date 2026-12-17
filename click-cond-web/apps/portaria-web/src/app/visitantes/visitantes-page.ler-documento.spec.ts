import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { LerDocumentoComponent } from '../shared/ler-documento.component';
import type { RespostaLeituraDocumento } from '../shared/leitura-documento.util';

const FOTO = 'data:image/jpeg;base64,QUFBQQ==';

const r = (l: object, c = {}): RespostaLeituraDocumento => ({
  leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l },
  confianca: c,
});

describe('VisitantesPageComponent — Ler documento', () => {
  let fixture: ComponentFixture<VisitantesPageComponent>;
  let comp: VisitantesPageComponent;
  let el: HTMLElement;
  let service: any;

  afterEach(() => TestBed.resetTestingModule());

  const pessoa = {
    id: 9, id_pessoa: 90, nome: 'Rafael Costa', doc_identificacao: '***.***.*47-25', foto_pessoa: null, foto_documento: FOTO,
    is_visitante: 1, is_prestador: 0, face_id: null, face_sync_status: null, noLocal: false, temPinAtivo: false,
    statusLabel: 'Histórico', liberado: 0, totalVisitas: 1, visitasAnteriores: 0, apartamentosVisitados: [],
    id_apartamento: 106, apartamentoAtual: null, data_entrada: null, data_saida: null,
  } as unknown as Pessoa;

  async function montar(dados: Record<string, unknown> = {}) {
    service = {
      listarPessoas: jest.fn(() => of([])),
      detalhes: jest.fn(() => of(null)),
      buscarPessoa: jest.fn(() => of({ id: 77, nome: 'Ana Souza', doc_identificacao: '529.982.247-25', foto_pessoa: null, foto_documento: null })),
    };
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ActivatedRoute, useValue: { data: of(dados), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: RealtimeService, useValue: { connect: () => null, disconnect: jest.fn() } },
        { provide: ApartamentosApi, useValue: { list: () => of([{ id: 106, bloco: 'A', apto: '106' }]) } },
      ],
    });
    fixture = TestBed.createComponent(VisitantesPageComponent);
    comp = fixture.componentInstance;
    el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  }

  async function atualizar() {
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function abrirComFoto() {
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    await atualizar();
  }

  function emitirLido(resposta: RespostaLeituraDocumento) {
    const botao = fixture.debugElement.query(By.directive(LerDocumentoComponent));
    (botao.componentInstance as LerDocumentoComponent).lido.emit(resposta);
  }

  const input = (sel: string) => el.querySelector(sel) as HTMLInputElement;
  const texto = (sel: string) => el.querySelector(sel)?.textContent?.trim() ?? null;

  it('preenche nome e CPF vazios, destaca e roda a conferência de pessoa existente', async () => {
    await montar();
    await abrirComFoto();
    expect(el.querySelector('[data-testid="btn-ler-documento"]')?.textContent?.trim()).toBe('Ler documento');
    const spy = jest.spyOn(comp, 'verificarPessoaExistente');

    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(input('[data-campo="nome"]').value).toBe('Ana Souza');
    expect(input('[data-campo="doc"]').value).toBe('529.982.247-25');
    expect(comp.novo.doc_identificacao).toBe('529.982.247-25');
    expect(texto('[data-testid="lido-doc-documento"]')).toBe('lido do documento — confira');
    expect(texto('[data-testid="lido-doc-nome"]')).toBe('lido do documento — confira');
    expect(texto('[data-testid="resumo-ler-documento"]')).toBe('Preenchido do documento: nome, CPF — confira.');
    expect(input('[data-campo="doc"]').style.borderColor).toBe('var(--signal-warning)');
    expect(input('[data-campo="nome"]').style.borderColor).toBe('var(--signal-warning)');
    expect(spy).toHaveBeenCalled();
    expect(service.buscarPessoa).toHaveBeenCalledWith('529.982.247-25');
    expect(el.textContent).toContain('Pessoa já cadastrada');
  });

  it('confiança baixa: destaque "confira com atenção"', async () => {
    await montar();
    await abrirComFoto();
    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725' }, { nome: 'baixa', cpf: 'alta' }));
    await atualizar();
    expect(texto('[data-testid="lido-doc-nome"]')).toBe('lido do documento — confira com atenção');
    expect(texto('[data-testid="lido-doc-documento"]')).toBe('lido do documento — confira');
  });

  it('nome digitado diferente: mantém o digitado e mostra a divergência', async () => {
    await montar();
    await abrirComFoto();
    comp.novo.nome = 'Maria Lima';
    await atualizar();
    const spy = jest.spyOn(comp, 'verificarPessoaExistente');

    emitirLido(r({ nome: 'Ana Souza' }));
    await atualizar();

    expect(comp.novo.nome).toBe('Maria Lima');
    expect(input('[data-campo="nome"]').value).toBe('Maria Lima');
    expect(texto('[data-testid="diverge-doc-nome"]')).toBe('o documento diz outro valor — confira');
    expect(el.querySelector('[data-testid="lido-doc-nome"]')).toBeNull();
    expect(texto('[data-testid="resumo-ler-documento"]')).toBe('Nada a preencher: os campos já estavam preenchidos.');
    expect(spy).not.toHaveBeenCalled(); // o documento não foi preenchido
  });

  it('editar o campo tira o destaque dele; reabrir o formulário zera tudo', async () => {
    await montar();
    await abrirComFoto();
    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725' }));
    await atualizar();

    const nome = input('[data-campo="nome"]');
    nome.value = 'Ana Souza Lima';
    nome.dispatchEvent(new Event('input'));
    await atualizar();
    expect(el.querySelector('[data-testid="lido-doc-nome"]')).toBeNull();
    expect(nome.style.borderColor).toBe('');
    expect(el.querySelector('[data-testid="lido-doc-documento"]')).not.toBeNull();

    comp.cancelarForm();
    comp.abrirNovo();
    await atualizar();
    expect(comp.camposLidos().size).toBe(0);
    expect(comp.resumoDocumento()).toBeNull();
    expect(el.querySelector('[data-testid="lido-doc-documento"]')).toBeNull();
    expect(el.querySelector('[data-testid="resumo-ler-documento"]')).toBeNull();
  });

  it('editar visitante com o documento mascarado da lista: o mesmo CPF não é divergência', async () => {
    await montar();
    comp.abrirEditar({ ...pessoa, nome: 'Ana Souza', doc_identificacao: '***.***.*47-25' } as Pessoa);
    await atualizar();
    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725' }));
    await atualizar();
    expect(comp.camposDivergentes().size).toBe(0);
    expect(comp.novo.doc_identificacao).toBe('***.***.*47-25');
  });

  it('modo nova visita: sem botão', async () => {
    await montar();
    comp.abrirNovaVisita(pessoa);
    await atualizar();
    expect(comp.fotoDocumentoBase64()).toBe(FOTO);
    expect(el.querySelector('[data-testid="btn-ler-documento"]')).toBeNull();
    expect(fixture.debugElement.query(By.directive(LerDocumentoComponent))).toBeNull();
  });

  it('rota de Prestadores (data.modo = prestador): mesmo botão', async () => {
    await montar({ modo: 'prestador' });
    await abrirComFoto();
    expect(comp.modo()).toBe('prestador');
    expect(el.querySelector('[data-testid="btn-ler-documento"]')?.textContent?.trim()).toBe('Ler documento');
    emitirLido(r({ nome: 'Ana Souza' }));
    await atualizar();
    expect(comp.novo.nome).toBe('Ana Souza');
  });
});
