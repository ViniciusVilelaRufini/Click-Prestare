import { janelaEncerrada, seloPin, statusVisitante, TOLERANCIA_JANELA_MS } from './status-visitante.util';

describe('seloPin', () => {
  const agora = new Date('2026-11-30T15:00:00Z').getTime();
  const iso = (ms: number) => new Date(ms).toISOString();

  it('sem PIN: null', () => {
    expect(seloPin({ temPinAtivo: false, codigo_acesso: null }, agora)).toBeNull();
  });

  it('PIN com término no futuro: ativo', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: iso(agora + 3600_000) }, agora)).toBe('ativo');
  });

  // Regressões 11/12 (ponto 13): a mesma regra do portão — sem término é vencido (o PIN não abre);
  // só quem está dentro continua com o PIN valendo para sair.
  it('sem término: expirado (o portão nega)', () => {
    expect(seloPin({ codigo_acesso: '123456', data_hora_termino: null }, agora)).toBe('expirado');
  });

  it('sem término mas dentro: ativo (o PIN vale para sair)', () => {
    expect(seloPin({ codigo_acesso: '123456', data_hora_termino: null, data_entrada: iso(agora - 3600_000), data_saida: null }, agora)).toBe('ativo');
  });

  it('término vencido: "expirado" (não "Ativo (Protegido)" ao lado de "Janela expirada")', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: '2026-11-26T20:39:00Z' }, agora)).toBe('expirado');
  });

  it('dentro da tolerância do terminal ainda vale', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: iso(agora - TOLERANCIA_JANELA_MS + 60_000) }, agora)).toBe('ativo');
  });
});

/** Regressões 11/12 (ponto 13): status da linha pela regra do portão. */
describe('statusVisitante / janelaEncerrada — regra do portão', () => {
  const agora = new Date('2026-12-11T15:00:00Z').getTime(); // 12:00 em Brasília
  const iso = (ms: number) => new Date(ms).toISOString();
  const fimDeHoje = '2026-12-12T02:59:59.999Z'; // 23:59:59 de 11/12 em Brasília

  it('liberado sem término: janela encerrada, não "Liberado"', () => {
    const v = { liberado: 1, data_hora_inicio: iso(agora - 3600_000), data_hora_termino: null };
    expect(janelaEncerrada(v, agora)).toBe(true);
    expect(statusVisitante(v, agora)).toBe('saiu');
  });

  it('prestador de um dia que saiu: "Saiu" (perde a liberação na saída)', () => {
    const v = { liberado: 1, is_prestador: 1, data_entrada: iso(agora - 7200_000), data_saida: iso(agora - 3600_000), data_hora_termino: fimDeHoje };
    expect(statusVisitante(v, agora)).toBe('saiu');
  });

  it('prestador com janela recorrente (> 24 h) que saiu: segue liberado', () => {
    const v = { liberado: 1, is_prestador: 1, data_hora_inicio: iso(agora - 86400_000), data_entrada: iso(agora - 7200_000), data_saida: iso(agora - 3600_000), data_hora_termino: iso(agora + 30 * 86400_000) };
    expect(statusVisitante(v, agora)).toBe('liberado');
  });

  // Produção 11/12 22:01: janela de 4 h atravessando a meia-noite é de um dia (regra > 24 h).
  it('prestador e visitante com dias, janela 22:01 → 02:01, que saíram às 22:08: "Saiu"', () => {
    const noite = new Date('2026-12-12T01:01:00Z').getTime(); // 22:01 de 11/12 em Brasília
    const base = { liberado: 1, data_hora_inicio: iso(noite), data_hora_termino: iso(noite + 4 * 3600_000), data_entrada: iso(noite + 60_000), data_saida: iso(noite + 7 * 60_000) };
    expect(statusVisitante({ ...base, is_prestador: 1 }, noite + 8 * 60_000)).toBe('saiu');
    expect(statusVisitante({ ...base, dias_semana: 'sex' }, noite + 8 * 60_000)).toBe('saiu');
  });

  it('recorrente no último dia que saiu: "Saiu"; com vaga: segue liberado', () => {
    const v = { liberado: 1, dias_semana: 'seg,ter,qua,qui,sex', data_entrada: iso(agora - 7200_000), data_saida: iso(agora - 3600_000), data_hora_termino: fimDeHoje };
    expect(statusVisitante(v, agora)).toBe('saiu');
    expect(statusVisitante({ ...v, temVaga: true }, agora)).toBe('liberado');
  });
});

describe('statusVisitante — bloqueado (segurança 11/12, E4)', () => {
  // O bloqueio não zera mais `liberado` nem o PIN; a tela trata bloqueado como sem acesso.
  it('liberado e bloqueado não aparece como liberado', () => {
    const agora = Date.UTC(2026, 11, 11, 15);
    const v = { liberado: 1, data_hora_inicio: new Date(agora - 3600_000).toISOString(), data_hora_termino: new Date(agora + 3600_000).toISOString() };
    expect(statusVisitante(v, agora)).toBe('liberado');
    expect(statusVisitante({ ...v, bloqueado: 1 }, agora)).toBe('saiu');
  });
});
