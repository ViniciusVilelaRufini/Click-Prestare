import { mascararDocumentosNoTexto } from './documento-no-texto';

/**
 * Auditoria 01/12 (B13/B14): texto livre da IA (motivo do pedido ao morador, motivo do alerta ao
 * síndico) sai do servidor sem o documento completo. O telefone de retorno fica (útil numa emergência).
 */
describe('mascararDocumentosNoTexto', () => {
  it('CPF formatado, com espaços ou só algarismos (dígito válido) vira ***.***.*XX-XX', () => {
    expect(mascararDocumentosNoTexto('Visitante CPF 529.982.247-25 quer entrar')).toBe('Visitante CPF ***.***.*47-25 quer entrar');
    expect(mascararDocumentosNoTexto('documento 529 982 247 25')).toBe('documento ***.***.*47-25');
    expect(mascararDocumentosNoTexto('pessoa 52998224725 no portão')).toBe('pessoa ***.***.*47-25 no portão');
    expect(mascararDocumentosNoTexto('suspeito 529.982.247-25')).toBe('suspeito ***.***.*47-25');
  });

  it('RG e outro documento depois da palavra-chave: só os 4 últimos dígitos', () => {
    expect(mascararDocumentosNoTexto('RG 12.345.678-9, entrega')).toBe('RG ***6789, entrega');
    expect(mascararDocumentosNoTexto('rg nº 12.345.678-X')).toBe('rg nº ***5678');
    // Curto (menos de 8 dígitos): só 2 (regra do mascararDocumento da auditoria).
    expect(mascararDocumentosNoTexto('identidade: 1234567')).toBe('identidade: ***67');
    expect(mascararDocumentosNoTexto('RG 12.345.678-X sem palavra')).toBe('RG ***5678 sem palavra');
  });

  it('RG formatado sem palavra-chave também sai', () => {
    expect(mascararDocumentosNoTexto('homem 12.345.678-9 insistiu')).toBe('homem ***6789 insistiu');
  });

  it('telefone de retorno, unidade, bloco e horário ficam', () => {
    const t = 'Me liga no (17) 99660-8148, apto 106 bloco B às 22:30';
    expect(mascararDocumentosNoTexto(t)).toBe(t);
    expect(mascararDocumentosNoTexto('telefone 17 99660-8148')).toBe('telefone 17 99660-8148');
  });

  it('11 algarismos que não são CPF válido (celular) ficam', () => {
    expect(mascararDocumentosNoTexto('liga 17996608148')).toBe('liga 17996608148');
  });

  it('idempotente: texto já mascarado não muda', () => {
    const uma = mascararDocumentosNoTexto('CPF 529.982.247-25 e RG 12.345.678-9');
    expect(mascararDocumentosNoTexto(uma)).toBe(uma);
  });

  it('nulo e vazio', () => {
    expect(mascararDocumentosNoTexto(null)).toBeNull();
    expect(mascararDocumentosNoTexto(undefined)).toBeNull();
    expect(mascararDocumentosNoTexto('')).toBe('');
  });
});
