import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarChamada } from '../src/chamada.js';

function relogioFalso(inicio = 1_000_000) {
  const r = () => r.agora;
  r.agora = inicio;
  r.avancar = (s) => { r.agora += s * 1000; };
  return r;
}

function facial(extra = {}) {
  const relogio = relogioFalso();
  const c = criarChamada({ id: 9, tipo: 'facial_unidade', toqueS: 30, toquePortariaS: 45,
    canalOrigem: 'fac', monitores: ['mon-5'], relogio, ...extra });
  return { c, relogio };
}

const nomes = (acoes) => acoes.map((a) => a.acao);

test('iniciar toca de volta, agenda o toque e liga os monitores', () => {
  const { c } = facial();
  assert.equal(c.estado, 'chamando');
  assert.deepEqual(c.iniciar(), [
    { acao: 'tocar_origem' },
    { acao: 'agendar', nome: 'toque', s: 30 },
    { acao: 'ligar_monitor', conta: 'mon-5' },
  ]);
  assert.deepEqual(c.iniciar(), [], 'iniciar só uma vez');
});

test('primeiro que entra leva: atende a origem, faz a ponte e avisa a API', () => {
  const { c } = facial();
  c.iniciar();
  const acoes = c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(acoes, [
    { acao: 'atender_origem' },
    { acao: 'atender_canal', canal: 'app1' },
    { acao: 'ponte', canais: ['fac', 'app1'] },
    { acao: 'cancelar_toques' },
    { acao: 'desligar_monitores' },
    { acao: 'evento', evento: 'atendida', papel: 'morador', uid: 42 },
    { acao: 'iniciar_escuta' },
    { acao: 'agendar', nome: 'aviso', s: 150 },
    { acao: 'agendar', nome: 'fim', s: 180 },
  ]);
  assert.equal(c.estado, 'atendida');
  assert.equal(c.canalAtendido, 'app1');
});

test('segundo que entra é recusado', () => {
  const { c } = facial();
  c.iniciar();
  c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' }), [{ acao: 'recusar_canal', canal: 'web1' }]);
  assert.equal(c.canalAtendido, 'app1');
});

test('monitor que atende entra como participante sem atender o próprio canal', () => {
  const { c } = facial();
  c.iniciar();
  const acoes = c.monitorAtendeu('mon-5', 'm1');
  assert.deepEqual(nomes(acoes).slice(0, 3), ['atender_origem', 'ponte', 'cancelar_toques']);
  assert.deepEqual(acoes.find((a) => a.acao === 'evento'), { acao: 'evento', evento: 'atendida', papel: 'monitor', uid: 5 });
});

test('toque esgotado pergunta à API; portaria agenda o toque da portaria', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.expirou('toque'), [{ acao: 'evento', evento: 'toque_esgotado' }]);
  assert.deepEqual(c.resposta('portaria'), [{ acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  assert.equal(c.estado, 'portaria');
  assert.deepEqual(c.resposta('portaria'), [], 'resposta repetida não faz nada');
});

test('toque esgotado e API manda encerrar: mensagem, desliga e registra não atendida', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  assert.deepEqual(c.resposta('encerrar'), [
    { acao: 'tocar_mensagem', som: 'ninguem-atendeu' },
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
  assert.equal(c.estado, 'encerrada');
});

test('resposta sem toque esgotado pendente é ignorada', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.resposta('encerrar'), []);
  assert.equal(c.estado, 'chamando');
});

test('toque da portaria esgotado pergunta à API; encerrar = não atendida com a mensagem de sempre', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('portaria');
  assert.deepEqual(c.expirou('toque_portaria'), [{ acao: 'evento', evento: 'portaria_esgotada' }]);
  assert.deepEqual(c.expirou('toque_portaria'), [], 'só pergunta uma vez');
  const acoes = c.respostaPortaria('encerrar');
  assert.deepEqual(nomes(acoes), ['tocar_mensagem', 'desligar_tudo', 'evento']);
  assert.equal(acoes[0].som, 'ninguem-atendeu');
  assert.equal(acoes[2].resultado, 'nao_atendida');
  assert.deepEqual(c.respostaPortaria('ia'), [], 'resposta tardia não faz nada');
});

test('portaria atende depois da transferência', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('portaria');
  const acoes = c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' });
  assert.ok(nomes(acoes).includes('ponte'));
  assert.equal(c.estado, 'atendida');
});

test('origem desliga durante o toque: cancelada', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.origemDesligou(), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'cancelada', duracao_s: 0 },
  ]);
  assert.equal(c.estado, 'encerrada');
  assert.deepEqual(c.origemDesligou(), []);
});

test('origem desliga na conversa: resultado conforme quem atendeu, com duração', () => {
  const { c, relogio } = facial();
  c.iniciar();
  c.forcarPortaria();
  c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' });
  relogio.avancar(42);
  assert.deepEqual(c.origemDesligou(), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 42 },
  ]);
});

