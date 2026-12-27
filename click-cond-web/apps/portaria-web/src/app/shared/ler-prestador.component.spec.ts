import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from './api.config';
import { LerPrestadorComponent, TEXTO_CRACHA_ERRO, TEXTO_CRACHA_LIMITE, TEXTO_CRACHA_VAZIO } from './ler-prestador.component';
import { aplicarLeituraPrestador, type LeituraPrestador } from './ler-prestador.util';

const l = (c: Partial<LeituraPrestador> = {}): LeituraPrestador => ({ nome: null, empresa: null, servico: null, numero_os: null, apto: null, bloco: null, ...c });
const PRE = ['Elétrica', 'Limpeza'];
const UNIDADES = [
  { id: 1, apto: '101', bloco: 'A' },
  { id: 2, apto: '101', bloco: 'B' },
  { id: 3, apto: '202', bloco: 'A' },
];

describe('aplicarLeituraPrestador', () => {
  it('formulário vazio: preenche nome, serviço conhecido, empresa e unidade', () => {
    const r = aplicarLeituraPrestador({ nome: '', categorias: new Set(), idApartamento: 0 }, l({ nome: 'Ana Souza', empresa: 'NET', servico: 'eletrica', apto: '202', numero_os: '77' }), PRE, UNIDADES);
    expect(r.nome).toBe('Ana Souza');
    expect([...r.categorias]).toEqual(['Elétrica', 'Empresa: NET']);
    expect(r.idApartamento).toBe(3);
    expect(r.resumo).toBe('Preenchido pela foto: nome, serviço, empresa, unidade — confira. Ordem de serviço nº 77.');
  });

  it('serviço escrito por extenso cai na categoria que já existe; ambíguo fica como foi lido', () => {
    const cats = (servico: string) => [...aplicarLeituraPrestador({ nome: '', categorias: new Set() }, l({ servico }), ['Ar Condicionado', 'Pintura', 'Limpeza']).categorias];
    expect(cats('Manutenção de ar-condicionado')).toEqual(['Ar Condicionado']);
    expect(cats('pintura e limpeza')).toEqual(['Pintura e limpeza']);
  });

  it('não troca nada do que o porteiro já preencheu e avisa a diferença', () => {
    const atuais = new Set(['Limpeza', 'Empresa: Oi']);
    const r = aplicarLeituraPrestador({ nome: 'Beto', categorias: atuais, idApartamento: 1 }, l({ nome: 'Ana Souza', empresa: 'NET', servico: 'Internet', apto: '202', bloco: 'A' }), PRE, UNIDADES);
    expect(r.nome).toBeNull();
    expect(r.idApartamento).toBeNull();
    expect([...r.categorias]).toEqual(['Limpeza', 'Empresa: Oi']);
    expect(r.resumo).toContain('Nada a preencher');
    expect(r.resumo).toContain('A foto diz outro nome: Ana Souza.');
    expect(r.resumo).toContain('A foto diz a unidade');
  });

  it('apto em dois blocos: só escolhe com o bloco lido', () => {
    const vazio = { nome: '', categorias: new Set<string>(), idApartamento: 0 };
    expect(aplicarLeituraPrestador(vazio, l({ apto: '101' }), PRE, UNIDADES).idApartamento).toBeNull();
    expect(aplicarLeituraPrestador(vazio, l({ apto: '101', bloco: 'Bloco B' }), PRE, UNIDADES).idApartamento).toBe(2);
  });
});

describe('LerPrestadorComponent', () => {
  const URL_LER = `${API_BASE}/condominios/3/documento/ler-prestador`;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LerPrestadorComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => TestBed.resetTestingModule());

  async function montar() {
    const f = TestBed.createComponent(LerPrestadorComponent);
    const lidos: LeituraPrestador[] = [];
    f.componentInstance.lido.subscribe((v) => lidos.push(v));
    await f.whenStable();
    const foto = async (v: string | null) => {
      f.componentRef.setInput('imagem', v);
      await f.whenStable();
    };
    const aviso = () => f.nativeElement.querySelector('[data-testid="aviso-ler-cracha"]')?.textContent.trim() ?? null;
    return { f, lidos, foto, aviso };
  }

  it('lê assim que a foto chega e emite o que leu', async () => {
    const { f, lidos, foto } = await montar();
    http.expectNone(URL_LER);
    await foto('data:image/jpeg;base64,QQ==');
    const req = http.expectOne(URL_LER);
    expect(req.request.body).toEqual({ imagem: 'data:image/jpeg;base64,QQ==' });
    expect(f.nativeElement.textContent).toContain('Lendo…');
    req.flush(l({ nome: 'Ana Souza' }));
    await f.whenStable();
    expect(lidos).toEqual([l({ nome: 'Ana Souza' })]);
    expect(f.componentInstance.lendo()).toBe(false);
  });

  it('foto trocada: a leitura antiga é cancelada', async () => {
    const { lidos, foto } = await montar();
    await foto('data:image/jpeg;base64,QQ==');
    const velha = http.expectOne(URL_LER);
    await foto('data:image/jpeg;base64,Qg==');
    expect(velha.cancelled).toBe(true);
    http.expectOne(URL_LER).flush(l({ nome: 'Beto Lima' }));
    expect(lidos.map((v) => v.nome)).toEqual(['Beto Lima']);
  });

  it('leitura vazia, limite do dia e falha: avisa e não emite', async () => {
    const { f, lidos, foto, aviso } = await montar();
    await foto('data:image/jpeg;base64,QQ==');
    http.expectOne(URL_LER).flush(l());
    await f.whenStable();
    expect(aviso()).toBe(TEXTO_CRACHA_VAZIO);
    await foto('data:image/jpeg;base64,Qg==');
    http.expectOne(URL_LER).flush({}, { status: 429, statusText: 'x' });
    await f.whenStable();
    expect(aviso()).toBe(TEXTO_CRACHA_LIMITE);
    await foto('data:image/jpeg;base64,Qw==');
    http.expectOne(URL_LER).flush({}, { status: 500, statusText: 'x' });
    await f.whenStable();
    expect(aviso()).toBe(TEXTO_CRACHA_ERRO);
    expect(lidos).toEqual([]);
  });
});
