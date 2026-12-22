import { areaFechada, dentroDaFaixa, textoDoAviso } from './regras';

const dia = (...blocos: [string, string][]) => ({ nome: 'Dia', horarios: blocos.map(([horarioDe, horarioAte]) => ({ horarioDe, horarioAte })) });
const semana = (...blocos: [string, string][]) => JSON.stringify(Array.from({ length: 7 }, () => dia(...blocos)));
/** 22/12/2026 é terça. Horário de Brasília. */
const as = (hora: string, d = '2026-12-22') => new Date(`${d}T${hora}:00-03:00`);

describe('areaFechada', () => {
  const g = semana(['08:00', '12:00'], ['14:00', '22:00']);
  it.each([
    ['09:00', null],
    ['22:14', null], // tolerância para quem está saindo
    ['22:15', { desde: '22:00' }],
    ['23:42', { desde: '22:00' }],
    ['03:00', { desde: '22:00' }], // fechou ontem
    ['12:30', { desde: '12:00' }],
    ['07:59', { desde: '22:00' }],
    ['08:00', null],
  ])('às %s', (h, r) => expect(areaFechada(g, as(h))).toEqual(r));

  it('sem grade, grade vazia ou inválida: não dá para saber, não avisa', () => {
    for (const x of [null, '', '[]', 'x', '{}', semana()]) expect(areaFechada(x, as('03:00'))).toBeNull();
  });

  it('dia sem horário está fechado; índice 0 é segunda', () => {
    const soSegunda = JSON.stringify([dia(['08:00', '22:00']), ...Array.from({ length: 6 }, () => dia())]);
    expect(areaFechada(soSegunda, as('10:00', '2026-12-21'))).toBeNull();
    expect(areaFechada(soSegunda, as('10:00', '2026-12-22'))).toEqual({ desde: '22:00' }); // fechou ontem
    expect(areaFechada(soSegunda, as('10:00', '2026-12-23'))).toEqual({ desde: null }); // faz mais de um dia
  });

  it('fecha à meia-noite (24:00): a tolerância passa para o dia seguinte', () => {
    const tarde = semana(['10:00', '24:00']);
    expect(areaFechada(tarde, as('23:59'))).toBeNull();
    expect(areaFechada(tarde, as('00:10'))).toBeNull();
    expect(areaFechada(tarde, as('00:20'))).toEqual({ desde: '00:00' });
  });

  it('bloco que vira a noite (18:00 às 02:00) vale até as 2', () => {
    const vira = semana(['18:00', '02:00']);
    expect(areaFechada(vira, as('01:00'))).toBeNull();
    expect(areaFechada(vira, as('03:00'))).toEqual({ desde: '02:00' });
  });
});

describe('dentroDaFaixa', () => {
  it.each([
    ['22:00', '06:00', '23:00', true],
    ['22:00', '06:00', '05:59', true],
    ['22:00', '06:00', '06:00', false],
    ['22:00', '06:00', '12:00', false],
    ['08:00', '18:00', '12:00', true],
    ['08:00', '18:00', '18:00', false],
    ['00:00', '00:00', '12:00', true], // o dia todo
  ])('%s às %s, %s: %s', (de, ate, h, r) => expect(dentroDaFaixa(de, ate, as(h))).toBe(r));
});

it('textoDoAviso', () => {
  expect(textoDoAviso('area_fechada', { area: 'Piscina', desde: '22:00' })).toBe('Pessoa em Piscina (fechada desde 22:00)');
  expect(textoDoAviso('area_fechada', { area: 'Piscina', desde: null })).toBe('Pessoa em Piscina (fechada agora)');
  expect(textoDoAviso('parado', { segundos: 130 })).toBe('Alguém parado há 2 min');
  expect(textoDoAviso('parado', { segundos: 45 })).toBe('Alguém parado há 45 s');
  expect(textoDoAviso('sem_imagem', {})).toBe('Câmera sem imagem');
  expect(textoDoAviso('carona', { pessoas: 2, liberados: 1 })).toBe('Possível carona: 2 pessoas passaram, 1 acesso liberado');
});
