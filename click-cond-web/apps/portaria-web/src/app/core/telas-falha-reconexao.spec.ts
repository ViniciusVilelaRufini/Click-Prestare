import { TestBed } from '@angular/core/testing';
import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AssembleiasPageComponent } from '../assembleias/assembleias-page.component';
import { AssembleiasApi } from '../assembleias/assembleias.service';
import { DocumentosPageComponent } from '../documentos/documentos-page.component';
import { DocumentosApi } from '../documentos/documentos.service';
import { ComunicadosPageComponent } from '../comunicados/comunicados-page.component';
import { ComunicadosApi } from '../comunicados/comunicados.service';
import { MoradoresPageComponent } from '../moradores/moradores-page.component';
import { MoradoresApi } from '../moradores/moradores.service';
import { VeiculosApi } from '../moradores/veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { AuthService } from '../auth/auth.service';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';
import { ServerClockService } from '../core/server-clock.service';
import { NetworkStatusService } from '../core/network-status.service';

/**
 * Varredura do console (Task 10): com a API fora, a tela mostra o erro em pt-BR (nunca o "Failed to fetch"
 * cru), não afirma que a lista está vazia, oferece "Atualizar" e recarrega sozinha quando a conexão volta.
 */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const SINDICO = jwt({ sub: 7, id_condominio: 1, typeAccess: 'Sindico' });
const PORTEIRO = jwt({ sub: 9, id_condominio: 1, tipo_sub: 'funcionario_portaria' });

/** Falha de rede como o HttpClient com fetch entrega: status 0 e `error` = TypeError('Failed to fetch'). */
const quedaDeRede = () =>
  new HttpErrorResponse({ status: 0, error: new TypeError('Failed to fetch'), url: '/x' });

const AUTH = (token: string) => ({
  provide: AuthService,
  useValue: { porteiroInfo: signal({ nome: 'X', turno: 'Diurno', id_condominio: 1 }), token },
});

async function reconectar(fixture: { detectChanges: () => void }) {
  const rede = TestBed.inject(NetworkStatusService);
  rede.isServerReachable.set(false);
  fixture.detectChanges();
  TestBed.tick();
  rede.isServerReachable.set(true);
  TestBed.tick();
  fixture.detectChanges();
}

const texto = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';
const botaoAtualizar = (f: { nativeElement: HTMLElement }) =>
  f.nativeElement.querySelector('[data-atualizar]') as HTMLButtonElement | null;

afterEach(() => TestBed.resetTestingModule());

