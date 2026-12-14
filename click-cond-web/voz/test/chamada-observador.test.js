// Observador da portaria virtual (14/12): o morador entra mudo na ponte da IA (depois do aviso gravado)
// e pode assumir a conversa. Spec: docs/superpowers/specs/2026-12-14-assumir-pedido-ia-ao-vivo-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarChamada } from '../src/chamada.js';

function naIa() {
  const c = criarChamada({ id: 9, tipo: 'facial_unidade', toqueS: 30, toquePortariaS: 45, canalOrigem: 'fac', relogio: () => 1_000_000 });
  c.iniciar();
  c.forcarIa();
  assert.equal(c.estado, 'ia');
  return c;
}

const observar = (c, uid, canal) => c.entrou({ papel: 'morador', uid, canal, modo: 'observar' });
const nomes = (acoes) => acoes.map((a) => a.acao);

test('observador em ia: atende, muta e entra depois do aviso; estado continua ia', () => {
  const c = naIa();
  assert.deepEqual(observar(c, 42, 'app1'), [
    { acao: 'atender_canal', canal: 'app1' },
    { acao: 'mutar_canal', canal: 'app1' },
    { acao: 'observador_entrar', canal: 'app1', uid: 42, aviso: true },
    { acao: 'evento', evento: 'observando', uid: 42 },
  ]);
  assert.equal(c.estado, 'ia');
  assert.equal(c.canalAtendido, null);
  assert.deepEqual([...c.observadores], [[42, 'app1']]);
});

test('segundo observador entra sem repetir o aviso; terceiro é recusado', () => {
  const c = naIa();
  observar(c, 42, 'app1');
  assert.deepEqual(observar(c, 43, 'app2')[2], { acao: 'observador_entrar', canal: 'app2', uid: 43, aviso: false });
  assert.deepEqual(observar(c, 44, 'app3'), [{ acao: 'recusar_canal', canal: 'app3' }]);
});

test('o mesmo morador de novo (app reabriu): o canal antigo sai, o novo entra sem aviso', () => {
  const c = naIa();
  observar(c, 42, 'app1');
  const acoes = observar(c, 42, 'app1b');
  assert.deepEqual(acoes[0], { acao: 'desligar_observadores', canais: ['app1'], motivo: 'reentrou' });
  assert.deepEqual(acoes.find((a) => a.acao === 'observador_entrar'), { acao: 'observador_entrar', canal: 'app1b', uid: 42, aviso: false });
  assert.deepEqual([...c.observadores], [[42, 'app1b']]);
});

test('observador fora de ia, ou que não é morador, é recusado', () => {
  const chamando = criarChamada({ id: 9, tipo: 'facial_unidade', toqueS: 30, canalOrigem: 'fac' });
  chamando.iniciar();
  assert.deepEqual(observar(chamando, 42, 'app1'), [{ acao: 'recusar_canal', canal: 'app1' }]);
  const c = naIa();
  assert.deepEqual(c.entrou({ papel: 'portaria', uid: 3, canal: 'web1', modo: 'observar' }), [{ acao: 'recusar_canal', canal: 'web1' }]);
  c.encerrar();
  assert.deepEqual(observar(c, 42, 'app2'), [{ acao: 'recusar_canal', canal: 'app2' }]);
});

test('assumir: os outros saem, toca o aviso, desmuta e a IA se despede; vira atendida', () => {
  const c = naIa();
  observar(c, 42, 'app1');
  observar(c, 43, 'app2');
  assert.deepEqual(c.assumir(42), [
    { acao: 'desligar_observadores', canais: ['app2'], motivo: 'assumiu' },
    { acao: 'cancelar_toques' },
    { acao: 'tocar_ponte', som: 'vou-passar-para-o-morador' },
    { acao: 'desmutar_canal', canal: 'app1' },
    { acao: 'ia_morador_atendeu', uid: 42 },
    { acao: 'evento', evento: 'atendida', papel: 'morador', uid: 42 },
    { acao: 'iniciar_escuta' },
    { acao: 'agendar', nome: 'aviso', s: 150 },
    { acao: 'agendar', nome: 'fim', s: 180 },
  ]);
  assert.equal(c.estado, 'atendida');
  assert.equal(c.canalAtendido, 'app1');
  assert.equal(c.papelAtendido, 'morador');
  assert.equal(c.observadores.size, 0);
  assert.deepEqual(c.assumir(43), [], 'segundo assumir não vale');
});

test('assumir de quem não observa, ou fora de ia, não faz nada', () => {
  const c = naIa();
  assert.deepEqual(c.assumir(42), []);
  observar(c, 42, 'app1');
  c.encerrar();
  assert.deepEqual(c.assumir(42), []);
});

test('morador chamado pela IA atende: os observadores saem antes', () => {
  const c = naIa();
  observar(c, 43, 'app2');
  c.chamarMoradorIa(30);
  const acoes = c.entrou({ papel: 'morador', uid: 7, canal: 'app7' });
  assert.deepEqual(acoes[0], { acao: 'desligar_observadores', canais: ['app2'], motivo: 'responsavel' });
  assert.equal(c.canalAtendido, 'app7');
  assert.equal(c.observadores.size, 0);
});

test('todo fim da chamada derruba os observadores antes do resto', () => {
  for (const fim of ['encerrar', 'origemDesligou', 'falhou']) {
    const c = naIa();
    observar(c, 42, 'app1');
    const acoes = c[fim]();
    const i = nomes(acoes).indexOf('desligar_observadores');
    assert.ok(i >= 0, fim);
    assert.deepEqual(acoes[i], { acao: 'desligar_observadores', canais: ['app1'], motivo: 'fim' }, fim);
    assert.ok(i < nomes(acoes).indexOf('desligar_tudo'), `${fim}: antes do desligar_tudo`);
  }
  const c = naIa();
  observar(c, 42, 'app1');
  assert.ok(nomes(c.expirou('ia_fim')).includes('desligar_observadores'));
});

test('observador desligou: sai da lista e avisa a API; canal desconhecido não faz nada', () => {
  const c = naIa();
  observar(c, 42, 'app1');
  assert.deepEqual(c.observadorSaiu('app1'), [{ acao: 'evento', evento: 'observador_saiu', uid: 42 }]);
  assert.equal(c.observadores.size, 0);
  assert.deepEqual(c.observadorSaiu('app1'), []);
  // Depois de sair, o próximo observador ainda NÃO repete o aviso (já tocou nesta chamada).
  assert.equal(observar(c, 43, 'app2')[2].aviso, false);
});

test('fechar sem observadores não manda desligar_observadores', () => {
  const c = naIa();
  assert.ok(!nomes(c.encerrar()).includes('desligar_observadores'));
});
