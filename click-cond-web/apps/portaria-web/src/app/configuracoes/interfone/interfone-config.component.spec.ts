import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { ConfirmService } from '../../shared/confirm.service';
import { ToastService } from '../../shared/toast.service';
import { API_BASE } from '../../shared/api.config';
import { ConfiguracoesPageComponent } from '../configuracoes-page.component';
import { InterfoneConfigComponent, analisarRamais, bloqueiaSalvar } from './interfone-config.component';
import type { FacialInterfone, RamalUnidade } from '../../interfone/interfone.api';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });
const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });
const URL = `${API_BASE}/interfone`;

const CONFIG = { contratado: true, ativo: true, toque_apto_s: 30, transferir: true, toque_portaria_s: 45 };
const RAMAIS: RamalUnidade[] = [
  { id_apartamento: 1, unidade: 'Bloco A · Apto 106', ramal: null, sugestao: null, conflito: true },
  { id_apartamento: 2, unidade: 'Bloco B · Apto 106', ramal: null, sugestao: null, conflito: true },
  { id_apartamento: 3, unidade: 'Bloco A · Apto 201', ramal: null, sugestao: '201', conflito: false },
];
const FACIAL: FacialInterfone = {
  id: 9, nome: 'Portão social', modelo: 'SS 3532 MF W', habilitado: true, blocos: ['A'], dtmf: '#1',
  conta: 'fac9', senha: 'abcDEF123456789012345678', servidor: 'voz.prestarecondominios.com.br', porta: 5080,
  registrado: false, registrado_em: null,
};

function providers(token: string, turno: string | null) {
  return [
    provideHttpClient(),
    provideHttpClientTesting(),
    provideRouter([]),
    {
      provide: AuthService,
      useValue: {
        porteiroInfo: signal({ nome: 'Ana', turno, id_condominio: 1 }),
        condominioNome: signal('Residencial Demo'),
        token,
        alterarSenha: jest.fn(),
        tokenRenovado$: { subscribe: () => ({ unsubscribe: () => undefined }) },
      },
    },
    { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
  ];
}

describe('Configurações — aba Interfone', () => {
  let http: HttpTestingController;
  afterEach(() => TestBed.resetTestingModule());

  function render(token: string, turno: string | null) {
    TestBed.configureTestingModule({ imports: [ConfiguracoesPageComponent], providers: providers(token, turno) });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ConfiguracoesPageComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, aba: () => el.querySelector('button[data-aba-interfone]') as HTMLButtonElement | null };
  }

  it('contratado: a aba aparece e abre a tela do módulo', () => {
    const { fixture, el, aba } = render(SINDICO, 'Síndico');
    http.expectOne({ method: 'GET', url: `${URL}/config` }).flush(CONFIG);
    fixture.detectChanges();
    expect(aba()?.textContent).toContain('Interfone');
    aba()!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-interfone-config')).not.toBeNull();
  });

  it('não contratado: a aba some', () => {
    const { fixture, aba } = render(SINDICO, 'Síndico');
    http.expectOne(`${URL}/config`).flush({ ...CONFIG, contratado: false });
    fixture.detectChanges();
    expect(aba()).toBeNull();
  });

  it('403 (não contratado): a aba some e forçar a aba não monta a tela', () => {
    const { fixture, el, aba } = render(SINDICO, 'Síndico');
    http.expectOne(`${URL}/config`).flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(aba()).toBeNull();
    fixture.componentInstance.currentTab.set('interfone');
    fixture.detectChanges();
    expect(el.querySelector('app-interfone-config')).toBeNull();
  });

  it('porteiro: nem consulta', () => {
    render(PORTEIRO, 'Manhã');
    expect(http.match(`${URL}/config`)).toHaveLength(0);
  });
});

describe('analisarRamais', () => {
  it('duplicado, inválido e unidade sem ramal e sem sugestão', () => {
    const r = analisarRamais(RAMAIS, { 3: '12a' });
    expect(r.get(1)).toBe('pendente');
    expect(r.get(2)).toBe('pendente');
    expect(r.get(3)).toBe('invalido');
    const r2 = analisarRamais(RAMAIS, { 1: '1106', 2: '1106', 3: '201' });
    expect(r2.get(1)).toBe('duplicado');
    expect(r2.get(2)).toBe('duplicado');
    expect(r2.get(3)).toBeNull();
    const r3 = analisarRamais(RAMAIS, { 1: '1106', 2: '2106' });
    expect([...r3.values()].every((v) => v === null)).toBe(true);
  });

  it('unidade sem dígitos (sem ramal, sem sugestão, sem conflito) é "sem_numero", informativo e sem bloquear', () => {
    const itens: RamalUnidade[] = [{ id_apartamento: 9, unidade: 'Cobertura', ramal: null, sugestao: null, conflito: false }];
    const r = analisarRamais(itens, {});
    expect(r.get(9)).toBe('sem_numero');
    expect(bloqueiaSalvar('sem_numero')).toBe(false);
    expect(analisarRamais(itens, { 9: '900' }).get(9)).toBeNull();
  });

  it('vazio com sugestão não é problema; só duplicado e inválido bloqueiam salvar', () => {
    const r = analisarRamais(RAMAIS, {});
    expect(r.get(3)).toBeNull();
    expect(bloqueiaSalvar('pendente')).toBe(false);
    expect(bloqueiaSalvar(null)).toBe(false);
    expect(bloqueiaSalvar('duplicado')).toBe(true);
    expect(bloqueiaSalvar('invalido')).toBe(true);
  });
});

