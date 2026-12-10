import { PRENOMES, SOBRENOMES } from './dados/nomes-brasil.dados';
import { GRAFIAS_OUVIDAS, ORIGENS_ESTRANGEIRAS, SOBRENOMES_ESTRANGEIROS } from './dados/sobrenomes-estrangeiros.dados';
import { nomeParecidoComBloqueado, nomesBatem } from './nome-falado';
import { casarNomeFalado, rotuloDaRegra, unicoPeloNomeFalado } from './nome-tolerante';
import {
  chaveFalada,
  chavesDaOrigem,
  ehSobrenomeEstrangeiro,
  OrigemEstrangeira,
  pronunciaBate,
  sugerirGrafia,
} from './pronuncia-estrangeira';

/**
 * Pedido do dono (10/12): "sobrenomes estrangeiros, principalmente árabes, americanos ou italianos —
 * a IA tem que ter um repertório para poder identificar". O reconhecimento escreve o sobrenome como o
 * brasileiro o lê; a chave de pronúncia da origem leva o ouvido e o canônico ao mesmo lugar.
 */
const DIC = { prenomes: PRENOMES, sobrenomes: SOBRENOMES };

/** canônico:ouvido, das listas de grafias ouvidas da curadoria (e das regras de cada origem). */
const PARES: Record<OrigemEstrangeira, string> = {
  arabe:
    'haddad:hadade haddad:radade haddad:adade maluf:malufe jafet:jafete jafet:djafet khoury:kuri nassif:nacife nassif:nassife ' +
    'sarkis:sarquiz farah:faraa mansur:mansuri younes:iunes kalil:kaliu kalil:caliu assad:assade aziz:azize habib:abibe ' +
    'habib:rabib daher:darer mattar:matare tebet:tebete tebet:tebeti kassab:cassabe skaf:escafe skaf:iscafe hatoum:ratum ' +
    'houaiss:uais chalita:xalita chedid:xedide boulos:bulus sabbag:sabague rizk:rizique ghosn:gosen youssef:iussefe ' +
    'yazbek:iazbeque nahas:narras hajjar:rajar karam:carame sleiman:esleiman',
  italiano:
    'rossi:rosse rossi:hossi ferrari:ferrare neri:nere bianchi:bianqui bianchi:bianki marchi:marqui zucchi:zuqui righi:rigui ' +
    'longhi:longui ricci:ritchi gatti:gatchi conti:contchi giacomini:djacomini girardi:jirardi migliorini:milhorini ' +
    'pagliarini:palharini gnoatto:nhoato schiavon:esquiavon zanella:sanela zanetti:saneti rizzo:ritzo rizzo:hizo ' +
    'trevisan:trevizam furlan:furlam marcon:marcao pavan:pavao volpato:voupato boff:bofe rech:reque cecchin:tchequin ' +
    'barbieri:barberi meneghetti:menegueti',
  anglo:
    'smith:esmite smith:esmiti johnson:djonson williams:uilians williams:vilians brown:braun jones:djones moore:mur ' +
    'jackson:djakson white:uaite harris:rarris clark:clarqui walker:uoker young:iangue king:kingue wright:raite scott:escote ' +
    'hill:ril green:grini baker:beiker hall:rol campbell:campbel mitchell:mitcheu parker:parquer stewart:estiuart ' +
    'murphy:marfi cook:cuque cooper:cuper reed:ride howard:rauard watson:uatisson brooks:bruques price:prais powell:pauel ' +
    'butler:batler washington:uoxinton schmidt:ximite',
};

const pares = (o: OrigemEstrangeira) => PARES[o].split(' ').map((p) => p.split(':') as [string, string]);

