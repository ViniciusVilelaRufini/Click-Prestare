import { cpfNaFala, nomeNaFala, sugestoesDaFala } from './fala-escutada';

describe('fala-escutada', () => {
  it('CPF por extenso com dígito válido', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('CPF em algarismos com pontuação e em grupos', () => {
    expect(cpfNaFala('é 529.982.247-25')).toBe('52998224725');
    expect(cpfNaFala('529 982 247 25')).toBe('52998224725');
  });
  it('CPF ditado em dois trechos juntados pela janela do voz (pontuação entre eles não quebra a sequência)', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois. Dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('dígito verificador errado, 10 dígitos, unidade e telefone: nada', () => {
    expect(cpfNaFala('cinco dois nove nove oito dois dois quatro sete dois seis')).toBeNull();
    expect(cpfNaFala('529 982 247 2')).toBeNull();
    expect(cpfNaFala('apartamento 106 bloco 2')).toBeNull();
    expect(cpfNaFala('meu telefone é 17 99660 8148')).toBeNull();
  });
  it('nome pelos gatilhos, em nome próprio', () => {
    expect(nomeNaFala('oi, meu nome é érica dos santos, vim ver a ana')).toBe('Érica dos Santos');
    expect(nomeNaFala('sou o carlos eduardo do 106')).toBe('Carlos Eduardo');
    expect(nomeNaFala('aqui é a maria')).toBe('Maria');
    expect(nomeNaFala('me chamo joão pedro e vim entregar')).toBe('João Pedro');
  });
  it('sem gatilho ou com papel no lugar do nome: nada', () => {
    expect(nomeNaFala('vim entregar um pacote')).toBeNull();
    expect(nomeNaFala('sou entregador do ifood')).toBeNull();
    expect(nomeNaFala('sou eu')).toBeNull();
  });
  it('sugestoesDaFala junta os dois e ignora entrada que não é texto', () => {
    expect(sugestoesDaFala('meu nome é érica, cpf 529.982.247-25')).toEqual({ nome: 'Érica', cpf: '52998224725' });
    expect(sugestoesDaFala(42)).toEqual({});
    expect(sugestoesDaFala('   ')).toEqual({});
  });
  it('"sou" seguido de artigo, preposição ou papel não é nome', () => {
    for (const f of ['sou um técnico', 'sou da empresa x', 'sou vizinho', 'sou funcionário', 'sou uma visita']) {
      expect(nomeNaFala(f)).toBeNull();
    }
    expect(nomeNaFala('sou o João Silva')).toBe('João Silva');
  });
  it('nome acentuado sem vírgula e nome com 5+ palavras cortado em 4', () => {
    expect(nomeNaFala('meu nome é érica dos santos')).toBe('Érica dos Santos');
    expect(nomeNaFala('meu nome é ana maria da silva souza lima')).toBe('Ana Maria da Silva');
  });
  it('CPF: 11 exatos primeiro; janela só em sequência de até 22 dígitos', () => {
    expect(cpfNaFala('52998224725 52998224725')).toBe('52998224725');
    expect(cpfNaFala('5299822472552998224725')).toBe('52998224725');
    expect(cpfNaFala('+55 17 99660 8148')).toBeNull();
    expect(cpfNaFala('1 ' + '52998224725'.repeat(3))).toBeNull();
  });
});
