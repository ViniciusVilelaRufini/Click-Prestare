import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptarAri } from '../src/ari.js';

function clienteFalso() {
  const chamadas = [];
  const registrar = (nome, ret) => async (arg) => { chamadas.push([nome, arg]); return ret; };
  return {
    chamadas,
    on() {},
    Playback: () => ({ id: 'pb1' }),
    bridges: {
      create: registrar('bridges.create', { id: 'b1' }),
      addChannel: registrar('bridges.addChannel'),
      setVideoSource: registrar('bridges.setVideoSource'),
      play: registrar('bridges.play'),
      destroy: registrar('bridges.destroy'),
      removeChannel: registrar('bridges.removeChannel'),
    },
    channels: {
      snoopChannel: registrar('channels.snoopChannel', { id: 'prestare-ia-snoop-1' }),
      externalMedia: registrar('channels.externalMedia', { id: 'prestare-ia-x' }),
      getChannelVar: async (arg) => {
        if (arg.variable === 'NAO_EXISTE') throw new Error('Provided variable was not found');
        return { value: '10000' };
      },
      list: registrar('channels.list', [{ id: 'a', dialplan: { app_name: 'Stasis', app_data: 'prestare,facial' } }, { id: 'b', dialplan: { app_name: 'Wait' } }]),
    },
  };
}

test('ponte é mixing,proxy_media e o vídeo vem do canal pedido', async () => {
  const c = clienteFalso();
  const ari = adaptarAri(c);
  assert.equal(await ari.criarPonte(), 'b1');
  await ari.adicionarNaPonte('b1', ['x', 'y']);
  await ari.definirVideo('b1', 'x');
  assert.deepEqual(c.chamadas, [
    ['bridges.create', { type: 'mixing,proxy_media' }],
    ['bridges.addChannel', { bridgeId: 'b1', channel: 'x,y' }],
    ['bridges.setVideoSource', { bridgeId: 'b1', channelId: 'x' }],
  ]);
});

// C09 (12/12): o agente precisa saber se o aviso gravado tocou (arquivo ausente termina "failed").
test('tocar resolve com o estado do PlaybackFinished (done ou failed)', async () => {
  const ouvintes = {};
  const c = clienteFalso();
  c.on = (ev, fn) => { ouvintes[ev] = fn; };
  c.channels.play = async () => {};
  const ari = adaptarAri(c);
  const p = ari.tocar('fac1', 'sound:prestare/aviso-ia');
  ouvintes.PlaybackFinished({}, { id: 'pb1', state: 'failed' });
  assert.equal(await p, 'failed');
  const p2 = ari.tocar('fac1', 'sound:prestare/beep');
  ouvintes.PlaybackFinished({}, { id: 'pb1', state: 'done' });
  assert.equal(await p2, 'done');
});

test('canaisExistentes e canaisNoStasis', async () => {
  const ari = adaptarAri(clienteFalso());
  assert.deepEqual([...await ari.canaisExistentes()], ['a', 'b']);
  assert.deepEqual(await ari.canaisNoStasis(), ['a']);
});

test('midiaExterna pede RTP/UDP cliente nos dois sentidos, no app prestare', async () => {
  const c = clienteFalso();
  const ari = adaptarAri(c);
  await ari.midiaExterna({ canal: 'prestare-ia-prova-1', host: '127.0.0.1:40000', formato: 'slin16' });
  await ari.removerDaPonte('b1', ['x', 'y']);
  assert.deepEqual(c.chamadas, [
    ['channels.externalMedia', {
      app: 'prestare', channelId: 'prestare-ia-prova-1', external_host: '127.0.0.1:40000', format: 'slin16',
      encapsulation: 'rtp', transport: 'udp', connection_type: 'client', direction: 'both',
    }],
    ['bridges.removeChannel', { bridgeId: 'b1', channel: 'x,y' }],
  ]);
});

test('variavelDoCanal devolve o valor ou null', async () => {
  const ari = adaptarAri(clienteFalso());
  assert.equal(await ari.variavelDoCanal('a', 'UNICASTRTP_LOCAL_PORT'), '10000');
  assert.equal(await ari.variavelDoCanal('a', 'NAO_EXISTE'), null);
});

test('estatisticasRtp: usa GET /channels/{id}/rtp_statistics quando a ARI tem', async () => {
  const c = clienteFalso();
  c.channels.rtpstatistics = async (arg) => { c.chamadas.push(['channels.rtpstatistics', arg]); return { txcount: 120, rxcount: 300, txjitter: 0.1 }; };
  const ari = adaptarAri(c);
  assert.deepEqual(await ari.estatisticasRtp('fac1'), { txcount: 120, rxcount: 300 });
  assert.deepEqual(c.chamadas.at(-1), ['channels.rtpstatistics', { channelId: 'fac1' }]);
});

