import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LerDocumentoComponent } from './ler-documento.component';
import { LER_DOCUMENTO_TIMEOUT_MS } from './ler-documento.service';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from './api.config';
import type { RespostaLeituraDocumento } from './leitura-documento.util';

const FOTO_A = 'data:image/jpeg;base64,QUFBQQ==';
const FOTO_B = 'data:image/jpeg;base64,QkJCQg==';
const URL_LER = `${API_BASE}/condominios/3/documento/ler`;

const r = (l: object): RespostaLeituraDocumento => ({
  leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l },
  confianca: {},
});

describe('LerDocumentoComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LerDocumentoComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function montar(imagem: string | null) {
    const fixture = TestBed.createComponent(LerDocumentoComponent);
    fixture.componentRef.setInput('imagem', imagem);
    const emitidos: RespostaLeituraDocumento[] = [];
    fixture.componentInstance.lido.subscribe((v) => emitidos.push(v));
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const botao = () => el.querySelector('[data-testid="btn-ler-documento"]') as HTMLButtonElement | null;
    const aviso = () => el.querySelector('[data-testid="aviso-ler-documento"]')?.textContent?.trim() ?? null;
    return { fixture, cmp: fixture.componentInstance, el, botao, aviso, emitidos };
  }

  it('sem imagem não mostra o botão; com imagem mostra "Ler documento"', async () => {
    const { fixture, botao } = await montar(null);
    expect(botao()).toBeNull();
    fixture.componentRef.setInput('imagem', FOTO_A);
    await fixture.whenStable();
    expect(botao()?.textContent?.trim()).toBe('Ler documento');
  });

  it('clicar: "Lendo documento…" e botão desabilitado; resposta emite lido', async () => {
    const { fixture, cmp, botao, emitidos, aviso } = await montar(FOTO_A);
    botao()!.click();
    await fixture.whenStable();
    expect(botao()!.textContent?.trim()).toBe('Lendo documento…');
    expect(botao()!.disabled).toBe(true);
    expect(cmp.lendo()).toBe(true);

    const req = http.expectOne(URL_LER);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ imagem: FOTO_A });
    const resposta = r({ nome: 'Ana Souza' });
    req.flush(resposta);
    await fixture.whenStable();

    expect(emitidos).toEqual([resposta]);
    expect(cmp.lendo()).toBe(false);
    expect(botao()!.disabled).toBe(false);
    expect(botao()!.textContent?.trim()).toBe('Ler documento');
    expect(aviso()).toBeNull();
  });

  it('clique repetido enquanto lê não manda outra leitura', async () => {
    const { fixture, cmp } = await montar(FOTO_A);
    cmp.ler();
    cmp.ler();
    await fixture.whenStable();
    expect(http.match(URL_LER).length).toBe(1);
  });

  it('imagem trocada durante a leitura: resposta velha não emite nem mexe em lendo da nova', async () => {
    const { fixture, cmp, botao, emitidos } = await montar(FOTO_A);
    botao()!.click();
    await fixture.whenStable();
    const velha = http.expectOne(URL_LER);

    fixture.componentRef.setInput('imagem', FOTO_B);
    await fixture.whenStable();
    expect(cmp.lendo()).toBe(false); // a leitura da foto velha não segura o botão da nova

    botao()!.click();
    await fixture.whenStable();
    const nova = http.match(URL_LER).find((q) => q.request.body.imagem === FOTO_B)!;
    expect(cmp.lendo()).toBe(true);

    velha.flush(r({ nome: 'Velha' }));
    await fixture.whenStable();
    expect(emitidos).toEqual([]);
    expect(cmp.lendo()).toBe(true);

    nova.flush(r({ nome: 'Nova' }));
    await fixture.whenStable();
    expect(emitidos.map((e) => e.leitura.nome)).toEqual(['Nova']);
    expect(cmp.lendo()).toBe(false);
  });

  it('imagem removida durante a leitura: erro velho não mostra aviso', async () => {
    const { fixture, botao, emitidos, aviso } = await montar(FOTO_A);
    botao()!.click();
    await fixture.whenStable();
    const velha = http.expectOne(URL_LER);
    fixture.componentRef.setInput('imagem', null);
    await fixture.whenStable();
    velha.flush('erro', { status: 500, statusText: 'Erro' });
    await fixture.whenStable();
    expect(emitidos).toEqual([]);
    expect(aviso()).toBeNull();
    expect(botao()).toBeNull();
  });

  it('429 → "Limite diário de leituras atingido. Preencha à mão."; 500/timeout → "Não deu para ler o documento. Preencha à mão."', async () => {
    const { fixture, cmp, botao, aviso, emitidos } = await montar(FOTO_A);

    botao()!.click();
    await fixture.whenStable();
    http.expectOne(URL_LER).flush({ message: 'cota' }, { status: 429, statusText: 'Too Many Requests' });
    await fixture.whenStable();
    expect(aviso()).toBe('Limite diário de leituras atingido. Preencha à mão.');
    expect(cmp.lendo()).toBe(false);

    botao()!.click();
    await fixture.whenStable();
    expect(aviso()).toBeNull(); // o clique novo apaga o aviso velho
    http.expectOne(URL_LER).flush('erro', { status: 500, statusText: 'Erro' });
    await fixture.whenStable();
    expect(aviso()).toBe('Não deu para ler o documento. Preencha à mão.');

    jest.useFakeTimers();
    cmp.ler();
    http.expectOne(URL_LER); // nunca responde
    jest.advanceTimersByTime(LER_DOCUMENTO_TIMEOUT_MS + 1);
    jest.useRealTimers();
    await fixture.whenStable();
    expect(aviso()).toBe('Não deu para ler o documento. Preencha à mão.');
    expect(cmp.lendo()).toBe(false);
    expect(emitidos).toEqual([]);
  });

  it('leitura vazia → não emite e mostra "Não consegui ler o documento. Tente outra foto ou preencha à mão."', async () => {
    const { fixture, botao, aviso, emitidos, cmp } = await montar(FOTO_A);
    botao()!.click();
    await fixture.whenStable();
    http.expectOne(URL_LER).flush(r({ rg: '12.345.678-9' }));
    await fixture.whenStable();
    expect(emitidos).toEqual([]);
    expect(aviso()).toBe('Não consegui ler o documento. Tente outra foto ou preencha à mão.');
    expect(cmp.lendo()).toBe(false);
  });
});
