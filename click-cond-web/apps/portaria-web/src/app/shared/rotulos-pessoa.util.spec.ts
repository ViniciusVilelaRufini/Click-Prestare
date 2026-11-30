import { direcaoLabel } from './direcao-label.util';
import { rotuloTipoPessoa } from './rotulos-pessoa.util';

describe('rotuloTipoPessoa (mapa único de tipo de pessoa/evento)', () => {
  it.each([
    ['morador', 'Morador'],
    ['visitante', 'Visitante'],
    ['prestador', 'Prestador'],
    ['entregador', 'Entregador'],
    ['funcionario', 'Funcionário'],
    ['acionado_auto', 'Acionamento automático'],
    ['falha_acionamento', 'Falha no acionamento'],
  ])('%s -> %s', (cod, rotulo) => {
    expect(rotuloTipoPessoa(cod)).toBe(rotulo);
  });

  it('é insensível a caixa e espaços; desconhecido vira texto legível, nunca o código cru', () => {
    expect(rotuloTipoPessoa(' Visitante ')).toBe('Visitante');
    expect(rotuloTipoPessoa('novo_tipo_x')).toBe('Novo tipo x');
    expect(rotuloTipoPessoa(null)).toBe('');
  });

  it('direcaoLabel usa os mesmos rótulos para acionado_auto e falha_acionamento', () => {
    expect(direcaoLabel('acionado_auto', 'Acesso Facial')).toBe('Acionamento automático');
    expect(direcaoLabel('falha_acionamento', 'Acesso Facial')).toBe('Falha no acionamento');
  });
});
