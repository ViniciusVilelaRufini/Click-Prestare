import { PRENOMES, SOBRENOMES } from './dados/nomes-brasil.dados';
import { nomeParecidoComBloqueado, nomesBatem } from './nome-falado';
import { casarNomeFalado, chaveHomofona, rotuloDaRegra, unicoPeloNomeFalado } from './nome-tolerante';

/**
 * Análise de 10/12: em 40 chamadas reais o começo do nome sumia no meio-duplex ("nícius vilela" por
 * Vinícius Vilela, "vinícius lela", "érica" × cadastro "Erika"). A busca tolerante é separada por uso
 * e nunca entra em nomesBatem nem no bloqueio. As tabelas abaixo são as do desenho (antes → depois).
 */
describe('nome tolerante (análise de 10/12)', () => {
  const regra = (dito: string, cadastro: string, uso: 'morador' | 'convite' | 'vinculo') => {
    const c = casarNomeFalado(dito, cadastro, uso);
    return c ? rotuloDaRegra(c.regras) : null;
  };

  it('dicionário IBGE + TSE disponível na API (gerado de voz/src/ia/dados/nomes-brasil.json)', () => {
    expect(PRENOMES.size).toBeGreaterThan(10000);
    expect(SOBRENOMES.size).toBeGreaterThan(5000);
    for (const p of ['vinicius', 'erika', 'mariana', 'ariana', 'tiago', 'iago', 'rufino']) expect(PRENOMES.has(p)).toBe(true);
    // Os fragmentos reais do corte não são nomes: por isso o início cortado vale para eles.
    for (const f of ['nicius', 'inicius', 'lela', 'fini']) expect(PRENOMES.has(f) || SOBRENOMES.has(f)).toBe(false);
  });

  it('chaveHomofona: grafias que o ouvido não distingue, sem mexer em vogal', () => {
    expect(chaveHomofona('erica')).toBe(chaveHomofona('erika'));
    expect(chaveHomofona('karina')).toBe(chaveHomofona('carina'));
    expect(chaveHomofona('jhonatan')).toBe(chaveHomofona('jonatan'));
    expect(chaveHomofona('luiza')).toBe(chaveHomofona('luisa'));
    expect(chaveHomofona('luiz')).toBe(chaveHomofona('luis'));
    expect(chaveHomofona('souza')).toBe(chaveHomofona('sousa'));
    expect(chaveHomofona('helen')).toBe(chaveHomofona('elen'));
    expect(chaveHomofona('gean')).toBe(chaveHomofona('jean'));
    expect(chaveHomofona('queila')).toBe(chaveHomofona('keila'));
    expect(chaveHomofona('christian')).toBe(chaveHomofona('cristian'));
    // Vogal nunca muda: Bruno ≠ Bruna, Mário ≠ Maria, Paulo ≠ Paula, Daniel ≠ Daniela.
    for (const [a, b] of [['bruno', 'bruna'], ['mario', 'maria'], ['paulo', 'paula'], ['daniel', 'daniela'], ['gabriel', 'gabriela']]) {
      expect(chaveHomofona(a)).not.toBe(chaveHomofona(b));
    }
  });

  describe('uso morador (acharUnidadeDoMorador tolerante)', () => {
    it('acha os casos reais pelo homófono, início cortado ou sobrenome cortado', () => {
      expect(regra('vinícius lela', 'Vinícius Vilela Rufini', 'morador')).toBe('sobrenome-cortado'); // chamada 153
      expect(regra('érica vilela', 'Erika Vilela Rufini', 'morador')).toBe('homofono');
      expect(regra('nícius vilela', 'Vinícius Vilela Rufini', 'morador')).toBe('inicio-cortado');
      expect(regra('inícius vilela ruffini', 'Vinícius Vilela Rufini', 'morador')).toBe('inicio-cortado');
      expect(regra('vinícius de lézbo fini', 'Vinícius Vilela Rufini', 'morador')).toBe('sobrenome-cortado');
      expect(regra('carina alves', 'Karina Alves', 'morador')).toBe('homofono');
      expect(regra('jonatan moura', 'Jhonatan Moura', 'morador')).toBe('homofono');
      expect(regra('luisa prado', 'Luiza Prado', 'morador')).toBe('homofono');
    });

    it('l↔r fica de fora no morador (Daria × Dália seria falso positivo novo)', () => {
      expect(regra('elika vilela', 'Erika Vilela Rufini', 'morador')).toBeNull(); // chamada 46
      expect(regra('daria martins', 'Dália Martins', 'morador')).toBeNull();
    });

    it('casos reais que continuam sem achar', () => {
      expect(regra('mica vilela', 'Erika Vilela Rufini', 'morador')).toBeNull();
      expect(regra('vinícius ela', 'Vinícius Vilela Rufini', 'morador')).toBeNull(); // 3 letras: só no convite
      expect(regra('vinícius família', 'Vinícius Vilela Rufini', 'morador')).toBeNull();
      expect(regra('augusta vilela', 'Vinícius Vilela Rufini', 'morador')).toBeNull();
      expect(regra('evnis vilela', 'Vinícius Vilela Rufini', 'morador')).toBeNull();
    });
  });

  it('falsos positivos perigosos continuam falsos em todos os usos', () => {
    const pares: [string, string][] = [
      ['Bruna Souza', 'Bruno Souza'],
      ['Daniela Costa', 'Daniel Costa'],
      ['Paula Ferreira', 'Paulo Ferreira'],
      ['Paulo Pereira', 'Paulo Ferreira'],
      ['Maria Santos', 'Mário Santos'],
      ['Gabriel Nunes', 'Gabriela Nunes'],
      // A trava do dicionário: o fragmento é ele mesmo um nome real.
      ['Ariana Silva', 'Mariana Silva'],
      ['Iago Oliveira', 'Tiago Oliveira'],
      ['Elson Lima', 'Nelson Lima'],
      ['Lena Rocha', 'Helena Rocha'],
      ['Ana Pereira', 'Luana Pereira'],
    ];
    for (const [dito, cadastro] of pares) {
      expect([dito, cadastro, regra(dito, cadastro, 'morador')]).toEqual([dito, cadastro, null]);
      expect([dito, cadastro, regra(dito, cadastro, 'vinculo')]).toEqual([dito, cadastro, null]);
    }
    // No convite, só os que têm o primeiro nome legível (prenome do dicionário) e não casam por l/r.
    for (const [dito, cadastro] of pares) expect([dito, cadastro, regra(dito, cadastro, 'convite')]).toEqual([dito, cadastro, null]);
  });

  it('o dicionário trava também o sobrenome cortado ("costa" de Acosta, "dias" de Abdias)', () => {
    expect(regra('Pedro Costa', 'Pedro Acosta', 'morador')).toBeNull();
    expect(regra('Pedro Dias', 'Pedro Abdias', 'morador')).toBeNull();
  });

  it('nunca 2 afrouxamentos: início cortado + sobrenome cortado não casa', () => {
    expect(regra('nicius lela', 'Vinícius Vilela Rufini', 'morador')).toBeNull();
    expect(regra('nicius lela', 'Vinícius Vilela Rufini', 'convite')).toBeNull();
    expect(regra('nicius lela', 'Vinícius Vilela', 'vinculo')).toBeNull();
    // Primeiro nome ilegível exige o sobrenome exato (custo 0).
    expect(regra('isso lela', 'Vinícius Vilela Rufini', 'convite')).toBeNull();
    // Nome de uma palavra só nunca casa pela tolerância.
    expect(casarNomeFalado('nícius', 'Vinícius Vilela', 'convite')).toBeNull();
    expect(casarNomeFalado('ela', 'Vinícius Vilela Rufini', 'convite')).toBeNull();
    expect(casarNomeFalado('', 'Vinícius Vilela', 'morador')).toBeNull();
  });

  describe('uso convite (lista de hoje da unidade)', () => {
    const conv = (nome: string) => ({ tipo: 'convite', nome });
    const casa = (lista: { nome: string }[], dito: string) => {
      const r = unicoPeloNomeFalado(lista, dito, 'convite');
      return r.itens.length ? rotuloDaRegra(r.regras) : null;
    };
    const vinicius = [conv('Vinícius Vilela Rufini')];
    const erica = [conv('Érica Vilela')];
    const casal = [conv('Vinícius Vilela Rufini'), conv('Erika Vilela Rufini')];
    const outros = [conv('Bruno Souza'), conv('Daniel Costa'), conv('Paulo Ferreira'), conv('Mário Santos')];

    it('acha o convidado dos casos reais', () => {
      expect(casa(vinicius, 'nícius vilela')).toBe('inicio-cortado');
      expect(casa(vinicius, 'inícius vilela ruffini')).toBe('inicio-cortado');
      expect(casa(vinicius, 'nisio villela ruffini')).toBe('primeiro-ilegivel');
      expect(casa(vinicius, 'vinícius ela')).toBe('sobrenome-cortado');
      expect(casa(vinicius, 'isso vilela')).toBe('primeiro-ilegivel');
      expect(casa(vinicius, 'isso é vilela')).toBe('primeiro-ilegivel');
      expect(casa(erica, 'mica vilela')).toBe('primeiro-ilegivel');
      expect(casa(erica, 'elika vilela')).toBe('l/r');
      expect(casa(vinicius, 'vinícius de lézbo fini')).toBe('sobrenome-cortado');
      expect(casa(vinicius, 'ela')).toBeNull();
    });

    it('dois convidados casando → nenhum (ambíguo)', () => {
      expect(casa(casal, 'mica vilela')).toBeNull();
      expect(casa(casal, 'isso vilela')).toBeNull();
      expect(casa(casal, 'nícius vilela')).toBeNull();
      // O mesmo convidado em dois convites conta uma vez.
      expect(casa([conv('Vinícius Vilela Rufini'), conv('vinicius vilela rufini')], 'nícius vilela')).toBe('inicio-cortado');
    });

    it('falsos positivos: só "xyz souza" (primeiro nome ilegível + sobrenome exato) passa — risco aceito no desenho', () => {
      for (const dito of ['bruna souza', 'daniela costa', 'paula ferreira', 'paulo pereira', 'maria santos']) expect([dito, casa(outros, dito)]).toEqual([dito, null]);
      expect(casa(outros, 'xyz souza')).toBe('primeiro-ilegivel');
    });
  });

  describe('uso vinculo (Pessoa sem documento, posição a posição)', () => {
    it('Pessoas como estão em produção (2000029 "Vinícius Vilela", 2000022 "Erika Vilela")', () => {
      expect(regra('Vinícius Vilela Ruffini', 'Vinícius Vilela', 'vinculo')).toBe('sobrenome-a-mais-no-fim');
      expect(regra('Nícius Vilela', 'Vinícius Vilela', 'vinculo')).toBe('inicio-cortado');
      expect(regra('Érica Vilela', 'Erika Vilela', 'vinculo')).toBe('homofono');
      expect(regra('Erika Vilela Rufini', 'Erika Vilela', 'vinculo')).toBe('sobrenome-a-mais-no-fim');
      // "rufino" é prenome: não conta como sobrenome a mais.
      expect(regra('Vinícius Vilela Rufino', 'Vinícius Vilela', 'vinculo')).toBeNull();
      for (const dito of ['Mica Vilela', 'Vinícius Ela', 'Nisio Villela Ruffini', 'Elika Vilela Rufini']) {
        expect([dito, regra(dito, 'Vinícius Vilela', 'vinculo'), regra(dito, 'Erika Vilela', 'vinculo')]).toEqual([dito, null, null]);
      }
    });

    it('nome composto não liga: "Maria Silva" × "Maria Clara Silva" / "Maria Silva Santos"', () => {
      expect(regra('Maria Silva', 'Maria Clara Silva', 'vinculo')).toBeNull();
      expect(regra('Maria Silva', 'Maria Silva Santos', 'vinculo')).toBeNull();
      expect(regra('Ana Souza', 'Ana Paula Souza', 'vinculo')).toBeNull();
      expect(regra('Paula Souza', 'Ana Paula Souza', 'vinculo')).toBeNull();
    });
  });

  it('nomesBatem e o bloqueio NÃO mudam: "nícius vilela" continua sem bater', () => {
    expect(nomesBatem('nícius vilela', 'Vinícius Vilela')).toBe(false);
    expect(nomesBatem('érica vilela', 'Erika Vilela')).toBe(false);
    expect(nomeParecidoComBloqueado('nícius vilela', 'Vinícius Vilela')).toBe(false);
    expect(nomeParecidoComBloqueado('vinícius lela', 'Vinícius Vilela')).toBe(false);
  });
});

