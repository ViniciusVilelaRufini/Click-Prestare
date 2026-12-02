import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { EstadoInterfoneFacial, InterfoneApi } from '../interfone/interfone.api';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';
import { UsarComoInterfoneComponent, passosIniciais, textoAparelhoOk } from './usar-como-interfone.component';

const SENHA = 'SegredoSip123456789012ab';

const BASE: EstadoInterfoneFacial = {
  id: 12,
  nome: 'Portão social',
  interfone: false,
  conectado: false,
  conectado_em: null,
  config_automatica: true,
  copia_em: null,
  conta: 'fac12',
  servidor: 'voz.prestarecondominios.com.br',
  porta: 5080,
  tem_senha: false,
};

function apiFalsa(o: Record<string, jest.Mock> = {}) {
  return {
    usarFacial: jest.fn(() => of({ ...BASE, interfone: true, tem_senha: true })),
    copiaFacial: jest.fn(() => of({ ok: true, copia_em: '2026-12-02T12:00:00Z', mantida: false, avisos: [] })),
    configurarFacial: jest.fn(() => of({ ok: true, parcial: false, restantes: 0, conflitos: [], avisos: [] })),
    estadoFaciais: jest.fn(() =>
      of({ contratado: true, config_automatica: true, faciais: [{ ...BASE, interfone: true, conectado: true, copia_em: '2026-12-02T12:00:00Z' }] }),
    ),
    desfazerFacial: jest.fn(() => of({ ok: true, parcial: false, restantes: 0, avisos: [] })),
    removerDoInterfone: jest.fn(() => of({ ...BASE, interfone: false })),
    senhaFacial: jest.fn(() => of({ senha: SENHA })),
    listaTelefonica: jest.fn(() => of(new Blob(['x']))),
    ...o,
  };
}

function render(estado: EstadoInterfoneFacial = BASE, api = apiFalsa(), confirma = true) {
  const confirm = { ask: jest.fn(() => Promise.resolve(confirma)) };
  const toast = { success: jest.fn(), error: jest.fn() };
  TestBed.configureTestingModule({
    imports: [UsarComoInterfoneComponent],
    providers: [
      { provide: InterfoneApi, useValue: api },
      { provide: ConfirmService, useValue: confirm },
      { provide: ToastService, useValue: toast },
    ],
  });
  const fixture = TestBed.createComponent(UsarComoInterfoneComponent);
  fixture.componentRef.setInput('estado', estado);
  const c = fixture.componentInstance;
  c.intervaloRegistroMs = 1;
  c.prazoRegistroMs = 30;
  const emitidos: EstadoInterfoneFacial[] = [];
  c.mudou.subscribe((e) => emitidos.push(e));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const estadoDo = (id: string) => el.querySelector(`[data-passo="${id}"]`)?.getAttribute('data-estado');
  const msgDo = (id: string) => el.querySelector(`[data-passo="${id}"]`)?.textContent ?? '';
  return { fixture, el, c, api, confirm, toast, emitidos, estadoDo, msgDo };
}