describe('pronúncia de sobrenome estrangeiro (pedido do dono, 10/12)', () => {
  it('repertório gerado do JSON da voz: árabes, italianos e anglo-americanos, só a-z', () => {
    expect(ORIGENS_ESTRANGEIRAS).toEqual(['arabe', 'italiano', 'anglo']);
    expect(SOBRENOMES_ESTRANGEIROS.arabe.length).toBeGreaterThan(400);
    expect(SOBRENOMES_ESTRANGEIROS.italiano.length).toBeGreaterThan(500);
    expect(SOBRENOMES_ESTRANGEIROS.anglo.length).toBeGreaterThan(400);
    for (const o of ORIGENS_ESTRANGEIRAS) for (const p of SOBRENOMES_ESTRANGEIROS[o]) expect(p).toMatch(/^[a-z]+$/);
    for (const p of ['haddad', 'tebet', 'jereissati', 'bianchi', 'casagrande', 'smith', 'wright', 'mitchell']) expect(ehSobrenomeEstrangeiro(p)).toBe(true);
    expect(ehSobrenomeEstrangeiro('silva')).toBe(false);
    expect(GRAFIAS_OUVIDAS.arabe.haddad).toContain('radade');
  });

  it('leitura do português: o que o ouvido brasileiro não distingue vira a mesma chave', () => {
    expect(chaveFalada('Trevisan')).toBe(chaveFalada('trevizan'));
    expect(chaveFalada('Nassif')).toBe(chaveFalada('nacif'));
    expect(chaveFalada('Santin')).toBe(chaveFalada('santim'));
    expect(chaveFalada('gatti')).toBe(chaveFalada('gatchi'));
    expect(chaveFalada('Jonson')).toBe(chaveFalada('djonson'));
    expect(chaveFalada('Esposito')).toBe(chaveFalada('exposito'));
    // Vogal tônica não muda, e as átonas finais só se juntam ao som que já têm (e = i, o = u).
    expect(chaveFalada('rossi')).not.toBe(chaveFalada('russo'));
    expect(chaveFalada('bianchi')).not.toBe(chaveFalada('bianco'));
  });

  it.each(ORIGENS_ESTRANGEIRAS)('%s: os pares canônico × ouvido da curadoria batem pela chave da origem', (origem) => {
    const lista = pares(origem);
    expect(lista.length).toBeGreaterThanOrEqual(30);
    for (const [canonica, ouvida] of lista) {
      expect([canonica, ouvida, chavesDaOrigem(origem, canonica).has(chaveFalada(ouvida))]).toEqual([canonica, ouvida, true]);
      expect([canonica, ouvida, pronunciaBate(ouvida, canonica, DIC)]).toEqual([canonica, ouvida, true]);
      expect([canonica, ouvida, pronunciaBate(canonica, ouvida, DIC)]).toEqual([canonica, ouvida, true]);
    }
  });

  it('mais de 100 pares batendo no total', () => {
    expect(ORIGENS_ESTRANGEIRAS.reduce((n, o) => n + pares(o).length, 0)).toBeGreaterThanOrEqual(100);
  });

  it('sobrenomes DIFERENTES da mesma origem não batem', () => {
    for (const [a, b] of [
      ['russo', 'rossi'], // vogal tônica diferente
      ['bianco', 'bianchi'],
      ['ferraro', 'ferrari'],
      ['hamad', 'haddad'],
      ['nassar', 'nassif'],
      ['said', 'saad'],
      ['salem', 'salim'],
      ['matter', 'mattar'],
      ['jonas', 'johnson'],
      ['mora', 'moore'],
      ['uate', 'white'], // "Uaite" bate; "uate" perdeu o ditongo: não é White
      ['hill', 'hall'],
      ['rizzo', 'rossi'],
    ]) {
      expect([a, b, pronunciaBate(a, b, DIC)]).toEqual([a, b, false]);
    }
  });

  it('palavra que já é nome conhecido não vira sobrenome estrangeiro mal ouvido', () => {
    // Prenome do dicionário: nunca (mesmo quando a curadoria lista: Luis × Lewis, Michel × Mitchell).
    for (const [a, b] of [['luis', 'lewis'], ['luiz', 'lewis'], ['michel', 'mitchell'], ['geraldo', 'beraldo'], ['nadir', 'nader'], ['jordana', 'giordano'], ['bruno', 'brown']]) {
      expect([a, b, pronunciaBate(a, b, DIC)]).toEqual([a, b, false]);
    }
    // Sobrenome brasileiro: só a grafia ouvida que a curadoria lista (Braun × Brown); Cruz × Cross, Matos × Matthews não.
    for (const [a, b] of [['cruz', 'cross'], ['matos', 'matthews'], ['edson', 'hudson'], ['borges', 'burgess'], ['palma', 'palmer'], ['cortes', 'curtis']]) {
      expect([a, b, pronunciaBate(a, b, DIC)]).toEqual([a, b, false]);
    }
    expect(pronunciaBate('braun', 'brown', DIC)).toBe(true);
    expect(pronunciaBate('nacif', 'nassif', DIC)).toBe(true);
    // Revisão 10/12: listada pela curadoria mas com outra leitura → é outro sobrenome real (dois sinais).
    expect(pronunciaBate('bernardes', 'bernardi', DIC)).toBe(false);
    expect(pronunciaBate('bernardi', 'bernardes', DIC)).toBe(false);
    expect(casarNomeFalado('Ana Bernardes', 'Ana Bernardi', 'vinculo')).toBeNull();
    // Outro canônico de outra família / origem: Rossi não é Rose; Martini não é Martin.
    expect(pronunciaBate('rossi', 'rose', DIC)).toBe(false);
    expect(pronunciaBate('martini', 'martin', DIC)).toBe(false);
    // A mesma família (curadoria ou mesma leitura) bate: Cury × Khoury, Hadad × Haddad.
    expect(pronunciaBate('cury', 'khoury', DIC)).toBe(true);
    expect(pronunciaBate('hadad', 'haddad', DIC)).toBe(true);
  });

  it('decisões documentadas: homófonos de verdade batem (Smyth × Smith, Conte × Conti)', () => {
    // Smyth e Smith soam iguais (e a grafia de fala já junta y/i); Conte/Conti são o mesmo sobrenome
    // italiano com a final átona trocada (regra 8 da curadoria). Fora do repertório os dois lados: nada.
    expect(pronunciaBate('smyth', 'smith', DIC)).toBe(true);
    expect(pronunciaBate('conte', 'conti', DIC)).toBe(true);
    expect(pronunciaBate('esmite', 'oliveira', DIC)).toBe(false);
    expect(pronunciaBate('', 'smith', DIC)).toBe(false);
  });

  it('sugerirGrafia: a família única do repertório, nunca ambígua', () => {
    expect(sugerirGrafia('Hadade')).toEqual({ canonica: 'haddad', origem: 'arabe' });
    expect(sugerirGrafia('radade')).toEqual({ canonica: 'haddad', origem: 'arabe' }); // família Haddad/Hadad: o mais frequente
    expect(sugerirGrafia('Bianqui')).toEqual({ canonica: 'bianchi', origem: 'italiano' });
    expect(sugerirGrafia('esquiavon')).toEqual({ canonica: 'schiavon', origem: 'italiano' });
    expect(sugerirGrafia('Esmite')).toEqual({ canonica: 'smith', origem: 'anglo' });
    expect(sugerirGrafia('uilians')).toEqual({ canonica: 'williams', origem: 'anglo' });
    expect(sugerirGrafia('Raite')).toEqual({ canonica: 'wright', origem: 'anglo' });
    // Já é canônico, não casa com nada, curto demais ou duas famílias (Rossi/Rose, Longhi/Long) → null.
    for (const p of ['haddad', 'sarquis', 'ruffini', 'kowalczyk', 'oluwaseun', 'rio', 'rosse', 'longui', '']) expect([p, sugerirGrafia(p)]).toEqual([p, null]);
  });

  it('busca tolerante: só no SOBRENOME, custo 0, regra "pronuncia-estrangeira"', () => {
    for (const uso of ['morador', 'convite', 'vinculo'] as const) {
      const c = casarNomeFalado('Rafael Hadade', 'Rafael Haddad', uso);
      expect([uso, c?.custo, c ? rotuloDaRegra(c.regras) : null]).toEqual([uso, 0, 'pronuncia-estrangeira']);
    }
    expect(casarNomeFalado('Juliana Djonson Raite', 'Juliana Johnson Wright', 'morador')?.custo).toBe(0);
    expect(casarNomeFalado('Lucas Bianqui Jordano', 'Lucas Bianchi Giordano', 'morador')).toBeNull(); // "Jordano" é prenome: não vira Giordano
    expect(casarNomeFalado('Lucas Bianqui', 'Lucas Bianchi', 'convite')?.regras).toEqual(['pronuncia-estrangeira']);
    // Primeiro nome não usa a chave: "Esmite Souza" não é "Smith Souza".
    expect(casarNomeFalado('Esmite Souza', 'Smith Souza', 'morador')).toBeNull();
    // Um afrouxamento por vez continua valendo: pronúncia (custo 0) + início cortado (1) passa; nada além.
    expect(casarNomeFalado('Nícius Hadade', 'Vinícius Haddad', 'morador')?.regras).toEqual(['inicio-cortado', 'pronuncia-estrangeira']);
    expect(casarNomeFalado('Nícius Adad', 'Vinícius Haddad Sarkis', 'vinculo')).toBeNull();
    // Sobrenomes diferentes da mesma origem continuam sem casar.
    expect(casarNomeFalado('Ana Russo', 'Ana Rossi', 'morador')).toBeNull();
    expect(casarNomeFalado('Ana Hamad', 'Ana Haddad', 'convite')).toBeNull();
  });

  it('unicidade: duas pessoas que soam igual → ninguém', () => {
    // Kalil e Khalil são grafias da mesma família, mas pessoas diferentes no cadastro: a busca não escolhe.
    const lista = [{ nome: 'Maria Kalil' }, { nome: 'Maria Khalil' }, { nome: 'Maria Nassif' }];
    expect(unicoPeloNomeFalado(lista, 'Maria Caliu', 'morador').itens).toEqual([]);
    expect(unicoPeloNomeFalado([{ nome: 'Maria Kalil' }, { nome: 'Maria Nassif' }], 'Maria Caliu', 'morador').itens).toEqual([{ nome: 'Maria Kalil' }]);
    expect(unicoPeloNomeFalado([{ nome: 'Rafael Haddad' }, { nome: 'Rafael Nassif' }], 'Rafael Radade', 'morador').itens).toEqual([{ nome: 'Rafael Haddad' }]);
  });

  it('nomesBatem e o bloqueio NÃO mudam', () => {
    expect(nomesBatem('Rafael Hadade', 'Rafael Haddad')).toBe(false);
    expect(nomesBatem('Pedro Esmite', 'Pedro Smith')).toBe(false);
    expect(nomeParecidoComBloqueado('Rafael Hadade', 'Rafael Haddad')).toBe(false);
    expect(nomeParecidoComBloqueado('Ana Bianqui', 'Ana Bianchi')).toBe(false);
  });
});
