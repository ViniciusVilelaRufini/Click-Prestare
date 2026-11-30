import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of, throwError } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';
import { API_BASE } from '../shared/api.config';
import { payloadEdicaoMorador } from './edicao-morador';
import { maskDocument } from '../shared/mask-doc.pipe';

/**
 * Varredura 30/11: a lista de moradores vem com o CPF mascarado da API. O olho
 * pede o valor cheio à rota auditada (/documento); a edição não reenvia a máscara;
 * a exportação deixa claro que, fora do síndico, a planilha sai mascarada.
 */

describe('MoradoresApi.revelarDocumento', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('busca o documento na rota auditada', () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    let r: any;
    TestBed.inject(MoradoresApi).revelarDocumento(42).subscribe((v) => (r = v));
    const req = http.expectOne(`${API_BASE}/condominios/3/moradores/42/documento`);
    expect(req.request.method).toBe('GET');
    req.flush({ documento: '45346648852' });
    expect(r).toEqual({ documento: '45346648852' });
    http.verify();
  });
});

describe('MoradoresPageComponent — documento mascarado', () => {
  afterEach(() => TestBed.resetTestingModule());

  function build(token: string | null = null, revelar = jest.fn(() => of({ documento: '45346648852' }))) {
    const toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };
    const api = { list: jest.fn(() => of([])), revelarDocumento: revelar };
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: api },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token } },
        { provide: ToastService, useValue: toast },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    return { fixture, tela: fixture.componentInstance, api, toast };
  }
  const evento = { stopPropagation: jest.fn() } as any;

  it('o olho pede o documento à API e o segundo clique esconde sem nova chamada', () => {
    const { tela, api } = build();
    tela.toggleDoc(5, evento);
    expect(api.revelarDocumento).toHaveBeenCalledWith(5);
    expect(tela.docsRevelados().get(5)).toBe('45346648852');
    tela.toggleDoc(5, evento);
    expect(tela.docsRevelados().has(5)).toBe(false);
    expect(api.revelarDocumento).toHaveBeenCalledTimes(1);
  });

  it('falha ao revelar avisa e continua mascarado', () => {
    const { tela, toast } = build(null, jest.fn(() => throwError(() => ({ error: { message: 'Sem permissão' } }))));
    tela.toggleDoc(5, evento);
    expect(tela.docsRevelados().has(5)).toBe(false);
    expect(toast.error).toHaveBeenCalledWith('Sem permissão');
  });

  it('exportação: porteiro vê o aviso e o checkbox de máscara fica travado', () => {
    const { fixture, tela } = build(null);
    tela.abrirModalExportar();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Para seu perfil a planilha sai com CPF mascarado');
    const cb = el.querySelector('input[type="checkbox"][data-teste="export-mascarar"]') as HTMLInputElement;
    expect(cb.disabled).toBe(true);
    expect(cb.checked).toBe(true);
  });

  it('exportação: síndico pode desmarcar a máscara', () => {
    const { fixture, tela } = build(`x.${btoa(JSON.stringify({ typeAccess: 'Sindico' }))}.y`);
    tela.abrirModalExportar();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Para seu perfil a planilha sai com CPF mascarado');
    const cb = el.querySelector('input[type="checkbox"][data-teste="export-mascarar"]') as HTMLInputElement;
    expect(cb.disabled).toBe(false);
  });
});

describe('Edição do morador — não reenvia documento mascarado', () => {
  const original = { id_apartamento: 7, tag_rfid: null, qrcode_acesso: null };

  it('documento com * sai do corpo (undefined)', () => {
    const p = payloadEdicaoMorador(original, { nome: 'Ana', documento: '***.***.*88-52', id_apartamento: 7 });
    expect(p.documento).toBeUndefined();
  });

  it('documento digitado vai', () => {
    const p = payloadEdicaoMorador(original, { nome: 'Ana', documento: '453.466.488-52', id_apartamento: 7 });
    expect(p.documento).toBe('453.466.488-52');
  });
});

describe('maskDocument — mesma máscara da API', () => {
  it('documento que já veio mascarado fica como veio', () => {
    expect(maskDocument('***.***.*88-52')).toBe('***.***.*88-52');
  });

  it('valor cheio vira a máscara da API (nenhuma combinação expõe mais dígitos)', () => {
    expect(maskDocument('45346648852')).toBe('***.***.*88-52');
    expect(maskDocument('453.466.488-52')).toBe('***.***.*88-52');
  });
});

describe('MoradoresPageComponent — painel e edição só com o CPF mascarado', () => {
  afterEach(() => TestBed.resetTestingModule());

  const daLista = {
    id: 5, nome: 'Bia Souza', email: null, documento: '***.***.*88-52', telefone: null, data_nascimento: null,
    tipo: 'proprietario', bloco: 'A', apartamento: '101', id_apartamento: 7, id_condominio: 1,
    photo: null, foto_pessoa: null, foto_documento: null, tem_conta_app: false,
  } as any;
  const ficha = { ...daLista, tag_rfid: null, qrcode_acesso: null, user: { photo: null } };

  function build() {
    const api = {
      list: jest.fn(() => of([])),
      get: jest.fn(() => of(ficha)),
      update: jest.fn(() => of(ficha)),
      revelarDocumento: jest.fn(() => of({ documento: '45346648852' })),
      atividade: jest.fn(() => of({ visitas: [], encomendas: [], ocorrencias: [], acessos: [], stats: {} })),
    };
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: api },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    return { tela: TestBed.createComponent(MoradoresPageComponent).componentInstance, api };
  }

  it('abrir o painel não pede o documento cheio', () => {
    const { tela, api } = build();
    tela.abrirDetalhes(daLista);
    expect(api.get).toHaveBeenCalledWith(5);
    expect(api.revelarDocumento).not.toHaveBeenCalled();
    expect(tela.selectedMorador()?.documento).toBe('***.***.*88-52');
  });

  it('editar sem tocar no CPF não reenvia documento (nem trava na validação)', async () => {
    const { tela, api } = build();
    tela.abrirEditar(daLista);
    expect(api.revelarDocumento).not.toHaveBeenCalled();
    tela.novo.telefone = '(11) 99999-8888';
    await tela.salvar();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect((api.update.mock.calls[0] as any[])[1]).not.toHaveProperty('documento');
  });
});