test('estatisticasRtp: sem a rota, lê CHANNEL(rtcp,all); sem nada, null', async () => {
  const c = clienteFalso();
  c.channels.getChannelVar = async (arg) => {
    if (arg.variable !== 'CHANNEL(rtcp,all)') throw new Error('x');
    return { value: 'ssrc=1;themssrc=2;lp=0;rxjitter=0.0001;rxcount=310;txjitter=0.0002;txcount=42;rlp=0;rtt=0.0' };
  };
  assert.deepEqual(await adaptarAri(c).estatisticasRtp('fac1'), { txcount: 42, rxcount: 310 });
  c.channels.getChannelVar = async () => { throw new Error('Channel not found'); };
  assert.equal(await adaptarAri(c).estatisticasRtp('fac1'), null);
  c.channels.rtpstatistics = async () => { throw new Error('404'); };
  assert.equal(await adaptarAri(c).estatisticasRtp('fac1'), null);
});

test('espiar: snoop só da voz que entra pelo canal, sem sussurro, no Stasis prestare', async () => {
  const c = clienteFalso();
  await adaptarAri(c).espiar({ canal: 'fac1', espiao: 'prestare-ia-snoop-1' });
  assert.deepEqual(c.chamadas.at(-1), ['channels.snoopChannel',
    { channelId: 'fac1', snoopId: 'prestare-ia-snoop-1', app: 'prestare', spy: 'in', whisper: 'none' }]);
});

test('originar: formatos vira o `formats` do originate (portaria_facial pede áudio e vídeo); sem formatos, não vai', async () => {
  const c = clienteFalso();
  c.channels.originate = async (arg) => { c.chamadas.push(['channels.originate', arg]); return { id: arg.channelId }; };
  const ari = adaptarAri(c);
  await ari.originar({ endpoint: 'PJSIP/fac12', appArgs: 'chamado,fac12,5', timeoutS: 30, canal: 'k1', callerId: 'Portaria', formatos: 'ulaw,alaw,h264' });
  await ari.originar({ endpoint: 'PJSIP/mon2', appArgs: 'monitor,mon2,5', timeoutS: 30, canal: 'k2' });
  assert.deepEqual(c.chamadas, [
    ['channels.originate', { endpoint: 'PJSIP/fac12', app: 'prestare', appArgs: 'chamado,fac12,5', timeout: 30, channelId: 'k1', callerId: 'Portaria', formats: 'ulaw,alaw,h264' }],
    ['channels.originate', { endpoint: 'PJSIP/mon2', app: 'prestare', appArgs: 'monitor,mon2,5', timeout: 30, channelId: 'k2', callerId: 'Interfone' }],
  ]);
});

test('C23 (12/12): contatos — assina os eventos dos endpoints PJSIP e repassa conta, URI e estado do ContactStatusChange', async () => {
  const c = clienteFalso();
  const ouvintes = {};
  c.on = (nome, fn) => { ouvintes[nome] = fn; };
  c.applications = { subscribe: async (arg) => { c.chamadas.push(['applications.subscribe', arg]); } };
  const ari = adaptarAri(c);
  const vistos = [];
  ari.aoContato((ev) => vistos.push(ev));
  await ari.assinarContatos();
  assert.deepEqual(c.chamadas.at(-1), ['applications.subscribe', { applicationName: 'prestare', eventSource: 'endpoint:PJSIP' }]);
  ouvintes.ContactStatusChange({
    type: 'ContactStatusChange',
    endpoint: { technology: 'PJSIP', resource: 'fac12' },
    contact_info: { uri: 'sip:fac12@200.1.2.3:5062', contact_status: 'Created', aor: 'fac12' },
  });
  ouvintes.ContactStatusChange({ type: 'ContactStatusChange' }); // malformado: ignorado
  assert.deepEqual(vistos, [{ conta: 'fac12', uri: 'sip:fac12@200.1.2.3:5062', estado: 'Created' }]);
});

// Observador da portaria virtual (14/12): mudo no canal e o aviso na ponte esperando o fim.
test('mutar liga e desliga o microfone do canal (direção in)', async () => {
  const c = clienteFalso();
  c.channels.mute = async (arg) => { c.chamadas.push(['channels.mute', arg]); };
  c.channels.unmute = async (arg) => { c.chamadas.push(['channels.unmute', arg]); };
  const ari = adaptarAri(c);
  await ari.mutar('app1', true);
  await ari.mutar('app1', false);
  assert.deepEqual(c.chamadas, [
    ['channels.mute', { channelId: 'app1', direction: 'in' }],
    ['channels.unmute', { channelId: 'app1', direction: 'in' }],
  ]);
});

test('tocarNaPonteAteFim toca na ponte e resolve com o estado do fim', async () => {
  const ouvintes = {};
  const c = clienteFalso();
  c.on = (ev, fn) => { ouvintes[ev] = fn; };
  const ari = adaptarAri(c);
  const p = ari.tocarNaPonteAteFim('b1', 'sound:prestare/o-morador-esta-acompanhando');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(c.chamadas.at(-1), ['bridges.play', { bridgeId: 'b1', media: 'sound:prestare/o-morador-esta-acompanhando', playbackId: 'pb1' }]);
  ouvintes.PlaybackFinished({}, { id: 'pb1', state: 'done' });
  assert.equal(await p, 'done');
});
