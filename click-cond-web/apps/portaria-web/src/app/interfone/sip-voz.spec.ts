import { SipVoz, hostDaUri } from './sip-voz';
import { DADOS_ENTRADA } from './interfone.testing';
import { OFERTA_CHROME } from './sdp-central.fixture';
import { filtrarSdpParaCentral } from './sdp-central';

const uaConfig: any[] = [];
const chamadas: { uri: string; opcoes: any }[] = [];
let sessaoFalsa: any;
let conectarSocket = true;
let callLanca: Error | null = null;
const uas: any[] = [];

jest.mock('jssip', () => {
  class WebSocketInterface {
    constructor(public url: string) {}
  }
  class UA {
    private handlers: Record<string, (() => void)[]> = {};
    constructor(cfg: any) {
      uaConfig.push(cfg);
      uas.push(this);
    }
    on(ev: string, cb: () => void) {
      (this.handlers[ev] ??= []).push(cb);
    }
    start() {
      if (conectarSocket) this.handlers['connected']?.forEach((cb) => cb());
    }
    stop = jest.fn();
    call(uri: string, opcoes: any) {
      if (callLanca) throw callLanca;
      chamadas.push({ uri, opcoes });
      return sessaoFalsa;
    }
  }
  // Formato real do build de produção: o JsSIP é CommonJS e o chunk só tem `export default` (28/11 o console
  // quebrava com `i.UA is not a constructor` porque lia exportações nomeadas).
  return { __esModule: true, default: { UA, WebSocketInterface } };
});

