import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { AcessoLiberado, DeOndeVeio } from './de-onde-veio';
import { Rastros } from './rastros';

const PORTAO = 9;
const HALL = 10;
const INICIO = Date.parse('2026-12-27T14:02:00Z');
const rosto = (x: number): RostoNoQuadro => ({ esq: x - 0.05, topo: 0.3, larg: 0.1, alt: 0.18, confianca: 0.9, giro: 0 });

/** A câmera do portão lendo a cada 0,5 s, com o relógio na mão do teste. */
function montar() {
  let agora = INICIO;
  const rastros = new Rastros();
  const veio = new DeOndeVeio(() => agora);
  const s = () => (agora - INICIO) / 1000;
  return {
    veio,
    /** Quem está à vista (posição no quadro) até o segundo `ate`. */
    vendo(xs: number[], ate: number) {
      while (s() < ate) {
        agora += 500;
        rastros.ler('webcam', xs.map(rosto), [], agora);
        veio.ver(PORTAO, rastros.lista);
      }
    },
    /** Só o relógio anda: câmera parada. */
    semCamera(ate: number) { agora = INICIO + ate * 1000; },
    acesso(nome: string | null, extra: Partial<AcessoLiberado> = {}) {
      veio.liberado({
        id_device: PORTAO, em: new Date(agora).toISOString(), sentido: 'entrada', origem: nome ? 'rosto' : 'porteiro',
        pessoa: nome ? { chave: `morador:${nome}`, tipo: 'morador', nome, unidade: { bloco: null, apto: '12' } } : null, ...extra,
      });
    },
    id: (x: number) => rastros.lista.find((r) => Math.abs(r.cabeca.x - x) < 0.05)!.id,
    nome: (id: number) => veio.de(id)?.pessoa?.nome ?? null,
  };
}

describe('DeOndeVeio', () => {
  it('uma pessoa e um acesso: recebe o rótulo quando os 10 s acabam, não antes', () => {
    const t = montar();
    t.vendo([0.5], 2);
    t.acesso('João');
    t.vendo([0.5], 11);
    const id = t.id(0.5);
    expect(t.veio.de(id)).toBeNull();
    t.vendo([0.5], 13);
    expect(t.veio.de(id)).toMatchObject({ origem: 'rosto', sentido: 'entrada', pessoa: { nome: 'João', unidade: { apto: '12' } } });
  });

  it('porteiro abriu sem dizer para quem: o rótulo diz a origem, sem nome', () => {
    const t = montar();
    t.acesso(null);
    t.vendo([0.5], 11);
    expect(t.veio.de(t.id(0.5))).toMatchObject({ origem: 'porteiro', pessoa: null });
  });

  it('duas pessoas à vista: ninguém recebe', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.3, 0.7], 12);
    expect([t.nome(t.id(0.3)), t.nome(t.id(0.7))]).toEqual([null, null]);
  });

  it('a segunda pessoa só aparece no fim da janela: ninguém recebe', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.3], 8);
    const primeira = t.id(0.3);
    t.vendo([0.7], 14);
    expect([t.nome(primeira), t.nome(t.id(0.7))]).toEqual([null, null]);
  });

  it('aviso atrasado: quem já tinha saído do quadro quando ele chegou também conta', () => {
    const t = montar();
    t.vendo([0.3], 2);
    t.vendo([], 6);
    t.vendo([0.7], 7);
    t.acesso('João', { em: new Date(INICIO + 1000).toISOString() });
    t.vendo([0.7], 20);
    expect(t.nome(t.id(0.7))).toBeNull();
  });

  it('quem foi embora antes do acesso não atrapalha', () => {
    const t = montar();
    t.vendo([0.3], 2);
    t.vendo([], 6);
    t.acesso('João');
    t.vendo([0.7], 17);
    expect(t.nome(t.id(0.7))).toBe('João');
  });

  it('dois acessos seguidos e uma pessoa só: sem rótulo', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.5], 5);
    t.acesso('Maria');
    t.vendo([0.5], 30);
    expect(t.nome(t.id(0.5))).toBeNull();
  });

  it('um atrás do outro: na dúvida, nenhum dos dois', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.3], 3);
    const joao = t.id(0.3);
    t.vendo([], 5);
    t.acesso('Maria');
    t.vendo([0.7], 25);
    expect([t.nome(joao), t.nome(t.id(0.7))]).toEqual([null, null]);
  });

  it('já tinha rótulo e vem o acesso de outro sem mais ninguém à vista: perde o rótulo, não troca de nome', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.5], 20);
    expect(t.nome(t.id(0.5))).toBe('João');
    t.acesso('Maria');
    t.vendo([0.5], 32);
    expect(t.nome(t.id(0.5))).toBeNull();
  });

  it('o acesso de outra pessoa que aparece ao lado não mexe em quem já tinha rótulo', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.3], 20);
    t.acesso('Maria');
    t.vendo([0.3, 0.7], 32);
    expect([t.nome(t.id(0.3)), t.nome(t.id(0.7))]).toEqual(['João', null]);
  });

  it('a mesma pessoa avisada duas vezes continua com o rótulo', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.5], 4);
    t.acesso('João');
    t.vendo([0.5], 16);
    expect(t.nome(t.id(0.5))).toBe('João');
  });

  it('acesso de outra porta, atrasado ou com hora ilegível: não liga', () => {
    const t = montar();
    t.acesso('Hall', { id_device: HALL });
    t.acesso('Velho', { em: new Date(INICIO - 10_001).toISOString() });
    t.acesso('Sem hora', { em: 'ontem' });
    t.vendo([0.5], 12);
    expect(t.veio.de(t.id(0.5))).toBeNull();
  });

  it('ninguém apareceu nos 10 s: quem chega depois não herda o acesso', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([], 11);
    t.vendo([0.5], 30);
    expect(t.nome(t.id(0.5))).toBeNull();
  });

  it('vale enquanto a pessoa é seguida e por 60 s depois que ela some', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.5], 120);
    const id = t.id(0.5);
    expect(t.nome(id)).toBe('João');
    t.vendo([], 180);
    expect(t.nome(id)).toBe('João');
    t.vendo([], 184);
    expect(t.nome(id)).toBeNull();
  });

  it('câmera parou: o rótulo também vence, sem nova leitura', () => {
    const t = montar();
    t.acesso('João');
    t.vendo([0.5], 12);
    const id = t.id(0.5);
    t.semCamera(72);
    expect(t.nome(id)).toBe('João');
    t.semCamera(73);
    expect(t.nome(id)).toBeNull();
  });
});
