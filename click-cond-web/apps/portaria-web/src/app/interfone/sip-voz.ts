import { Injectable } from '@angular/core';
import type { DadosEntrada } from './interfone.api';
import { filtrarSdpParaCentral } from './sdp-central';

export type EstadoSessao = 'conectando' | 'em_chamada' | 'encerrada';

export interface FimSessao {
  /** A outra ponta chegou a atender (a sessão ficou `em_chamada`). */
  atendida: boolean;
  /** Causa do JsSIP quando a sessão falhou (ex.: 'User Denied Media Access', 'Canceled'). */
  causa?: string;
}

/** Uma chamada em andamento. Os callbacks chegam fora de evento do Angular: quem ouve grava em signal. */
export interface SessaoVoz {
  readonly estado: EstadoSessao;
  encerrar(): void;
  mudo(ligado: boolean): void;
  aoEstado(cb: (e: EstadoSessao) => void): void;
  aoEncerrar(cb: (fim: FimSessao) => void): void;
}

/** Causa do JsSIP quando o navegador nega o microfone (a sessão termina com ela). */
export const CAUSA_MICROFONE = 'User Denied Media Access';
const ESPERA_SOCKET_MS = 10_000;
// O JsSIP só envia o INVITE com a coleta ICE completa. Em 28/11 o TURN por TCP/IPv6 demorava 40 s para desistir,
// o toque da portaria esgotava e a central respondia 603. Com um candidato srflx/relay já dá para chamar.
/** Depois do primeiro srflx, espera um relay por este tempo e então envia o INVITE. */
export const ESPERA_SRFLX_MS = 1_000;
/** Teto absoluto, contado do primeiro candidato de qualquer tipo (ex.: só host). */
export const TETO_ICE_MS = 3_000;

function tipoCandidato(c: { type?: string; candidate?: string } | null | undefined): string | undefined {
  return c?.type ?? / typ (relay|srflx|host)/.exec(c?.candidate ?? '')?.[1];
}

/**
 * Cliente SIP do console (JsSIP sobre WSS). O console nunca fica registrado na central: ao atender ou ligar, a API
 * devolve `DadosEntrada` e o console disca `d.sip_uri` com o token curto no cabeçalho `X-Prestare-Token`.
 * Áudio nos dois sentidos; vídeo só de recebimento (o facial não mostra o porteiro).
 *
 * O JsSIP é carregado sob demanda (chunk próprio): só quem atende uma chamada baixa a biblioteca.
 * Classe injetável para os testes trocarem por um falso (`SipVozFalso` em interfone.testing.ts).
 */
@Injectable({ providedIn: 'root' })
export class SipVoz {
  private carregando: Promise<typeof import('jssip')> | null = null;

  /**
   * Baixa o JsSIP (chunk próprio) uma vez. Chamado ao ativar o interfone: o console fica aberto por dias e, depois
   * de um deploy, o chunk antigo some do servidor. Falhou → tenta de novo na próxima vez.
   */
  preparar(): Promise<typeof import('jssip')> {
    this.carregando ??= import('jssip').catch((e) => {
      this.carregando = null;
      throw e;
    });
    return this.carregando;
  }

