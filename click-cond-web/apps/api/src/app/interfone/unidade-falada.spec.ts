import { acharUnidade, lerUnidadeFalada } from './unidade-falada';
import type { AptoDoCondominio } from './unidade-falada';

/**
 * Leva 2, G: a letra do bloco dita pelo nome ("bloco dê", "torre cê") e o número que só existe num
 * bloco. Achado pelo visitante sintético: "302 bloco dê", com o 302 só no D, voltava ambíguo.
 */
const apto = (id: number, apto: string, bloco: string | null): AptoDoCondominio => ({ id, apto, bloco });
const PREDIO: AptoDoCondominio[] = [
  apto(1, '106', 'A'),
  apto(2, '106', 'B'),
  apto(3, '302', 'C'),
  apto(4, '302', 'D'),
  apto(5, '12', 'A'),
  apto(6, '12', 'B'),
  apto(7, '12', 'C'),
  apto(8, '401', 'D'),
  apto(9, '106', 'E'),
];
const achou = (texto: string, lista = PREDIO) => {
  const r = acharUnidade(texto, lista);
  return r.tipo === 'achou' ? `${r.apto.bloco} ${r.apto.apto}` : r;
};

describe('unidade falada — letra do bloco por extenso (leva 2, G)', () => {
  it('"bloco dê 302", "bloco bê apartamento 106", "torre cê 12", "apartamento cento e seis bloco á"', () => {
    expect(achou('bloco dê 302')).toBe('D 302');
    expect(achou('bloco bê apartamento 106')).toBe('B 106');
    expect(achou('torre cê 12')).toBe('C 12');
    expect(achou('apartamento cento e seis bloco á')).toBe('A 106');
    expect(achou('prédio é, 106')).toBe('E 106');
    expect(achou('bloco be, cento e seis')).toBe('B 106');
    expect(achou('106 do bloco dê')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B', 'Bloco E'] });
  });

  it('a letra só vira bloco logo depois de bloco/torre/prédio; "de" preposição não vira D', () => {
    expect(lerUnidadeFalada('apartamento 106 do bloco de cima').bloco).not.toBe('d');
    expect(achou('apartamento 106 do bloco de cima')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B', 'Bloco E'] });
    expect(lerUnidadeFalada('é de 302').bloco).toBeNull();
    expect(lerUnidadeFalada('bloco dê 302').bloco).toBe('d');
    expect(lerUnidadeFalada('torre efe 12').bloco).toBe('f');
    expect(lerUnidadeFalada('bloco agá').bloco).toBe('h');
    expect(lerUnidadeFalada('bloco jota 3').bloco).toBe('j');
  });

  it('número que só existe num bloco resolve para ele mesmo com a letra que não fecha', () => {
    expect(achou('302 bloco dê', [apto(4, '302', 'D'), apto(8, '401', 'D')])).toBe('D 302');
    expect(achou('401 bloco bê')).toBe('D 401');
    expect(achou('401')).toBe('D 401');
    // Em mais de um bloco, sem a letra certa: ambíguo, como antes.
    expect(achou('302 bloco xis')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco C', 'Bloco D'] });
  });
});

/**
 * Sintético 41 (01/12, detector de língua): a visitante em espanhol disse "bloque a ciento seis" e o
 * reconhecimento (pt-BR) colou o "me" de "me llamo" no número ("cento seisme"): identificar_unidade
 * voltava encontrada falso. Números em espanhol e inglês, "bloque/block/torre" e palavra colada no fim.
 */
describe('unidade falada — espanhol, inglês e palavra colada no número (sintético 41)', () => {
  it('espanhol: "bloque a ciento seis", "uno cero seis bloque be", "trescientos dos bloque de", "doce bloque c"', () => {
    expect(achou('bloque a ciento seis')).toBe('A 106');
    expect(achou('bloque A, uno cero seis')).toBe('A 106');
    expect(achou('uno cero seis bloque be')).toBe('B 106');
    expect(achou('trescientos dos bloque de')).toBe('D 302');
    expect(achou('departamento doce, bloque c')).toBe('C 12');
    expect(achou('cuatrocientos uno')).toBe('D 401');
  });

  it('inglês: "block a apartment one oh six", "one hundred six block b", "four hundred and one", "tower c twelve"', () => {
    expect(achou('block a apartment one oh six')).toBe('A 106');
    expect(achou('Block B, one zero six')).toBe('B 106');
    expect(achou('one hundred six block b')).toBe('B 106');
    expect(achou('four hundred and one')).toBe('D 401');
    expect(achou('tower c twelve')).toBe('C 12');
    expect(achou('three oh two, block dee')).toBe('D 302');
  });

  it('"torre b", e a transcrição pt-BR do espanhol ("bloque a cento seis")', () => {
    expect(achou('torre b cento e seis')).toBe('B 106');
    expect(achou('bloque a cento seis')).toBe('A 106');
  });

  it('palavra colada no fim do número: "cento seisme", "seisme llamo" — sem inventar unidade', () => {
    expect(achou('bloco a cento seisme')).toBe('A 106');
    expect(achou('bloque a ciento seisme llamo lucia fernandez')).toBe('A 106');
    expect(achou('bloco a um zero seisme')).toBe('A 106');
    // sem número antes, a palavra não vira número
    expect(achou('seisme')).toEqual({ tipo: 'nao' });
    expect(achou('bloco a seismo')).toEqual({ tipo: 'nao' });
    // colado com algo que não é palavra de ligação: não adivinha
    expect(achou('bloco a cento seisxyz')).toEqual({ tipo: 'nao' });
  });

  it('palavras ambíguas só viram número junto de outro número ("dos", "oh", "once")', () => {
    expect(lerUnidadeFalada('apartamento dos fundos').aptos).toEqual([]);
    expect(lerUnidadeFalada('oh, bloco a').aptos).toEqual([]);
    expect(lerUnidadeFalada('ciento dos').aptos).toEqual(['102']);
    expect(lerUnidadeFalada('one oh one').aptos).toEqual(['101']);
  });

  it('o português continua igual', () => {
    expect(achou('bloco a cento e seis')).toBe('A 106');
    expect(achou('trezentos e dois bloco dê')).toBe('D 302');
    expect(lerUnidadeFalada('bloco dois, um zero meia').aptos).toEqual(['106']);
  });
});
