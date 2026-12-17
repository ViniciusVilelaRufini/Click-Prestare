// Escuta isolada da chamada do porteiro: um snoop (spy 'in') do canal do visitante e um externalMedia
// numa ponte PRÓPRIA (nunca a da chamada facial↔console). O áudio vai ao transcritor; só o texto dos
// últimos trechos finais fica na memória e vai à API. Nada é gravado e nenhum texto vai ao log.
import { randomUUID } from 'node:crypto';

export const PREFIXO_SNOOP = 'prestare-ia-snoop-';
export const PREFIXO_ESCUTA = 'prestare-ia-escuta-';
export const JANELA_TRECHOS = 3;
export const JANELA_MAX_CARACTERES = 600;
/**
 * R-lgpd (auditoria 30/11): aviso curto de voz no início da escuta ("Esta chamada e a sua imagem
 * podem ser registradas.", texto de 14/12), tocado só no canal do visitante (deploy/gerar-sons.sh,
 * aviso-registro).
 */
export const SOM_AVISO_REGISTRO = 'sound:prestare/aviso-registro';
/** As falas da janela vão uma por linha: a API nunca junta o CPF de falas diferentes. */
const SEPARADOR_FALAS = String.fromCharCode(10);
const TETO_ARI_MS = 5_000;

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