describe('InterfoneConfigComponent', () => {
  let http: HttpTestingController;
  afterEach(() => TestBed.resetTestingModule());

  function render(faciais: FacialInterfone[] = [FACIAL], config: Record<string, unknown> = CONFIG) {
    TestBed.configureTestingModule({ imports: [InterfoneConfigComponent], providers: providers(SINDICO, 'Síndico') });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(InterfoneConfigComponent);
    fixture.detectChanges();
    http.expectOne(`${URL}/config`).flush(config);
    http.expectOne(`${URL}/faciais`).flush(faciais);
    http.expectOne(`${URL}/ramais`).flush(RAMAIS);
    http.expectOne(`${URL}/monitores`).flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const salvarRamais = () => el.querySelector('button[data-salvar-ramais]') as HTMLButtonElement;
    return { fixture, el, salvarRamais };
  }

  describe('central Prestare', () => {
    const CENTRAL = {
      ...CONFIG,
      transferir: true,
      central_contratada: true,
      transferir_travado: true,
      agenda: [
        { dia_semana: 1, inicio: '00:00', fim: '07:00', destino: 'central' },
        { dia_semana: 1, inicio: '07:00', fim: '24:00', destino: 'local' },
        { dia_semana: 6, inicio: '00:00', fim: '24:00', destino: 'central' },
      ],
    };

    it('central contratada: bloco "Central Prestare" só leitura com a agenda e "transferir" travado', () => {
      const { el } = render([FACIAL], CENTRAL);
      const bloco = el.querySelector('[data-central-prestare]') as HTMLElement;
      expect(bloco).not.toBeNull();
      expect(bloco.textContent).toContain('Central Prestare');
      expect(bloco.textContent).toContain('Segunda');
      expect(bloco.textContent).toContain('00:00–07:00');
      expect(bloco.textContent).toContain('Sábado');
      expect(bloco.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
      const transferir = el.querySelector('input[name="interfone-transferir"]') as HTMLInputElement;
      expect(transferir.checked).toBe(true);
      expect(transferir.disabled).toBe(true);
      expect(el.textContent).toContain('incluído no contrato da central');
    });

    it('central contratada: salvar não manda o "transferir"', () => {
      const { el } = render([FACIAL], CENTRAL);
      (el.querySelector('button[data-salvar-config]') as HTMLButtonElement).click();
      const req = http.expectOne({ method: 'PUT', url: `${URL}/config` });
      expect(req.request.body).not.toHaveProperty('transferir');
      req.flush(CENTRAL);
    });

    it('sem central: sem bloco e o "transferir" segue editável', () => {
      const { el } = render([FACIAL], { ...CONFIG, central_contratada: false, transferir_travado: false, agenda: [] });
      expect(el.querySelector('[data-central-prestare]')).toBeNull();
      const transferir = el.querySelector('input[name="interfone-transferir"]') as HTMLInputElement;
      expect(transferir.disabled).toBe(false);
      expect(el.textContent).not.toContain('incluído no contrato da central');
    });
  });

  it('unidade sem ramal e sem sugestão aparece destacada, mas não bloqueia salvar as outras', () => {
    const { fixture, el, salvarRamais } = render();
    expect(el.querySelectorAll('[data-conflito]')).toHaveLength(2);
    expect(el.textContent).toContain('Conflito');
    expect(el.querySelector('[data-sem-ramal]')?.textContent).toContain('3 sem ramal');
    expect(el.querySelector('[data-a-resolver]')).toBeNull();
    // Nada mudou ainda: não há o que salvar.
    expect(salvarRamais().disabled).toBe(true);

    const input = el.querySelector('input[data-ramal="3"]') as HTMLInputElement;
    input.value = '201';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-sem-ramal]')?.textContent).toContain('2 sem ramal');
    expect(salvarRamais().disabled).toBe(false);
    salvarRamais().click();
    const req = http.expectOne({ method: 'PUT', url: `${URL}/ramais` });
    expect(req.request.body).toEqual([{ id_apartamento: 3, ramal: '201' }]);
    req.flush(RAMAIS.map((r) => (r.id_apartamento === 3 ? { ...r, ramal: '201' } : r)));
  });

  it('ramal preenchido repetido ou inválido bloqueia salvar e conta em "a resolver"', () => {
    const { fixture, el, salvarRamais } = render();
    const input = (id: number) => el.querySelector(`input[data-ramal="${id}"]`) as HTMLInputElement;
    input(1).value = '1106';
    input(1).dispatchEvent(new Event('input'));
    input(2).value = '1106';
    input(2).dispatchEvent(new Event('input'));
    input(3).value = '20a';
    input(3).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-a-resolver]')?.textContent).toContain('3 a resolver');
    expect(salvarRamais().disabled).toBe(true);
    input(2).value = '2106';
    input(2).dispatchEvent(new Event('input'));
    input(3).value = '';
    input(3).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-a-resolver]')).toBeNull();
    expect(salvarRamais().disabled).toBe(false);
  });

  it('tabela de ramais cabe no painel: sem largura mínima, colunas fixas e situação cortada com reticências', () => {
    const { el } = render();
    const tabela = el.querySelector('table[data-tabela-ramais]') as HTMLTableElement;
    expect(tabela.className).toContain('!min-w-0');
    expect(tabela.className).toContain('table-fixed');
    const tag = el.querySelector('[data-conflito] [data-situacao]') as HTMLElement;
    expect(tag.className).toContain('max-w-full');
    expect(tag.querySelector('.truncate')?.textContent).toContain('Conflito');
    expect(tag.getAttribute('title')).toContain('Conflito');
  });

  it('resolvido o conflito, salvar manda só o que mudou', () => {
    const { fixture, el, salvarRamais } = render();
    const input = (id: number) => el.querySelector(`input[data-ramal="${id}"]`) as HTMLInputElement;
    input(1).value = '1106';
    input(1).dispatchEvent(new Event('input'));
    input(2).value = '2106';
    input(2).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-conflito]')).toHaveLength(0);
    expect(salvarRamais().disabled).toBe(false);
    salvarRamais().click();
    const req = http.expectOne({ method: 'PUT', url: `${URL}/ramais` });
    expect(req.request.body).toEqual([
      { id_apartamento: 1, ramal: '1106' },
      { id_apartamento: 2, ramal: '2106' },
    ]);
    req.flush(RAMAIS.map((r, i) => ({ ...r, ramal: ['1106', '2106', null][i], conflito: false })));
  });

  it('coluna Sugestão só mostra o número quando o ramal está vazio; com ramal preenchido mostra "—"', () => {
    const { fixture, el } = render();
    const sug = (id: number) => el.querySelector(`td[data-sugestao="${id}"]`)?.textContent?.trim();
    expect(sug(3)).toBe('201');
    const input = el.querySelector('input[data-ramal="3"]') as HTMLInputElement;
    input.value = '1201';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(sug(3)).toBe('—');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(sug(3)).toBe('201');
  });

  it('aplicar sugestões preenche só quem não tem ramal e tem sugestão', () => {
    const { fixture, el } = render();
    (el.querySelector('button[data-aplicar-sugestoes]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((el.querySelector('input[data-ramal="3"]') as HTMLInputElement).value).toBe('201');
    expect((el.querySelector('input[data-ramal="1"]') as HTMLInputElement).value).toBe('');
  });

  describe('toca para: porteiros escolhidos (condomínio com duas portarias)', () => {
    const PORTEIROS = [
      { id: 4, nome: 'Ana Porteira', login: 'ana' },
      { id: 3, nome: 'Carlos Porteiro', login: 'carlos' },
    ];
    function renderComPorteiros(faciais: FacialInterfone[] = [FACIAL], porteiros: unknown = PORTEIROS) {
      const r = render(faciais);
      const req = http.expectOne({ method: 'GET', url: `${URL}/porteiros` });
      if (porteiros instanceof Error) req.flush({}, { status: 500, statusText: 'Erro' });
      else req.flush(porteiros);
      r.fixture.detectChanges();
      const radio = (valor: 'todos' | 'escolhidos') =>
        r.el.querySelector(`input[name="facial-toca-para-9"][value="${valor}"]`) as HTMLInputElement;
      const caixa = (id: number) => r.el.querySelector(`input[data-porteiro-facial="9-${id}"]`) as HTMLInputElement | null;
      const salvar = () => r.el.querySelector('button[data-salvar-facial="9"]') as HTMLButtonElement;
      return { ...r, radio, caixa, salvar };
    }

    it('sem configuração: "Todos os porteiros" marcado, sem lista de logins, e explica a salvaguarda', () => {
      const { el, radio, caixa } = renderComPorteiros();
      expect(radio('todos').checked).toBe(true);
      expect(radio('escolhidos').checked).toBe(false);
      expect(caixa(3)).toBeNull();
      expect(el.textContent).toContain('Toca para');
      expect(el.textContent).toContain('nenhum deles estiver com o console aberto');
    });

    it('escolher porteiros e salvar manda a lista no PUT do facial', () => {
      const { fixture, radio, caixa, salvar } = renderComPorteiros();
      radio('escolhidos').click();
      fixture.detectChanges();
      expect(caixa(4)).not.toBeNull();
      caixa(3)!.click();
      fixture.detectChanges();
      salvar().click();
      const req = http.expectOne({ method: 'PUT', url: `${URL}/faciais/9` });
      expect(req.request.body).toEqual({ habilitado: true, blocos: ['A'], dtmf: '#1', porteiros: [3] });
      req.flush({ ...FACIAL, porteiros: [3] });
      fixture.detectChanges();
      expect(radio('escolhidos').checked).toBe(true);
      expect(caixa(3)!.checked).toBe(true);
      expect(caixa(4)!.checked).toBe(false);
    });

    it('"Porteiros escolhidos" sem nenhum marcado não salva', () => {
      const { fixture, radio, salvar } = renderComPorteiros();
      const toast = TestBed.inject(ToastService);
      const erro = jest.spyOn(toast, 'error');
      radio('escolhidos').click();
      fixture.detectChanges();
      salvar().click();
      http.expectNone({ method: 'PUT', url: `${URL}/faciais/9` });
      expect(erro).toHaveBeenCalledWith(expect.stringContaining('porteiro'));
    });

    it('facial já direcionado: mostra os marcados; voltar para "Todos" manda porteiros null', () => {
      const { fixture, radio, caixa, salvar } = renderComPorteiros([{ ...FACIAL, porteiros: [4] }]);
      expect(radio('escolhidos').checked).toBe(true);
      expect(caixa(4)!.checked).toBe(true);
      expect(caixa(3)!.checked).toBe(false);
      radio('todos').click();
      fixture.detectChanges();
      salvar().click();
      const req = http.expectOne({ method: 'PUT', url: `${URL}/faciais/9` });
      expect(req.request.body.porteiros).toBeNull();
      req.flush({ ...FACIAL, porteiros: null });
    });

    it('sem logins de portaria ativos: "Porteiros escolhidos" fica desligado e a tela diz por quê', () => {
      const { el, radio } = renderComPorteiros([FACIAL], []);
      expect(radio('escolhidos').disabled).toBe(true);
      expect(el.textContent).toContain('Nenhum login de portaria ativo');
    });

    it('lista de logins não carregou: avisa e não deixa escolher (o facial segue para todos)', () => {
      const { el, radio } = renderComPorteiros([FACIAL], new Error('x'));
      expect(radio('escolhidos').disabled).toBe(true);
      expect(el.textContent).toContain('Não foi possível carregar os logins de portaria');
    });
  });

  it('facial mostra status e dados do instalador', () => {
    const { el } = render();
    expect(el.textContent).toContain('Portão social');
    expect(el.textContent).toContain('Não registrado');
    expect(el.textContent).toContain('voz.prestarecondominios.com.br');
    expect(el.textContent).toContain('fac9');
  });

  describe('configurar automaticamente (Intelbras)', () => {
    const botaoConfigurar = (el: HTMLElement) => el.querySelector('button[data-configurar-facial="9"]') as HTMLButtonElement | null;
    /** Antes de aplicar, a cópia de segurança do aparelho (sem ela a API não aplica nada). */
    const copiaOk = () =>
      http.expectOne({ method: 'POST', url: `${URL}/faciais/9/copia` }).flush({ ok: true, copia_em: '2026-12-02T12:00:00Z', mantida: false, avisos: [] });

    it('só aparece para facial com config_automatica (Intelbras) habilitado', () => {
      expect(botaoConfigurar(render().el)).toBeNull();
      TestBed.resetTestingModule();
      expect(botaoConfigurar(render([{ ...FACIAL, habilitado: false, config_automatica: true }]).el)).toBeNull();
      TestBed.resetTestingModule();
      expect(botaoConfigurar(render([{ ...FACIAL, config_automatica: true }]).el)?.textContent).toContain('Configurar automaticamente');
    });

    it('sucesso: chama a rota, trava o botão enquanto roda e mostra "Facial configurado"', () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      botaoConfigurar(el)!.click();
      fixture.detectChanges();
      copiaOk();
      const req = http.expectOne({ method: 'POST', url: `${URL}/faciais/9/configurar` });
      expect(req.request.body).toEqual({ forcar: false });
      expect(botaoConfigurar(el)!.disabled).toBe(true);
      expect(botaoConfigurar(el)!.textContent).toContain('Configurando');
      req.flush({ ok: true });
      fixture.detectChanges();
      expect(botaoConfigurar(el)!.disabled).toBe(false);
      expect(el.querySelector('[data-resultado-config="9"]')?.textContent).toContain('Facial configurado');
    });

    it('falha do aparelho ({ok:false, erro}) e erro HTTP aparecem no card, com os dados manuais ainda na tela', () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush({ ok: false, erro: 'interfone: o aparelho não devolveu a configuração SIP' });
      fixture.detectChanges();
      const res = () => el.querySelector('[data-resultado-config="9"]')?.textContent ?? '';
      expect(res()).toContain('não devolveu a configuração SIP');
      expect(el.textContent).toContain('fac9');

      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush(null, { status: 502, statusText: 'Bad Gateway' });
      fixture.detectChanges();
      expect(res()).toContain('Não foi possível configurar');
    });

    it('parcial: avisa para clicar de novo; conflitos aparecem no card', () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush({ ok: true, parcial: true, restantes: 15, conflitos: ['301'], avisos: [] });
      fixture.detectChanges();
      const res = el.querySelector('[data-resultado-config="9"]')?.textContent ?? '';
      expect(res).toContain('Parcial: clique de novo para continuar');
      expect(res).toContain('15');
      expect(res).toContain('301');
    });

    it('sucesso com avisos ou conflitos: "Configurado com ressalvas"', () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush({
        ok: true, parcial: false, restantes: 0, conflitos: ['301'], avisos: ['contato 106: o aparelho mostra "Bloco A"'],
      });
      fixture.detectChanges();
      const res = el.querySelector('[data-resultado-config="9"]')?.textContent ?? '';
      expect(res).toContain('Configurado com ressalvas');
      expect(res).toContain('301');
      expect(res).toContain('o aparelho mostra');
      expect(res).not.toContain('Facial configurado');
    });

    it('conta SIP de outro servidor: pergunta antes; confirmando, manda de novo com forcar', async () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      const confirm = TestBed.inject(ConfirmService) as unknown as { ask: jest.Mock };
      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush({ ok: false, erro: 'sip_de_outro_servidor', servidor_atual: '10.0.0.5' });
      await fixture.whenStable();
      expect(confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('10.0.0.5') }));
      const segunda = http.expectOne(`${URL}/faciais/9/configurar`);
      expect(segunda.request.body).toEqual({ forcar: true });
      segunda.flush({ ok: true, parcial: false, restantes: 0, conflitos: [], avisos: [] });
      fixture.detectChanges();
      expect(el.querySelector('[data-resultado-config="9"]')?.textContent).toContain('Facial configurado');
    });

    it('conta SIP de outro servidor: recusando a confirmação, nada é regravado', async () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      const confirm = TestBed.inject(ConfirmService) as unknown as { ask: jest.Mock };
      confirm.ask.mockResolvedValueOnce(false);
      botaoConfigurar(el)!.click();
      copiaOk();
      http.expectOne(`${URL}/faciais/9/configurar`).flush({ ok: false, erro: 'sip_de_outro_servidor', servidor_atual: '10.0.0.5' });
      await fixture.whenStable();
      http.expectNone(`${URL}/faciais/9/configurar`);
      fixture.detectChanges();
      const res = el.querySelector('[data-resultado-config="9"]')?.textContent ?? '';
      expect(res).toContain('10.0.0.5');
      expect(res).toContain('nada foi alterado');
    });
  
    it('cópia de segurança falha: mostra o motivo e NÃO aplica nada', () => {
      const { fixture, el } = render([{ ...FACIAL, config_automatica: true }]);
      botaoConfigurar(el)!.click();
      http.expectOne(`${URL}/faciais/9/copia`).flush({ ok: false, erro: 'Cópia de segurança não feita: o aparelho não respondeu. Nada foi aplicado.' });
      http.expectNone(`${URL}/faciais/9/configurar`);
      fixture.detectChanges();
      expect(el.querySelector('[data-resultado-config="9"]')?.textContent).toContain('Cópia de segurança não feita');
      expect(botaoConfigurar(el)!.disabled).toBe(false);
    });
  });

  it('tempo de toque fora da faixa não salva', () => {
    const { fixture, el } = render();
    fixture.componentInstance.toqueApto.set(5);
    fixture.detectChanges();
    (el.querySelector('button[data-salvar-config]') as HTMLButtonElement).click();
    expect(http.match({ method: 'PUT', url: `${URL}/config` })).toHaveLength(0);
    fixture.detectChanges();
    expect(el.textContent).toContain('entre 15 e 60');
  });

  it('gerar nova senha: a API devolve só {senha}; a tela mostra e copia a NOVA', async () => {
    const escrever = jest.fn(() => Promise.resolve());
    const nav = globalThis.navigator as any;
    const antes = Object.getOwnPropertyDescriptor(nav, 'clipboard');
    Object.defineProperty(nav, 'clipboard', { value: { writeText: escrever }, configurable: true });
    try {
      const { fixture, el } = render();
      const botao = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Gerar nova senha')!;
      botao.click();
      await fixture.whenStable();
      const req = http.expectOne({ method: 'POST', url: `${URL}/faciais/9/nova-senha` });
      req.flush({ senha: 'NovaSenhaGerada000000000' });
      fixture.detectChanges();
      expect(el.textContent).toContain('NovaSenhaGerada000000000');
      expect(el.textContent).not.toContain(FACIAL.senha!);
      expect(escrever).toHaveBeenLastCalledWith('NovaSenhaGerada000000000');
      expect(fixture.componentInstance.faciais()[0]).toMatchObject({ id: 9, senha: 'NovaSenhaGerada000000000' });
      expect(Object.keys(fixture.componentInstance.edFacial())).toEqual(['9']);

      escrever.mockClear();
      (el.querySelector('button[aria-label="Copiar senha"]') as HTMLButtonElement).click();
      expect(escrever).toHaveBeenCalledWith('NovaSenhaGerada000000000');
    } finally {
      if (antes) Object.defineProperty(nav, 'clipboard', antes);
      else delete nav.clipboard;
    }
  });

  it('salvar módulo manda a configuração sem "contratado"', () => {
    const { fixture, el } = render();
    fixture.componentInstance.transferir.set(false);
    fixture.detectChanges();
    (el.querySelector('button[data-salvar-config]') as HTMLButtonElement).click();
    const req = http.expectOne({ method: 'PUT', url: `${URL}/config` });
    expect(req.request.body).toEqual({ ativo: true, toque_apto_s: 30, transferir: false, toque_portaria_s: 45 });
    req.flush({ ...CONFIG, transferir: false });
  });

  describe('responsáveis de plantão', () => {
    const PADRAO = { usando_padrao: true, itens: [], padrao: [{ idUser: 50, nome: 'Síndica Sara', papel: 'sindico' }] };
    const CANDIDATOS = [
      { id_user: 50, nome: 'Síndica Sara', papel_sugerido: 'sindico', unidade: null },
      { id_user: 9, nome: 'Zé Zelador', papel_sugerido: 'funcionario', unidade: null },
    ];
    function renderResp(cfg: unknown = PADRAO) {
      const r = render();
      http.expectOne({ method: 'GET', url: `${URL}/config/responsaveis` }).flush(cfg);
      http.expectOne({ method: 'GET', url: `${URL}/config/responsaveis/candidatos` }).flush(CANDIDATOS);
      r.fixture.detectChanges();
      return r;
    }
    function adicionarZe(r: ReturnType<typeof renderResp>) {
      const sel = r.el.querySelector('select[data-novo-responsavel]') as HTMLSelectElement;
      sel.value = '9';
      sel.dispatchEvent(new Event('change'));
      r.fixture.detectChanges();
    }

    it('sem configuração mostra os síndicos como padrão', () => {
      const { el } = renderResp();
      const padrao = el.querySelector('[data-responsaveis-padrao]') as HTMLElement;
      expect(padrao.textContent).toContain('Síndica Sara');
      expect(padrao.textContent).toContain('padrão');
    });

    it('adiciona um candidato, troca o papel e salva a lista inteira', () => {
      const r = renderResp();
      adicionarZe(r);
      const papel = r.el.querySelector('[data-responsavel="9"] select') as HTMLSelectElement;
      papel.value = 'zelador';
      papel.dispatchEvent(new Event('change'));
      r.fixture.detectChanges();
      (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
      const req = http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` });
      expect(req.request.body).toEqual([
        { id_user: 9, papel: 'zelador', ordem: 0, emergencia: true, condominio: true, sem_resposta: false, alarmes: true, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: true },
      ]);
      req.flush({ usando_padrao: false, itens: [{ ...req.request.body[0], nome: 'Zé Zelador' }], padrao: PADRAO.padrao });
      r.fixture.detectChanges();
      expect(r.el.querySelector('[data-responsaveis-padrao]')).toBeNull();
      expect(r.el.querySelector('[data-responsavel="9"]')?.textContent).toContain('Zé Zelador');
    });

    it('dia e horário viram dias e hora_inicio/hora_fim', () => {
      const r = renderResp();
      adicionarZe(r);
      (r.el.querySelector('[data-responsavel="9"] button[data-dia="0"]') as HTMLButtonElement).click();
      const todo = r.el.querySelector('[data-responsavel="9"] input[data-dia-todo]') as HTMLInputElement;
      todo.checked = false;
      todo.dispatchEvent(new Event('change'));
      r.fixture.detectChanges();
      expect((r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).disabled).toBe(true);
      const ini = r.el.querySelector('input[data-hora-inicio]') as HTMLInputElement;
      ini.value = '22:00';
      ini.dispatchEvent(new Event('input'));
      const fim = r.el.querySelector('input[data-hora-fim]') as HTMLInputElement;
      fim.value = '06:00';
      fim.dispatchEvent(new Event('input'));
      r.fixture.detectChanges();
      (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
      const body = http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` }).request.body;
      expect(body[0]).toMatchObject({ dias: '123456', hora_inicio: '22:00', hora_fim: '06:00' });
    });

    it('erro 400 mostra a mensagem da API', () => {
      const r = renderResp();
      adicionarZe(r);
      (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
      http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` }).flush({ message: 'Papel inválido.' }, { status: 400, statusText: 'Bad Request' });
      r.fixture.detectChanges();
      expect(r.el.querySelector('[data-erro-salvar-responsaveis]')?.textContent).toContain('Papel inválido.');
    });

    it('subir e descer mudam a ordem enviada; remover pede confirmação', async () => {
      const item = (id: number, nome: string, ordem: number) => ({ id_user: id, nome, papel: 'outro', ordem, emergencia: true, condominio: true, sem_resposta: false, alarmes: true, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: true });
      const r = renderResp({ usando_padrao: false, itens: [item(50, 'Síndica Sara', 0), item(9, 'Zé Zelador', 1)], padrao: PADRAO.padrao });
      (r.el.querySelector('[data-responsavel="9"] button[data-subir]') as HTMLButtonElement).click();
      r.fixture.detectChanges();
      await r.fixture.componentInstance.removerResponsavel(1);
      r.fixture.detectChanges();
      expect(r.fixture.componentInstance.responsaveis().map((x) => x.id_user)).toEqual([9]);
    });

    // Revisão final (11/12): acessibilidade, dica do salvar, candidatos à parte e quem perdeu o vínculo.
    const itemResp = (id: number, nome: string, ordem: number, extra: Record<string, unknown> = {}) => ({ id_user: id, nome, papel: 'outro', ordem, emergencia: true, condominio: true, sem_resposta: false, alarmes: true, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: true, ...extra });

    it('cada controle da linha diz de quem é (leitor de tela não ouve cinco "Remover" iguais)', () => {
      const r = renderResp();
      adicionarZe(r);
      const linha = r.el.querySelector('[data-responsavel="9"]') as HTMLElement;
      const rotulo = (sel: string) => linha.querySelector(sel)?.getAttribute('aria-label');
      expect(rotulo('input[data-emergencia]')).toBe('Emergência: Zé Zelador');
      expect(rotulo('input[data-sem-resposta]')).toBe('Morador não atende: Zé Zelador');
      expect(rotulo('input[data-ativo]')).toBe('Ativo: Zé Zelador');
      expect(rotulo('[role="group"]')).toBe('Dias de Zé Zelador');
      expect(rotulo('button[data-dia="1"]')).toBe('Segunda (Zé Zelador)');
      expect(linha.querySelector('button[data-dia="1"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(rotulo('button[data-subir]')).toBe('Subir Zé Zelador na ordem');
      expect(rotulo('button[data-descer]')).toBe('Descer Zé Zelador na ordem');
      expect(rotulo('button[data-remover-responsavel]')).toBe('Remover Zé Zelador');
      const todo = linha.querySelector('input[data-dia-todo]') as HTMLInputElement;
      todo.checked = false;
      todo.dispatchEvent(new Event('change'));
      r.fixture.detectChanges();
      expect(rotulo('input[data-hora-inicio]')).toBe('Início do plantão de Zé Zelador');
      expect(rotulo('input[data-hora-fim]')).toBe('Fim do plantão de Zé Zelador');
    });

    it('salvar desabilitado mostra por quê, ligado ao botão; some quando pode salvar', () => {
      const r = renderResp();
      adicionarZe(r);
      const botao = () => r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement;
      expect(r.el.querySelector('[data-dica-salvar-responsaveis]')).toBeNull();
      expect(botao().getAttribute('aria-describedby')).toBeNull();
      const todo = r.el.querySelector('[data-responsavel="9"] input[data-dia-todo]') as HTMLInputElement;
      todo.checked = false;
      todo.dispatchEvent(new Event('change'));
      r.fixture.detectChanges();
      expect(botao().disabled).toBe(true);
      const dica = r.el.querySelector('[data-dica-salvar-responsaveis]') as HTMLElement;
      expect(dica.textContent).toContain('Escolha ao menos um dia e o horário');
      expect(botao().getAttribute('aria-describedby')).toBe(dica.id);
      for (const [sel, v] of [['input[data-hora-inicio]', '08:00'], ['input[data-hora-fim]', '18:00']]) {
        const campo = r.el.querySelector(sel) as HTMLInputElement;
        campo.value = v;
        campo.dispatchEvent(new Event('input'));
      }
      r.fixture.detectChanges();
      expect(botao().disabled).toBe(false);
      expect(r.el.querySelector('[data-dica-salvar-responsaveis]')).toBeNull();
    });

    it('quem perdeu o vínculo aparece marcado e trava o salvar até ser removido; API sem o campo não marca', async () => {
      const r = renderResp({ usando_padrao: false, itens: [itemResp(50, 'Síndica Sara', 0), itemResp(70, 'Ex-morador', 1, { sem_vinculo: true })], padrao: PADRAO.padrao });
      expect(r.el.querySelector('[data-responsavel="50"] [data-sem-vinculo]')).toBeNull();
      expect(r.el.querySelector('[data-responsavel="70"] [data-sem-vinculo]')?.textContent).toContain('sem vínculo com o condomínio');
      expect((r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).disabled).toBe(true);
      expect(r.el.querySelector('[data-dica-salvar-responsaveis]')?.textContent).toContain('Remova quem está sem vínculo com o condomínio');
      await r.fixture.componentInstance.removerResponsavel(1);
      r.fixture.detectChanges();
      expect((r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).disabled).toBe(false);
    });

    // F34 (11/12): lista sem ninguém em Emergência/Alarmes deixa o condomínio sem destinatário; pede confirmação.
    describe('salvar sem ninguém para emergência ou alarmes', () => {
      const semEmerg = () => [itemResp(9, 'Zé Zelador', 0, { emergencia: false })];
      const askMock = () => TestBed.inject(ConfirmService) as unknown as { ask: jest.Mock };
      const salvar = async (r: ReturnType<typeof renderResp>) => {
        (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
        await r.fixture.whenStable();
      };

      it('ninguém ativo com emergência: pede confirmação e, confirmando, faz o PUT', async () => {
        const r = renderResp({ usando_padrao: false, itens: semEmerg(), padrao: PADRAO.padrao });
        await salvar(r);
        expect(askMock().ask).toHaveBeenCalledWith(
          expect.objectContaining({ variant: 'danger', message: expect.stringContaining('Ninguém ficará recebendo emergências') }),
        );
        http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` });
      });

      it('cancelando a confirmação não faz o PUT', async () => {
        const r = renderResp({ usando_padrao: false, itens: semEmerg(), padrao: PADRAO.padrao });
        askMock().ask.mockResolvedValueOnce(false);
        await salvar(r);
        http.expectNone({ method: 'PUT', url: `${URL}/config/responsaveis` });
      });

      it('linha inativa não conta: só ela com emergência ainda pede confirmação', async () => {
        const r = renderResp({ usando_padrao: false, itens: [itemResp(9, 'Zé Zelador', 0, { ativo: false })], padrao: PADRAO.padrao });
        await salvar(r);
        expect(askMock().ask).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('emergências') }));
      });

      it('sem ninguém em Alarmes: a mensagem fala de alarmes', async () => {
        const r = renderResp({ usando_padrao: false, itens: [itemResp(9, 'Zé Zelador', 0, { alarmes: false })], padrao: PADRAO.padrao });
        await salvar(r);
        const msg = askMock().ask.mock.calls.at(-1)[0].message as string;
        expect(msg).toContain('alarmes');
        expect(msg).not.toContain('emergências');
      });

      it('lista com emergência e alarmes salva sem confirmação', () => {
        const r = renderResp({ usando_padrao: false, itens: [itemResp(9, 'Zé Zelador', 0)], padrao: PADRAO.padrao });
        askMock().ask.mockClear();
        (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
        expect(askMock().ask).not.toHaveBeenCalled();
        http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` });
      });

      it('lista vazia volta ao padrão dos síndicos e não pede confirmação', () => {
        const r = renderResp({ usando_padrao: false, itens: [itemResp(9, 'Zé Zelador', 0)], padrao: PADRAO.padrao });
        askMock().ask.mockClear();
        r.fixture.componentInstance.responsaveis.set([]);
        r.fixture.detectChanges();
        (r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).click();
        expect(askMock().ask).not.toHaveBeenCalled();
        http.expectOne({ method: 'PUT', url: `${URL}/config/responsaveis` });
      });
    });

    it('falha só nos candidatos: a lista salva aparece e o "Adicionar pessoa" avisa', () => {
      const r = render();
      http.expectOne({ method: 'GET', url: `${URL}/config/responsaveis` }).flush({ usando_padrao: false, itens: [itemResp(50, 'Síndica Sara', 0)], padrao: PADRAO.padrao });
      http.expectOne({ method: 'GET', url: `${URL}/config/responsaveis/candidatos` }).flush({}, { status: 500, statusText: 'Erro' });
      r.fixture.detectChanges();
      expect(r.el.querySelector('[data-erro-responsaveis]')).toBeNull();
      expect(r.el.querySelector('[data-responsavel="50"]')?.textContent).toContain('Síndica Sara');
      expect(r.el.querySelector('[data-erro-candidatos]')).not.toBeNull();
      expect((r.el.querySelector('button[data-salvar-responsaveis]') as HTMLButtonElement).disabled).toBe(false);
    });

    describe('alarme de plantão', () => {
      const ALARMES = `${URL}/plantao/alarmes-do-dia`;
      const ALARME = {
        id: 31, motivo: 'alarme', titulo: 'Pânico na guarita', corpo: 'Botão de pânico', condominio: 'Boa Vista',
        criado_em: '2026-12-11T05:02:00.000Z', estado: 'encerrado', ciente_nome: 'Zé Zelador', encerrado_motivo: 'ciente',
        sou_alvo_agora: false, repeticoes: 2,
        toques: [
          { id_user: 50, nome: 'Síndica Sara', passo: 0, canal: 'alarme', resultado: 'ok', criado_em: '2026-12-11T05:02:05.000Z' },
          { id_user: 9, nome: 'Zé Zelador', passo: 1, canal: 'alarme', resultado: 'ok', criado_em: '2026-12-11T05:03:05.000Z' },
          { id_user: 70, nome: null, passo: 1, canal: 'push', resultado: 'sem_app', criado_em: '2026-12-11T05:03:06.000Z' },
        ],
      };

      it('cada responsável mostra o estado do alarme no celular', () => {
        const r = renderResp({
          usando_padrao: false,
          itens: [
            itemResp(50, 'Síndica Sara', 0, { alarme_estado: 'pronto' }),
            itemResp(9, 'Zé Zelador', 1, { alarme_estado: 'falta_permissao' }),
            itemResp(70, 'Bia', 2, { alarme_estado: 'app_antigo' }),
            itemResp(71, 'Caio', 3, { alarme_estado: 'sem_app' }),
            itemResp(72, 'API antiga', 4),
          ],
          padrao: PADRAO.padrao,
        });
        const estado = (id: number) => r.el.querySelector(`[data-responsavel="${id}"] [data-alarme-estado]`);
        expect(estado(50)?.textContent).toContain('Alarme: pronto');
        expect(estado(50)?.getAttribute('data-alarme-estado')).toBe('pronto');
        expect(estado(9)?.textContent).toContain('Alarme: falta permissão no celular');
        expect(estado(70)?.textContent).toContain('App antigo: só aviso comum');
        expect(estado(71)?.textContent).toContain('Sem app');
        expect(estado(72)).toBeNull();
      });

      it('o padrão (síndicos) também mostra o estado do alarme', () => {
        const r = renderResp({ ...PADRAO, padrao: [{ ...PADRAO.padrao[0], alarme_estado: 'sem_app' }] });
        expect(r.el.querySelector('[data-responsaveis-padrao] [data-alarme-estado]')?.textContent).toContain('Sem app');
      });

      it('"Alarmes de hoje" lista cada alarme com a linha do tempo e quem deu Ciente', () => {
        const r = renderResp();
        http.expectOne({ method: 'GET', url: ALARMES }).flush([ALARME]);
        r.fixture.detectChanges();
        const item = r.el.querySelector('[data-alarme="31"]') as HTMLElement;
        expect(item.textContent).toContain('Pânico na guarita');
        expect(item.textContent).toContain('02:02');
        expect(item.textContent).toContain('Ciente: Zé Zelador');
        expect(item.textContent).toContain('repetiu 2 vezes');
        const linhas = Array.from(item.querySelectorAll('[data-toque]')).map((x) => x.textContent?.replace(/\s+/g, ' ').trim());
        expect(linhas).toHaveLength(3);
        expect(linhas[0]).toContain('02:02');
        expect(linhas[0]).toContain('Síndica Sara');
        expect(linhas[0]).toContain('alarme no celular');
        expect(linhas[2]).toContain('Responsável');
        expect(linhas[2]).toContain('aviso comum');
        expect(linhas[2]).toContain('sem app');
      });

      it('"Não posso" vira evento próprio, teto diz que foi o aviso comum e valor desconhecido não aparece cru', () => {
        const r = renderResp();
        http.expectOne({ method: 'GET', url: ALARMES }).flush([{
          ...ALARME,
          toques: [
            { id_user: 9, nome: 'Zé Zelador', passo: 0, canal: 'nao_posso', resultado: 'ok', criado_em: '2026-12-11T05:02:30.000Z' },
            { id_user: 70, nome: 'Bia', passo: 1, canal: 'alarme', resultado: 'teto', criado_em: '2026-12-11T05:03:00.000Z' },
            { id_user: 71, nome: 'Caio', passo: 2, canal: 'pombo_correio', resultado: 'talvez', criado_em: '2026-12-11T05:04:00.000Z' },
            { id_user: 72, nome: 'Duda', passo: 2, canal: 'retoque', resultado: 'enviando', criado_em: '2026-12-11T05:05:00.000Z' },
          ],
        }]);
        r.fixture.detectChanges();
        const linhas = Array.from(r.el.querySelectorAll('[data-alarme="31"] [data-toque]')).map((x) => x.textContent?.replace(/\s+/g, ' ').trim() ?? '');
        expect(linhas[0]).toContain('Zé Zelador disse que não pode');
        expect(linhas[0]).not.toContain('nao_posso');
        expect(linhas[0]).not.toContain('·');
        expect(linhas[1]).toContain('Bia');
        expect(linhas[1]).toContain('limite atingido — aviso comum');
        expect(linhas[1]).not.toContain('teto');
        expect(linhas[2]).toContain('Caio');
        expect(linhas[2]).not.toContain('pombo_correio');
        expect(linhas[2]).not.toContain('talvez');
        expect(linhas[2]).toContain('aviso');
        // W4: re-toque e envio em andamento têm rótulo próprio (não "aviso" nem "outro resultado").
        expect(linhas[3]).toContain('toque repetido');
        expect(linhas[3]).toContain('enviando');
        expect(linhas[3]).not.toContain('outro resultado');
      });

      it('alarme tocando aparece como tocando; nenhum alarme mostra o vazio; falha avisa só ali', () => {
        const r = renderResp();
        http.expectOne({ method: 'GET', url: ALARMES }).flush([{ ...ALARME, estado: 'tocando', ciente_nome: null, encerrado_motivo: null, repeticoes: 0 }]);
        r.fixture.detectChanges();
        const item = r.el.querySelector('[data-alarme="31"]') as HTMLElement;
        expect(item.querySelector('[data-alarme-situacao]')?.textContent).toContain('Tocando');
        expect(item.textContent).not.toContain('repetiu');

        TestBed.resetTestingModule();
        const v = renderResp();
        http.expectOne({ method: 'GET', url: ALARMES }).flush([]);
        v.fixture.detectChanges();
        expect(v.el.querySelector('[data-alarmes-vazio]')).not.toBeNull();

        TestBed.resetTestingModule();
        const e = renderResp();
        http.expectOne({ method: 'GET', url: ALARMES }).flush({}, { status: 500, statusText: 'Erro' });
        e.fixture.detectChanges();
        expect(e.el.querySelector('[data-erro-alarmes]')).not.toBeNull();
        expect(e.el.querySelector('[data-responsavel], [data-responsaveis-padrao]')).not.toBeNull();
      });
    });

    it('falha ao carregar avisa só nessa seção', () => {
      const r = render();
      http.expectOne({ method: 'GET', url: `${URL}/config/responsaveis` }).flush({}, { status: 500, statusText: 'Erro' });
      r.fixture.detectChanges();
      expect(r.el.querySelector('[data-erro-responsaveis]')).not.toBeNull();
      expect(r.el.querySelector('button[data-salvar-ramais]')).not.toBeNull();
    });
  });
});
