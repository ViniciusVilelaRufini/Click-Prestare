// Ponte do facial com a portaria virtual, usada pelo agente (chamadas reais) e pela prova.
// Ordem provada na bancada de 28/11 (facial Intelbras SS 3530 real):
//
//   Montagem: o canal da IA (externalMedia) e um canal mudo de apoio ("ralo", prestare-ia-ralo-*)
//   entram primeiro; o facial entra por último, numa chamada separada, e só ESPERA_ACK_MS depois do
//   answer dele. Quando o facial chega a ponte já tem 2 canais e passa a 3: o Asterisk usa o softmix
//   e não mexe na mídia do facial. Com 2 participantes (facial + 1 canal só de áudio) ele usaria o
//   simple_bridge, que iguala as mídias e pede ao facial para tirar o vídeo; o facial aceita mas para
//   de tocar o áudio que recebe (0 pacote RTP ao facial).
//
//   Saída sem morador (erro, fim, tempo, silêncio, controle): o facial sai da ponte (ou a ponte é
//   destruída, quando é nossa) ANTES de a IA e o ralo caírem. O som de indisponível do serviço toca
//   com o facial fora de ponte, como na Entrega 1.
//
//   Saída com morador (chamar_morador): o morador (WebRTC, áudio e vídeo) entra antes (serviço,
//   ponte_adicionar: 4 na ponte); depois a IA e o ralo saem juntos e o facial fica numa ponte de 2 só
//   com o morador, a dupla do interfone normal (as duas pontas com vídeo: nada é tirado). Daqui em
//   diante o facial nunca é tirado da ponte por este módulo.
//
// O facial só fica numa ponte de 2 com um canal só de áudio se um deles cair sozinho (StasisEnd do
// canal da IA ou do ralo), o que encerra a conversa com erro.
//
// Canais: só é derrubado o que já existe. Um externalMedia ainda pendente não é dado como derrubado:
// a próxima rodada do liberar (o dono chama de novo depois de cada passo da montagem) derruba o canal
// que nasceu depois. Pedido que falhou ou estourou o prazo pode ter criado o canal: tenta derrubar.
import { fixarVideoDoFacial } from './video.js';

/** Pausa mínima entre o answer do facial e juntá-lo à ponte (o ACK dele chega nesse meio-tempo). */
export const ESPERA_ACK_MS = 600;
export const TETO_ARI_MS = 5_000; // cada operação da montagem
export const TETO_LIBERAR_MS = 3_000; // cada operação da saída: ARI travada não segura o fim
export const PREFIXO_RALO = 'prestare-ia-ralo-';
// Morador aceito mas ainda fora da ponte: a IA e o ralo esperam ele entrar (até isto) para cair.
export const TETO_MORADOR_NA_PONTE_MS = 5_000;

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

