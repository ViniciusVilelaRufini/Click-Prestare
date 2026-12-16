import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { SaudeResumoComponent } from './saude-resumo.component';
import { ResumoGrupoSaude, SaudeService } from './saude.service';

async function render(resumo: ResumoGrupoSaude[] | Error) {
  TestBed.configureTestingModule({
    imports: [SaudeResumoComponent],
    providers: [
      provideRouter([]),
      { provide: SaudeService, useValue: { resumo: jest.fn(() => (resumo instanceof Error ? throwError(() => resumo) : of(resumo))) } },
    ],
  });
  const fixture = TestBed.createComponent(SaudeResumoComponent);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) {
    await fixture.whenStable();
    fixture.detectChanges();
  }
  return fixture.nativeElement as HTMLElement;
}

describe('SaudeResumoComponent (Dashboard)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('resumo no Dashboard: total aberto, os 3 maiores grupos e o link para a aba Saúde em Configurações', async () => {
    const el = await render([
      { tipo: 'rosto_erro', titulo: 'Rosto com erro no facial', total: 2 },
      { tipo: 'sem_app', titulo: 'Moradores sem o app no celular', total: 30 },
      { tipo: 'relogio', titulo: 'Relógio errado no aparelho', total: 1 },
      { tipo: 'aguardando_aceite', titulo: 'Aguardando o aceite da biometria no app', total: 12 },
    ]);
    expect(el.classList).toContain('ps-kpi');
    expect(el.querySelector('[data-teste="saude-resumo-total"]')?.textContent?.trim()).toBe('45');
    const grupos = Array.from(el.querySelectorAll('[data-grupo]')).map((g) => g.getAttribute('data-grupo'));
    expect(grupos).toEqual(['sem_app', 'aguardando_aceite', 'rosto_erro']);
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/configuracoes?aba=saude');
    expect(el.textContent).not.toContain('Tudo em ordem');
  });

  it('sem nenhum grupo → "Tudo em ordem"', async () => {
    const el = await render([]);
    expect(el.querySelector('[data-teste="saude-tudo-em-ordem"]')?.textContent).toContain('Tudo em ordem');
  });

  it('"Tudo em ordem" não aparece com grupo naoVerificado', async () => {
    const el = await render([{ tipo: 'pin_erro', titulo: 'PIN com problema no facial', total: 0, naoVerificado: true }]);
    expect(el.textContent).not.toContain('Tudo em ordem');
    expect(el.querySelector('[data-teste="saude-resumo-nao-lido"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-grupo]').length).toBe(0);
  });

  it('erro ao ler → "Falha ao carregar", sem "Tudo em ordem"', async () => {
    const el = await render(new Error('x'));
    expect(el.textContent).toContain('Falha ao carregar');
    expect(el.textContent).not.toContain('Tudo em ordem');
  });
});