  async entrar(
    d: DadosEntrada,
    video: HTMLVideoElement | null,
    audio: HTMLAudioElement | null,
    opcoes: { videoSendrecv?: boolean } = {},
  ): Promise<SessaoVoz> {
    // O JsSIP é CommonJS: no build de produção o chunk só tem `export default` (as exportações nomeadas
    // ficam undefined). Aceita os dois formatos.
    let mod: typeof import('jssip');
    try {
      mod = await this.preparar();
    } catch {
      // Chunk que não baixa com o console aberto é quase sempre versão nova publicada: recarregar resolve.
      const e = new Error('versao_nova');
      e.name = 'VersaoNova';
      throw e;
    }
    const JsSIP = ((mod as unknown as { default?: typeof mod }).default ?? mod) as typeof mod;
    const host = hostDaUri(d.sip_uri);
    const ua = new JsSIP.UA({
      sockets: [new JsSIP.WebSocketInterface(d.wss)],
      uri: `sip:portaria@${host}`,
      register: false,
      session_timers: false,
    });

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('sem_conexao_central')), ESPERA_SOCKET_MS);
      ua.on('connected', () => { clearTimeout(t); resolve(); }); // reconexão chama de novo: resolve é idempotente
      ua.start();
    }).catch((e) => {
      ua.stop();
      throw e;
    });

    const ouvintesEstado: ((e: EstadoSessao) => void)[] = [];
    const ouvintesFim: ((f: FimSessao) => void)[] = [];
    let estado: EstadoSessao = 'conectando';
    let atendida = false;
    let fim: FimSessao | null = null;

    const mudar = (e: EstadoSessao) => {
      if (estado === 'encerrada') return;
      estado = e;
      ouvintesEstado.forEach((cb) => cb(e));
    };
    let timerSrflx: ReturnType<typeof setTimeout> | undefined;
    let timerTeto: ReturnType<typeof setTimeout> | undefined;
    const limparTimersIce = () => {
      clearTimeout(timerSrflx);
      clearTimeout(timerTeto);
      timerSrflx = timerTeto = undefined;
    };
    let iceLiberado = false;
    const aoCandidato = (e: { candidate: { type?: string; candidate?: string } | null; ready: () => void }) => {
      if (fim || iceLiberado) return;
      const liberar = () => {
        if (fim || iceLiberado) return;
        iceLiberado = true;
        limparTimersIce();
        e.ready();
      };
      const tipo = tipoCandidato(e.candidate);
      if (tipo === 'relay') return liberar();
      timerTeto ??= setTimeout(liberar, TETO_ICE_MS);
      if (tipo === 'srflx') timerSrflx ??= setTimeout(liberar, ESPERA_SRFLX_MS);
    };
    const terminar = (causa?: string) => {
      if (fim) return;
      limparTimersIce();
      fim = { atendida, causa };
      mudar('encerrada');
      // Os elementos são do painel e passam para a próxima chamada: só solta o que esta sessão pôs.
      if (video && meus.has(video.srcObject as MediaStream)) video.srcObject = null;
      if (audio && meus.has(audio.srcObject as MediaStream)) audio.srcObject = null;
      try { ua.stop(); } catch { /* já parado */ }
      ouvintesFim.forEach((cb) => cb(fim!));
    };

    // O JsSIP 3.13.9 emite 'peerconnection' de forma síncrona dentro do call(); a conexão também fica em
    // sessao.connection. Um só ouvinte de 'track' por conexão (dois reatribuiriam o srcObject e abortariam o play).
    const tratadas = new WeakSet<object>();
    const meus = new WeakSet<object>();
    const anexarMidia = (pc: RTCPeerConnection | null | undefined) => {
      if (!pc || tratadas.has(pc)) return;
      tratadas.add(pc);
      // Facial chamado pelo console: vídeo sendrecv no lugar do recvonly do offerToReceiveVideo (o console
      // não manda imagem, sem track). Criado DENTRO do createOffer — depois de o JsSIP pôr o microfone — para
      // a ordem continuar áudio, vídeo (o transceiver criado no 'peerconnection' vinha antes do áudio e o
      // som do facial sumiu na bancada de 30/11).
      if (opcoes.videoSendrecv && typeof pc.addTransceiver === 'function' && typeof pc.createOffer === 'function') {
        const original = pc.createOffer.bind(pc) as (o?: RTCOfferOptions) => Promise<RTCSessionDescriptionInit>;
        (pc as unknown as { createOffer: (o?: RTCOfferOptions) => Promise<RTCSessionDescriptionInit> }).createOffer = (o?: RTCOfferOptions) => {
          const temVideo = pc.getTransceivers?.().some((t) => t.receiver?.track?.kind === 'video');
          if (!temVideo) {
            try { pc.addTransceiver('video', { direction: 'sendrecv' }); } catch { /* sem suporte: fica o recvonly */ }
          }
          const { offerToReceiveVideo: _ignorado, ...resto } = (o ?? {}) as RTCOfferOptions & { offerToReceiveVideo?: boolean };
          return original(temVideo ? o : resto);
        };
      }
      pc.addEventListener('track', (ev: RTCTrackEvent) => {
        const stream = ev.streams[0] ?? new MediaStream([ev.track]);
        meus.add(stream);
        if (ev.track.kind === 'video' && video) {
          video.muted = true; // o som sai pelo <audio>
          video.srcObject = stream;
          void video.play?.()?.catch(() => undefined);
        }
        if (ev.track.kind === 'audio' && audio) {
          audio.srcObject = stream;
          void audio.play?.()?.catch(() => undefined);
        }
      });
    };

    // O call() pode lançar na hora (ICE malformado, alvo inválido): sem o stop, o UA ficaria reconectando o WSS.
    let sessao: ReturnType<typeof ua.call>;
    try {
      sessao = ua.call(d.sip_uri, {
      extraHeaders: ['X-Prestare-Token: ' + d.token],
      pcConfig: { iceServers: d.ice },
      mediaConstraints: { audio: true, video: false },
      rtcOfferConstraints: { offerToReceiveAudio: true, offerToReceiveVideo: true },
      eventHandlers: {
        peerconnection: (e: { peerconnection: RTCPeerConnection }) => anexarMidia(e.peerconnection),
        // O JsSIP emite 'sdp' antes de enviar e usa o e.sdp que sobrar: a central recusa a oferta cheia do Chrome.
        sdp: (e: { originator: string; sdp: string }) => {
          if (e.originator === 'local') e.sdp = filtrarSdpParaCentral(e.sdp);
        },
        icecandidate: aoCandidato,
        confirmed: () => { atendida = true; mudar('em_chamada'); },
        ended: (e: { cause?: string }) => terminar(e?.cause),
        failed: (e: { cause?: string }) => terminar(e?.cause),
      },
    } as any);
    } catch (e) {
      limparTimersIce();
      try { ua.stop(); } catch { /* já parado */ }
      throw e;
    }
    // Se o 'peerconnection' já tiver passado sem chegar aqui, a conexão está em sessao.connection (o WeakSet evita dobrar).
    anexarMidia(sessao.connection as unknown as RTCPeerConnection | null);


    return {
      get estado() { return estado; },
      encerrar: () => {
        try { if (!sessao.isEnded()) sessao.terminate(); } catch { /* já encerrada */ }
        terminar('Terminated');
      },
      mudo: (ligado: boolean) => {
        try { if (ligado) sessao.mute({ audio: true }); else sessao.unmute({ audio: true }); } catch { /* sem sessão */ }
      },
      aoEstado: (cb) => { ouvintesEstado.push(cb); },
      aoEncerrar: (cb) => {
        if (fim) cb(fim);
        else ouvintesFim.push(cb);
      },
    };
  }
}

/** 'sip:entrar@voz.prestarecondominios.com.br' → 'voz.prestarecondominios.com.br'. */
export function hostDaUri(uri: string): string {
  const semEsquema = uri.replace(/^sips?:/i, '');
  const host = semEsquema.includes('@') ? semEsquema.split('@')[1] : semEsquema;
  return host.split(/[;:>]/)[0] || 'voz.prestarecondominios.com.br';
}
