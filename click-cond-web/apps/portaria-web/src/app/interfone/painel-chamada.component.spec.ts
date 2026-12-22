import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { InterfoneApi } from './interfone.api';
import { InterfoneStore } from './interfone.store';
import { PainelChamadaComponent } from './painel-chamada.component';
import { SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import {
  CHAMADA_FACIAL,
  CHAMADA_MORADOR,
  CHAMADA_PORTARIA,
  InterfoneApiStub,
  RealtimeStub,
  SipVozFalso,
  ToqueFalso,
  larguraFalsa,
} from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const PORTEIRO = jwt({ sub: 3, id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

describe('PainelChamadaComponent', () => {
  let api: InterfoneApiStub;
  let rt: RealtimeStub;
  let sip: SipVozFalso;
  let store: InterfoneStore;
  let tela: ReturnType<typeof larguraFalsa>;

  function render(configurar?: () => void, largura = 1024) {
    tela = larguraFalsa(largura);
    TestBed.configureTestingModule({
      imports: [PainelChamadaComponent],
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
      ],
    });
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store = TestBed.inject(InterfoneStore);
    configurar?.();
    const fixture = TestBed.createComponent(PainelChamadaComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const botao = (texto: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().toUpperCase() === texto) ?? null;
    const painel = () => el.querySelector('[data-teste="painel-interfone"]') as HTMLElement;
    return { fixture, el, botao, painel };
  }

  async function emConversa(f: { whenStable(): Promise<unknown> }, chamada = CHAMADA_FACIAL) {
    rt.emitir('interfone:chamada', chamada);
    await f.whenStable();
    await store.atender(chamada.id);
    sip.ultima!.atender();
    await f.whenStable();
  }

  afterEach(() => TestBed.resetTestingModule());

  it('chamada de facial: o cadastro aparece abaixo da chamada e continua no painel depois do fim', async () => {
    const { fixture, el, painel } = render();
    await emConversa(fixture);
    expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
    store.marcarCadastroMexido();
    sip.ultima!.acabar({ atendida: true });
    await fixture.whenStable();
    expect(store.emChamada()).toBeNull();
    expect(painel().classList.contains('hidden')).toBe(false);
    expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
    store.fecharCadastro();
    await fixture.whenStable();
    expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
  });

  describe('cadastro de uma chamada que acabou', () => {
    it('chamada nova tocando: o ATENDER vem antes do formulário', async () => {
      const { fixture, el, botao } = render(undefined, 1440);
      await emConversa(fixture);
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true });
      await fixture.whenStable();
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 44 });
      await fixture.whenStable();
      const atender = botao('ATENDER')!;
      const form = el.querySelector('[data-teste="cadastro-chamada"]')!;
      expect(atender).not.toBeNull();
      expect(form).not.toBeNull();
      expect(atender.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('chamada nova tocando com o formulário só com sugestão da IA: o formulário sai', async () => {
      const { fixture, el, botao } = render(undefined, 1440);
      await emConversa(fixture);
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      sip.ultima!.acabar({ atendida: true });
      await fixture.whenStable();
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 44 });
      await fixture.whenStable();
      expect(botao('ATENDER')).not.toBeNull();
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
    });

    it('fim com o formulário intocado: a coluna fecha na hora', async () => {
      const { fixture, painel } = render(undefined, 1440);
      await emConversa(fixture);
      expect(document.documentElement.style.getPropertyValue('--chamada-coluna')).toBe('380px');
      sip.ultima!.acabar({ atendida: true });
      await fixture.whenStable();
      expect(painel().classList.contains('hidden')).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--chamada-coluna')).toBe('0px');
    });

    it('prazo de 5 min: a coluna fecha e fica o aviso pequeno', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      await emConversa(fixture);
      store.marcarCadastroMexido();
      jest.useFakeTimers();
      try {
        sip.ultima!.acabar({ atendida: true });
        fixture.detectChanges();
        expect(painel().classList.contains('hidden')).toBe(false);
        jest.advanceTimersByTime(5 * 60_000);
        fixture.detectChanges();
        expect(painel().classList.contains('hidden')).toBe(true);
        expect(document.documentElement.style.getPropertyValue('--chamada-coluna')).toBe('0px');
        expect(el.querySelector('[data-teste="avisos-interfone"]')?.textContent).toContain(
          'O prazo para cadastrar esta visita terminou.',
        );
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('chamada do morador não mostra cadastro', async () => {
    const { fixture, el } = render();
    await emConversa(fixture, CHAMADA_MORADOR);
    expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
  });

  it('liga o store ao montar e desliga ao destruir', () => {
    const { fixture } = render();
    expect(api.hoje).toHaveBeenCalled();
    expect(store.ativo()).toBe(true);
    fixture.destroy();
    expect(store.ativo()).toBe(false);
  });

  it('módulo desligado: não desenha nada', () => {
    const { el } = render(() => api.hoje.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(el.querySelector('[data-painel-interfone]')).toBeNull();
    expect(el.textContent?.trim()).toBe('');
  });

  it('chamada tocando mostra a unidade, o motivo e ATENDER', async () => {
    const { fixture, el, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await fixture.whenStable();
    expect(el.textContent).toContain('Bloco A · Apto 106');
    expect(el.textContent).toContain('Morador não atendeu');
    expect(botao('ATENDER')).not.toBeNull();
    expect(botao('ABRIR PORTÃO')).toBeNull();
  });

  it.each([
    ['recusou', 'Morador recusou'],
    ['sem_app', 'Ninguém da unidade recebe chamadas'],
  ])('motivo %s', async (motivo, texto) => {
    const { fixture, el } = render();
    rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, motivo });
    await fixture.whenStable();
    expect(el.textContent).toContain(texto);
  });

  it('morador ligando mostra o nome e "Morador ligando"', async () => {
    const { fixture, el } = render();
    rt.emitir('interfone:chamada', CHAMADA_MORADOR);
    await fixture.whenStable();
    expect(el.textContent).toContain('Morador ligando');
    expect(el.textContent).toContain('Ana Souza');
  });

  it('ATENDER entra na chamada; em chamada de facial mostra ABRIR PORTÃO e ENCERRAR', async () => {
    const { fixture, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await fixture.whenStable();
    botao('ATENDER')!.click();
    await fixture.whenStable();
    expect(api.atender).toHaveBeenCalledWith(41);
    sip.ultima!.atender();
    await fixture.whenStable();
    expect(botao('ABRIR PORTÃO')).not.toBeNull();
    expect(botao('ENCERRAR')).not.toBeNull();
    botao('ABRIR PORTÃO')!.click();
    expect(api.abrir).toHaveBeenCalledWith(41);
  });

  it('o vídeo do facial usa o <video> do painel', async () => {
    const { fixture, el, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await fixture.whenStable();
    botao('ATENDER')!.click();
    await fixture.whenStable();
    const [, video, audio] = sip.entrar.mock.calls[0] as unknown as [unknown, HTMLVideoElement, HTMLAudioElement];
    expect(video).toBe(el.querySelector('video'));
    expect(audio).toBe(el.querySelector('audio'));
  });

  it('facial_portaria: toca como portão, mostra o vídeo, ABRIR PORTÃO e abre', async () => {
    const { fixture, el, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_PORTARIA);
    await fixture.whenStable();
    expect(el.textContent).toContain('Interfone · Portão');
    expect(el.textContent).toContain('Visitante chamou a portaria');
    expect(el.textContent).toContain('Portaria');
    botao('ATENDER')!.click();
    await fixture.whenStable();
    expect(api.atender).toHaveBeenCalledWith(43);
    const video = el.querySelector('video')!;
    expect(video.parentElement!.classList.contains('hidden')).toBe(false);
    sip.ultima!.atender();
    await fixture.whenStable();
    expect(botao('ABRIR PORTÃO')).not.toBeNull();
    botao('ABRIR PORTÃO')!.click();
    expect(api.abrir).toHaveBeenCalledWith(43);
  });

  describe('ligação do console para o facial (portaria_facial)', () => {
    async function ligadoAoFacial(f: { whenStable(): Promise<unknown> }) {
      store.iniciar();
      await f.whenStable();
      await store.ligarFacial(12, 'Facial principal');
      await f.whenStable();
    }

    it('chamando: título do facial, vídeo no painel e sem cadastro; atendeu: Abrir portão sem motivo', async () => {
      const { fixture, el, botao } = render();
      await ligadoAoFacial(fixture);
      expect(el.textContent).toContain('Interfone · Ligando para o facial');
      expect(el.textContent).toContain('Facial principal');
      expect(el.textContent).toContain('Chamando…');
      expect(el.querySelector('video')!.parentElement!.classList.contains('hidden')).toBe(false);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
      expect(botao('ABRIR PORTÃO')).toBeNull();

      sip.ultima!.atender();
      await fixture.whenStable();
      const abrir = botao('ABRIR PORTÃO') as HTMLButtonElement;
      expect(abrir).not.toBeNull();
      expect(abrir.disabled).toBe(false);
      expect(abrir.closest('[data-tela-bloqueado]')).not.toBeNull(); // a Prestare vendo a tela não abre portão
      expect(el.querySelector('input[type="radio"]')).toBeNull();
      expect(botao('MUDO')).not.toBeNull();
      expect(botao('ENCERRAR')).not.toBeNull();
      abrir.click();
      expect(api.abrir).toHaveBeenCalledWith(82);
    });

    it('"Iniciar cadastro" (01/12): aparece só com o facial atendido e abre o mesmo cadastro da chamada; com a escuta ativa, "IA ouvindo"', async () => {
      const { fixture, el, botao } = render();
      await ligadoAoFacial(fixture);
      expect(botao('INICIAR CADASTRO')).toBeNull();

      sip.ultima!.atender();
      rt.emitir('interfone:escuta', { id: 82, estado: 'ouvindo' });
      rt.emitir('interfone:sugestao', { id: 82, nome: 'Érica' });
      await fixture.whenStable();
      // Atrás do botão: o painel da ligação não ganha o formulário sozinho.
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
      const iniciar = botao('INICIAR CADASTRO') as HTMLButtonElement;
      expect(iniciar).not.toBeNull();

      iniciar.click();
      await fixture.whenStable();
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
      expect(el.querySelector('[data-teste="escuta"]')?.textContent).toContain('IA ouvindo');
      expect(botao('CADASTRAR E ABRIR PORTÃO')).not.toBeNull();
      expect(botao('INICIAR CADASTRO')).toBeNull();
    });

    it('faixa recolhida: o facial chamado e Abrir portão direto', async () => {
      const { fixture, el, botao } = render(undefined, 1024);
      await ligadoAoFacial(fixture);
      sip.ultima!.atender();
      await fixture.whenStable();
      botao('RECOLHER')!.click();
      await fixture.whenStable();
      const barra = el.querySelector('[data-teste="faixa-recolhida"]') as HTMLElement;
      expect(barra.textContent).toContain('Facial principal');
      expect(botao('ABRIR PORTÃO')!.closest('[data-tela-bloqueado]')).not.toBeNull(); // a Prestare vendo a tela não abre portão
      botao('ABRIR PORTÃO')!.click();
      expect(api.abrir).toHaveBeenCalledWith(82);
    });
  });

  it('chamada unidade_portaria não mostra ABRIR PORTÃO', async () => {
    const { fixture, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_MORADOR);
    await fixture.whenStable();
    botao('ATENDER')!.click();
    await fixture.whenStable();
    sip.ultima!.atender();
    await fixture.whenStable();
    expect(botao('ENCERRAR')).not.toBeNull();
    expect(botao('ABRIR PORTÃO')).toBeNull();
  });

  it('em conversa: a chamada em andamento vem primeiro, a outra tocando diz por que não dá para atender e o leitor de tela é avisado', async () => {
    const { el, fixture: f } = render();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    f.detectChanges();
    expect(el.querySelector('[data-teste="anuncio-interfone"]')?.textContent).toContain('Interfone tocando: Bloco A · Apto 106');
    await store.atender(41);
    rt.emitir('interfone:chamada', CHAMADA_MORADOR);
    f.detectChanges();
    const painel = el.querySelector('[data-teste="painel-interfone"]') as HTMLElement;
    const secoes = Array.from(painel.querySelectorAll('section')).filter((x) => !x.classList.contains('hidden'));
    expect(secoes[0].getAttribute('aria-label')).toBe('Chamada em andamento');
    expect(el.querySelector('[data-teste="motivo-ocupado"]')?.textContent).toContain('Encerre a chamada atual para atender.');
    expect(painel.className).toContain('z-[200]');
  });

  it('ENCERRAR desliga', async () => {
    const { fixture, botao } = render();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await fixture.whenStable();
    botao('ATENDER')!.click();
    await fixture.whenStable();
    botao('ENCERRAR')!.click();
    await fixture.whenStable();
    expect(api.encerrar).toHaveBeenCalledWith(41);
    expect(botao('ENCERRAR')).toBeNull();
  });

  it('microfone negado: aviso de que não vai receber chamadas', async () => {
    const { fixture, el } = render();
    store.microfoneNegado.set(true);
    await fixture.whenStable();
    expect(el.textContent).toContain('Você não vai receber chamadas do interfone');
  });

  it('som bloqueado: aviso clicável ativa o som', async () => {
    const { fixture, botao } = render();
    const toque = TestBed.inject(ToqueInterfone) as unknown as ToqueFalso;
    expect(botao('CLIQUE PARA ATIVAR O SOM DO INTERFONE')).toBeNull();
    toque.bloqueado.set(true);
    await fixture.whenStable();
    const aviso = botao('CLIQUE PARA ATIVAR O SOM DO INTERFONE');
    expect(aviso).not.toBeNull();
    aviso!.click();
    await fixture.whenStable();
    expect(toque.desbloquear).toHaveBeenCalled();
    expect(botao('CLIQUE PARA ATIVAR O SOM DO INTERFONE')).toBeNull();
  });

  describe('encaixe na tela', () => {
    it.each([[1440, 'coluna'], [1024, 'faixa'], [390, 'faixa']])('largura %i → modo %s', async (largura, modo) => {
      const { fixture, painel } = render(undefined, largura);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(painel().getAttribute('data-modo')).toBe(modo);
    });

    it('coluna desce a altura da faixa do suporte (--tela-faixa) e não fica por baixo dela', async () => {
      const { fixture, painel } = render(undefined, 1440);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(painel().classList).toContain('mt-[var(--tela-faixa,0px)]');
      expect(painel().classList).toContain('h-[calc(100vh-var(--tela-faixa,0px))]');
      expect(painel().classList).not.toContain('h-screen');
    });

    it('coluna: contêiner em fluxo (sem fixed) e escondido quando não há nada', async () => {
      const { fixture, painel } = render(undefined, 1440);
      await fixture.whenStable();
      expect(painel().classList).toContain('w-[380px]');
      expect(painel().classList).toContain('shrink-0');
      expect(painel().classList).toContain('flex-col');
      expect(painel().classList).not.toContain('fixed');
      expect(painel().classList).toContain('hidden');
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(painel().classList).not.toContain('hidden');
    });

    it('faixa: fixed embaixo; recolher deixa só portão, tempo, Abrir portão e Encerrar', async () => {
      const { fixture, el, botao, painel } = render(undefined, 1024);
      await emConversa(fixture);
      const p = painel();
      expect(p.classList).toContain('fixed');
      expect(p.classList).toContain('bottom-0');
      expect(p.classList).toContain('flex-col');
      expect(p.classList).toContain('z-[200]');
      expect(p.className).not.toMatch(/(^|\s)top-/);
      const alca = botao('RECOLHER')!;
      expect(alca.getAttribute('aria-expanded')).toBe('true');
      expect(botao('MUDO')).not.toBeNull();
      alca.click();
      await fixture.whenStable();
      expect(el.querySelector('video')!.parentElement!.classList).toContain('hidden');
      const barra = el.querySelector('[data-teste="faixa-recolhida"]') as HTMLElement;
      expect(barra.textContent).toContain('Portão Social');
      expect(barra.textContent).toContain('0:00');
      expect(botao('ABRIR PORTÃO')).not.toBeNull();
      expect(botao('ENCERRAR')).not.toBeNull();
      expect(botao('MUDO')).toBeNull();
      expect(botao('EXPANDIR')!.getAttribute('aria-expanded')).toBe('false');
      botao('ABRIR PORTÃO')!.click();
      expect(api.abrir).toHaveBeenCalledWith(41);
      botao('EXPANDIR')!.click();
      await fixture.whenStable();
      expect(botao('MUDO')).not.toBeNull();
      expect(el.querySelector('[data-teste="faixa-recolhida"]')).toBeNull();
    });

    it('coluna não tem alça de recolher', async () => {
      const { fixture, botao } = render(undefined, 1440);
      await emConversa(fixture);
      expect(botao('RECOLHER')).toBeNull();
    });

    it('a próxima chamada abre expandida', async () => {
      const { fixture, botao } = render(undefined, 1024);
      await emConversa(fixture);
      botao('RECOLHER')!.click();
      await fixture.whenStable();
      botao('ENCERRAR')!.click();
      await fixture.whenStable();
      await emConversa(fixture, CHAMADA_PORTARIA);
      expect(botao('RECOLHER')).not.toBeNull();
      expect(botao('MUDO')).not.toBeNull();
    });

    it('virar a largura com a página aberta troca o modo (callback do matchMedia grava em signal)', async () => {
      const { fixture, painel } = render(undefined, 1440);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(painel().getAttribute('data-modo')).toBe('coluna');
      tela.virar(900);
      await fixture.whenStable();
      expect(painel().getAttribute('data-modo')).toBe('faixa');
      expect(painel().classList).toContain('fixed');
      tela.virar(1200);
      await fixture.whenStable();
      expect(painel().getAttribute('data-modo')).toBe('coluna');
      fixture.destroy();
      expect(tela.ouvintes()).toBe(0);
    });

    it('anúncio do leitor de tela continua no DOM com o painel escondido', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      await fixture.whenStable();
      expect(painel().classList).toContain('hidden');
      const anuncio = el.querySelector('[data-teste="anuncio-interfone"]') as HTMLElement;
      expect(anuncio).not.toBeNull();
      expect(painel().contains(anuncio)).toBe(false);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(anuncio.textContent).toContain('Interfone tocando');
    });
  });

  describe('avisos soltos e espaço da coluna', () => {
    afterEach(() => document.documentElement.style.removeProperty('--chamada-coluna'));

    it('só som bloqueado (>= 1100 px): coluna escondida e aviso pequeno fixo no topo à direita', async () => {
      const { fixture, painel, botao } = render(undefined, 1440);
      const toque = TestBed.inject(ToqueInterfone) as unknown as ToqueFalso;
      toque.bloqueado.set(true);
      await fixture.whenStable();
      expect(painel().classList).toContain('hidden');
      const avisos = fixture.nativeElement.querySelector('[data-teste="avisos-interfone"]') as HTMLElement;
      expect(avisos.classList).toContain('fixed');
      expect(avisos.classList).toContain('z-[200]');
      expect(avisos.classList).toContain('right-4');
      expect(painel().contains(avisos)).toBe(false);
      expect(avisos.contains(botao('CLIQUE PARA ATIVAR O SOM DO INTERFONE'))).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--chamada-coluna')).toBe('0px');
    });

    it('só central desconectada / microfone negado: não abre a coluna, aviso fica solto', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      store.microfoneNegado.set(true);
      await fixture.whenStable();
      expect(painel().classList).toContain('hidden');
      const avisos = el.querySelector('[data-teste="avisos-interfone"]') as HTMLElement;
      expect(avisos.textContent).toContain('Você não vai receber chamadas do interfone');
    });

    it('avisos soltos descem a altura da faixa do suporte (--tela-faixa) nos dois tamanhos', async () => {
      const { fixture, el } = render(undefined, 1440);
      store.microfoneNegado.set(true);
      await fixture.whenStable();
      const avisos = el.querySelector('[data-teste="avisos-interfone"]') as HTMLElement;
      expect(avisos.classList).toContain('top-[calc(64px+var(--tela-faixa,0px))]');
      expect(avisos.classList).toContain('min-[900px]:top-[calc(0.75rem+var(--tela-faixa,0px))]');
      expect(avisos.classList).not.toContain('top-[64px]');
    });

    it('publica a altura dos avisos soltos (--avisos-interfone) para os do Monitoramento ficarem abaixo', async () => {
      const altura = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(66);
      const { fixture } = render(undefined, 1440);
      const raiz = document.documentElement.style;
      store.microfoneNegado.set(true);
      await fixture.whenStable();
      expect(raiz.getPropertyValue('--avisos-interfone')).toBe('78px');
      store.microfoneNegado.set(false);
      await fixture.whenStable();
      expect(raiz.getPropertyValue('--avisos-interfone')).toBe('');
      altura.mockRestore();
    });

    it('só erro (ex.: falhou ligar): não abre a coluna', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      store.erro.set('Não foi possível ligar para a unidade.');
      await fixture.whenStable();
      expect(painel().classList).toContain('hidden');
      expect((el.querySelector('[data-teste="avisos-interfone"]') as HTMLElement).textContent).toContain('Não foi possível ligar');
    });

    it('coluna: relative z-[200] e --chamada-coluna = 380px só enquanto aparece; limpa ao destruir', async () => {
      const { fixture, painel } = render(undefined, 1440);
      const raiz = document.documentElement.style;
      await fixture.whenStable();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('0px');
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(painel().classList).toContain('relative');
      expect(painel().classList).toContain('z-[200]');
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('380px');
      store.erro.set('Falhou.');
      await fixture.whenStable();
      const avisos = fixture.nativeElement.querySelector('[data-teste="avisos-interfone"]') as HTMLElement;
      expect(avisos.getAttribute('style')).toContain('396px + var(--ajuda-coluna'); // à esquerda da coluna, não por cima dela
      tela.virar(1024);
      await fixture.whenStable();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('0px');
      tela.virar(1440);
      await fixture.whenStable();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('380px');
      fixture.destroy();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('');
    });

    it('alça da faixa tem aria-label e aria-controls', async () => {
      const { fixture, botao, painel } = render(undefined, 1024);
      await emConversa(fixture);
      const alca = botao('RECOLHER')!;
      expect(alca.getAttribute('aria-label')).toBe('Recolher chamada');
      const alvo = alca.getAttribute('aria-controls')!;
      expect(painel().querySelector('#' + alvo)).not.toBeNull();
      alca.click();
      await fixture.whenStable();
      expect(botao('EXPANDIR')!.getAttribute('aria-label')).toBe('Expandir chamada');
    });
  });

  describe('alerta urgente da IA (R-emerg)', () => {
    it('aparece destacado, persiste até fechar, leva à chamada e não abre a coluna', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      rt.emitir('alerta:novo', { id: 9, descricao: 'Emergência no Bloco A', urgente: true, tocar: true, id_chamada: 41 });
      await fixture.whenStable();
      const card = el.querySelector('[data-teste="alerta-urgente"]') as HTMLElement;
      expect(card.textContent).toContain('Emergência no Bloco A');
      expect(painel().classList).toContain('hidden');
      const router = TestBed.inject(Router);
      const ir = jest.spyOn(router, 'navigate').mockResolvedValue(true);
      (el.querySelector('[data-teste="ver-chamada-alerta"]') as HTMLButtonElement).click();
      expect(ir).toHaveBeenCalledWith(['/interfone'], { queryParams: { chamada: 41 } });
      await fixture.whenStable();
      expect(el.querySelector('[data-teste="alerta-urgente"]')).not.toBeNull(); // continua até o porteiro fechar
      (el.querySelector('[data-teste="fechar-alerta"]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(el.querySelector('[data-teste="alerta-urgente"]')).toBeNull();
    });

    it('sem id_chamada não há atalho', async () => {
      const { fixture, el } = render(undefined, 1440);
      rt.emitir('alerta:novo', { id: 9, descricao: 'Emergência', urgente: true });
      await fixture.whenStable();
      expect(el.querySelector('[data-teste="ver-chamada-alerta"]')).toBeNull();
    });
  });

  describe('faixa com modal ou gaveta aberto (1093 x 650)', () => {
    afterEach(() => {
      document.documentElement.style.removeProperty('--chamada-faixa');
      document.documentElement.style.removeProperty('--chamada-coluna');
      document.body.querySelectorAll('.ps-modal').forEach((n) => n.remove());
    });

    function abrirModal(): HTMLElement {
      const m = document.createElement('div');
      m.className = 'ps-modal';
      document.body.appendChild(m);
      m.classList.add('on');
      return m;
    }

    it('chamada em andamento + modal aberto: recolhe na barra mínima e publica --chamada-faixa para subir o modal e os toasts', async () => {
      const { fixture, el, painel } = render(undefined, 1093);
      await emConversa(fixture);
      const raiz = document.documentElement.style;
      expect(el.querySelector('[data-teste="faixa-recolhida"]')).toBeNull();
      abrirModal();
      await new Promise((r) => setTimeout(r, 0));
      await fixture.whenStable();
      expect(painel().getAttribute('data-modo')).toBe('faixa');
      expect(el.querySelector('[data-teste="faixa-recolhida"]')).not.toBeNull();
      expect(parseInt(raiz.getPropertyValue('--chamada-faixa'), 10)).toBeGreaterThan(0);
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('0px');
      fixture.destroy();
      expect(raiz.getPropertyValue('--chamada-faixa')).toBe('');
    });

    it('sem chamada o --chamada-faixa é 0px e o modal não recolhe nada', async () => {
      const { fixture } = render(undefined, 1093);
      await fixture.whenStable();
      abrirModal();
      await new Promise((r) => setTimeout(r, 0));
      await fixture.whenStable();
      expect(document.documentElement.style.getPropertyValue('--chamada-faixa')).toBe('0px');
    });

    it('a coluna (>= 1100 px) não publica altura de faixa', async () => {
      const { fixture } = render(undefined, 1440);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await fixture.whenStable();
      expect(document.documentElement.style.getPropertyValue('--chamada-faixa')).toBe('0px');
    });
  });

  describe('Task 7b: ligação hospedada no painel Liberar', () => {
    const PRE = { nome: 'Érica Lima', cpf: null, id_apartamento: null, tipo: 'visita' as const };

    it('coluna (1440): enquanto hospedada não mostra a chamada nem o cadastro e não ocupa espaço; devolvida, mostra tudo', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      const raiz = document.documentElement.style;
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      await fixture.whenStable();
      expect(store.cadastro()?.chamada.id).toBe(82);
      expect(painel().classList.contains('hidden')).toBe(true);
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(true);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('0px');
      // O <video> e o <audio> continuam no DOM (o store os registrou uma vez).
      expect(el.querySelector('video')).not.toBeNull();
      expect(el.querySelector('audio')).not.toBeNull();

      store.devolverAoPainelGlobal(null);
      await fixture.whenStable();
      expect(painel().classList.contains('hidden')).toBe(false);
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(false);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
      expect(raiz.getPropertyValue('--chamada-coluna')).toBe('380px');
    });

    it('faixa (1024): hospedada não publica altura nem mostra a barra recolhida', async () => {
      const { fixture, el } = render(undefined, 1024);
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      await fixture.whenStable();
      expect(document.documentElement.style.getPropertyValue('--chamada-faixa')).toBe('0px');
      expect(el.querySelector('[data-teste="faixa-recolhida"]')).toBeNull();
      expect(el.querySelector('[aria-controls="painel-interfone-chamada"]')).toBeNull();
    });

    it('Fix wave A1: cadastro de outra chamada (janela de 5 min) continua no painel global com a ligação hospedada', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      await emConversa(fixture);
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true });
      await fixture.whenStable();
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      await fixture.whenStable();
      expect(store.cadastro()?.chamada.id).toBe(41);
      expect(painel().classList.contains('hidden')).toBe(false);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).not.toBeNull();
      // A ligação hospedada continua fora daqui.
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(true);
    });

    it('spec 15/12: hospedada pelo Delivery não aparece nem o cadastro escondido, também depois do fim', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      await store.ligarFacialNoDelivery(12, 'Facial principal');
      sip.ultima!.atender();
      await fixture.whenStable();
      expect(store.cadastroHospedado()?.chamada.id).toBe(store.emChamada()?.id);
      expect(store.donoDaHospedagem()).toBe('delivery');
      expect(painel().classList.contains('hidden')).toBe(true);
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(true);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
      expect(document.documentElement.style.getPropertyValue('--chamada-coluna')).toBe('0px');

      // A ligação termina dentro do Delivery: o escondido fica (vínculo) e continua fora daqui.
      sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
      await fixture.whenStable();
      expect(store.cadastro()?.chamada.id).toBe(82);
      expect(painel().classList.contains('hidden')).toBe(true);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
    });

    it('spec 15/12: devolvida pelo Delivery com a ligação viva, o painel global mostra a ligação sem o cadastro escondido', async () => {
      const { fixture, el, painel } = render(undefined, 1440);
      await store.ligarFacialNoDelivery(12, 'Facial principal');
      sip.ultima!.atender();
      await fixture.whenStable();
      store.devolverAoPainelGlobal(null);
      await fixture.whenStable();
      expect(painel().classList.contains('hidden')).toBe(false);
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(false);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
      expect(el.querySelector('[data-teste="iniciar-cadastro"]')).not.toBeNull();
    });

    it('hospedada e outra chamada tocando: o painel aparece só com o toque', async () => {
      const { fixture, el, painel, botao } = render(undefined, 1440);
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      await fixture.whenStable();
      expect(painel().classList.contains('hidden')).toBe(false);
      expect(botao('ATENDER')).not.toBeNull();
      expect(el.querySelector('#painel-interfone-chamada')!.classList.contains('hidden')).toBe(true);
      expect(el.querySelector('[data-teste="cadastro-chamada"]')).toBeNull();
    });
  });
});