describe('UsarComoInterfoneComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('passos iniciais e texto do aparelho com ressalvas', () => {
    expect(passosIniciais().map((p) => [p.id, p.estado])).toEqual([
      ['conta', 'andando'],
      ['aparelho', 'pendente'],
      ['central', 'pendente'],
      ['teste', 'opcional'],
    ]);
    expect(textoAparelhoOk({ ok: true, conflitos: ['301'], avisos: ['vídeo: ajuste à mão'] })).toContain('301');
    expect(textoAparelhoOk({ ok: true, conflitos: ['301'], avisos: ['vídeo: ajuste à mão'] })).toContain('Ressalvas: vídeo');
  });

  it('facial que não é interfone: só o botão "Usar como interfone"', () => {
    const { el } = render();
    expect(el.querySelector('[data-botao-usar]')?.textContent).toContain('Usar como interfone');
    expect(el.querySelector('[data-botao-desfazer]')).toBeNull();
    expect(el.querySelector('[data-botao-remover]')).toBeNull();
    expect(el.querySelector('[data-chip-interfone]')).toBeNull();
  });

  it('sem configuração automática (flag desligada): sem botão; interfone mostra o estado e "Remover"', () => {
    const { el } = render({ ...BASE, config_automatica: false, interfone: true, conectado: true, copia_em: '2026-12-02T12:00:00Z' });
    expect(el.querySelector('[data-botao-usar]')).toBeNull();
    expect(el.querySelector('[data-botao-desfazer]')).toBeNull();
    expect(el.querySelector('[data-chip-central]')?.textContent).toContain('Conectado à central');
    expect(el.querySelector('[data-botao-remover]')).not.toBeNull();
  });

  it('um clique: conta → cópia → aplica → conectado; tudo ok, sem passo a passo manual', async () => {
    const { fixture, c, api, emitidos, estadoDo, el } = render();
    await c.usar();
    fixture.detectChanges();
    expect(api.usarFacial).toHaveBeenCalledWith(12);
    expect(api.copiaFacial).toHaveBeenCalledWith(12);
    expect(api.configurarFacial).toHaveBeenCalledWith(12, false);
    // A cópia vem ANTES de aplicar.
    expect(api.copiaFacial.mock.invocationCallOrder[0]).toBeLessThan(api.configurarFacial.mock.invocationCallOrder[0]);
    expect(estadoDo('conta')).toBe('ok');
    expect(estadoDo('aparelho')).toBe('ok');
    expect(estadoDo('central')).toBe('ok');
    expect(estadoDo('teste')).toBe('opcional');
    expect(el.querySelector('[data-manual]')).toBeNull();
    expect(emitidos.at(-1)).toMatchObject({ interfone: true, conectado: true });
    expect(el.querySelector('[data-chip-central]')?.textContent).toContain('Conectado à central');
    expect(el.textContent).not.toContain(SENHA);
  });

  it('cópia de segurança falha: NÃO aplica, mostra o erro e o passo a passo manual', async () => {
    const api = apiFalsa({ copiaFacial: jest.fn(() => of({ ok: false, erro: 'Cópia de segurança não feita: o aparelho não respondeu. Nada foi aplicado.' })) });
    const { fixture, c, estadoDo, msgDo, el } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    expect(api.configurarFacial).not.toHaveBeenCalled();
    expect(estadoDo('aparelho')).toBe('erro');
    expect(msgDo('aparelho')).toContain('Cópia de segurança não feita');
    expect(estadoDo('central')).toBe('pendente');
    const manual = el.querySelector('[data-manual]');
    expect(manual?.textContent).toContain('voz.prestarecondominios.com.br');
    expect(manual?.textContent).toContain('fac12');
    expect(manual?.textContent).toContain('5080');
    expect(manual?.querySelector('[data-senha-mascarada]')?.textContent).toContain('••••');
  });

  it('agente fora (HTTP 409/504 na cópia): erro claro e passo a passo', async () => {
    const api = apiFalsa({ copiaFacial: jest.fn(() => throwError(() => ({ error: { message: 'Configuração automática indisponível.' } }))) });
    const { fixture, c, msgDo, el } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    expect(msgDo('aparelho')).toContain('indisponível');
    expect(el.querySelector('[data-manual]')).not.toBeNull();
  });

  it('lista grande (parcial): repete sozinho até terminar', async () => {
    let n = 0;
    const api = apiFalsa({
      configurarFacial: jest.fn(() => of(++n < 3 ? { ok: true, parcial: true, restantes: 10 } : { ok: true, parcial: false, conflitos: [], avisos: [] })),
    });
    const { fixture, c, estadoDo } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    expect(api.configurarFacial).toHaveBeenCalledTimes(3);
    expect(estadoDo('aparelho')).toBe('ok');
  });

  it('conta de outra central: pergunta; confirmando, aplica com forcar', async () => {
    const api = apiFalsa({
      configurarFacial: jest
        .fn()
        .mockReturnValueOnce(of({ ok: false, erro: 'sip_de_outro_servidor', servidor_atual: '10.0.0.5' }))
        .mockReturnValue(of({ ok: true, parcial: false, conflitos: [], avisos: [] })),
    });
    const { fixture, c, confirm, estadoDo } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    expect(confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('10.0.0.5') }));
    expect(api.configurarFacial).toHaveBeenLastCalledWith(12, true);
    expect(estadoDo('aparelho')).toBe('ok');
  });

  it('não conectou no prazo: erro no passo da central e passo a passo', async () => {
    const api = apiFalsa({ estadoFaciais: jest.fn(() => of({ contratado: true, config_automatica: true, faciais: [{ ...BASE, interfone: true }] })) });
    const { fixture, c, estadoDo, msgDo, el } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    expect(estadoDo('central')).toBe('erro');
    expect(msgDo('central')).toContain('não conectou');
    expect(el.querySelector('[data-manual]')).not.toBeNull();
  });

  it('"Copiar senha" vai para a área de transferência, nunca para a tela', async () => {
    const writeText = jest.fn(() => Promise.resolve());
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText }, configurable: true });
    const api = apiFalsa({ copiaFacial: jest.fn(() => of({ ok: false, erro: 'Cópia de segurança não feita.' })) });
    const { fixture, c, el } = render(BASE, api);
    await c.usar();
    fixture.detectChanges();
    (el.querySelector('[data-copiar-senha]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.senhaFacial).toHaveBeenCalledWith(12);
    expect(writeText).toHaveBeenCalledWith(SENHA);
    expect(el.textContent).not.toContain(SENHA);
  });

  it('Desfazer: confirma, repete o parcial e tira o facial do interfone', async () => {
    const api = apiFalsa({
      desfazerFacial: jest
        .fn()
        .mockReturnValueOnce(of({ ok: true, parcial: true, restantes: 5, avisos: [] }))
        .mockReturnValue(of({ ok: true, parcial: false, restantes: 0, avisos: [] })),
    });
    const { fixture, c, confirm, toast, emitidos, el } = render({ ...BASE, interfone: true, copia_em: '2026-12-02T12:00:00Z' }, api);
    expect(el.querySelector('[data-botao-desfazer]')).not.toBeNull();
    await c.desfazer();
    fixture.detectChanges();
    expect(confirm.ask).toHaveBeenCalled();
    expect(api.desfazerFacial).toHaveBeenCalledTimes(2);
    expect(emitidos.at(-1)).toMatchObject({ interfone: false });
    expect(toast.success).toHaveBeenCalled();
    expect(el.querySelector('[data-botao-remover]')).toBeNull();
  });

  it('Desfazer que falha: mostra o motivo; cancelar a confirmação não chama a API', async () => {
    const api = apiFalsa({ desfazerFacial: jest.fn(() => of({ ok: false, erro: 'o aparelho recusou voltar a conta SIP' })) });
    const r = render({ ...BASE, interfone: true, copia_em: '2026-12-02T12:00:00Z' }, api);
    await r.c.desfazer();
    r.fixture.detectChanges();
    expect(r.el.querySelector('[data-erro-desfazer]')?.textContent).toContain('recusou');
    TestBed.resetTestingModule();
    const api2 = apiFalsa();
    const r2 = render({ ...BASE, interfone: true, copia_em: '2026-12-02T12:00:00Z' }, api2, false);
    await r2.c.desfazer();
    expect(api2.desfazerFacial).not.toHaveBeenCalled();
  });

  it('Remover do interfone: confirma, só desmarca', async () => {
    const { fixture, c, api, emitidos } = render({ ...BASE, interfone: true, conectado: true });
    await c.remover();
    fixture.detectChanges();
    expect(api.removerDoInterfone).toHaveBeenCalledWith(12);
    expect(api.desfazerFacial).not.toHaveBeenCalled();
    expect(emitidos.at(-1)).toMatchObject({ interfone: false });
  });
});