test('participante desliga encerra; outro canal desligando não', () => {
  const { c, relogio } = facial();
  c.iniciar();
  c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(c.participanteDesligou('outro'), []);
  relogio.avancar(10);
  const acoes = c.participanteDesligou('app1');
  assert.deepEqual(acoes.at(-1), { acao: 'evento', evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 10 });
});

test('toque expirando depois de atendida não faz nada', () => {
  const { c } = facial();
  c.iniciar();
  c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(c.expirou('toque'), []);
  assert.deepEqual(c.expirou('toque_portaria'), []);
  assert.deepEqual(c.resposta('encerrar'), []);
});

test('aviso aos 150 s toca o bipe na ponte e fim aos 180 s encerra', () => {
  const { c, relogio } = facial();
  c.iniciar();
  c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(c.expirou('aviso'), [{ acao: 'tocar_mensagem_ponte', som: 'beep' }]);
  relogio.avancar(180);
  assert.deepEqual(c.expirou('fim'), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 180 },
  ]);
});

test('forcarPortaria (controle) só vale enquanto chama', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.forcarPortaria(), [{ acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  assert.equal(c.estado, 'portaria');
  assert.deepEqual(c.forcarPortaria(), []);
  assert.deepEqual(c.expirou('toque'), [], 'toque do apartamento já não vale');
  assert.deepEqual(c.resposta('encerrar'), [], 'resposta tardia não muda nada');
});

test('forcarPortaria com toque esgotado pendente ganha da resposta tardia', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  assert.equal(nomes(c.forcarPortaria())[0], 'agendar');
  assert.deepEqual(c.resposta('encerrar'), []);
  assert.equal(c.estado, 'portaria');
});

test('nada acontece depois de encerrada, e quem entra é recusado', () => {
  const { c } = facial();
  c.iniciar();
  c.origemDesligou();
  assert.deepEqual(c.expirou('toque'), []);
  assert.deepEqual(c.forcarPortaria(), []);
  assert.deepEqual(c.encerrar(), []);
  assert.deepEqual(c.falhou(), []);
  assert.deepEqual(c.expirou('aviso'), []);
  assert.deepEqual(c.monitorAtendeu('mon-5', 'm1'), [{ acao: 'recusar_canal', canal: 'm1' }]);
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 1, canal: 'x' }), [{ acao: 'recusar_canal', canal: 'x' }]);
});

test('encerrar pelo controle: sem atender vira não atendida (facial), atendida mantém o resultado', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.encerrar(), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
  const { c: d } = facial();
  d.iniciar();
  d.forcarPortaria();
  d.entrou({ papel: 'portaria', uid: 3, canal: 'web1' });
  assert.equal(d.encerrar().at(-1).resultado, 'atendida_portaria');
});

test('falhou registra falha', () => {
  const { c } = facial();
  c.iniciar();
  c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  const acoes = c.falhou();
  assert.equal(acoes.at(-1).resultado, 'falha');
  assert.equal(c.estado, 'encerrada');
});

