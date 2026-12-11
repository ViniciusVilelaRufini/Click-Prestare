import { dentroDoPlantao, validarResponsaveis } from './horario-plantao';

// 2026-12-12 é sábado; Brasília = UTC-3.
const sabado0200 = new Date('2026-12-12T05:00:00Z');
const sabado0700 = new Date('2026-12-12T10:00:00Z');
const domingo1200 = new Date('2026-12-13T15:00:00Z');
const sexta1800 = new Date('2026-12-11T21:00:00Z');
const sexta1759 = new Date('2026-12-11T20:59:00Z');

describe('dentroDoPlantao', () => {
  const noite = { dias: '5', hora_inicio: '22:00', hora_fim: '06:00' };

  it('janela que atravessa a meia-noite cobre a madrugada do dia seguinte', () => {
    expect(dentroDoPlantao(noite, sabado0200)).toBe(true);
  });
  it('depois do fim da janela noturna fica de fora', () => {
    expect(dentroDoPlantao(noite, sabado0700)).toBe(false);
  });
  it('sem horas vale o dia todo, mas só nos dias marcados', () => {
    expect(dentroDoPlantao({ dias: '12345', hora_inicio: null, hora_fim: null }, domingo1200)).toBe(false);
    expect(dentroDoPlantao({ dias: '0', hora_inicio: null, hora_fim: null }, domingo1200)).toBe(true);
  });
  it('o fim é exclusivo', () => {
    const dia = { dias: '0123456', hora_inicio: '08:00', hora_fim: '18:00' };
    expect(dentroDoPlantao(dia, sexta1800)).toBe(false);
    expect(dentroDoPlantao(dia, sexta1759)).toBe(true);
  });
  it('fim 24:00 vai até o último minuto', () => {
    expect(dentroDoPlantao({ dias: '5', hora_inicio: '18:00', hora_fim: '24:00' }, new Date('2026-12-12T02:59:00Z'))).toBe(true);
  });
});

describe('validarResponsaveis', () => {
  const base = {
    id_user: 1, papel: 'sindico', ordem: 0, emergencia: true, condominio: true, sem_resposta: false,
    alarmes: true, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: true,
  };
  const com = (extra: object) => validarResponsaveis([{ ...base, ...extra }]);

  it('aceita lista vazia e um item válido', () => {
    expect(validarResponsaveis([])).toEqual({ ok: true, itens: [] });
    expect(validarResponsaveis([base]).ok).toBe(true);
    expect(com({ hora_inicio: '22:00', hora_fim: '24:00' }).ok).toBe(true);
  });
  it('rejeita mais de 10 itens', () => {
    const lista = Array.from({ length: 11 }, (_, i) => ({ ...base, id_user: i + 1 }));
    expect(validarResponsaveis(lista).ok).toBe(false);
  });
  it('rejeita usuário repetido, papel e dias inválidos', () => {
    expect(validarResponsaveis([base, base]).ok).toBe(false);
    expect(com({ papel: 'porteiro' }).ok).toBe(false);
    expect(com({ dias: '778' }).ok).toBe(false);
    expect(com({ dias: '11' }).ok).toBe(false);
  });
  it('rejeita horário pela metade, igual ou inválido', () => {
    expect(com({ hora_inicio: '22:00' }).ok).toBe(false);
    expect(com({ hora_inicio: '08:00', hora_fim: '08:00' }).ok).toBe(false);
    expect(com({ hora_inicio: '25:00', hora_fim: '08:00' }).ok).toBe(false);
  });
  it('rejeita ordem fora da faixa e flag que não é boolean', () => {
    expect(com({ ordem: 100 }).ok).toBe(false);
    expect(com({ alarmes: 1 }).ok).toBe(false);
  });
});
