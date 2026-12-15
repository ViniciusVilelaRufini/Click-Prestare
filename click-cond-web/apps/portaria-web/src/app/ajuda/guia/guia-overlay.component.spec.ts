import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { GuiaOverlayComponent, FALTAS_PARA_SUMIR, PREENCHER_MS, PROCURA_MS } from './guia-overlay.component';
import { CHAVE_GUIA, GuiaService } from './guia.service';

@Component({ standalone: true, template: '' })
class VazioComponent {}

/** Tela de mentira com as âncoras do roteiro "cadastrar-visitante" e do PIN. */
@Component({
  standalone: true,
  imports: [GuiaOverlayComponent],
  template: `
    <a data-guia="menu-visitantes" href="#">Visitantes</a>
    @if (lista()) {
      <button type="button" data-guia="visitantes-novo"><span data-teste="dentro">Cadastrar visitante</span></button>
    }
    @if (form()) {
      <input data-guia="visita-nome" data-teste="nome" />
    }
    @if (salvar()) {
      <button type="button" data-guia="visita-salvar" data-teste="salvar">Cadastrar e liberar</button>
    }
    @if (pinResultado()) {
      <button type="button" data-guia="pin-confirmar">Confirmar Entrada</button>
    }
    <button type="button" data-teste="fora">Outro botão</button>
    <app-guia-overlay />
  `,
})
class HostComponent {
  readonly lista = signal(true);
  readonly form = signal(false);
  readonly salvar = signal(false);
  readonly pinResultado = signal(false);
}

