import { Identidades, PessoaReconhecida, textoDaIdentidade } from './identidades';
import { Rastro } from './rastros';

const joao: PessoaReconhecida = { chave: 'morador:1', tipo: 'morador', nome: 'João Silva', unidade: { bloco: null, apto: '12' } };
const ana: PessoaReconhecida = { chave: 'morador:2', tipo: 'morador', nome: 'Ana', unidade: null };
const rastro = (id: number, larg: number, camera: Rastro['camera'] = 'facial') => ({ id, camera, rosto: {}, cabeca: { x: 0.5, y: 0.5, larg }, desde: 0, vistoEm: 0, leituras: 5 }) as unknown as Rastro;
const AGORA = Date.parse('2026-12-22T19:00:00Z');
const evento = (ha: number, unico = true) => ({ id_device: 1, unico, em: new Date(AGORA - ha).toISOString(), pessoa: joao });

describe('Identidades', () => {
  it('pergunta no máximo 3 vezes, com 2 s de intervalo e só com rosto melhor', () => {
    const i = new Identidades();
    expect(i.podeConsultar(1, 100, 0)).toBe(true);
    i.consultando(1, 100, 0);
    expect(i.podeConsultar(1, 200, 5000)).toBe(false); // esperando a resposta
    i.respondeu(1, { estado: 'nao_identificado' });
    expect(i.podeConsultar(1, 200, 1500)).toBe(false);
    expect(i.podeConsultar(1, 105, 2500)).toBe(false);
    expect(i.podeConsultar(1, 120, 2500)).toBe(true);
    for (const n of [120, 150]) { i.consultando(1, n, n * 100); i.respondeu(1, { estado: 'nao_identificado' }); }
    expect(i.podeConsultar(1, 900, 99_000)).toBe(false);
  });

  it('com o nome certo não pergunta mais; "provável" pode melhorar e não volta para "não identificado"', () => {
    const i = new Identidades();
    i.consultando(1, 100, 0);
    i.respondeu(1, { estado: 'provavel', pessoa: joao });
    expect(textoDaIdentidade(i.de(1))).toBe('Provável: João Silva · Apto 12');
    i.consultando(1, 150, 3000);
    i.respondeu(1, { estado: 'nao_identificado' });
    expect(i.de(1)?.nivel).toBe('provavel');
    i.consultando(1, 200, 6000);
    i.respondeu(1, { estado: 'certo', pessoa: joao });
    expect(textoDaIdentidade(i.de(1))).toBe('João Silva · Apto 12');
    expect(i.podeConsultar(1, 999, 99_000)).toBe(false);
  });

  it('nuvem fora não vira "não identificado"', () => {
    const i = new Identidades();
    i.consultando(1, 100, 0);
    i.respondeu(1, null);
    expect(textoDaIdentidade(i.de(1))).toBe('Pessoa');
    expect(i.podeConsultar(1, 100, 2500)).toBe(true);
  });

  it('resposta que chega depois de a pessoa sair é descartada', () => {
    const i = new Identidades();
    i.consultando(1, 100, 0);
    i.esquecer(1);
    i.respondeu(1, { estado: 'certo', pessoa: joao });
    expect(i.de(1)).toBeNull();
  });

  it('o facial dá o nome ao maior rosto e vence a nuvem', () => {
    const i = new Identidades();
    i.consultando(2, 100, 0);
    expect(i.peloFacial(evento(1000), [rastro(1, 0.1), rastro(2, 0.3), rastro(3, 0.9, 'webcam')], AGORA)?.id).toBe(2);
    i.respondeu(2, { estado: 'certo', pessoa: ana });
    expect(i.de(2)?.pessoa?.nome).toBe('João Silva');
  });

  it('na dúvida o facial não dá nome a ninguém', () => {
    const i = new Identidades();
    expect(i.peloFacial(evento(1000), [rastro(1, 0.28), rastro(2, 0.3)], AGORA)).toBeNull();
    expect(i.peloFacial(evento(11_000), [rastro(1, 0.3)], AGORA)).toBeNull();
    expect(i.peloFacial(evento(1000, false), [rastro(1, 0.3)], AGORA)).toBeNull();
    expect(i.peloFacial({ ...evento(0), em: 'x' }, [rastro(1, 0.3)], AGORA)).toBeNull();
    expect(i.peloFacial(evento(1000), [], AGORA)).toBeNull();
  });
});