export function criarPonteIa({
  ari,
  abrirMidia,
  canalOrigem,
  canalIa,
  canalRalo,
  relogio = Date.now,
  temporizador = TEMPORIZADOR_REAL,
  // Espera `ms` antes de juntar o facial. O dono pode trocar por uma espera que acaba no encerramento.
  esperarAck = (ms) => new Promise((r) => temporizador.agendar(r, ms)),
  esperaAckMs = ESPERA_ACK_MS,
  tetoAriMs = TETO_ARI_MS,
  tetoLiberarMs = TETO_LIBERAR_MS,
  tetoMoradorMs = TETO_MORADOR_NA_PONTE_MS,
  parar = () => false, // o dono encerrou: a montagem para antes do próximo passo
  log = console,
  tag = '[ia]',
}) {
  // estado: livre (não pedido) | pedindo | criado | talvez (pedido falhou: pode ter nascido) | caiu | derrubado
  const canais = {
    ia: { id: canalIa, estado: 'livre', midia: null, midiaFechada: false },
    ralo: { id: canalRalo, estado: 'livre', midia: null, midiaFechada: false },
  };
  let ponte = null;
  let ponteDestruida = false;
  let facialNaPonte = false; // o pedido de juntar o facial já saiu
  let comMorador = false; // o morador entrou: o facial fica na ponte com ele
  let moradorDentro = false; // o serviço já o juntou à ponte (ponte_adicionar)
  let avisarMoradorDentro;
  const sinalMoradorDentro = new Promise((r) => { avisarMoradorDentro = r; });

  /** Roda `fn` com prazo: rejeita se não responder em `ms`. */
  function prazo(fn, ms, rotulo) {
    let h;
    return new Promise((resolve, reject) => {
      h = temporizador.agendar(() => reject(new Error(`${rotulo}: sem resposta em ${ms} ms`)), ms);
      Promise.resolve().then(fn).then(resolve, reject);
    }).finally(() => temporizador.cancelar(h));
  }

  /** Operação da saída: com prazo e nunca rejeita. */
  async function tentar(fn, rotulo, nivel = 'warn') {
    try {
      await prazo(fn, tetoLiberarMs, rotulo);
      return true;
    } catch (e) {
      log[nivel]?.(`${tag} ${rotulo} falhou: ${e.message}`);
      return false;
    }
  }

  async function abrirCanal(c) {
    if (parar()) return false;
    c.midia = await abrirMidia();
    if (parar()) return false;
    c.estado = 'pedindo';
    try {
      await prazo(
        () => ari.midiaExterna({ canal: c.id, host: `127.0.0.1:${c.midia.porta}`, formato: c.midia.formato ?? 'ulaw' }),
        tetoAriMs,
        `externalMedia ${c.id}`,
      );
    } catch (e) {
      if (c.estado === 'pedindo') c.estado = 'talvez';
      throw e;
    }
    if (c.estado === 'pedindo') c.estado = 'criado'; // um StasisEnd no meio já marcou 'caiu'
    return !parar();
  }

  async function derrubar(c) {
    if (c.estado !== 'criado' && c.estado !== 'talvez') return; // pedindo: fica para a próxima rodada
    const talvez = c.estado === 'talvez';
    c.estado = 'derrubado';
    await tentar(() => ari.hangup(c.id, 'normal'), `derrubar ${c.id}`, talvez ? 'info' : 'warn');
  }

  return {
    get ponte() { return ponte; },
    /** Mídia do canal da IA (a do ralo nunca toca nada). */
    get midia() { return canais.ia.midia; },
    get facialNaPonte() { return facialNaPonte && !ponteDestruida; },

    /** Abre a mídia e o externalMedia da IA e do ralo; `false` se o dono parou no meio. */
    async abrirCanais() {
      if (!(await abrirCanal(canais.ia))) return false;
      return abrirCanal(canais.ralo);
    },

    /** Cria a ponte com a IA e o ralo e junta o facial por último, depois do ACK. */
    async juntar({ atendidoEm = relogio() } = {}) {
      if (parar()) return false;
      // Pedido que estoura o prazo ainda pode criar a ponte: quando ela chegar, é destruída.
      const pedido = Promise.resolve().then(() => ari.criarPonte());
      try {
        ponte = await prazo(() => pedido, tetoAriMs, 'criar a ponte');
      } catch (e) {
        pedido.then((atrasada) => {
          if (atrasada) tentar(() => ari.destruirPonte(atrasada), `destruir a ponte ${atrasada}, que chegou depois do prazo`, 'info');
        }, () => {});
        throw e;
      }
      if (parar()) return false;
      await prazo(() => ari.adicionarNaPonte(ponte, [canalIa, canalRalo]), tetoAriMs, 'juntar a IA e o canal de apoio');
      const falta = esperaAckMs - (relogio() - atendidoEm);
      if (falta > 0) await esperarAck(falta);
      if (parar()) return false;
      facialNaPonte = true; // antes do pedido: se ele falhar no meio, a saída tira o facial
      await prazo(() => ari.adicionarNaPonte(ponte, [canalOrigem]), tetoAriMs, 'juntar o facial');
      // Fonte de vídeo é acessória: com prazo e sem derrubar a conversa.
      await prazo(() => fixarVideoDoFacial(ari, ponte, canalOrigem, log), tetoAriMs, 'fixar o vídeo do facial')
        .catch((e) => log.info?.(`${tag} ${e.message}`));
      return !parar();
    },

    /** StasisEnd do canal da IA ou do ralo: não é derrubado de novo. */
    marcarCaiu(qual) {
      const c = canais[qual];
      if (c && c.estado !== 'derrubado') c.estado = 'caiu';
    },

    /** O canal já não pode nascer nem precisa ser derrubado (o registro de StasisEnd pode sair). */
    resolvido(qual) {
      const e = canais[qual]?.estado;
      return e !== 'pedindo' && e !== 'criado' && e !== 'talvez';
    },

    /** O morador foi aceito: a partir daqui o facial fica na ponte com ele. */
    moradorEntrou() { comMorador = true; },

    /** O serviço juntou o morador à ponte (ponte_adicionar): a IA e o ralo já podem sair. */
    moradorNaPonte() {
      comMorador = true;
      moradorDentro = true;
      avisarMoradorDentro();
    },

    /** Morador já na ponte: a IA e o ralo saem juntos; ficam o facial e o morador. */
    async sairParaMorador() {
      comMorador = true;
      moradorDentro = true;
      avisarMoradorDentro();
      if (!ponte || ponteDestruida) return;
      const sair = [canais.ia, canais.ralo].filter((c) => c.estado === 'criado').map((c) => c.id);
      if (sair.length) await tentar(() => ari.removerDaPonte(ponte, sair), 'tirar a IA e o canal de apoio da ponte');
    },

    /**
     * Libera o que existe, na ordem segura; idempotente e pode rodar de novo (derruba o que nasceu
     * depois da rodada anterior).
     *   destruirPonte: a ponte é nossa e ninguém mais vai usá-la (a conversa não começou, ou a prova)
     *   facialCaiu: o visitante desligou (não há facial para tirar da ponte)
     */
    async liberar({ destruirPonte = false, facialCaiu = false } = {}) {
      // 1. O facial sai antes de a IA e o ralo caírem.
      if (ponte && !ponteDestruida) {
        if (destruirPonte && !comMorador) {
          ponteDestruida = true;
          await tentar(() => ari.destruirPonte(ponte), 'destruir a ponte', 'info');
        } else if (facialNaPonte && !comMorador && !facialCaiu) {
          facialNaPonte = false;
          const saiu = await tentar(() => ari.removerDaPonte(ponte, [canalOrigem]), 'tirar o facial da ponte', 'info');
          if (!saiu) {
            // Sem confirmação de que o facial saiu: a ponte é desfeita antes de a IA e o ralo caírem.
            ponteDestruida = true;
            await tentar(() => ari.destruirPonte(ponte), 'destruir a ponte', 'info');
          }
        }
      }
      // Com o morador aceito e ainda fora da ponte, a IA e o ralo só caem depois de ele entrar (senão o
      // facial passaria por uma ponte de 2 com um canal só de áudio). Se o ponte_adicionar falhar, o
      // desligar_tudo do serviço derruba o facial: o teto só evita prender a saída.
      if (comMorador && !moradorDentro && ponte && !ponteDestruida) {
        let h;
        const teto = new Promise((r) => { h = temporizador.agendar(r, tetoMoradorMs); });
        await Promise.race([sinalMoradorDentro, teto]);
        temporizador.cancelar(h);
      }
      // 2. IA e ralo (o que já existe).
      await Promise.all([derrubar(canais.ia), derrubar(canais.ralo)]);
      // 3. Mídias (UDP).
      for (const c of [canais.ia, canais.ralo]) {
        if (c.midia && !c.midiaFechada) {
          c.midiaFechada = true;
          await tentar(() => c.midia.fechar(), 'fechar a mídia');
        }
      }
    },
  };
}
