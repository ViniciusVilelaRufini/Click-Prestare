import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { CrmPageComponent } from './crm-page.component';
import { CrmStore } from './crm.store';
import { CrmApi } from './crm.service';
import { WhatsappApi } from './whatsapp.service';
import { AuthService } from '../auth/auth.service';
import { appRoutes } from '../app.routes';

describe('CrmPageComponent: selo do Atendimento', () => {
  let contagem: jest.Mock;
  let atendimentoMudou: ReturnType<typeof signal<number>>;

  function montar() {
    contagem = jest.fn(() => of({ nao_lidas: 2, abertas: 5 }));
    atendimentoMudou = signal(0);
    TestBed.configureTestingModule({
      imports: [CrmPageComponent],
      providers: [
        provideRouter([]),
        { provide: CrmApi, useValue: { atendimentoContagem: contagem } },
        { provide: WhatsappApi, useValue: { naoLidas: () => of({ total: 0 }) } },
        { provide: AuthService, useValue: { adminInfo: signal(null) } },
        {
          provide: CrmStore,
          useValue: {
            overview: signal(null), clientes: signal([]), loading: signal(false), atendimentoMudou,
            carregarTudo: jest.fn(), iniciarHealthPolling: jest.fn(), pararHealthPolling: jest.fn(),
          },
        },
      ],
    });
    TestBed.overrideComponent(CrmPageComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(CrmPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('consulta a contagem ao abrir e a cada 15 s', () => {
    const f = montar();
    expect(contagem).toHaveBeenCalledTimes(1);
    expect(f.componentInstance.atendimentosAbertos()).toBe(2);
    jest.advanceTimersByTime(14_999);
    expect(contagem).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(contagem).toHaveBeenCalledTimes(2);
    f.destroy();
  });

  it('atualiza na hora quando o operador age no Atendimento', () => {
    const f = montar();
    expect(contagem).toHaveBeenCalledTimes(1);
    atendimentoMudou.set(1);
    f.detectChanges();
    expect(contagem).toHaveBeenCalledTimes(2);
    f.destroy();
  });

  it('aba Diagnóstico da IA logo depois de Qualidade IA, com rota própria', () => {
    const f = montar();
    const rotas = f.componentInstance.navItens.map((i) => i.rota);
    const i = rotas.indexOf('diagnostico-ia');
    expect(rotas[i - 1]).toBe('qualidade-ia');
    expect(f.componentInstance.navItens[i]).toMatchObject({ label: 'Diagnóstico da IA', labelCurto: 'Diagnóstico' });
    const filhas = JSON.stringify(appRoutes, (_k, v) => (typeof v === 'function' ? undefined : v));
    expect(filhas).toContain('"path":"diagnostico-ia"');
    f.destroy();
  });
});
