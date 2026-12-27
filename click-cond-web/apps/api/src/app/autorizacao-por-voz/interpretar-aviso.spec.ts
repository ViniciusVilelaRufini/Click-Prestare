import { interpretarAviso, type UnidadeDoMorador } from './interpretar-aviso';

// Domingo, 27/12/2026, 14:00 em Brasília.
const AGORA = new Date('2026-12-27T17:00:00Z');
const MINHAS: UnidadeDoMorador[] = [
  { id_apartamento: 10, apto: '302', bloco: 'A' },
  { id_apartamento: 11, apto: '101', bloco: 'B' },
];
const ler = (texto: string, ia: object, agora = AGORA) =>
  interpretarAviso(JSON.stringify({ pedido: 'autorizar', ...ia }), texto, MINHAS, agora);

describe('interpretarAviso', () => {
  it('"minha irmã Paula chega às 19h": hoje, com o fim do dia sugerido', () => {
    const r = ler('minha irmã Paula chega às 19h', { nomes: ['Paula'], parentesco: 'irmã', hora: '19:00' });
    expect(r).toMatchObject({
      entendeu: true, nome: 'Paula', parentesco: 'irmã', tipo: 'visitante', unidade: null,
      inicio: '27/12/2026 19:00', termino: '27/12/2026 23:59',
    });
    expect(r.avisos.join(' ')).toMatch(/considerei hoje.*fim do dia/);
  });

  it('amanhã, período falado, até quando fica', () => {
    const r = ler('o João vem amanhã das 2 da tarde até as 8 da noite', {
      nomes: ['João'], dia: 'amanha', hora: '02:00', periodo: 'tarde', hora_fim: '08:00', periodo_fim: 'noite',
    });
    expect([r.inicio, r.termino]).toEqual(['28/12/2026 14:00', '28/12/2026 20:00']);
    expect(r.avisos).toEqual([]);
  });

  it('hora sem período é ambígua: volta vazia, sem palpite', () => {
    const r = ler('a Paula chega amanhã às 7', { nomes: ['Paula'], dia: 'amanha', hora: '07:00' });
    expect(r.inicio).toBeNull();
    expect(r.termino).toBeNull();
    expect(r.avisos[0]).toContain('da manhã ou da noite');
  });

  it('a IA que escolhe 19:00 para "às 7" não passa', () => {
    expect(ler('a Paula chega amanhã às 7', { nomes: ['Paula'], dia: 'amanha', hora: '19:00' }).inicio).toBeNull();
  });

  it('período inventado pela IA não vale; "amanhã" e "boa noite" não são período', () => {
    expect(ler('a Paula chega amanhã às 7', { nomes: ['Paula'], dia: 'amanha', hora: '07:00', periodo: 'manha' }).inicio).toBeNull();
    expect(ler('boa noite, a Paula chega amanhã às 7', { nomes: ['Paula'], dia: 'amanha', hora: '07:00', periodo: 'noite' }).inicio).toBeNull();
  });

  it('por extenso: sete e meia da noite', () => {
    for (const hora of ['07:30', '19:30']) {
      expect(ler('Paula chega hoje às sete e meia da noite', { nomes: ['Paula'], dia: 'hoje', hora }).inicio).toBe('27/12/2026 19:30');
    }
  });

  it('hora que já passou volta para o morador escolher', () => {
    const r = ler('a Paula chega hoje às 13h', { nomes: ['Paula'], dia: 'hoje', hora: '13:00' });
    expect(r.inicio).toBeNull();
    expect(r.avisos[0]).toContain('já passou');
  });

  it('dia da semana: o próximo; no próprio dia ou "que vem" é ambíguo', () => {
    const base = { nomes: ['Ana'], hora: '15:00' };
    expect(ler('Ana vem sexta às 15h', { ...base, dia: 'sex' }).inicio).toBe('01/01/2027 15:00');
    expect(ler('Ana vem domingo às 15h', { ...base, dia: 'dom' }).inicio).toBeNull();
    expect(ler('Ana vem sexta que vem às 15h', { ...base, dia: 'sex' }).inicio).toBeNull();
  });

  it('dia do mês: o próximo; data que não existe ou não foi dita volta vazia', () => {
    const base = { nomes: ['Ana'], hora: '15:00' };
    expect(ler('Ana vem dia 30 às 15h', { ...base, dia: '30' }).inicio).toBe('30/12/2026 15:00');
    expect(ler('Ana vem dia 5 às 15h', { ...base, dia: '05' }).inicio).toBe('05/01/2027 15:00');
    expect(ler('Ana vem dia 3 de janeiro às 15h', { ...base, dia: '03/01' }).inicio).toBe('03/01/2027 15:00');
    expect(ler('Ana vem dia 20 de dezembro às 15h', { ...base, dia: '20/12' }).inicio).toBeNull();
    expect(ler('Ana vem dia 31 de fevereiro às 15h', { ...base, dia: '31/02' }).inicio).toBeNull();
    expect(ler('Ana vem às 15h', { ...base, dia: '30' }).inicio).toBeNull();
    expect(ler('Ana vem depois de amanhã às 15h', { ...base, dia: 'amanha' }).inicio).toBeNull();
    expect(ler('Ana vem depois de amanhã às 15h', { ...base, dia: 'depois_de_amanha' }).inicio).toBe('29/12/2026 15:00');
  });

  it('usa o dia de Brasília, não o do servidor (UTC)', () => {
    const noite = new Date('2026-12-28T01:00:00Z'); // 27/12 22:00
    const r = ler('Ana chega hoje às 23h', { nomes: ['Ana'], dia: 'hoje', hora: '23:00' }, noite);
    expect([r.inicio, r.termino]).toEqual(['27/12/2026 23:00', '28/12/2026 03:00']);
  });

  it('daqui a pouco: só quando foi dito', () => {
    expect(ler('Ana chega daqui a meia hora', { nomes: ['Ana'], daqui_minutos: 30 }).inicio).toBe('27/12/2026 14:30');
    expect(ler('Ana vem me ver', { nomes: ['Ana'], daqui_minutos: 0 }).inicio).toBeNull();
  });

  it('até quando: madrugada vira o dia seguinte; dia final; ambíguo volta vazio', () => {
    const base = { nomes: ['Ana'], dia: 'hoje', hora: '20:00' };
    expect(ler('Ana vem hoje das 20h até as 2 da madrugada', { ...base, hora_fim: '02:00', periodo_fim: 'madrugada' }).termino).toBe('28/12/2026 02:00');
    expect(ler('Ana vem hoje às 20h e fica até as 10', { ...base, hora_fim: '10:00' }).termino).toBe('27/12/2026 22:00');
    expect(ler('Ana vem hoje às 20h e fica até quarta', { ...base, dia_fim: 'qua' }).termino).toBe('30/12/2026 23:59');
    const r = ler('Ana vem hoje às 20h e fica até tarde', { ...base, hora_fim: '23:00' });
    expect(r.inicio).toBe('27/12/2026 20:00');
    expect(r.termino).toBeNull();
  });

  it('visita que se repete: não vira uma janela só', () => {
    const r = ler('a diarista Rosa vem toda terça às 8 da manhã', { nomes: ['Rosa'], prestador: true, dia: 'ter', hora: '08:00', periodo: 'manha' });
    expect(r).toMatchObject({ nome: 'Rosa', tipo: 'prestador', inicio: null, termino: null });
    expect(r.avisos[0]).toContain('se repete');
  });

  it('nome que não está na frase é descartado; várias pessoas viram aviso', () => {
    const semNome = ler('minha irmã chega às 19h', { nomes: ['Maria'], parentesco: 'irmã', hora: '19:00' });
    expect(semNome.nome).toBeNull();
    expect(semNome.avisos[0]).toContain('Não ouvi o nome');
    const dois = ler('paula da silva e joão chegam às 19h', { nomes: ['paula da silva', 'joão'], hora: '19:00' });
    expect(dois.nome).toBe('Paula da Silva');
    expect(dois.avisos[0]).toContain('outra para João');
  });

  it('unidade: só as do morador; a de outro volta nula com aviso', () => {
    const base = { nomes: ['Ana'], hora: '19:00' };
    expect(ler('Ana chega às 19h no 101', { ...base, apto: '101' }).unidade?.id_apartamento).toBe(11);
    expect(ler('Ana chega às 19h no bloco B', { ...base, bloco: 'bloco b' }).unidade?.id_apartamento).toBe(11);
    const alheia = ler('Ana chega às 19h no 999', { ...base, apto: '999' });
    expect(alheia.unidade).toBeNull();
    expect(alheia.avisos.join(' ')).toContain('não é uma das suas');
  });

  it('proibir, cancelar, lixo e JSON quebrado não viram autorização', () => {
    expect(ler('não deixa a Paula entrar', { pedido: 'outro', nomes: ['Paula'] })).toMatchObject({ entendeu: false, nome: null });
    expect(ler('blá blá', {})).toMatchObject({ entendeu: false });
    for (const lixo of ['', 'não sei', '[1,2]', '{"nomes":']) {
      expect(interpretarAviso(lixo, 'Ana vem', MINHAS, AGORA)).toMatchObject({ entendeu: false, avisos: [] });
    }
  });
});