/** N4 (análise de 10/12): a busca tolerante não refaz o casamento que a estrita recusou como família. */
describe('nome tolerante × família (N4)', () => {
  it('2º nome legível e contraditório, ou agnomes diferentes → não casa em nenhum uso', () => {
    for (const uso of ['morador', 'convite', 'vinculo'] as const) {
      expect(casarNomeFalado('Ana Paula Souza', 'Ana Beatriz Souza', uso)).toBeNull();
      expect(casarNomeFalado('Maria A. Silva', 'Maria Beatriz Silva', uso)).toBeNull();
      expect(casarNomeFalado('Carlos Silva Junior', 'Carlos Souza Junior', uso)).toBeNull();
      expect(casarNomeFalado('Carlos Pereira Filho', 'Carlos Pereira Neto', uso)).toBeNull();
    }
  });

  it('2º nome que não é nome nenhum é ouvido errado, não contradição: "vinícius de lézbo fini" continua casando', () => {
    expect(casarNomeFalado('vinícius de lézbo fini', 'Vinícius Vilela Rufini', 'morador')?.regras).toEqual(['sobrenome-cortado']);
    expect(casarNomeFalado('nisio villela ruffini', 'Vinícius Vilela Rufini', 'convite')?.regras).toEqual(['primeiro-ilegivel']);
  });
});
