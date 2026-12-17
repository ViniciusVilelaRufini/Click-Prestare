import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SaudeService } from './saude.service';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';

describe('SaudeService (console)', () => {
  let http: HttpTestingController;
  let s: SaudeService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 4 }) } }],
    });
    http = TestBed.inject(HttpTestingController);
    s = TestBed.inject(SaudeService);
  });
  afterEach(() => http.verify());

  it('painel e resumo', () => {
    s.painel().subscribe();
    s.resumo().subscribe();
    http.expectOne(`${API_BASE}/condominios/4/saude`).flush({ grupos: [] });
    http.expectOne(`${API_BASE}/condominios/4/saude/resumo`).flush([]);
  });

  it('consultar: manda só o que veio (tipo, busca, limite, desde)', () => {
    s.consultar({ busca: 'a106' }).subscribe();
    const a = http.expectOne((r) => r.url === `${API_BASE}/condominios/4/saude`);
    expect(a.request.params.keys()).toEqual(['busca']);
    expect(a.request.params.get('busca')).toBe('a106');
    a.flush({ grupos: [] });
    s.consultar({ tipo: 'sem_app', desde: 50, limite: 50 }).subscribe();
    const b = http.expectOne((r) => r.url === `${API_BASE}/condominios/4/saude`);
    expect(b.request.params.get('tipo')).toBe('sem_app');
    expect(b.request.params.get('desde')).toBe('50');
    expect(b.request.params.get('limite')).toBe('50');
    b.flush({ grupos: [] });
  });

  it('resolver manda só a chave', () => {
    s.resolver({ tipo: 'agente_offline', alvo: { tipo: 'portaria', id: null } }).subscribe();
    const r = http.expectOne(`${API_BASE}/condominios/4/saude/resolver`);
    expect(r.request.method).toBe('POST');
    expect(r.request.body).toEqual({ tipo: 'agente_offline', alvo_tipo: 'portaria', alvo_id: null });
    r.flush({ acao: 'chat', idExecucao: 'x', rotulo: 'y' });
  });

  it('abrir a conversa com o diagnóstico', () => {
    s.abrirConversaDiagnostico('a'.repeat(32)).subscribe();
    const r = http.expectOne(`${API_BASE}/condominios/4/suporte/conversas/diagnostico`);
    expect(r.request.method).toBe('POST');
    expect(r.request.body).toEqual({ idExecucao: 'a'.repeat(32) });
    r.flush({ id_conversa: 1 });
  });
});
