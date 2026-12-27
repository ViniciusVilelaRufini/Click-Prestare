import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { LerDocumentoComponent } from '../shared/ler-documento.component';
import { LerPrestadorComponent } from '../shared/ler-prestador.component';
import type { RespostaLeituraDocumento } from '../shared/leitura-documento.util';

const FOTO = 'data:image/jpeg;base64,QUFBQQ==';

const r = (l: object, c = {}): RespostaLeituraDocumento => ({
  leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l },
  confianca: c,
});

describe('PrestadoresPageComponent (Funcionários) — Ler documento', () => {
  let fixture: ComponentFixture<PrestadoresPageComponent>;
  let comp: PrestadoresPageComponent;
  let el: HTMLElement;

  afterEach(() => TestBed.resetTestingModule());

  const encanador = { id: 2, nome: 'João Encanador', telefone: null, email: null, categorias: 'Hidráulica', id_condominio: 1, hasPortariaAccess: false, dias_semana: 'seg', foto_documento: FOTO };

  async function montar() {
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: PrestadoresApi, useValue: { list: () => of([encanador]), create: jest.fn(() => of({ id: 3 })), update: jest.fn(() => of({})), remove: jest.fn(), clearFoto: jest.fn() } },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        // Sessão de síndico: só ele abre o editor de funcionário (12/12).
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'S', turno: 'Síndico', id_condominio: 1 }), token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjcsImlkX2NvbmRvbWluaW8iOjEsInR5cGVBY2Nlc3MiOiJTaW5kaWNvIn0.x' } },
      ],
    });
    fixture = TestBed.createComponent(PrestadoresPageComponent);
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

  it('preenche só o nome', async () => {
    await montar();
    comp.abrirNovo();
    comp.fotoDocumentoBase64.set(FOTO);
    await atualizar();
    expect(el.querySelector('[data-testid="btn-ler-documento"]')?.textContent?.trim()).toBe('Ler documento');

    emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' }));
    await atualizar();

    expect(input('[data-guia="funcionario-nome"]').value).toBe('Ana Souza');
    expect(comp.novo.nome).toBe('Ana Souza');
    expect(texto('[data-testid="lido-doc-nome"]')).toBe('lido do documento — confira');
    expect(input('[data-guia="funcionario-nome"]').style.borderColor).toBe('var(--signal-warn)');
    expect(texto('[data-testid="resumo-ler-documento"]')).toBe('Preenchido do documento: nome — confira.');
    expect(comp.camposLidos().has('documento')).toBe(false);
    expect(el.querySelector('[data-testid="lido-doc-documento"]')).toBeNull();
  });

  it('editar funcionário com nome diferente: mantém e mostra a divergência', async () => {
    await montar();
    comp.abrirEditar(encanador as any);
    await atualizar();
    emitirLido(r({ nome: 'Ana Souza' }));
    await atualizar();
    expect(comp.novo.nome).toBe('João Encanador');
    expect(texto('[data-testid="diverge-doc-nome"]')).toBe('o documento diz outro valor — confira');

    const nome = input('[data-guia="funcionario-nome"]');
    nome.value = 'João';
    nome.dispatchEvent(new Event('input'));
    await atualizar();
    expect(el.querySelector('[data-testid="diverge-doc-nome"]')).toBeNull();

    comp.cancelarForm();
    await atualizar();
    expect(comp.camposDivergentes().size).toBe(0);
    expect(comp.resumoDocumento()).toBeNull();
  });

  it('crachá: preenche nome, serviço e empresa; com login de portaria o botão some', async () => {
    await montar();
    comp.abrirNovo();
    await atualizar();
    const leitor = fixture.debugElement.query(By.directive(LerPrestadorComponent));
    (leitor.componentInstance as LerPrestadorComponent).lido.emit({ nome: 'Carlos Lima', empresa: 'Acme', servico: 'eletrica', numero_os: null, apto: null, bloco: null });
    await atualizar();
    expect(comp.novo.nome).toBe('Carlos Lima');
    expect([...comp.categoriasSelecionadas()]).toEqual(['Elétrica', 'Empresa: Acme']);
    comp.novo.hasPortariaAccess = true;
    await atualizar();
    expect(fixture.debugElement.query(By.directive(LerPrestadorComponent))).toBeNull();
  });
});