describe('GuiaOverlayComponent (passo a passo)', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let guia: GuiaService;
  let router: Router;
  let el: HTMLElement;

  const q = <T extends HTMLElement>(t: string) => el.querySelector(`[data-teste="${t}"]`) as T | null;
  const tick = async (ms = 0) => {
    await jest.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  };

  async function montar() {
    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        provideRouter([
          { path: 'visitantes', component: VazioComponent },
          { path: 'dashboard', component: VazioComponent },
          { path: '', component: VazioComponent },
        ]),
      ],
    });
    router = TestBed.inject(Router);
    guia = TestBed.inject(GuiaService);
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    document.body.appendChild(el);
    fixture.detectChanges();
    await tick();
  }

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    sessionStorage.clear();
  });

  afterEach(() => {
    el?.remove();
    TestBed.resetTestingModule();
    jest.useRealTimers();
    sessionStorage.clear();
  });

  it('sem roteiro não mostra nada', async () => {
    await montar();
    expect(q('guia-balao')).toBeNull();
    expect(q('guia-destaque')).toBeNull();
  });

  it('passo "rota" avança ao chegar na tela; "clique" avança no clique dentro da âncora (e não fora)', async () => {
    await montar();
    expect(guia.iniciar('cadastrar-visitante')).toBe(true);
    await tick();
    expect(q('guia-texto')!.textContent).toContain('Abra a tela Visitantes no menu.');
    expect(q('guia-progresso')!.textContent).toContain('Passo 1 de 7');

    await router.navigateByUrl('/visitantes?x=1');
    await tick();
    expect(guia.indice()).toBe(1);
    expect(q('guia-progresso')!.textContent).toContain('Passo 2 de 7');
    expect(JSON.parse(sessionStorage.getItem(CHAVE_GUIA)!)).toEqual({ id: 'cadastrar-visitante', passo: 1 });

    q<HTMLButtonElement>('fora')!.click();
    await tick();
    expect(guia.indice()).toBe(1);

    q<HTMLElement>('dentro')!.click();
    await tick();
    expect(guia.indice()).toBe(2);
  });

  it('passo "rota" com o porteiro já na tela segue direto', async () => {
    await montar();
    await router.navigateByUrl('/visitantes');
    guia.iniciar('cadastrar-visitante');
    await tick();
    expect(guia.indice()).toBe(1);
  });

  it('passo "preencher" avança depois da pausa com valor; campo vazio não avança', async () => {
    await montar();
    await router.navigateByUrl('/visitantes');
    host.form.set(true);
    guia.iniciar('cadastrar-visitante');
    guia.irPara(2);
    await tick();
    const nome = q<HTMLInputElement>('nome')!;

    nome.value = '   ';
    nome.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(PREENCHER_MS + 50);
    expect(guia.indice()).toBe(2);

    nome.value = 'Jo';
    nome.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(PREENCHER_MS - 100);
    nome.value = 'João';
    nome.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(PREENCHER_MS - 100);
    expect(guia.indice()).toBe(2); // ainda digitando
    await tick(200);
    expect(guia.indice()).toBe(3);
  });

  it('destaca a âncora visível com quadro que não bloqueia cliques; texto do balão por interpolação', async () => {
    await montar();
    await router.navigateByUrl('/visitantes');
    guia.iniciar('cadastrar-visitante');
    await tick();
    const botao = el.querySelector('[data-guia="visitantes-novo"]') as HTMLElement;
    botao.getBoundingClientRect = () => ({ top: 100, left: 200, width: 120, height: 40, right: 320, bottom: 140, x: 200, y: 100, toJSON: () => ({}) });
    await tick(PROCURA_MS);
    const destaque = q('guia-destaque')!;
    expect(destaque).not.toBeNull();
    expect(destaque.className).toContain('pointer-events-none');
    expect(destaque.style.top).toBe('94px');
    expect(destaque.style.width).toBe('132px');
    expect(q('guia-balao')!.className).toContain('z-[181]');
    const texto = q('guia-texto')!;
    expect(texto.children).toHaveLength(0);
    expect(texto.textContent).toBe('Clique em "Cadastrar visitante".');
  });

  it('"Parar" limpa o guia e o progresso salvo', async () => {
    await montar();
    guia.iniciar('cadastrar-visitante');
    await tick();
    expect(sessionStorage.getItem(CHAVE_GUIA)).not.toBeNull();
    q<HTMLButtonElement>('guia-parar')!.click();
    await tick();
    expect(guia.ativo()).toBe(false);
    expect(q('guia-balao')).toBeNull();
    expect(sessionStorage.getItem(CHAVE_GUIA)).toBeNull();
  });

  it('âncora ausente: avisa "não encontrei"; "Não achei" leva à rota do passo quando o porteiro está em outra tela', async () => {
    await montar();
    await router.navigateByUrl('/dashboard');
    host.lista.set(false);
    guia.iniciar('cadastrar-visitante');
    guia.irPara(1);
    await tick(PROCURA_MS * (FALTAS_PARA_SUMIR + 1));
    expect(q('guia-sumiu')!.textContent).toContain('Não encontrei este item nesta tela.');

    q<HTMLButtonElement>('guia-nao-achei')!.click();
    await tick();
    expect(router.url).toBe('/visitantes');
    expect(guia.indice()).toBe(1);
  });

  it('âncora ausente na tela certa: "Não achei" volta ao passo anterior que está na tela; sem nenhum, pede abrir a tela pelo menu', async () => {
    await montar();
    await router.navigateByUrl('/visitantes');
    guia.iniciar('cadastrar-visitante');
    guia.irPara(2); // visita-nome, gaveta fechada
    await tick(PROCURA_MS * (FALTAS_PARA_SUMIR + 1));
    q<HTMLButtonElement>('guia-nao-achei')!.click();
    await tick();
    expect(guia.indice()).toBe(1);
    expect(q('guia-aviso')!.textContent).toContain('Vamos voltar um passo.');

    host.lista.set(false);
    guia.irPara(2);
    await tick(PROCURA_MS * (FALTAS_PARA_SUMIR + 1));
    q<HTMLButtonElement>('guia-nao-achei')!.click();
    await tick();
    expect(guia.indice()).toBe(2);
    expect(q('guia-aviso')!.textContent).toContain('Abra a tela Visitantes pelo menu.');
  });

  it('o porteiro andou mais rápido: âncora sumiu e a do passo seguinte está na tela → pula para ela', async () => {
    await montar();
    await router.navigateByUrl('/dashboard');
    guia.iniciar('liberar-visitante-pin');
    guia.irPara(2); // pin-codigo (não existe no host)
    host.pinResultado.set(true); // pin-confirmar (passo 4) já na tela
    await tick(PROCURA_MS * (FALTAS_PARA_SUMIR + 1));
    expect(guia.indice()).toBe(4);
  });

  it('último passo ("nada"): mostra "Concluir"; o clique do próprio porteiro no salvar também encerra', async () => {
    await montar();
    await router.navigateByUrl('/visitantes');
    host.salvar.set(true);
    guia.iniciar('cadastrar-visitante');
    guia.irPara(6);
    await tick();
    expect(q('guia-concluir')).not.toBeNull();
    expect(q('guia-pular')).toBeNull();
    q<HTMLButtonElement>('salvar')!.click();
    await tick();
    expect(guia.ativo()).toBe(false);

    guia.iniciar('cadastrar-visitante');
    guia.irPara(6);
    await tick();
    q<HTMLButtonElement>('guia-concluir')!.click();
    await tick();
    expect(guia.ativo()).toBe(false);
  });

  it('retoma da sessionStorage (F5) e ignora roteiro desconhecido', async () => {
    sessionStorage.setItem(CHAVE_GUIA, JSON.stringify({ id: 'cadastrar-visitante', passo: 2 }));
    await montar();
    expect(guia.roteiro()?.id).toBe('cadastrar-visitante');
    expect(guia.indice()).toBe(2);
    expect(guia.iniciar('nao-existe')).toBe(false);
    expect(guia.roteiro()?.id).toBe('cadastrar-visitante');
  });
});
