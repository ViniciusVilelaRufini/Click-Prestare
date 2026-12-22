'use strict';

/**
 * agent/src/core/cameras.js — vigia das câmeras IP do Monitoramento, 24 h, sem navegador aberto.
 *
 * Um ouvinte por câmera, fora do laço do poll e das filas de comando: câmera fora do ar nunca atrasa uma porta. Aqui
 * não há regra de aviso: manda à nuvem o que a câmera viu (há alguém e há quanto tempo, quantos passaram, sem imagem
 * há quanto tempo) e, se a nuvem abriu um aviso, manda uma foto.
 */

/** Sem sinal de pessoa por este tempo, ela saiu (a câmera pisca: Start e Stop seguidos). */
const TOLERANCIA_MS = 10000;
/** Evento sem fim declarado (Pulse, Hikvision): vale por este tempo depois do último. */
const PULSO_MS = 15000;
/** Alguém que a câmera diz que está lá e nunca diz que saiu. */
const PRESENCA_MAX_MS = 3600000;
const REPETIR_MS = 15000;
const NOTICIA_MS = 60000;
const JANELA_CRUZOU_MS = 12000;
const ESPERAS_MS = [3000, 10000, 30000, 60000];
/** Senha errada: insistir faz a câmera bloquear a conta, até para o síndico. */
const ESPERA_RECUSA_MS = 600000;
const FOTO_MAX = 7 * 1024 * 1024;

function criarCameras({ driver, enviarLeitura, enviarFoto, log = console, agora = () => Date.now(), tickMs = 1000, esperasMs = ESPERAS_MS }) {
  const vigias = new Map();

  function vigiar(camera) {
    const v = {
      camera, parado: false, controle: {}, falhas: 0,
      foraDesde: agora(), conectou: false,
      dentro: false, vistoEm: 0, desde: 0, validadeMs: TOLERANCIA_MS,
      cruzaram: 0, primeiraEm: 0,
      ultimoEnvio: 0, enviouPessoa: false, enviouFora: false, enviando: false, timer: null, reconexao: null,
    };

    const aoVivo = () => {
      if (!v.conectou) log.log(`[agente] câmera ${camera.nome}: lendo eventos`);
      v.conectou = true;
      v.foraDesde = 0;
      v.falhas = 0;
    };
    const aoEvento = (e) => {
      const t = agora();
      if (e.tipo === 'cruzou') {
        if (!v.cruzaram) v.primeiraEm = t;
        v.cruzaram++;
        return;
      }
      if (e.ativo === false) {
        v.dentro = false;
        v.validadeMs = TOLERANCIA_MS;
        if (v.desde) v.vistoEm = t;
        return;
      }
      if (!v.desde) v.desde = t;
      v.vistoEm = t;
      v.dentro = e.ativo === true;
      v.validadeMs = e.ativo === true ? TOLERANCIA_MS : PULSO_MS;
    };

    const conectar = async () => {
      let motivo = 'a câmera fechou a conexão';
      let recusado = false;
      try {
        await driver.escutarUmaVez(camera, { aoEvento, aoVivo, controle: v.controle });
      } catch (e) {
        motivo = (e && e.message) || String(e);
        recusado = !!(e && e.acessoRecusado);
      }
      if (v.parado) return;
      if (!v.foraDesde) v.foraDesde = agora();
      if (v.conectou || v.falhas === 0) log.log(`[agente] câmera ${camera.nome}: sem eventos (${motivo}); tentando de novo`);
      v.conectou = false;
      v.dentro = false;
      v.reconexao = setTimeout(conectar, recusado ? ESPERA_RECUSA_MS : esperasMs[Math.min(v.falhas, esperasMs.length - 1)]);
      v.falhas++;
    };

    const enviar = async (leitura) => {
      v.enviando = true;
      v.ultimoEnvio = agora();
      try {
        const r = await enviarLeitura(camera.id, leitura);
        if (r && r.quer_foto && r.aviso) {
          const jpeg = await driver.foto(camera);
          if (jpeg.length <= FOTO_MAX) await enviarFoto(r.aviso, jpeg);
        }
      } catch (e) {
        log.log(`[agente] câmera ${camera.nome}: ${(e && e.message) || e}`);
      } finally {
        v.enviando = false;
      }
    };

    const tick = () => {
      const t = agora();
      if (v.desde && ((!v.dentro && t - v.vistoEm >= v.validadeMs) || t - v.vistoEm >= PRESENCA_MAX_MS)) {
        v.desde = 0;
        v.dentro = false;
      }
      if (v.enviando) return;
      if (v.cruzaram && t - v.primeiraEm >= JANELA_CRUZOU_MS) {
        const cruzou = v.cruzaram;
        v.cruzaram = 0;
        if (cruzou > 1) return void enviar({ pessoa: !!v.desde, ha_ms: v.desde ? t - v.desde : 0, cruzou });
      }
      const fora = v.foraDesde ? t - v.foraDesde : 0;
      // Queda curta (a câmera fecha a conexão de tempos em tempos) não é notícia.
      if (v.foraDesde && fora < TOLERANCIA_MS) return;
      const pessoa = !v.foraDesde && !!v.desde;
      const mudou = pessoa !== v.enviouPessoa || !!v.foraDesde !== v.enviouFora;
      if (!mudou && t - v.ultimoEnvio < (pessoa ? REPETIR_MS : NOTICIA_MS)) return;
      v.enviouPessoa = pessoa;
      v.enviouFora = !!v.foraDesde;
      void enviar(v.foraDesde ? { sem_imagem_ms: fora } : { pessoa, ha_ms: pessoa ? t - v.desde : 0 });
    };

    v.timer = setInterval(tick, tickMs);
    v.enviouFora = false;
    void conectar();
    return v;
  }

  function soltar(id) {
    const v = vigias.get(id);
    if (!v) return;
    v.parado = true;
    clearInterval(v.timer);
    clearTimeout(v.reconexao);
    if (v.controle.fechar) v.controle.fechar();
    vigias.delete(id);
  }

  const mesma = (a, b) => ['nome', 'fabricante', 'ip', 'porta', 'canal', 'api_user', 'api_password'].every((k) => a[k] === b[k]);

  return {
    /** Lista vinda do poll. Sem lista (a nuvem não respondeu a tempo) ficam as que já estão. Nunca lança. */
    atualizar(lista) {
      try {
        if (!Array.isArray(lista)) return;
        const novas = new Map(lista.filter((c) => c && Number.isInteger(c.id) && c.ip && c.fabricante).map((c) => [c.id, c]));
        for (const [id, v] of vigias) if (!novas.has(id) || !mesma(v.camera, novas.get(id))) soltar(id);
        for (const [id, c] of novas) if (!vigias.has(id)) vigias.set(id, vigiar(c));
      } catch (e) {
        log.error(`[agente] câmeras: ${(e && e.message) || e}`);
      }
    },
    achar: (id) => (vigias.get(id) || {}).camera || null,
    parar() {
      for (const id of [...vigias.keys()]) soltar(id);
    },
  };
}

module.exports = { criarCameras };