test('unidade_portaria começa em portaria e o toque esgotado encerra direto, sem mensagem', () => {
  const c = criarChamada({ id: 1, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  assert.equal(c.estado, 'portaria');
  assert.deepEqual(c.iniciar(), [{ acao: 'tocar_origem' }, { acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  assert.deepEqual(c.expirou('toque_portaria'), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
});

test('unidade_portaria atendida pela portaria', () => {
  const c = criarChamada({ id: 1, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  c.iniciar();
  const acoes = c.entrou({ papel: 'portaria', uid: 3, canal: 'web' });
  assert.deepEqual(acoes.find((a) => a.acao === 'ponte'), { acao: 'ponte', canais: ['app', 'web'] });
  assert.equal(c.origemDesligou().at(-1).resultado, 'atendida_portaria');
});

test('portaria_unidade: toque esgotado encerra sem transferir e sem mensagem; encerrar sem atender é cancelada', () => {
  const c = criarChamada({ id: 2, tipo: 'portaria_unidade', toqueS: 30, toquePortariaS: 45, canalOrigem: 'web', monitores: ['mon-1'], relogio: relogioFalso() });
  assert.equal(c.estado, 'chamando');
  assert.deepEqual(nomes(c.iniciar()), ['tocar_origem', 'agendar', 'ligar_monitor']);
  assert.deepEqual(c.expirou('toque'), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
  const d = criarChamada({ id: 3, tipo: 'portaria_unidade', toqueS: 30, toquePortariaS: 45, canalOrigem: 'web', relogio: relogioFalso() });
  d.iniciar();
  assert.equal(d.encerrar().at(-1).resultado, 'cancelada');
});

test('tipo desconhecido é recusado', () => {
  assert.throws(() => criarChamada({ id: 1, tipo: 'x', toqueS: 30, canalOrigem: 'a' }));
});

test('M3: morador só entra com a chamada tocando no apartamento (chamando)', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('portaria');
  assert.equal(c.estado, 'portaria');
  // Token pego antes da transferência; o INVITE chegou depois: não atende mais.
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 42, canal: 'app1' }), [{ acao: 'recusar_canal', canal: 'app1' }]);
  assert.equal(c.estado, 'portaria');
  assert.equal(c.canalAtendido, null);
  // O porteiro continua podendo atender.
  assert.ok(nomes(c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' })).includes('ponte'));
  assert.equal(c.papelAtendido, 'portaria');
});

test('M3: portaria só entra com a chamada na portaria', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' }), [{ acao: 'recusar_canal', canal: 'web1' }]);
  assert.equal(c.estado, 'chamando');
  assert.ok(nomes(c.entrou({ papel: 'morador', uid: 42, canal: 'app1' })).includes('ponte'));

  const p = criarChamada({ id: 2, tipo: 'portaria_unidade', toqueS: 30, toquePortariaS: 45, canalOrigem: 'web', relogio: relogioFalso() });
  p.iniciar();
  assert.deepEqual(p.entrou({ papel: 'portaria', uid: 3, canal: 'web2' }), [{ acao: 'recusar_canal', canal: 'web2' }]);
  assert.ok(nomes(p.entrou({ papel: 'morador', uid: 42, canal: 'app1' })).includes('ponte'));

  const u = criarChamada({ id: 3, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  u.iniciar();
  assert.deepEqual(u.entrou({ papel: 'morador', uid: 9, canal: 'app2' }), [{ acao: 'recusar_canal', canal: 'app2' }]);
  assert.ok(nomes(u.entrou({ papel: 'portaria', uid: 3, canal: 'web' })).includes('ponte'));
});

function facialPortaria() {
  return criarChamada({ id: 5, tipo: 'facial_portaria', toqueS: 0, toquePortariaS: 45, canalOrigem: 'fac', relogio: relogioFalso() });
}

test('facial_portaria nasce em portaria e só aceita central ou portaria', () => {
  const c = facialPortaria();
  assert.equal(c.estado, 'portaria');
  assert.deepEqual(c.iniciar(), [{ acao: 'tocar_origem' }, { acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  const acoes = c.entrou({ papel: 'central', uid: 3, canal: 'cen1' });
  assert.deepEqual(nomes(acoes).slice(0, 3), ['atender_origem', 'atender_canal', 'ponte']);
  assert.deepEqual(acoes[2], { acao: 'ponte', canais: ['fac', 'cen1'] });
  assert.equal(c.estado, 'atendida');

  const p = facialPortaria();
  p.iniciar();
  assert.equal(p.entrou({ papel: 'portaria', uid: 8, canal: 'por1' })[0].acao, 'atender_origem');
});

test('morador não entra em facial_portaria', () => {
  const c = facialPortaria();
  c.iniciar();
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 42, canal: 'app1' }), [{ acao: 'recusar_canal', canal: 'app1' }]);
  assert.equal(c.estado, 'portaria');
});

test('central em chamada que ainda toca no apartamento é recusada', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.entrou({ papel: 'central', uid: 3, canal: 'cen1' }), [{ acao: 'recusar_canal', canal: 'cen1' }]);
});

test('central atendendo grava atendida_central', () => {
  const c = facialPortaria();
  c.iniciar();
  c.entrou({ papel: 'central', uid: 3, canal: 'cen1' });
  const fim = c.participanteDesligou('cen1');
  assert.deepEqual(fim.at(-1), { acao: 'evento', evento: 'encerrada', resultado: 'atendida_central', duracao_s: 0 });
});

test('facial_portaria sem atendimento: pergunta à API e encerrar dá mensagem ao visitante e nao_atendida', () => {
  const c = facialPortaria();
  c.iniciar();
  assert.deepEqual(c.expirou('toque_portaria'), [{ acao: 'evento', evento: 'portaria_esgotada' }]);
  assert.deepEqual(nomes(c.respostaPortaria('encerrar')), ['tocar_mensagem', 'desligar_tudo', 'evento']);
});

// ------------------------------------------------------------ estado ia

const INICIO_IA = [
  { acao: 'cancelar_toques' },
  { acao: 'desligar_monitores' },
  { acao: 'atender_origem' },
  { acao: 'iniciar_ia' },
  { acao: 'agendar', nome: 'ia_fim', s: 305 },
];

function emIa() {
  const t = facial();
  t.c.iniciar();
  t.c.expirou('toque');
  assert.deepEqual(t.c.resposta('ia'), INICIO_IA);
  return t;
}

test('toque esgotado com resposta ia vai para ia e inicia o agente', () => {
  const { c } = emIa();
  assert.equal(c.estado, 'ia');
  assert.deepEqual(c.resposta('ia'), [], 'resposta repetida não faz nada');
  assert.deepEqual(c.expirou('toque'), []);
});

test('portaria esgotada pergunta à API e vai para ia', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('portaria');
  assert.deepEqual(c.expirou('toque_portaria'), [{ acao: 'evento', evento: 'portaria_esgotada' }]);
  assert.deepEqual(c.respostaPortaria('ia'), INICIO_IA);
  assert.equal(c.estado, 'ia');
  assert.deepEqual(c.respostaPortaria('encerrar'), []);
});

test('respostaPortaria sem portaria esgotada pendente é ignorada', () => {
  const c = facialPortaria();
  c.iniciar();
  assert.deepEqual(c.respostaPortaria('ia'), []);
  assert.equal(c.estado, 'portaria');
});

test('porteiro atende enquanto a API decide a portaria esgotada: resposta tardia não muda nada', () => {
  const c = facialPortaria();
  c.iniciar();
  c.expirou('toque_portaria');
  assert.ok(nomes(c.entrou({ papel: 'central', uid: 3, canal: 'cen1' })).includes('ponte'));
  assert.deepEqual(c.respostaPortaria('ia'), []);
  assert.equal(c.estado, 'atendida');
});

test('facial_portaria forcarIa nasce falando com a IA', () => {
  const c = facialPortaria();
  c.iniciar();
  assert.deepEqual(c.forcarIa(), INICIO_IA);
  assert.equal(c.estado, 'ia');
  assert.deepEqual(c.forcarIa(), [], 'segunda vez não faz nada');
  assert.deepEqual(c.expirou('toque_portaria'), [], 'toque da portaria já não vale');
  assert.deepEqual(c.forcarPortaria(), [], 'de ia não volta para a portaria');
});

test('forcarIa vale enquanto chama, inclusive com toque esgotado pendente', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  assert.deepEqual(c.forcarIa(), INICIO_IA);
  assert.deepEqual(c.resposta('encerrar'), [], 'resposta tardia não derruba a IA');
  assert.equal(c.estado, 'ia');
});

test('forcarIa em encerrada não faz nada; nem em ligação que não é do facial', () => {
  const { c } = facial();
  c.iniciar();
  c.origemDesligou();
  assert.deepEqual(c.forcarIa(), []);
  assert.equal(c.estado, 'encerrada');
  const p = criarChamada({ id: 2, tipo: 'portaria_unidade', toqueS: 30, toquePortariaS: 45, canalOrigem: 'web', relogio: relogioFalso() });
  p.iniciar();
  assert.deepEqual(p.forcarIa(), []);
  const u = criarChamada({ id: 3, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  u.iniciar();
  assert.deepEqual(u.forcarIa(), []);
  assert.deepEqual(u.resposta('ia'), []);
});

test('iaTerminou atendida_ia encerra com a duração da conversa com a IA', () => {
  const { c, relogio } = emIa();
  relogio.avancar(40);
  assert.deepEqual(c.iaTerminou({ resultado: 'atendida_ia' }), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'atendida_ia', duracao_s: 40 },
  ]);
  assert.equal(c.estado, 'encerrada');
  assert.deepEqual(c.iaTerminou({ resultado: 'nao_atendida' }), []);
});

test('iaTerminou nao_atendida toca o som de indisponível', () => {
  const { c } = emIa();
  assert.deepEqual(c.iaTerminou({ resultado: 'nao_atendida' }), [
    { acao: 'tocar_mensagem', som: 'portaria-virtual-indisponivel' },
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
});

test('iaTerminou fora do estado ia é ignorado', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.iaTerminou({ resultado: 'nao_atendida' }), []);
  assert.equal(c.estado, 'chamando');
});

test('morador só entra na ia depois de chamado', () => {
  const { c } = emIa();
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 42, canal: 'app1' }), [{ acao: 'recusar_canal', canal: 'app1' }]);
  assert.deepEqual(c.monitorAtendeu('mon-5', 'm1'), [{ acao: 'recusar_canal', canal: 'm1' }]);
  assert.equal(c.estado, 'ia');
  // Toque + 5 s de folga: o INVITE de quem tocou em Atender no fim do toque chega 1 a 3 s depois (ICE).
  assert.deepEqual(c.chamarMoradorIa(25), [{ acao: 'agendar', nome: 'toque_morador_ia', s: 30 }]);
  const acoes = c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.deepEqual(acoes, [
    { acao: 'atender_canal', canal: 'app1' },
    { acao: 'ponte_adicionar', canais: ['app1'] },
    { acao: 'cancelar_toques' },
    { acao: 'ia_morador_atendeu', uid: 42 },
    { acao: 'evento', evento: 'atendida', papel: 'morador', uid: 42 },
    { acao: 'iniciar_escuta' },
    { acao: 'agendar', nome: 'aviso', s: 150 },
    { acao: 'agendar', nome: 'fim', s: 180 },
  ]);
  assert.equal(c.estado, 'atendida');
  assert.equal(c.canalAtendido, 'app1');
  assert.deepEqual(c.iaTerminou({ resultado: 'atendida_ia' }), [], 'fim do agente (morador) é ignorado');
  assert.deepEqual(c.expirou('toque_morador_ia'), []);
  assert.deepEqual(c.expirou('ia_fim'), []);
  assert.equal(c.participanteDesligou('app1').at(-1).resultado, 'atendida_morador');
});

test('monitor chamado pela IA entra sem atender o próprio canal', () => {
  const { c } = emIa();
  c.chamarMoradorIa(30);
  const acoes = c.monitorAtendeu('mon-5', 'm1');
  assert.deepEqual(nomes(acoes), ['ponte_adicionar', 'cancelar_toques', 'ia_morador_atendeu', 'evento', 'agendar', 'agendar']);
});

test('portaria/central em ia são recusados, mesmo com o morador chamado', () => {
  const { c } = emIa();
  c.chamarMoradorIa(30);
  assert.deepEqual(c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' }), [{ acao: 'recusar_canal', canal: 'web1' }]);
  assert.deepEqual(c.entrou({ papel: 'central', uid: 3, canal: 'cen1' }), [{ acao: 'recusar_canal', canal: 'cen1' }]);
  assert.equal(c.estado, 'ia');
});

test('toque do morador chamado pela IA esgota → aviso e evento ia_toque_esgotado', () => {
  const { c } = emIa();
  assert.deepEqual(c.expirou('toque_morador_ia'), [], 'sem morador chamado não faz nada');
  c.chamarMoradorIa(30);
  assert.deepEqual(c.expirou('toque_morador_ia'), [
    { acao: 'ia_aviso', texto: 'O morador não atendeu.' },
    { acao: 'evento', evento: 'ia_toque_esgotado' },
  ]);
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 42, canal: 'app1' }), [{ acao: 'recusar_canal', canal: 'app1' }], 'depois do toque não entra');
  assert.equal(c.estado, 'ia');
});

