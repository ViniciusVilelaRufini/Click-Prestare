import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { RealtimeService } from '../../shared/realtime.service';
import { RealtimeStub } from '../../interfone/interfone.testing';
import { AjudaBotaoComponent } from '../ajuda-botao.component';
import { TelaSuporteService } from './tela-suporte.service';

/** Botão "Deixar o suporte ver a tela" no chat da Ajuda. */
describe('Ajuda — deixar o suporte ver a tela', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<AjudaBotaoComponent>;
  let tela: { sessao: ReturnType<typeof signal<any>>; pedindo: ReturnType<typeof signal<boolean>>; erroPedido: ReturnType<typeof signal<string | null>>; pedir: jest.Mock };

  const q = (t: string) => (fixture.nativeElement as HTMLElement).querySelector(`[data-teste="${t}"]`) as HTMLElement | null;
  const assentar = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
  };

  async function abrir() {
    tela = { sessao: signal<any>(null), pedindo: signal(false), erroPedido: signal<string | null>(null), pedir: jest.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal<any>({ id: 1, id_condominio: 7 }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores' } },
        { provide: TelaSuporteService, useValue: tela },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    fixture.detectChanges();
    const atual = { conversa: { id: 5, status: 'aberta', atendente_nome: null }, mensagens: [], nao_lidas: 0 };
    http.expectOne((r) => /\/atual\?com_arquivadas=1$/.test(r.urlWithParams)).flush(atual);
    await assentar();
    (q('ajuda-botao') as HTMLButtonElement).click();
    await assentar();
    http.match(() => true).forEach((r) => r.flush(atual));
    await assentar();
  }

  afterEach(() => TestBed.resetTestingModule());

  it('pede a sessão amarrada à conversa aberta', async () => {
    await abrir();
    (q('ajuda-ver-tela') as HTMLButtonElement).click();
    expect(tela.pedir).toHaveBeenCalledWith(5);
  });

  it('com sessão aberta o botão some (a faixa no topo cuida do resto); erro aparece no painel', async () => {
    await abrir();
    tela.erroPedido.set('Sem conexão com o servidor agora. Tente de novo em instantes.');
    await assentar();
    expect(q('ajuda-ver-tela-erro')!.textContent).toContain('Sem conexão');
    tela.sessao.set({ sid: 9, status: 'pedida', controle: false, operadora: null });
    await assentar();
    expect(q('ajuda-ver-tela')).toBeNull();
  });
});
