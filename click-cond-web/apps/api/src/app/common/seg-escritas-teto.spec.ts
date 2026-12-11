import { BadRequestException } from '@nestjs/common';
import { assertTerminoNoTeto, terminoPadraoVisita, tetoTermino, MSG_TETO_TERMINO } from './visita-passagem.util';
import { erroVisita, instanteDaVisita } from './documento.util';

const DIA = 24 * 3600 * 1000;
const AGORA = Date.UTC(2026, 11, 11, 15, 0, 0); // 11/12/2026 12:00 em Brasília

describe('E2: teto de 365 dias no término', () => {
  it('aceita término dentro do teto e nulo', () => {
    expect(() => assertTerminoNoTeto(new Date(AGORA + 300 * DIA), AGORA)).not.toThrow();
    expect(() => assertTerminoNoTeto(null, AGORA)).not.toThrow();
    expect(() => assertTerminoNoTeto(tetoTermino(AGORA), AGORA)).not.toThrow();
  });

  it('recusa término acima de 365 dias com 400 e mensagem clara', () => {
    expect(() => assertTerminoNoTeto(new Date(AGORA + 400 * DIA), AGORA)).toThrow(BadRequestException);
    expect(() => assertTerminoNoTeto('2099-12-31T23:59:00Z', AGORA)).toThrow(MSG_TETO_TERMINO);
  });

  it('recusa data ilegível em vez de pular', () => {
    expect(() => assertTerminoNoTeto('banana', AGORA)).toThrow(BadRequestException);
  });

  it('terminoPadraoVisita recusa término informado acima do teto (criar e editar)', () => {
    expect(() => terminoPadraoVisita(new Date('2099-12-31T00:00:00Z'), 0, AGORA)).toThrow(BadRequestException);
    expect(() => terminoPadraoVisita(new Date('2099-12-31T00:00:00Z'), 1, AGORA)).toThrow(BadRequestException);
  });

  it('padrão do prestador agendado no futuro nunca passa do teto', () => {
    const inicio = new Date(AGORA + 30 * DIA);
    const t = terminoPadraoVisita(null, 1, AGORA, inicio);
    expect(t.getTime()).toBeLessThanOrEqual(tetoTermino(AGORA).getTime());
  });
});

describe('E5: erroVisita entende dd/MM/yyyy', () => {
  it('detecta janela invertida em dd/MM/yyyy', () => {
    expect(erroVisita({ data_hora_inicio: '25/12/2026 10:00', data_hora_termino: '24/12/2026 10:00' })).toMatch(/depois/);
  });
  it('aceita janela correta em dd/MM/yyyy', () => {
    expect(erroVisita({ data_hora_inicio: '24/12/2026 10:00', data_hora_termino: '25/12/2026 10:00' })).toBeNull();
  });
  it('rejeita data ilegível (não pula a conferência)', () => {
    expect(erroVisita({ data_hora_inicio: '24/12/2026 10:00', data_hora_termino: '31/02/2026' })).toMatch(/inválida/);
    expect(erroVisita({ data_hora_termino: 'amanhã' })).toMatch(/inválida/);
  });
  it('mantém o ISO local', () => {
    expect(erroVisita({ data_hora_inicio: '2026-12-25T10:00', data_hora_termino: '2026-12-25T09:00' })).toMatch(/depois/);
    expect(instanteDaVisita('25/12/2026 10:00')).toBe(instanteDaVisita('2026-12-25T10:00'));
  });
});
