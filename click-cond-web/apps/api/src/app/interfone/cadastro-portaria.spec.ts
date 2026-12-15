import { BadRequestException } from '@nestjs/common';
import { validarCadastroPortaria } from './cadastro-portaria';

function motivo(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return ((e as BadRequestException).getResponse() as { motivo?: string }).motivo;
  }
  throw new Error('não lançou');
}

describe('validarCadastroPortaria', () => {
  it('aceita o corpo completo e normaliza o CPF para dígitos', () => {
    expect(
      validarCadastroPortaria({ nome: ' Érica ', cpf: '529.982.247-25', tipo: 'visita', consentimento_rosto: true, abrir: true, assistido: { nome: true }, foto_nova: true, confirmou_mesma_pessoa: true }),
    ).toEqual({ nome: 'Érica', cpf: '52998224725', tipo: 'visita', id_apartamento: null, consentimento_rosto: true, abrir: true, assistido: { nome: true, cpf: false }, foto_nova: true, confirmou_mesma_pessoa: true });
  });

  it('mínimo: nome e tipo; booleanos ausentes → false; CPF vazio → null; unidade inteira positiva', () => {
    expect(validarCadastroPortaria({ nome: 'Jo', tipo: 'entrega', cpf: '', id_apartamento: 100 })).toEqual({
      nome: 'Jo',
      cpf: null,
      tipo: 'entrega',
      id_apartamento: 100,
      consentimento_rosto: false,
      abrir: false,
      assistido: { nome: false, cpf: false },
      foto_nova: false,
      confirmou_mesma_pessoa: false,
    });
    expect(validarCadastroPortaria({ nome: 'Ana Paula', tipo: 'servico', consentimento_rosto: 'sim', abrir: 1, foto_nova: 'sim', confirmou_mesma_pessoa: 1 })).toMatchObject({
      tipo: 'servico',
      consentimento_rosto: false,
      abrir: false,
      foto_nova: false,
      confirmou_mesma_pessoa: false,
    });
  });

  it('nome curto, CPF com dígito errado, tipo desconhecido e unidade não inteira → 400 com o motivo', () => {
    expect(motivo(() => validarCadastroPortaria({ nome: ' A ', tipo: 'visita' }))).toBe('nome_obrigatorio');
    expect(motivo(() => validarCadastroPortaria({ nome: 'x'.repeat(121), tipo: 'visita' }))).toBe('nome_obrigatorio');
    expect(motivo(() => validarCadastroPortaria({ tipo: 'visita' }))).toBe('nome_obrigatorio');
    expect(motivo(() => validarCadastroPortaria(null))).toBe('nome_obrigatorio');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', cpf: '529.982.247-24', tipo: 'visita' }))).toBe('cpf_invalido');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', cpf: 12345, tipo: 'visita' }))).toBe('cpf_invalido');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', tipo: 'morador' }))).toBe('tipo_invalido');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica' }))).toBe('tipo_invalido');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', tipo: 'visita', id_apartamento: 1.5 }))).toBe('id_apartamento');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', tipo: 'visita', id_apartamento: 0 }))).toBe('id_apartamento');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Érica', tipo: 'visita', id_apartamento: '12' }))).toBe('id_apartamento');
  });

  it('pedido do dono (02/12): id_pessoa da lista de cadastrados vai junto (inteiro positivo); ausente/null → sem o campo; inválido → 400 id_pessoa', () => {
    expect(validarCadastroPortaria({ nome: 'Erika Vilela', tipo: 'visita', id_pessoa: 2000022 })).toMatchObject({ nome: 'Erika Vilela', cpf: null, id_pessoa: 2000022 });
    expect(validarCadastroPortaria({ nome: 'Erika Vilela', tipo: 'visita' })).not.toHaveProperty('id_pessoa');
    expect(validarCadastroPortaria({ nome: 'Erika Vilela', tipo: 'visita', id_pessoa: null })).not.toHaveProperty('id_pessoa');
    for (const id of [0, -3, 1.5, '12', true]) expect(motivo(() => validarCadastroPortaria({ nome: 'Erika Vilela', tipo: 'visita', id_pessoa: id }))).toBe('id_pessoa');
  });

  it('destino_entrega: delivery/encomenda passam; ausente fica de fora; outro valor → 400', () => {
    expect(validarCadastroPortaria({ nome: 'Jo', tipo: 'entrega', destino_entrega: 'encomenda' })).toMatchObject({ destino_entrega: 'encomenda' });
    expect(validarCadastroPortaria({ nome: 'Jo', tipo: 'entrega', destino_entrega: 'delivery' })).toMatchObject({ destino_entrega: 'delivery' });
    expect(validarCadastroPortaria({ nome: 'Jo', tipo: 'entrega' })).not.toHaveProperty('destino_entrega');
    expect(motivo(() => validarCadastroPortaria({ nome: 'Jo', tipo: 'entrega', destino_entrega: 'pacote' }))).toBe('destino_entrega');
  });
});