describe('SipVoz (JsSIP)', () => {
  beforeEach(() => {
    uaConfig.length = 0;
    chamadas.length = 0;
    conectarSocket = true;
    callLanca = null;
    uas.length = 0;
    sessaoFalsa = {
      connection: null,
      isEnded: jest.fn(() => false),
      terminate: jest.fn(),
      mute: jest.fn(),
      unmute: jest.fn(),
    };
  });

  it('entra sem registro, com o token no cabeçalho, ICE da API, áudio local e vídeo só de recebimento', async () => {
    await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    expect(uaConfig[0]).toMatchObject({ register: false, uri: 'sip:portaria@voz.prestarecondominios.com.br' });
    expect(uaConfig[0].sockets[0].url).toBe(DADOS_ENTRADA.wss);
    expect(chamadas[0].uri).toBe('sip:entrar@voz.prestarecondominios.com.br');
    expect(chamadas[0].opcoes).toMatchObject({
      extraHeaders: ['X-Prestare-Token: tok-voz'],
      pcConfig: { iceServers: DADOS_ENTRADA.ice },
      mediaConstraints: { audio: true, video: false },
      rtcOfferConstraints: { offerToReceiveAudio: true, offerToReceiveVideo: true },
    });
  });

  it('estados: confirmed → em_chamada; ended → encerrada com o fim avisado', async () => {
    const s = await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    const estados: string[] = [];
    const fim = jest.fn();
    s.aoEstado((e) => estados.push(e));
    s.aoEncerrar(fim);
    const h = chamadas[0].opcoes.eventHandlers;
    h.confirmed();
    expect(s.estado).toBe('em_chamada');
    h.ended({ cause: 'BYE' });
    expect(estados).toEqual(['em_chamada', 'encerrada']);
    expect(fim).toHaveBeenCalledWith({ atendida: true, causa: 'BYE' });
  });

  it('falha antes de atender (microfone negado) chega no aoEncerrar mesmo registrado depois', async () => {
    const s = await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    chamadas[0].opcoes.eventHandlers.failed({ cause: 'User Denied Media Access' });
    const fim = jest.fn();
    s.aoEncerrar(fim);
    expect(fim).toHaveBeenCalledWith({ atendida: false, causa: 'User Denied Media Access' });
  });

  it('mudo e encerrar vão para a sessão', async () => {
    const s = await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    s.mudo(true);
    expect(sessaoFalsa.mute).toHaveBeenCalledWith({ audio: true });
    s.mudo(false);
    expect(sessaoFalsa.unmute).toHaveBeenCalledWith({ audio: true });
    s.encerrar();
    expect(sessaoFalsa.terminate).toHaveBeenCalled();
    expect(s.estado).toBe('encerrada');
  });

  it('central não conecta: rejeita', async () => {
    jest.useFakeTimers();
    try {
      conectarSocket = false;
      const p = new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const verificacao = expect(p).rejects.toThrow('sem_conexao_central');
      await jest.advanceTimersByTimeAsync(10_000);
      await verificacao;
      expect(chamadas).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('call() que lança na hora (ICE malformado) para o UA: não fica reconectando o WSS', async () => {
    callLanca = new Error('Invalid target');
    await expect(new SipVoz().entrar(DADOS_ENTRADA, null, null)).rejects.toThrow('Invalid target');
    expect(uas[0].stop).toHaveBeenCalled();
  });

  it('JsSIP que não baixa (deploy novo) vira VersaoNova', async () => {
    const sip = new SipVoz();
    jest.spyOn(sip, 'preparar').mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'));
    await expect(sip.entrar(DADOS_ENTRADA, null, null)).rejects.toMatchObject({ name: 'VersaoNova' });
  });

  it('sessão antiga encerrando não apaga o áudio da chamada nova (o elemento é do painel)', async () => {
    const audio = { srcObject: null as unknown, play: jest.fn(() => Promise.resolve()) } as any;
    const ouvinte = (pc: { addEventListener: jest.Mock }) => pc.addEventListener.mock.calls[0][1];
    const pc1 = { addEventListener: jest.fn() };
    sessaoFalsa.connection = pc1;
    const s1 = await new SipVoz().entrar(DADOS_ENTRADA, null, audio);
    const st1 = {};
    ouvinte(pc1)({ track: { kind: 'audio' }, streams: [st1] });
    const pc2 = { addEventListener: jest.fn() };
    sessaoFalsa = { ...sessaoFalsa, connection: pc2 };
    const s2 = await new SipVoz().entrar(DADOS_ENTRADA, null, audio);
    const st2 = {};
    ouvinte(pc2)({ track: { kind: 'audio' }, streams: [st2] });
    s1.encerrar();
    expect(audio.srcObject).toBe(st2);
    s2.encerrar();
    expect(audio.srcObject).toBeNull();
  });

  it('um só ouvinte de track por conexão (o JsSIP 3.13.9 emite peerconnection dentro do call)', async () => {
    const pc = { addEventListener: jest.fn() };
    sessaoFalsa.connection = pc;
    await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    chamadas[0].opcoes.eventHandlers.peerconnection({ peerconnection: pc });
    expect(pc.addEventListener).toHaveBeenCalledTimes(1);
    expect(pc.addEventListener).toHaveBeenCalledWith('track', expect.any(Function));
  });

  it('a oferta local sai filtrada para a central; o SDP remoto não é mexido', async () => {
    await new SipVoz().entrar(DADOS_ENTRADA, null, null);
    const h = chamadas[0].opcoes.eventHandlers;
    const local = { originator: 'local', type: 'offer', sdp: OFERTA_CHROME };
    h.sdp(local);
    expect(local.sdp).toBe(filtrarSdpParaCentral(OFERTA_CHROME));
    expect(local.sdp).not.toContain('VP8');
    const remoto = { originator: 'remote', type: 'answer', sdp: OFERTA_CHROME };
    h.sdp(remoto);
    expect(remoto.sdp).toBe(OFERTA_CHROME);
  });

  describe('coleta ICE: o INVITE não espera o fim (TURN TCP/IPv6 segurava 40 s)', () => {
    const cand = (type: string) => ({ candidate: { type, candidate: `candidate:1 1 udp 1 1.1.1.1 1 typ ${type}` }, ready: jest.fn() });

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('relay: ready na hora', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const e = cand('relay');
      chamadas[0].opcoes.eventHandlers.icecandidate(e);
      expect(e.ready).toHaveBeenCalledTimes(1);
    });

    it('srflx sozinho: ready só após 1 000 ms', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const e = cand('srflx');
      chamadas[0].opcoes.eventHandlers.icecandidate(e);
      jest.advanceTimersByTime(999);
      expect(e.ready).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(e.ready).toHaveBeenCalledTimes(1);
    });

    it('só host: ready no teto de 3 000 ms', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const e = cand('host');
      chamadas[0].opcoes.eventHandlers.icecandidate(e);
      jest.advanceTimersByTime(2_999);
      expect(e.ready).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(e.ready).toHaveBeenCalledTimes(1);
    });

    it('srflx e depois relay: sai no relay, uma vez só', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const h = chamadas[0].opcoes.eventHandlers;
      const a = cand('srflx');
      const b = cand('relay');
      h.icecandidate(a);
      jest.advanceTimersByTime(300);
      h.icecandidate(b);
      expect(b.ready).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(5_000);
      expect(a.ready).not.toHaveBeenCalled();
      expect(b.ready).toHaveBeenCalledTimes(1);
    });

    it('tipo lido de candidate.candidate quando candidate.type falta', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const e = { candidate: { candidate: 'candidate:1 1 udp 1 1.1.1.1 1 typ relay raddr 0.0.0.0' }, ready: jest.fn() };
      chamadas[0].opcoes.eventHandlers.icecandidate(e);
      expect(e.ready).toHaveBeenCalledTimes(1);
    });

    it('sessão encerrada antes do timer: ready não é chamado depois', async () => {
      await new SipVoz().entrar(DADOS_ENTRADA, null, null);
      const h = chamadas[0].opcoes.eventHandlers;
      const e = cand('srflx');
      h.icecandidate(e);
      h.failed({ cause: 'Canceled' });
      jest.advanceTimersByTime(10_000);
      expect(e.ready).not.toHaveBeenCalled();
    });
  });

  it('hostDaUri', () => {
    expect(hostDaUri('sip:entrar@voz.prestarecondominios.com.br')).toBe('voz.prestarecondominios.com.br');
    expect(hostDaUri('sip:entrar@voz.exemplo.com:5060;transport=ws')).toBe('voz.exemplo.com');
  });
});