test('toque do responsável chamado pela IA esgota com o aviso do responsável; depois volta ao do morador', () => {
  const { c } = emIa();
  c.chamarMoradorIa(30, 'O responsável não atendeu.');
  assert.deepEqual(c.expirou('toque_morador_ia'), [
    { acao: 'ia_aviso', texto: 'O responsável não atendeu.' },
    { acao: 'evento', evento: 'ia_toque_esgotado' },
  ]);
  c.chamarMoradorIa(30);
  assert.equal(c.expirou('toque_morador_ia')[0].texto, 'O morador não atendeu.');
});

test('chamarMoradorIa fora de ia não faz nada; toque inválido usa o toque da chamada', () => {
  const { c } = facial();
  c.iniciar();
  assert.deepEqual(c.chamarMoradorIa(30), []);
  const { c: d } = emIa();
  assert.deepEqual(d.chamarMoradorIa('x'), [{ acao: 'agendar', nome: 'toque_morador_ia', s: 35 }]);
});

test('origem desliga em ia → ia_encerrar e atendida_ia', () => {
  const { c, relogio } = emIa();
  relogio.avancar(12);
  assert.deepEqual(c.origemDesligou(), [
    { acao: 'ia_encerrar', motivo: 'origem' },
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'atendida_ia', duracao_s: 12 },
  ]);
  assert.equal(c.estado, 'encerrada');
});

