import { bloqueadoPorRegrasAcessoNoInstante, RegraAcessoLike } from './access-rules.util';

/** F13 (11/12) — a alternância do leitor `auto` avalia a regra de SAÍDA no horário de Brasília. */
describe('F13 — regra de saída do leitor auto em Brasília', () => {
  const saidaManha: RegraAcessoLike = {
    sentido: 'saida',
    hora_inicio: '08:00',
    hora_fim: '12:00',
    permitir_morador: 1,
    permitir_visitante: 0,
    permitir_prestador: 0,
    permitir_funcionario: 0,
  };

  it('14:00 UTC = 11:00 em Brasília: saída permitida (não usa UTC)', () => {
    expect(bloqueadoPorRegrasAcessoNoInstante([saidaManha], 'saida', 'morador', new Date('2026-12-11T14:00:00Z'))).toBe(false);
  });

  it('10:00 UTC = 07:00 em Brasília: fora da janela, bloqueada', () => {
    expect(bloqueadoPorRegrasAcessoNoInstante([saidaManha], 'saida', 'morador', new Date('2026-12-11T10:00:00Z'))).toBe(true);
  });

  it('a chamada do webhook usa o helper de Brasília, não toTimeString', () => {
    const fs = require('fs');
    const src: string = fs.readFileSync(require.resolve('./facial.service'), 'utf8');
    expect(src).not.toMatch(/toTimeString\(\)\.substring\(0, 5\)/);
  });
});