describe('Assembleias — erro, reconexão e vazio por perfil', () => {
  function build(listAssembleias: jest.Mock, token = SINDICO) {
    TestBed.configureTestingModule({
      imports: [AssembleiasPageComponent],
      providers: [
        { provide: AssembleiasApi, useValue: { listAssembleias, listEnquetes: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        AUTH(token),
        { provide: ServerClockService, useValue: { agora: () => new Date('2026-11-30T15:00:00Z') } },
      ],
    });
    const fixture = TestBed.createComponent(AssembleiasPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('erro de rede vira mensagem em pt-BR, sem estado vazio, e há botão Atualizar', () => {
    const f = build(jest.fn(() => throwError(() => quedaDeRede())));
    expect(texto(f)).toContain('Sem conexão com o servidor');
    expect(texto(f)).not.toContain('Failed to fetch');
    expect(texto(f)).not.toContain('Nenhuma assembleia agendada');
    expect(botaoAtualizar(f)).not.toBeNull();
  });

  it('Atualizar recarrega', () => {
    const list = jest.fn()
      .mockReturnValueOnce(throwError(() => quedaDeRede()))
      .mockReturnValue(of([]));
    const f = build(list);
    botaoAtualizar(f)!.click();
    f.detectChanges();
    expect(list).toHaveBeenCalledTimes(2);
    expect(texto(f)).not.toContain('Sem conexão');
  });

  it('a conexão volta: carrega de novo sozinha', async () => {
    const list = jest.fn()
      .mockReturnValueOnce(throwError(() => quedaDeRede()))
      .mockReturnValue(of([]));
    const f = build(list);
    await reconectar(f);
    expect(list).toHaveBeenCalledTimes(2);
    expect(texto(f)).not.toContain('Sem conexão com o servidor');
  });

  it('vazio: o síndico vê a dica do botão; o porteiro não', () => {
    const sindico = build(jest.fn(() => of([])), SINDICO);
    expect(texto(sindico)).toContain('Nenhuma assembleia agendada');
    expect(texto(sindico)).toContain('Agendar Assembleia');
    TestBed.resetTestingModule();
    const porteiro = build(jest.fn(() => of([])), PORTEIRO);
    expect(texto(porteiro)).toContain('Nenhuma assembleia agendada');
    expect(texto(porteiro)).not.toContain('Agendar Assembleia');
  });
});

describe('Documentos — erro, reconexão e vazio por perfil', () => {
  function build(listDocumentos: jest.Mock, token = SINDICO) {
    TestBed.configureTestingModule({
      imports: [DocumentosPageComponent],
      providers: [
        { provide: DocumentosApi, useValue: { listDocumentos } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        AUTH(token),
      ],
    });
    const fixture = TestBed.createComponent(DocumentosPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('erro de rede: pt-BR, sem vazio, com Atualizar; reconexão recarrega', async () => {
    const list = jest.fn()
      .mockReturnValueOnce(throwError(() => quedaDeRede()))
      .mockReturnValue(of([]));
    const f = build(list);
    expect(texto(f)).toContain('Sem conexão com o servidor');
    expect(texto(f)).not.toContain('Failed to fetch');
    expect(texto(f)).not.toContain('Nenhum documento publicado');
    expect(botaoAtualizar(f)).not.toBeNull();
    await reconectar(f);
    expect(list).toHaveBeenCalledTimes(2);
    expect(texto(f)).toContain('Nenhum documento publicado nesta categoria.');
  });

  it('vazio: só quem publica lê a dica do botão; o subtítulo lista só as abas que existem', () => {
    const sindico = build(jest.fn(() => of([])), SINDICO);
    expect(texto(sindico)).toContain('Utilize o botão superior');
    TestBed.resetTestingModule();
    const porteiro = build(jest.fn(() => of([])), PORTEIRO);
    expect(texto(porteiro)).toContain('Nenhum documento publicado nesta categoria.');
    expect(texto(porteiro)).not.toContain('Utilize o botão superior');
    expect(texto(porteiro)).not.toContain('Balancetes');
    expect(texto(porteiro)).toContain('Normas, Regimentos e Atas de Assembleia');
  });
});

describe('Comunicados — erro e reconexão', () => {
  it('erro de rede: pt-BR, sem vazio, com Atualizar; reconexão recarrega', async () => {
    const list = jest.fn()
      .mockReturnValueOnce(throwError(() => quedaDeRede()))
      .mockReturnValue(of([]));
    TestBed.configureTestingModule({
      imports: [ComunicadosPageComponent],
      providers: [
        { provide: ComunicadosApi, useValue: { list, acesso: jest.fn(() => of({ pode_publicar: false })) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: ServerClockService, useValue: { agora: () => new Date('2026-11-30T15:00:00Z') } },
        AUTH(SINDICO),
      ],
    });
    const f = TestBed.createComponent(ComunicadosPageComponent);
    f.detectChanges();
    expect(texto(f)).toContain('Sem conexão com o servidor');
    expect(texto(f)).not.toContain('Failed to fetch');
    expect(texto(f)).not.toContain('Nenhum comunicado publicado');
    expect(botaoAtualizar(f)).not.toBeNull();
    await reconectar(f);
    expect(list).toHaveBeenCalledTimes(2);
    expect(texto(f)).toContain('Nenhum comunicado publicado');
  });
});

describe('Moradores — erro, contadores e reconexão', () => {
  function build(list: jest.Mock, aptList: jest.Mock) {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list } },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: aptList } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('API fora: contadores "—", mensagem pt-BR, sem "nenhum morador", e a carga de apartamentos tem tratamento de erro', async () => {
    const list = jest.fn()
      .mockReturnValueOnce(throwError(() => quedaDeRede()))
      .mockReturnValue(of([]));
    const aptList = jest.fn(() => throwError(() => quedaDeRede()));
    const f = build(list, aptList);
    const kpis = Array.from(f.nativeElement.querySelectorAll('.ps-num') as NodeListOf<HTMLElement>).map((e) => e.textContent?.trim());
    expect(kpis).toEqual(['—', '—', '—', '—']);
    expect(texto(f)).toContain('Sem conexão com o servidor');
    expect(texto(f)).not.toContain('Failed to fetch');
    expect(texto(f)).not.toContain('SEM DATA DE NASCIMENTO (0)'.toLowerCase());
    expect(texto(f)).toContain('Sem data de nascimento (—)');
    expect(texto(f)).not.toContain('Nenhum morador cadastrado');
    expect(botaoAtualizar(f)).not.toBeNull();
    await reconectar(f);
    expect(list).toHaveBeenCalledTimes(2);
    expect(texto(f)).not.toContain('Sem conexão com o servidor');
    // Com a lista carregada de verdade (vazia), os contadores voltam a ser números.
    expect(Array.from(f.nativeElement.querySelectorAll('.ps-num') as NodeListOf<HTMLElement>).map((e) => e.textContent?.trim()))
      .toEqual(['00', '00', '00', '00']);
  });
});