test('encerrar e falhou em ia passam pelo agente', () => {
  const { c } = emIa();
  assert.deepEqual(c.encerrar(), [
    { acao: 'ia_encerrar', motivo: 'controle' },
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'atendida_ia', duracao_s: 0 },
  ]);
  const { c: d } = emIa();
  assert.deepEqual(d.falhou(), [
    { acao: 'ia_encerrar', motivo: 'erro' },
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'falha', duracao_s: 0 },
  ]);
});

test('ia_fim (rede de segurança aos 305 s; o agente corta aos 300 s) encerra o agente por tempo', () => {
  const { c } = emIa();
  const acoes = c.expirou('ia_fim');
  assert.deepEqual(acoes[0], { acao: 'ia_encerrar', motivo: 'tempo' });
  assert.deepEqual(nomes(acoes), ['ia_encerrar', 'desligar_tudo', 'evento']);
  assert.equal(acoes[2].resultado, 'atendida_ia');
  assert.equal(c.estado, 'encerrada');
});

test('estado ia não tem ação de portão nem de DTMF', () => {
  const { c } = emIa();
  const todas = [
    ...INICIO_IA,
    ...c.chamarMoradorIa(30),
    ...c.expirou('toque_morador_ia'),
    ...c.expirou('aviso'),
    ...c.expirou('fim'),
    ...c.iaTerminou({ resultado: 'atendida_ia' }),
  ];
  assert.ok(!todas.some((a) => /dtmf|abrir|portao/i.test(a.acao)));
});

