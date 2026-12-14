// Adaptador fino sobre o ari-client: o serviço só conhece ids de canal (string)
// e estas operações, o que deixa os testes com um ARI falso trivial.
import ariClient from 'ari-client';

export const APP_STASIS = 'prestare';

export async function conectarAri({ url, usuario, senha, log = console, esperaMs = 5000 }) {
  for (;;) {
    try {
      return await ariClient.connect(url, usuario, senha);
    } catch (e) {
      log.warn(`[ari] sem conexão (${e.message}); nova tentativa em ${esperaMs / 1000} s`);
      await new Promise((r) => setTimeout(r, esperaMs));
    }
  }
}

export function adaptarAri(client, { timeoutTocarMs = 20_000 } = {}) {
  const finais = new Map(); // playbackId -> resolve

  client.on('PlaybackFinished', (_ev, playback) => {
    const fim = finais.get(playback?.id);
    if (fim) fim(playback?.state);
  });

  return {
    aoIniciar(fn) {
      client.on('StasisStart', (ev, canal) => fn({ canal: canal.id, args: ev.args ?? [] }));
    },
    aoFim(fn) {
      client.on('StasisEnd', (_ev, canal) => fn({ canal: canal.id }));
      client.on('ChannelDestroyed', (_ev, canal) => fn({ canal: canal.id }));
    },
    /** C23 (12/12): contato SIP criado/removido/alcançável (só chega depois de `assinarContatos`). */
    aoContato(fn) {
      client.on('ContactStatusChange', (ev) => {
        const conta = ev?.endpoint?.resource;
        const uri = ev?.contact_info?.uri;
        if (typeof conta === 'string' && typeof uri === 'string') {
          fn({ conta, uri, estado: ev.contact_info.contact_status ?? null });
        }
      });
    },
    /** Assina os eventos de todos os endpoints PJSIP no app (vale até a ARI reconectar: reassinar). */
    assinarContatos: () => client.applications.subscribe({ applicationName: APP_STASIS, eventSource: 'endpoint:PJSIP' }),
    ring: (canal) => client.channels.ring({ channelId: canal }),
    answer: (canal) => client.channels.answer({ channelId: canal }),
    hangup: (canal, motivo = 'normal') => client.channels.hangup({ channelId: canal, reason: motivo }),

    /**
     * Toca no canal e resolve quando termina (ou no prazo), com o estado do PlaybackFinished ('done' ou
     * 'failed': arquivo de som ausente); no prazo, undefined. C09 (12/12): o aviso gravado que não tocou
     * volta para a IA dizer.
     */
    /**
     * Observador da portaria virtual (14/12): toca na PONTE (o visitante no facial ouve) e resolve com o
     * estado do fim, como `tocar`. O observador só entra depois de 'done'.
     */
    tocarNaPonteAteFim(ponte, media) {
      const playback = client.Playback();
      return new Promise((resolve, reject) => {
        const acabar = (estado) => { clearTimeout(t); finais.delete(playback.id); resolve(estado); };
        const t = setTimeout(acabar, timeoutTocarMs);
        finais.set(playback.id, acabar);
        client.bridges.play({ bridgeId: ponte, media, playbackId: playback.id }).catch((e) => {
          clearTimeout(t);
          finais.delete(playback.id);
          reject(e);
        });
      });
    },
    /** Microfone do canal (direção `in`: o que o canal manda à ponte). Observador entra mudo. */
    mutar: (canal, ligado) =>
      ligado
        ? client.channels.mute({ channelId: canal, direction: 'in' })
        : client.channels.unmute({ channelId: canal, direction: 'in' }),

    tocar(canal, media) {
      const playback = client.Playback();
      return new Promise((resolve, reject) => {
        const acabar = (estado) => { clearTimeout(t); finais.delete(playback.id); resolve(estado); };
        const t = setTimeout(acabar, timeoutTocarMs);
        finais.set(playback.id, acabar);
        client.channels.play({ channelId: canal, media, playbackId: playback.id }).catch((e) => {
          clearTimeout(t);
          finais.delete(playback.id);
          reject(e);
        });
      });
    },

    async criarPonte({ videoUnico = false, sfu = false } = {}) {
      // proxy_media: sem ponte nativa entre o WebRTC (DTLS-SRTP/ICE) e o RTP puro do facial.
      // videoUnico (chamada que NÓS fazemos ao facial: portaria_facial/unidade_facial): mistura com fonte única de
      // vídeo. Na ponte simples o Asterisk espelha a topologia do app/console (vídeo recvonly) num re-INVITE ao
      // facial e o VTO Dahua derruba o vídeo (bancada 30/11); na mistura cada perna fica com a sua negociação.
      // sfu (unidade_facial): softmix em modo SFU — o facial mantém a negociação original (sem re-INVITE espelhado) e o
      // app recebe o vídeo do facial como stream novo; funciona com app recvonly (aparelho sem codificador H.264).
      const tipo = sfu ? 'mixing,proxy_media,video_sfu' : videoUnico ? 'mixing,proxy_media,video_single' : 'mixing,proxy_media';
      const ponte = await client.bridges.create({ type: tipo });
      return ponte.id;
    },
    adicionarNaPonte: (ponte, canais) => client.bridges.addChannel({ bridgeId: ponte, channel: canais.join(',') }),
    definirVideo: (ponte, canal) => client.bridges.setVideoSource({ bridgeId: ponte, channelId: canal }),
    tocarNaPonte: (ponte, media) => client.bridges.play({ bridgeId: ponte, media }),
    destruirPonte: (ponte) => client.bridges.destroy({ bridgeId: ponte }),
    removerDaPonte: (ponte, canais) => client.bridges.removeChannel({ bridgeId: ponte, channel: canais.join(',') }),

    /**
     * Canal externalMedia (RTP/UDP): o Asterisk manda o áudio do canal para
     * `host` e toca o que voltar de lá (portaria virtual). O canal entra no
     * Stasis com o id pedido (prefixo prestare-ia-).
     */
    midiaExterna: ({ canal, host, formato }) =>
      client.channels.externalMedia({
        app: APP_STASIS,
        channelId: canal,
        external_host: host,
        format: formato,
        encapsulation: 'rtp',
        transport: 'udp',
        connection_type: 'client',
        direction: 'both',
      }),

    /** Snoop só da voz que ENTRA pelo canal (o visitante), sem sussurro; o espião nasce no Stasis. */
    espiar: ({ canal, espiao }) =>
      client.channels.snoopChannel({ channelId: canal, snoopId: espiao, app: APP_STASIS, spy: 'in', whisper: 'none' }),

    /** Valor de uma variável do canal (ex.: UNICASTRTP_LOCAL_PORT); `null` se não existir. */
    async variavelDoCanal(canal, nome) {
      try {
        const r = await client.channels.getChannelVar({ channelId: canal, variable: nome });
        return r?.value ?? null;
      } catch {
        return null;
      }
    },

    /**
     * Pacotes RTP de áudio do canal: { txcount (Asterisk → canal), rxcount }; `null` se não deu.
     * GET /channels/{id}/rtp_statistics quando a ARI tem; senão a função CHANNEL(rtcp,all) do PJSIP.
     */
    async estatisticasRtp(canal) {
      const numeros = (txcount, rxcount) => (Number.isFinite(txcount) && Number.isFinite(rxcount) ? { txcount, rxcount } : null);
      try {
        if (typeof client.channels.rtpstatistics === 'function') {
          const r = await client.channels.rtpstatistics({ channelId: canal });
          return numeros(Number(r?.txcount), Number(r?.rxcount));
        }
        const r = await client.channels.getChannelVar({ channelId: canal, variable: 'CHANNEL(rtcp,all)' });
        const campo = (nome) => Number(String(r?.value ?? '').match(new RegExp(`(?:^|;)${nome}=(\\d+)`))?.[1]);
        return numeros(campo('txcount'), campo('rxcount'));
      } catch {
        return null;
      }
    },

    /**
     * `formatos` (ex.: 'ulaw,alaw,h264'): os codecs oferecidos ao aparelho. Sem ele o Asterisk pode
     * oferecer só áudio (portaria_facial precisa do vídeo do facial).
     */
    originar: ({ endpoint, appArgs, timeoutS, canal, callerId = 'Interfone', formatos }) =>
      client.channels.originate({
        endpoint, app: APP_STASIS, appArgs, timeout: timeoutS, channelId: canal, callerId,
        ...(formatos ? { formats: formatos } : {}),
      }),

    enviarDtmf: (canal, digitos) =>
      client.channels.sendDTMF({ channelId: canal, dtmf: digitos, duration: 160, between: 120 }),

    async endpointsPjsip() {
      const lista = await client.endpoints.listByTech({ tech: 'PJSIP' });
      return lista.map((e) => ({ conta: e.resource, estado: e.state }));
    },

    recarregarPjsip: () => client.asterisk.reloadModule({ moduleName: 'res_pjsip.so' }),

    /** Ids de todos os canais que existem agora no Asterisk. */
    async canaisExistentes() {
      const lista = await client.channels.list();
      return new Set(lista.map((c) => c.id));
    },

    /** Canais parados no nosso Stasis (sobras de um reinício do serviço). */
    async canaisNoStasis() {
      const lista = await client.channels.list();
      return lista
        .filter((c) => c.dialplan?.app_name === 'Stasis' && String(c.dialplan?.app_data ?? '').startsWith(APP_STASIS))
        .map((c) => c.id);
    },
  };
}
