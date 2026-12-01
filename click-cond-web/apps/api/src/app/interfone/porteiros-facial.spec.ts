import { lerPorteiros, porteiroPodeVer, validarPorteirosFacial, ROTA_TODOS, dadosDaRota } from './porteiros-facial';

describe('porteiros do facial (regras puras)', () => {
  describe('lerPorteiros', () => {
    it('null, vazio, inválido ou lista vazia → null (todos os porteiros)', () => {
      for (const v of [null, undefined, '', 'x', '{}', '[]', '"3"', '[0,-1,"a",1.5]']) expect(lerPorteiros(v)).toBeNull();
    });

    it('lista de ids inteiros positivos, sem repetição, na ordem gravada', () => {
      expect(lerPorteiros('[5,3,5,"7",0]')).toEqual([5, 3]);
    });
  });

  describe('porteiroPodeVer', () => {
    it('chamada sem lista (padrão e salvaguarda) → qualquer porteiro do condomínio', () => {
      expect(porteiroPodeVer({ porteiros_ids: null }, 3)).toBe(true);
      expect(porteiroPodeVer({}, 3)).toBe(true);
    });

    it('chamada direcionada → só os escolhidos', () => {
      expect(porteiroPodeVer({ porteiros_ids: '[3,5]' }, 3)).toBe(true);
      expect(porteiroPodeVer({ porteiros_ids: '[3,5]' }, 4)).toBe(false);
    });
  });

  describe('validarPorteirosFacial (corpo do PUT do síndico)', () => {
    it('null ou [] → null (todos)', () => {
      expect(validarPorteirosFacial(null)).toBeNull();
      expect(validarPorteirosFacial([])).toBeNull();
    });

    it('lista de ids → sem repetição', () => {
      expect(validarPorteirosFacial([4, 3, 4])).toEqual([4, 3]);
    });

    it('formato errado → 400', () => {
      for (const v of ['3', [3, 'a'], [0], [1.5], { a: 1 }, Array.from({ length: 101 }, (_, i) => i + 1)]) {
        expect(() => validarPorteirosFacial(v)).toThrow(expect.objectContaining({ status: 400 }));
      }
    });
  });

  describe('dadosDaRota (o que vai para a linha da chamada)', () => {
    it('todos sem salvaguarda → nada (a linha fica como hoje)', () => {
      expect(dadosDaRota(ROTA_TODOS)).toEqual({});
    });

    it('direcionada → a lista; salvaguarda → a marca', () => {
      expect(dadosDaRota({ ids: [3, 5], salvaguarda: false })).toEqual({ porteiros_ids: '[3,5]', porteiros_salvaguarda: 0 });
      expect(dadosDaRota({ ids: null, salvaguarda: true })).toEqual({ porteiros_ids: null, porteiros_salvaguarda: 1 });
    });
  });
});