test('regressão: resposta portaria continua igual', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  assert.deepEqual(c.resposta('portaria'), [{ acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  assert.equal(c.estado, 'portaria');
});

test('regressão: toque_portaria de unidade_portaria continua nao_atendida', () => {
  const c = criarChamada({ id: 1, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  c.iniciar();
  assert.deepEqual(c.expirou('toque_portaria'), [
    { acao: 'desligar_tudo' },
    { acao: 'evento', evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 },
  ]);
});

// ------------------------------------------------- escuta do porteiro (Task 3)

const depoisDoAtendida = (acoes) => {
  const n = nomes(acoes);
  const i = n.indexOf('evento');
  return i >= 0 && acoes[i].evento === 'atendida' && n[i + 1] === 'iniciar_escuta';
};

test('porteiro entra num facial: iniciar_escuta logo depois do evento atendida', () => {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('portaria');
  const acoes = c.entrou({ papel: 'portaria', uid: 3, canal: 'web1' });
  assert.ok(depoisDoAtendida(acoes), nomes(acoes).join(','));
  assert.deepEqual(acoes.find((a) => a.acao === 'iniciar_escuta'), { acao: 'iniciar_escuta' });
  assert.equal(nomes(acoes).filter((n) => n === 'iniciar_escuta').length, 1);

  const p = facialPortaria();
  p.iniciar();
  assert.ok(depoisDoAtendida(p.entrou({ papel: 'portaria', uid: 8, canal: 'por1' })));
});

test('morador atende um facial_unidade no app: iniciar_escuta logo depois do evento atendida (ponte com 2 canais)', () => {
  const { c } = facial();
  c.iniciar();
  const acoes = c.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.ok(depoisDoAtendida(acoes), nomes(acoes).join(','));
  assert.deepEqual(acoes.find((a) => a.acao === 'ponte'), { acao: 'ponte', canais: ['fac', 'app1'] });
  assert.equal(nomes(acoes).filter((n) => n === 'iniciar_escuta').length, 1);
});

test('morador numa ligação do console para a unidade (portaria_unidade): sem escuta', () => {
  const u = criarChamada({ id: 2, tipo: 'portaria_unidade', toqueS: 45, canalOrigem: 'web', relogio: relogioFalso() });
  u.iniciar();
  const acoes = u.entrou({ papel: 'morador', uid: 42, canal: 'app1' });
  assert.ok(nomes(acoes).includes('ponte'));
  assert.ok(!nomes(acoes).includes('iniciar_escuta'));
});

test('sem escuta para monitor, central e para chamadas sem facial', () => {
  const m = facial().c;
  m.iniciar();
  assert.ok(!nomes(m.monitorAtendeu('mon-5', 'mon1')).includes('iniciar_escuta'));

  const cen = facialPortaria();
  cen.iniciar();
  assert.ok(!nomes(cen.entrou({ papel: 'central', uid: 3, canal: 'cen1' })).includes('iniciar_escuta'));

  const u = criarChamada({ id: 1, tipo: 'unidade_portaria', toqueS: 45, toquePortariaS: 45, canalOrigem: 'app', relogio: relogioFalso() });
  u.iniciar();
  const acoesU = u.entrou({ papel: 'portaria', uid: 3, canal: 'web' });
  assert.ok(nomes(acoesU).includes('ponte'));
  assert.ok(!nomes(acoesU).includes('iniciar_escuta'));

  const { c: ia } = emIa();
  ia.chamarMoradorIa(30);
  const acoesIa = ia.entrou({ papel: 'morador', uid: 42, canal: 'app9' });
  assert.ok(nomes(acoesIa).includes('ponte_adicionar'));
});

test('IA chamou o morador e ele atende: iniciar_escuta logo depois do evento atendida (a IA ainda sai da ponte)', () => {
  const { c } = emIa();
  c.chamarMoradorIa(30);
  const acoes = c.entrou({ papel: 'morador', uid: 42, canal: 'app9' });
  assert.ok(nomes(acoes).includes('ponte_adicionar'));
  assert.ok(depoisDoAtendida(acoes), nomes(acoes).join(','));
  assert.equal(nomes(acoes).filter((n) => n === 'iniciar_escuta').length, 1);
});

test('IA chamou o morador: monitor que atende não inicia escuta', () => {
  const { c } = emIa();
  c.chamarMoradorIa(30);
  const acoes = c.monitorAtendeu('mon-5', 'mon1');
  assert.ok(nomes(acoes).includes('ponte_adicionar'));
  assert.ok(!nomes(acoes).includes('iniciar_escuta'));
});

// ------------------------------------------------------------------ R-emerg (30/11): IA lotada

function emIaLotada() {
  const { c } = facial();
  c.iniciar();
  c.expirou('toque');
  c.resposta('ia');
  return c;
}

test('R-emerg: IA lotada pergunta à API (ia_lotada) uma vez só', () => {
  const c = emIaLotada();
  assert.deepEqual(c.iaLotada(), [{ acao: 'evento', evento: 'ia_lotada' }]);
  assert.deepEqual(c.iaLotada(), []);
  assert.equal(c.estado, 'ia');
});

test('R-emerg: porteiro online → a chamada vai para a portaria; o toque de lá esgotado encerra sem voltar à IA', () => {
  const c = emIaLotada();
  c.iaLotada();
  assert.deepEqual(c.respostaIaLotada('portaria'), [{ acao: 'agendar', nome: 'toque_portaria', s: 45 }]);
  assert.equal(c.estado, 'portaria');
  assert.deepEqual(c.respostaIaLotada('portaria'), [], 'resposta repetida não faz nada');
  const fim = c.expirou('toque_portaria');
  assert.deepEqual(nomes(fim), ['tocar_mensagem', 'desligar_tudo', 'evento']);
  assert.equal(fim.at(-1).resultado, 'nao_atendida');
});

test('R-emerg: porteiro atende a chamada que veio da IA lotada', () => {
  const c = emIaLotada();
  c.iaLotada();
  c.respostaIaLotada('portaria');
  const acoes = c.entrou({ papel: 'portaria', uid: 3, canal: 'cons' });
  assert.ok(nomes(acoes).includes('ponte'));
  assert.equal(c.estado, 'atendida');
});

test('R-emerg: sem porteiro, a vaga reservada atende no modo emergência; sem ela, indisponível', () => {
  const c = emIaLotada();
  c.iaLotada();
  assert.deepEqual(c.respostaIaLotada('emergencia'), [{ acao: 'iniciar_ia', modo: 'emergencia' }]);
  assert.equal(c.estado, 'ia');
  const d = emIaLotada();
  d.iaLotada();
  const fim = d.respostaIaLotada('encerrar');
  assert.deepEqual(fim[0], { acao: 'tocar_mensagem', som: 'portaria-virtual-indisponivel' });
  assert.equal(d.estado, 'encerrada');
});

// ------------------------------------------------- portaria_facial (console liga para o facial)

function portariaFacial(extra = {}) {
  const relogio = relogioFalso();
  const c = criarChamada({ id: 5, tipo: 'portaria_facial', toqueS: 30, toquePortariaS: 45, canalOrigem: 'web',
    contaFacial: 'fac12', uidOrigem: 3, relogio, ...extra });
  return { c, relogio };
}

test('portaria_facial: iniciar toca de volta no console, agenda o toque e chama o facial', () => {
  const { c } = portariaFacial();
  assert.equal(c.estado, 'chamando');
  assert.deepEqual(c.iniciar(), [
    { acao: 'tocar_origem' },
    { acao: 'agendar', nome: 'toque', s: 30 },
    { acao: 'ligar_facial', conta: 'fac12' },
  ]);
});

test('portaria_facial sem conta do facial: falha na hora', () => {
  const { c } = portariaFacial({ contaFacial: null });
  const acoes = c.iniciar();
  assert.deepEqual(nomes(acoes), ['desligar_tudo', 'evento']);
  assert.deepEqual(acoes.at(-1), { acao: 'evento', evento: 'encerrada', resultado: 'falha', duracao_s: 0 });
  assert.equal(c.estado, 'encerrada');
});

test('portaria_facial: o facial atende → ponte console+facial, atendida pelo porteiro, escuta (01/12) sem IA', () => {
  const { c, relogio } = portariaFacial();
  c.iniciar();
  const acoes = c.facialAtendeu('fac-canal');
  assert.deepEqual(acoes, [
    { acao: 'atender_origem' },
    { acao: 'ponte', canais: ['fac-canal', 'web'] },
    { acao: 'cancelar_toques' },
    { acao: 'evento', evento: 'atendida', papel: 'portaria', uid: 3 },
    // Pedido do dono (01/12): a escuta (nome/CPF ouvidos para o cadastro) também quando o porteiro liga para o facial.
    { acao: 'iniciar_escuta' },
    { acao: 'agendar', nome: 'aviso', s: 150 },
    { acao: 'agendar', nome: 'fim', s: 180 },
  ]);
  assert.equal(c.estado, 'atendida');
  assert.equal(c.canalAtendido, 'fac-canal');
  assert.equal(c.canalFacial, 'fac-canal');
  // Atendeu de novo (canal repetido) ou outro canal: recusado.
  assert.deepEqual(c.facialAtendeu('outro'), [{ acao: 'recusar_canal', canal: 'outro' }]);
  // O facial desliga: atendida pela portaria, com a duração.
  relogio.avancar(12);
  assert.deepEqual(c.participanteDesligou('fac-canal').at(-1), { acao: 'evento', evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 12 });
});

test('unidade_facial: o facial atende → atendida pelo morador que ligou, com escuta (01/12, "Ver portão") e sem IA', () => {
  const c = criarChamada({ id: 6, tipo: 'unidade_facial', toqueS: 30, canalOrigem: 'app', contaFacial: 'fac12', uidOrigem: 7, relogio: relogioFalso() });
  c.iniciar();
  const acoes = c.facialAtendeu('fac-canal');
  assert.deepEqual(acoes.find((a) => a.acao === 'evento'), { acao: 'evento', evento: 'atendida', papel: 'morador', uid: 7 });
  // Pedido do dono (01/12): o morador que liga para o portão também tem a escuta (nome/CPF ouvidos para o cadastro).
  assert.ok(nomes(acoes).includes('iniciar_escuta'));
  assert.ok(nomes(acoes).indexOf('iniciar_escuta') > nomes(acoes).indexOf('evento'), 'a escuta vem depois do atendida');
  assert.ok(!nomes(acoes).includes('iniciar_ia'));
  // O canal ouvido é o do facial que atendeu, nunca a origem (o app do morador).
  assert.equal(c.canalFacial, 'fac-canal');
});

test('portaria_facial: ninguém do app/morador/porteiro entra pelo token', () => {
  const { c } = portariaFacial();
  c.iniciar();
  assert.deepEqual(c.entrou({ papel: 'morador', uid: 7, canal: 'app' }), [{ acao: 'recusar_canal', canal: 'app' }]);
  assert.deepEqual(c.entrou({ papel: 'portaria', uid: 3, canal: 'web2' }), [{ acao: 'recusar_canal', canal: 'web2' }]);
  assert.equal(c.estado, 'chamando');
});

test('portaria_facial: o console desliga → falando = atendida_portaria; tocando = cancelada', () => {
  const a = portariaFacial().c;
  a.iniciar();
  assert.deepEqual(a.origemDesligou().at(-1), { acao: 'evento', evento: 'encerrada', resultado: 'cancelada', duracao_s: 0 });
  const b = portariaFacial().c;
  b.iniciar();
  b.facialAtendeu('f');
  assert.equal(b.origemDesligou().at(-1).resultado, 'atendida_portaria');
});

test('portaria_facial: o facial recusa/cai tocando = não atendida (sem mensagem); falha ao originar = falha', () => {
  const a = portariaFacial().c;
  a.iniciar();
  const acoes = a.facialNaoAtendeu();
  assert.deepEqual(nomes(acoes), ['desligar_tudo', 'evento']);
  assert.equal(acoes.at(-1).resultado, 'nao_atendida');
  assert.deepEqual(a.facialNaoAtendeu(), [], 'depois de encerrada nada acontece');
  const b = portariaFacial().c;
  b.iniciar();
  assert.equal(b.facialNaoAtendeu({ falha: true }).at(-1).resultado, 'falha');
  const d = portariaFacial().c;
  d.iniciar();
  d.facialAtendeu('f');
  assert.deepEqual(d.facialNaoAtendeu(), [], 'já atendida: quem cuida é o participanteDesligou');
});

test('portaria_facial: toque esgotado encerra como não atendida sem perguntar à API nem tocar mensagem', () => {
  const { c } = portariaFacial();
  c.iniciar();
  const acoes = c.expirou('toque');
  assert.deepEqual(nomes(acoes), ['desligar_tudo', 'evento']);
  assert.equal(acoes.at(-1).resultado, 'nao_atendida');
});

test('portaria_facial: encerrar pelo console tocando = cancelada; nunca vai para a portaria nem para a IA', () => {
  const { c } = portariaFacial();
  c.iniciar();
  assert.deepEqual(c.forcarPortaria(), []);
  assert.deepEqual(c.forcarIa(), []);
  assert.equal(c.encerrar().at(-1).resultado, 'cancelada');
});

test('canalFacial: nos tipos do facial é a origem; nos demais, null', () => {
  assert.equal(facial().c.canalFacial, 'fac');
  const p = criarChamada({ id: 2, tipo: 'portaria_unidade', toqueS: 30, canalOrigem: 'web', relogio: relogioFalso() });
  assert.equal(p.canalFacial, null);
  assert.equal(portariaFacial().c.canalFacial, null, 'antes de o facial atender');
});