export function criarEscuta({
  ari, api, abrirMidia, transcritor, registrarCanal,
  tetoMs = 300_000, temporizador = TEMPORIZADOR_REAL, log = console, uuid = randomUUID, relogio = Date.now,
}) {
  const id = uuid();
  const canalSnoop = `${PREFIXO_SNOOP}${id}`;
  const canalEscuta = `${PREFIXO_ESCUTA}${id}`;
  let idChamada = null;
  let ativa = false;
  let encerrada = false;
  let paradaPromessa = null;
  let midia = null;
  let sessao = null;
  let ponte = null;
  let hTeto = null;
  let registrados = false;
  const criados = []; // canais pedidos (podem existir)
  const janela = [];
  // Trechos em série (um POST por fala, na ordem das falas): o seguinte só sai quando o anterior terminou.
  let fila = Promise.resolve();
  let falas = 0; // id da fala: contador desta escuta (1, 2, 3...)
  const tag = () => `[escuta ${idChamada ?? id}]`;

  function prazo(fn, rotulo) {
    let h;
    return new Promise((resolve, reject) => {
      h = temporizador.agendar(() => reject(new Error(`${rotulo}: sem resposta em ${TETO_ARI_MS} ms`)), TETO_ARI_MS);
      Promise.resolve().then(fn).then(resolve, reject);
    }).finally(() => temporizador.cancelar(h));
  }

  /** true se deu certo; falha só vai ao log. */
  async function tentar(fn, rotulo) {
    try { await prazo(fn, rotulo); return true; } catch (e) { log.warn?.(`${tag()} ${rotulo} falhou: ${e.message}`); return false; }
  }

  const feito = new Set(); // recursos já liberados (cada um só uma vez)
  const uma = (chave) => (feito.has(chave) ? false : (feito.add(chave), true));

  /** Libera o que existe agora e ainda não foi liberado; pode rodar de novo (pega o que nasceu depois). */
  async function limparRestos() {
    if (sessao && uma('sessao')) await tentar(() => sessao.fechar(), 'fechar o transcritor');
    if (ponte && uma('ponte')) await tentar(() => ari.destruirPonte(ponte), 'destruir a ponte da escuta');
    // Hangup só conta como feito quando dá certo: o canal pedido pode ainda não existir (404 com o
    // externalMedia/snoop nascendo); a limpeza de abortou() tenta de novo depois que ele nasce.
    for (const c of criados) {
      if (!feito.has(`hangup ${c}`) && await tentar(() => ari.hangup(c, 'normal'), `derrubar ${c}`)) feito.add(`hangup ${c}`);
    }
    if (midia && uma('midia')) await tentar(() => midia.fechar(), 'fechar a mídia');
    for (const c of registrados ? [canalSnoop, canalEscuta] : []) {
      if (uma(`registro ${c}`)) {
        try { registrarCanal(c, null); } catch { /* sem efeito */ }
      }
    }
  }

  /** Nunca lança; só a primeira chamada faz o trabalho. */
  function parar(motivo) {
    if (paradaPromessa) return paradaPromessa;
    paradaPromessa = (async () => {
      encerrada = true;
      ativa = false;
      if (hTeto !== null) { temporizador.cancelar(hTeto); hTeto = null; }
      await limparRestos();
      // O fim vai depois dos trechos já na fila (a API descarta trecho que chega depois do fim).
      await tentar(() => fila, 'esperar os trechos pendentes');
      if (idChamada !== null) await tentar(() => api.escutaFim(idChamada, motivo), 'avisar a API do fim');
    })();
    return paradaPromessa;
  }

  /** Parada no meio da montagem: espera a saída em curso e libera o que nasceu depois dela. */
  async function abortou() {
    if (!encerrada) return false;
    await paradaPromessa;
    await limparRestos();
    return true;
  }

  function aoFinal(texto) {
    if (encerrada || typeof texto !== 'string' || !texto.trim()) return;
    janela.push(texto.trim());
    while (janela.length > JANELA_TRECHOS) janela.shift();
    // Corte em fala inteira: sai a fala mais antiga até caber; só uma fala sozinha maior que a janela
    // é cortada (fica o fim dela).
    while (janela.length > 1 && janela.join(SEPARADOR_FALAS).length > JANELA_MAX_CARACTERES) janela.shift();
    const junto = janela.join(SEPARADOR_FALAS).slice(-JANELA_MAX_CARACTERES);
    falas += 1;
    const fala = { id: falas, ts: relogio() };
    fila = fila
      .then(() => api.escutaTrecho(idChamada, junto, fala))
      .catch((e) => log.warn?.(`${tag()} trecho não chegou à API: ${e.message}`));
  }

  return {
    ativa: () => ativa,
    parar,

    async iniciar({ idChamada: idCh, canalOrigem }) {
      idChamada = idCh;
      let aprovada;
      try {
        aprovada = (await api.escutaInicio(idChamada))?.ok === true;
      } catch {
        aprovada = false; // 404 ou API fora: sem escuta, o formulário manual segue
      }
      if (!aprovada) { encerrada = true; paradaPromessa = Promise.resolve(); return { ok: false, motivo: 'recusada' }; }
      try {
        midia = await abrirMidia();
        midia.aoAudio((pcm) => {
          try { sessao?.enviar(pcm); } catch { /* áudio perdido não derruba a escuta */ }
        });
        if (await abortou()) return { ok: false, motivo: 'erro' };
        sessao = await transcritor.abrir({
          aoFinal,
          aoFim: ({ motivo, erro } = {}) => {
            if (encerrada) return;
            if (erro) log.warn?.(`${tag()} transcrição caiu (${erro.message ?? 'erro'})`);
            parar(erro ? 'erro' : motivo === 'tempo' ? 'tempo' : 'chamada');
          },
        });
        if (await abortou()) return { ok: false, motivo: 'erro' };
        const aoCair = () => { parar('erro'); };
        registrarCanal(canalEscuta, aoCair);
        registrarCanal(canalSnoop, aoCair);
        registrados = true;
        criados.push(canalEscuta);
        await prazo(() => ari.midiaExterna({ canal: canalEscuta, host: `127.0.0.1:${midia.porta}`, formato: 'ulaw' }), 'externalMedia da escuta');
        if (await abortou()) return { ok: false, motivo: 'erro' };
        criados.push(canalSnoop);
        await prazo(() => ari.espiar({ canal: canalOrigem, espiao: canalSnoop }), 'snoop');
        if (await abortou()) return { ok: false, motivo: 'erro' };
        ponte = await prazo(() => ari.criarPonte(), 'criar a ponte da escuta');
        if (await abortou()) return { ok: false, motivo: 'erro' };
        await prazo(() => ari.adicionarNaPonte(ponte, [canalSnoop, canalEscuta]), 'juntar o snoop e a escuta');
        if (await abortou()) return { ok: false, motivo: 'erro' };
        ativa = true;
        hTeto = temporizador.agendar(() => { hTeto = null; parar('tempo'); }, tetoMs);
        // R-lgpd: o aviso toca no canal do visitante (na ponte, só ele ouve o playback do próprio
        // canal; o snoop 'in' só ouve a voz dele). Sem o som, a escuta segue.
        void tentar(() => ari.tocar(canalOrigem, SOM_AVISO_REGISTRO), 'aviso de registro');
        return { ok: true };
      } catch (e) {
        log.warn?.(`${tag()} montagem falhou: ${e.message}`);
        await parar('erro');
        return { ok: false, motivo: 'erro' };
      }
    },
  };
}
