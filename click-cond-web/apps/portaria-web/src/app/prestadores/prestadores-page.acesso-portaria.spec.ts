import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/**
 * Criar, mudar e revogar o login de portaria é do síndico (a API recusa o resto, como o app já fazia).
 * O porteiro via a chave "Acesso Portaria Web", criava logins e removia o cadastro de colegas com login.
 * A tela decide pelo papel do token (typeAccess carimbado no login), não pelo `turno`, que é texto livre.
 */

/** JWT de mentira (só o payload importa para a tela). */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });
const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Diurno', tipo_sub: 'funcionario_portaria' });
const PORTEIRO_TURNO_SINDICO = jwt({ sub: 4, nome: 'Zé', id_condominio: 1, turno: 'Síndico', tipo_sub: 'funcionario_portaria' });

const comLogin = { id: 1, nome: 'Eletricista', telefone: null, email: 'p@x.com', categorias: '', id_condominio: 1, hasPortariaAccess: true, loginPortariaProprio: true };
const semLogin = { id: 2, nome: 'Jardineiro', telefone: null, email: null, categorias: '', id_condominio: 1, hasPortariaAccess: false, loginPortariaProprio: false };
// Login próprio desativado: a lista diz "sem acesso", mas remover ainda revoga esse login e a API pede síndico.
const loginInativo = { id: 3, nome: 'Pintor', telefone: null, email: 'i@x.com', categorias: '', id_condominio: 1, hasPortariaAccess: false, loginPortariaProprio: true };

