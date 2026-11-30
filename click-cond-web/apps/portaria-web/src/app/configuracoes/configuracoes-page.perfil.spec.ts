import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ConfiguracoesPageComponent } from './configuracoes-page.component';

/**
 * "Nível de permissão" era `turno ? 'Portaria' : 'Gestor'`: o síndico logado
 * na portaria-web tem turno "Síndico" e aparecia como PORTARIA logo abaixo do
 * próprio "SÍNDICO". E o formulário de senha só dizia o que estava errado
 * depois de clicar em salvar.
 */
describe('ConfiguracoesPageComponent — perfil e senha', () => {
  function build(): ConfiguracoesPageComponent {
    TestBed.configureTestingModule({
      imports: [ConfiguracoesPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    return TestBed.createComponent(ConfiguracoesPageComponent).componentInstance;
  }

  it.each([
    ['Síndico', 'Síndico'],
    ['Diurno', 'Portaria'],
    ['Porteiro (App)', 'Portaria'],
    [null, 'Gestor'],
  ])('turno %s → nível %s', (turno, nivel) => {
    expect(build().nivelPermissao(turno as any)).toBe(nivel);
  });

  it('checklist da nova senha acompanha o que foi digitado', () => {
    const tela = build();
    tela.senhaAtual = 'QA_atual';
    tela.novaSenha = '1234567';
    tela.confirmarSenha = 'Nova#1234';
    expect(tela.requisitosSenha()).toEqual({ tamanho: false, confere: false });
    expect(tela.podeSalvarSenha()).toBe(false);

    tela.novaSenha = 'Nova#1234';
    tela.confirmarSenha = 'Nova#1234';
    expect(tela.requisitosSenha()).toEqual({ tamanho: true, confere: true });
    expect(tela.podeSalvarSenha()).toBe(true);
  });

  it('senha comum não habilita, mesmo com 8 caracteres e confirmação igual', () => {
    const tela = build();
    tela.senhaAtual = 'QA_atual';
    tela.novaSenha = 'Admin123';
    tela.confirmarSenha = 'Admin123';
    expect(tela.requisitosSenha().tamanho).toBe(true);
    expect(tela.podeSalvarSenha()).toBe(false);
  });

  it('sem a senha atual não habilita', () => {
    const tela = build();
    tela.novaSenha = 'Nova#1234';
    tela.confirmarSenha = 'Nova#1234';
    expect(tela.podeSalvarSenha()).toBe(false);
  });
});
