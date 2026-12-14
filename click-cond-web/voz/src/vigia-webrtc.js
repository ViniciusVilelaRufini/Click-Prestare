// Vigia de quem está na conversa pelo WebRTC (console da portaria ou app do morador).
//
// 14/12 (dono): o console que some sem desligar (navegador travou, PC desligou, internet caiu) não manda
// o BYE; o Asterisk mantém o canal e o facial do outro lado fica preso na ligação até alguém desligar
// nele. O F5 e o fechar a aba o próprio console já encerram (pagehide); este vigia cobre o resto.
//
// Regra: a cada janela (5 s) lê os pacotes RTP de ÁUDIO que o Asterisk recebeu do canal (rxcount).
// Cresceu: está vivo. JANELAS_SEM_AUDIO janelas seguidas sem crescer (20 s): o canal é derrubado, e o
// fim normal do canal encerra a chamada e o facial. Por que só o áudio, e não o rtp_timeout do Asterisk:
// o rtp_timeout também olha o vídeo, e o console/app só RECEBE vídeo (recvonly). O mudo não engana o
// vigia: o console (JsSIP) e o app só desligam a faixa (enabled=false) e o navegador segue mandando
// silêncio em G.711 (sem DTX). Sem estatística (ARI sem a rota, canal que sumiu): o vigia se desliga sem
// derrubar nada.

export const JANELA_VIGIA_WEBRTC_MS = 5_000;
export const JANELAS_SEM_AUDIO = 4;

export function vigiarAudioRecebido({
  ari,
  canal,
  agendar, // (fn, ms): timer do dono (cancelado no fim da chamada)
  ativo = () => true, // a chamada ainda está em conversa com este canal
  aoCair, // () => void: derruba o canal
  log = console,
  tag = '[vigia-webrtc]',
  janelaMs = JANELA_VIGIA_WEBRTC_MS,
  limite = JANELAS_SEM_AUDIO,
}) {
  if (typeof ari?.estatisticasRtp !== 'function') return;
  const ler = () => Promise.resolve().then(() => ari.estatisticasRtp(canal)).catch(() => null);
  let ultimo = null;
  let paradas = 0;

  const conferir = async () => {
    if (!ativo()) return;
    const s = await ler();
    if (!ativo()) return;
    if (!s) {
      log.info?.(`${tag} ${canal}: sem estatística RTP; vigia desligado`);
      return;
    }
    if (ultimo === null || s.rxcount !== ultimo) {
      // Primeira leitura, áudio novo, ou contador que recomeçou (instância RTP refeita): nova base.
      ultimo = s.rxcount;
      paradas = 0;
    } else {
      paradas += 1;
      if (paradas >= limite) {
        log.warn?.(`${tag} ${canal}: ${Math.round((paradas * janelaMs) / 1000)} s sem áudio do aparelho; derrubando o canal`);
        aoCair();
        return;
      }
    }
    agendar(conferir, janelaMs);
  };

  return conferir();
}