describe('PrestadoresPageComponent — acesso à portaria só para o síndico', () => {
  let ask: jest.Mock;
  function render(token: string, turno: string | null) {
    ask = jest.fn(async () => true);
    const api = {
      list: jest.fn(() => of([comLogin, semLogin, loginInativo])),
      create: jest.fn(() => of({ id: 3 })),
      update: jest.fn(() => of({ id: 1 })),
      remove: jest.fn(() => of({ ok: true })),
      revogarAcesso: jest.fn(() => of({ success: true })),
      clearFoto: jest.fn(),
    };
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        { provide: PrestadoresApi, useValue: api },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask } },
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'X', turno, id_condominio: 1 }), token } },
      ],
    });
    const fixture = TestBed.createComponent(PrestadoresPageComponent);
    fixture.detectChanges();
    // showForm/novo são campos comuns (não signals): sem marcar a view, o zoneless não a refaz.
    const atualizar = () => {
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
    };
    return { atualizar, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, api };
  }

  const temChave = (el: HTMLElement) => (el.textContent ?? '').includes('Acesso Portaria Web');
  const botoesExcluir = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.includes('Excluir'));

  it('síndico vê a chave "Acesso Portaria Web" no formulário', () => {
    const { atualizar, cmp, el } = render(SINDICO, 'Síndico');
    cmp.abrirNovo();
    atualizar();
    expect(temChave(el)).toBe(true);
  });

  it.each([
    ['porteiro', PORTEIRO, 'Diurno'],
    ['porteiro com turno "Síndico" escrito no cadastro', PORTEIRO_TURNO_SINDICO, 'Síndico'],
  ])('%s não vê a chave "Acesso Portaria Web"', (_n, token, turno) => {
    const { atualizar, cmp, el } = render(token, turno);
    cmp.abrirEditar(comLogin as any);
    atualizar();
    expect(temChave(el)).toBe(false);
  });

  // 12/12 (dono): cadastro de funcionários é só do síndico; o porteiro só consulta.
  it('porteiro não vê "Cadastrar funcionário" nem "Editar", vê o aviso e não abre nem salva o formulário', async () => {
    const { atualizar, cmp, el, api } = render(PORTEIRO, 'Diurno');
    const botoes = () => Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
    expect(botoes().some((t) => t.includes('Cadastrar funcionário'))).toBe(false);
    expect(botoes().some((t) => t === 'Editar')).toBe(false);
    expect(el.querySelector('[data-testid="aviso-so-sindico"]')?.textContent).toContain('Só o síndico');
    cmp.abrirNovo();
    cmp.abrirEditar(comLogin as any);
    atualizar();
    expect(cmp.showForm).toBe(false);
    cmp.salvar();
    await cmp.remover(semLogin as any);
    expect(api.create).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
  });

  it('síndico vê "Cadastrar funcionário" e "Editar" em todos, sem o aviso', () => {
    const { el } = render(SINDICO, 'Síndico');
    const botoes = Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
    expect(botoes.some((t) => t.includes('Cadastrar funcionário'))).toBe(true);
    expect(botoes.filter((t) => t === 'Editar')).toHaveLength(3);
    expect(el.querySelector('[data-testid="aviso-so-sindico"]')).toBeNull();
  });

  it('síndico salva com a chave', () => {
    const { atualizar, cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    atualizar();
    cmp.salvar();
    expect((api.update.mock.calls[0] as any[])[1]).toHaveProperty('hasPortariaAccess', true);
  });

  // Rodada 4 (raia e): o login desativado na aba "Equipe da portaria" aparece com a chave desligada. Salvar a edição
  // (telefone, fotos) com a chave como está mandava hasPortariaAccess: false — e a API revogava o login de vez.
  it('síndico edita quem tem o login desativado sem tocar na chave: a chave não vai (nada é revogado)', () => {
    const { atualizar, cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(loginInativo as any);
    atualizar();
    cmp.novo.telefone = '(11) 7777';
    cmp.salvar();
    const enviado = (api.update.mock.calls[0] as any[])[1];
    expect(enviado).not.toHaveProperty('hasPortariaAccess');
    expect(enviado.telefone).toBe('(11) 7777');
  });

  it('síndico liga a chave de quem tem o login desativado: a chave vai (reativa)', () => {
    const { atualizar, cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(loginInativo as any);
    atualizar();
    cmp.novo.hasPortariaAccess = true;
    cmp.salvar();
    expect((api.update.mock.calls[0] as any[])[1]).toHaveProperty('hasPortariaAccess', true);
  });

  it('login desativado: mostra o estado, sem a chave, com Reativar e Revogar acesso de vez', () => {
    const { atualizar, cmp, el } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(loginInativo as any);
    atualizar();
    expect(el.querySelector('[data-acesso-desativado]')?.textContent).toContain('Acesso desativado na Equipe da portaria');
    expect(temChave(el)).toBe(false);
    (el.querySelector('button[data-acao="reativar-acesso"]') as HTMLButtonElement).click();
    atualizar();
    expect(cmp.novo.hasPortariaAccess).toBe(true);
    expect(temChave(el)).toBe(true);
  });

  it('"Revogar acesso de vez" confirma e chama a rota explícita; erro da API aparece', async () => {
    const { atualizar, cmp, el, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(loginInativo as any);
    atualizar();
    (el.querySelector('button[data-acao="revogar-acesso"]') as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api.revogarAcesso).toHaveBeenCalledWith(3);
    expect(api.update).not.toHaveBeenCalled();

    api.revogarAcesso.mockReturnValueOnce(throwError(() => ({ error: { message: 'Acesso negado: revogar exige síndico.' } })));
    cmp.abrirEditar(loginInativo as any);
    await cmp.revogarAcessoDeVez();
    expect(cmp.error()).toBe('Acesso negado: revogar exige síndico.');
  });

  it('desistir na confirmação não revoga', async () => {
    const { atualizar, cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(loginInativo as any);
    atualizar();
    ask.mockResolvedValueOnce(false);
    await cmp.revogarAcessoDeVez();
    expect(api.revogarAcesso).not.toHaveBeenCalled();
  });

  it('desligar a chave de quem tem login ativo continua mandando false (revoga)', () => {
    const { atualizar, cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    atualizar();
    cmp.novo.hasPortariaAccess = false;
    cmp.salvar();
    expect((api.update.mock.calls[0] as any[])[1]).toHaveProperty('hasPortariaAccess', false);
  });

  it('porteiro não vê Excluir em nenhum funcionário', () => {
    const { el } = render(PORTEIRO, 'Diurno');
    expect(botoesExcluir(el)).toHaveLength(0);
  });

  it('síndico vê Excluir em todos', () => {
    const { el } = render(SINDICO, 'Síndico');
    expect(botoesExcluir(el)).toHaveLength(3);
  });

  // Trocar o e-mail de acesso troca a credencial: a API exige senha nova no mesmo pedido.
  it('síndico troca o e-mail de quem tem login sem senha: a tela pede a senha e não envia', () => {
    const { atualizar, cmp, el, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    cmp.novo.email = 'novo@x.com';
    cmp.salvar();
    atualizar();
    expect(api.update).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Defina uma nova senha ao trocar o e-mail de acesso.');
  });

  it('síndico troca o e-mail de quem tem login com senha nova: envia e-mail e senha', () => {
    const { cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    cmp.novo.email = 'novo@x.com';
    cmp.novo.senha = 'Nova#123';
    cmp.salvar();
    expect((api.update.mock.calls[0] as any[])[1]).toEqual(expect.objectContaining({ email: 'novo@x.com', senha: 'Nova#123' }));
  });

  // Mudar o e-mail e DESLIGAR a chave é revogação (a API não pede senha); o campo de senha some com a chave.
  it('síndico muda o e-mail e desliga a chave: não pede senha e envia', () => {
    const { cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    cmp.novo.email = 'novo@x.com';
    cmp.novo.hasPortariaAccess = false;
    cmp.salvar();
    expect(api.update).toHaveBeenCalled();
    expect(cmp.error()).toBeNull();
  });

  // Login de outra pessoa da equipe (turno diferente de 'Geral'): não é o login do prestador; a API não pede senha.
  it('login que não é próprio do prestador: trocar o e-mail não pede senha', () => {
    const { cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar({ ...comLogin, loginPortariaProprio: false } as any);
    cmp.novo.email = 'novo@x.com';
    cmp.salvar();
    expect(api.update).toHaveBeenCalled();
  });

  it('síndico edita quem tem login sem trocar o e-mail: senha em branco continua valendo', () => {
    const { cmp, api } = render(SINDICO, 'Síndico');
    cmp.abrirEditar(comLogin as any);
    cmp.novo.telefone = '(11) 9999';
    cmp.salvar();
    expect(api.update).toHaveBeenCalled();
  });

  it('erro da API ao salvar aparece na tela', () => {
    const { atualizar, cmp, el, api } = render(SINDICO, 'Síndico');
    api.update.mockReturnValue(throwError(() => ({ error: { message: 'Já existe um funcionário com este e-mail.' } })));
    cmp.abrirEditar(comLogin as any);
    cmp.salvar();
    atualizar();
    expect(el.textContent).toContain('Já existe um funcionário com este e-mail.');
  });

  it('erro ao remover aparece na tela', async () => {
    const { atualizar, cmp, el, api } = render(SINDICO, 'Síndico');
    api.remove.mockReturnValue(throwError(() => ({ error: { message: 'Acesso negado: remover exige síndico.' } })));
    await cmp.remover(semLogin as any);
    atualizar();
    expect(el.textContent).toContain('Acesso negado: remover exige síndico.');
  });
});
