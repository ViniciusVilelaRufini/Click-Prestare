// Escuta isolada da chamada do porteiro: um snoop (spy 'in') do canal do visitante e um externalMedia
// numa ponte PRÓPRIA (nunca a da chamada facial↔console). O áudio vai ao transcritor; só o texto dos
// últimos trechos finais fica na memória e vai à API. Nada é gravado e nenhum texto vai ao log.
import { randomUUID } from 'node:crypto';

export const PREFIXO_SNOOP = 'prestare-ia-snoop-';
export const PREFIXO_ESCUTA = 'prestare-ia-escuta-';
export const JANELA_TRECHOS = 3;
export const JANELA_MAX_CARACTERES = 600;
const TETO_ARI_MS = 5_000;

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

export function criarEscuta({
  ari, api, abrirMidia, transcritor, registrarCanal,
  tetoMs = 300_000, temporizador = TEMPORIZADOR_REAL, log = console, uuid = randomUUID,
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
  const criados = []; // canais pedidos (podem existir)
  const janela = [];
  const tag = () => `[escuta ${idChamada ?? id}]`;

  function prazo(fn, rotulo) {
    let h;
    return new Promise((resolve, reject) => {
      h = temporizador.agendar(() => reject(new Error(`${rotulo}: sem resposta em ${TETO_ARI_MS} ms`)), TETO_ARI_MS);
      Promise.resolve().then(fn).then(resolve, reject);
    }).finally(() => temporizador.cancelar(h));
  }

  async function tentar(fn, rotulo) {
    try { await prazo(fn, rotulo); } catch (e) { log.warn?.(`${tag()} ${rotulo} falhou: ${e.message}`); }
  }

  /** Nunca lança; só a primeira chamada faz o trabalho. */
  function parar(motivo) {
    if (paradaPromessa) return paradaPromessa;
    paradaPromessa = (async () => {
      encerrada = true;
      ativa = false;
      if (hTeto !== null) { temporizador.cancelar(hTeto); hTeto = null; }
      if (sessao) await tentar(() => sessao.fechar(), 'fechar o transcritor');
      if (ponte) await tentar(() => ari.destruirPonte(ponte), 'destruir a ponte da escuta');
      for (const c of criados) await tentar(() => ari.hangup(c, 'normal'), `derrubar ${c}`);
      if (midia) await tentar(() => midia.fechar(), 'fechar a mídia');
      for (const c of criados) {
        try { registrarCanal(c, null); } catch { /* sem efeito */ }
      }
      if (idChamada !== null) await tentar(() => api.escutaFim(idChamada, motivo), 'avisar a API do fim');
    })();
    return paradaPromessa;
  }

  function aoFinal(texto) {
    if (encerrada || typeof texto !== 'string' || !texto.trim()) return;
    janela.push(texto.trim());
    while (janela.length > JANELA_TRECHOS) janela.shift();
    const junto = janela.join(' ').slice(-JANELA_MAX_CARACTERES);
    Promise.resolve()
      .then(() => api.escutaTrecho(idChamada, junto))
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
        sessao = await transcritor.abrir({
          aoFinal,
          aoFim: ({ motivo } = {}) => {
            if (encerrada) return;
            log.warn?.(`${tag()} transcrição encerrada (${motivo ?? 'sem motivo'})`);
            parar('erro');
          },
        });
        const aoCair = () => { parar('erro'); };
        registrarCanal(canalEscuta, aoCair);
        registrarCanal(canalSnoop, aoCair);
        criados.push(canalEscuta);
        await prazo(() => ari.midiaExterna({ canal: canalEscuta, host: `127.0.0.1:${midia.porta}`, formato: 'ulaw' }), 'externalMedia da escuta');
        criados.push(canalSnoop);
        await prazo(() => ari.espiar({ canal: canalOrigem, espiao: canalSnoop }), 'snoop');
        ponte = await prazo(() => ari.criarPonte(), 'criar a ponte da escuta');
        await prazo(() => ari.adicionarNaPonte(ponte, [canalSnoop, canalEscuta]), 'juntar o snoop e a escuta');
        if (encerrada) return { ok: false, motivo: 'erro' };
        ativa = true;
        hTeto = temporizador.agendar(() => { hTeto = null; parar('tempo'); }, tetoMs);
        return { ok: true };
      } catch (e) {
        log.warn?.(`${tag()} montagem falhou: ${e.message}`);
        await parar('erro');
        return { ok: false, motivo: 'erro' };
      }
    },
  };
}
