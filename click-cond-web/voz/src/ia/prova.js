// Prova de voz da portaria virtual (Task 1, gate do dono): o facial de teste
// disca um número da lista e, em vez de ir à API, conversa com o Nova Sonic.
//   facial ──ponte mixing,proxy_media── canal externalMedia slin16 ──UDP── midia-externa ── motor
// Desligada por padrão: só liga com VOZ_IA_PROVA_NUMEROS e VOZ_IA_PROVA_CONTAS.
// A transcrição só vai ao log (nada vai ao banco).
import { randomUUID } from 'node:crypto';
import { custoUsd, PRECOS_USD_POR_MILHAO } from './custo.js';
import { fixarVideoDoFacial } from './video.js';
import { horaSaoPaulo, horaPorExtenso } from './hora.js';

const LIMITE_MS = 180_000;
const NUMERO = /^\d{1,10}$/;

const AVISO_GRAVACAO = 'Portaria virtual Prestare. Esta conversa é atendida por um assistente virtual e pode ser registrada.';

export const PROMPT_PROVA = [
  'Você é a portaria virtual de um condomínio residencial no Brasil, em uma chamada de teste.',
  `Sua primeira fala é exatamente: "${AVISO_GRAVACAO}" e, em seguida, cumprimente quem está no portão e pergunte como pode ajudar.`,
  'Converse com quem está no portão em português do Brasil, com frases curtas e naturais, uma ideia por vez.',
  'Se perguntarem as horas, use a ferramenta hora_atual e diga exatamente o texto do campo por_extenso: ele já está no horário de Brasília, nunca converta para outro fuso.',
  'Não invente informações sobre moradores nem abra o portão: isto é apenas um teste de conversa.',
].join(' ');

const PONTAPE = '[sistema] A chamada começou. Cumprimente o visitante.';

const FERRAMENTA_HORA = {
  nome: 'hora_atual',
  descricao: 'Devolve a hora atual no condomínio (horário de Brasília), no formato HH:MM.',
  esquema: { type: 'object', properties: {}, required: [] },
};

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

const normalizarConta = (c) => String(c ?? '').trim().toLowerCase().replace(/-/g, '');

/** Lê a configuração da prova; `null` (desligada) se qualquer lista estiver vazia. */
export function lerProva(cfg) {
  const ia = cfg?.ia ?? cfg ?? {};
  const numeros = new Map();
  for (const par of String(ia.provaNumeros ?? '').split(',')) {
    const [numero, modelo] = par.split('=').map((s) => (s ?? '').trim());
    if (NUMERO.test(numero ?? '') && modelo) numeros.set(numero, modelo);
  }
  const contas = new Set(
    String(ia.provaContas ?? '').split(',').map(normalizarConta).filter((c) => /^fac\d{1,10}$/.test(c)),
  );
  if (!numeros.size || !contas.size) return null;
  return { numeros, contas };
}

function percentil(valores, p) {
  if (!valores.length) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const i = Math.min(ord.length - 1, Math.max(0, Math.ceil((p / 100) * ord.length) - 1));
  return Math.round(ord[i]);
}


/**
 * Pausa entre atender o facial e juntá-lo à IA. Juntar no mesmo instante do 200 OK (antes do ACK do facial)
 * fazia o Asterisk adiar a renegociação de mídia e falhar ao aplicá-la ("Unable to merge media states"):
 * o facial recebia 0 pacote de áudio. No interfone normal quem entra é WebRTC, que leva centenas de ms.
 */
export const ESPERA_ACK_MS = 600;

export function criarProva({
  numeros,
  contas,
  ari,
  motorPara,
  abrirMidia,
  registrarCanal = () => {},
  temporizador = TEMPORIZADOR_REAL,
  relogio = Date.now,
  log = console,
  // Espera o ACK do facial antes de juntar a IA (ver ESPERA_ACK_MS). Injetável nos testes.
  esperarAck = () => new Promise((r) => setTimeout(r, ESPERA_ACK_MS)),
  voz = 'carolina',
  sensibilidade = 'MEDIUM',
  precos = PRECOS_USD_POR_MILHAO,
  uuid = randomUUID,
}) {
  const sessoes = new Set();

  function casa(conta, numero) {
    if (!contas?.has(normalizarConta(conta))) return null;
    return numeros?.get(String(numero ?? '')) ?? null;
  }

  async function atender(canal, modelo) {
    const s = {
      canal,
      modelo,
      canalIa: `prestare-ia-prova-${uuid()}`,
      // Canal mudo de apoio (ver montagem da ponte): nunca toca nada, só existe para a ponte ser de mistura.
      canalRalo: `prestare-ia-ralo-${uuid()}`,
      midiaRalo: null,
      criouCanalRalo: false,
      canalRaloCaiu: false,
      inicio: relogio(),
      midia: null,
      motor: null,
      ponte: null,
      teto: null,
      fim: null,
      visitanteCaiu: false,
      canalIaCaiu: false,
      criouCanalIa: false,
      uso: { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 },
      latencias: [],
      latenciasModelo: [],
      turnos: 0,
      esperando: null, // { falaEm, finalEm }: turno do visitante esperando o 1º áudio da IA
    };
    sessoes.add(s);
    log.info(`[ia-prova] atendendo ${canal} com ${modelo}`);

    // Registra antes de qualquer espera: o visitante pode desligar a qualquer momento.
    registrarCanal(canal, () => { s.visitanteCaiu = true; encerrar(s, 'visitante desligou'); });
    registrarCanal(s.canalIa, () => { s.canalIaCaiu = true; encerrar(s, 'canal da IA caiu'); });
    registrarCanal(s.canalRalo, () => { s.canalRaloCaiu = true; encerrar(s, 'canal de apoio caiu'); });
    s.teto = temporizador.agendar(() => { s.teto = null; encerrar(s, 'limite de 180 s'); }, LIMITE_MS);

    // Se encerrou no meio da montagem, desfaz o que foi criado depois do encerramento.
    const cancelada = async () => {
      if (!s.fim) return false;
      await s.fim;
      await desfazerSobras(s);
      return true;
    };

    try {
      await ari.answer(canal);
      await esperarAck();
      if (await cancelada()) return;
      s.midia = await abrirMidia();
      if (await cancelada()) return;
      s.criouCanalIa = true;
      await ari.midiaExterna({ canal: s.canalIa, host: `127.0.0.1:${s.midia.porta}`, formato: s.midia.formato ?? 'slin16' });
      if (await cancelada()) return;
      // O facial não pode ficar numa ponte de 2 com um canal só de áudio: o Asterisk usa a ponte direta
      // (simple_bridge), que iguala as mídias e pede ao facial para tirar o vídeo; o facial aceita mas para de
      // tocar o áudio que chega (bancada de 28/11: 0 pacote ao facial; com 3 participantes, softmix, sai áudio).
      // Por isso a ponte nasce com a IA e um canal mudo de apoio, e o facial entra por último, já na mistura.
      s.midiaRalo = await abrirMidia();
      if (await cancelada()) return;
      s.criouCanalRalo = true;
      await ari.midiaExterna({ canal: s.canalRalo, host: `127.0.0.1:${s.midiaRalo.porta}`, formato: s.midiaRalo.formato ?? 'slin16' });
      if (await cancelada()) return;
      s.ponte = await ari.criarPonte();
      await ari.adicionarNaPonte(s.ponte, [s.canalIa, s.canalRalo]);
      await ari.adicionarNaPonte(s.ponte, [canal]);
      await fixarVideoDoFacial(ari, s.ponte, canal, log);
      if (await cancelada()) return;

      const motor = motorPara(modelo);
      s.motor = motor;
      await motor.iniciar({
        sistema: PROMPT_PROVA,
        voz,
        ferramentas: [FERRAMENTA_HORA],
        sensibilidade,
        aoAudio: (pcm) => {
          if (s.esperando) {
            const agora = relogio();
            if (s.esperando.falaEm != null) s.latencias.push(Math.max(0, agora - s.esperando.falaEm));
            s.latenciasModelo.push(Math.max(0, agora - s.esperando.finalEm));
            s.turnos += 1;
            s.esperando = null;
          }
          s.midia?.tocar(pcm);
        },
        aoTexto: ({ papel, texto, final }) => {
          if (!final) return;
          log.info(`[ia-prova] ${papel === 'USER' ? 'visitante' : 'IA'}: ${texto}`);
          if (papel === 'USER') s.esperando = { falaEm: s.midia?.ultimaFalaEm() ?? null, finalEm: relogio() };
        },
        aoInterrompido: () => s.midia?.limpar(),
        aoFerramenta: async ({ nome }) => {
          if (nome === 'hora_atual') {
            return { hora: horaSaoPaulo(relogio()), por_extenso: horaPorExtenso(relogio()), fuso: 'horário de Brasília (já convertido)' };
          }
          return { erro: `ferramenta desconhecida: ${nome}` };
        },
        aoUso: (u) => {
          for (const k of Object.keys(s.uso)) s.uso[k] += Number(u?.[k]) || 0;
        },
        aoFim: ({ motivo, erro }) => {
          if (motivo === 'erro') encerrar(s, `motor caiu: ${erro?.message ?? 'erro'}`);
          else encerrar(s, 'motor encerrou');
        },
      });
      if (await cancelada()) return;
      s.midia.aoAudio((pcm) => motor.enviarAudio(pcm));
      motor.enviarTexto(PONTAPE);
    } catch (e) {
      log.warn(`[ia-prova] falha ao montar a prova em ${canal}: ${e.message}`);
      await encerrar(s, 'falha ao montar');
    }
  }

  function encerrar(s, motivo) {
    if (s.fim) return s.fim;
    s.fim = (async () => {
      if (s.teto != null) { temporizador.cancelar(s.teto); s.teto = null; }
      log.info(`[ia-prova] encerrando ${s.canal}: ${motivo}`);
      if (s.motor) await Promise.resolve().then(() => s.motor.encerrar()).catch((e) => log.warn(`[ia-prova] motor não encerrou: ${e.message}`));
      if (s.midia) await Promise.resolve().then(() => s.midia.fechar()).catch(() => {});
      if (s.midiaRalo) await Promise.resolve().then(() => s.midiaRalo.fechar()).catch(() => {});
      const desligar = (c) => Promise.resolve().then(() => ari.hangup(c, 'normal')).catch(() => {});
      await Promise.all([
        s.canalIaCaiu || !s.criouCanalIa ? null : desligar(s.canalIa),
        s.canalRaloCaiu || !s.criouCanalRalo ? null : desligar(s.canalRalo),
        s.visitanteCaiu ? null : desligar(s.canal),
      ]);
      if (s.ponte) await Promise.resolve().then(() => ari.destruirPonte(s.ponte)).catch(() => {});
      sessoes.delete(s);
      // Os StasisEnd que ainda vierem destes canais não têm mais dono.
      registrarCanal(s.canal, null);
      registrarCanal(s.canalIa, null);
      registrarCanal(s.canalRalo, null);
      registrarFim(s);
    })();
    return s.fim;
  }

  async function desfazerSobras(s) {
    if (s.motor) await Promise.resolve().then(() => s.motor.encerrar()).catch(() => {});
    if (s.midia) await Promise.resolve().then(() => s.midia.fechar()).catch(() => {});
    if (s.midiaRalo) await Promise.resolve().then(() => s.midiaRalo.fechar()).catch(() => {});
    if (s.criouCanalIa && !s.canalIaCaiu) await Promise.resolve().then(() => ari.hangup(s.canalIa, 'normal')).catch(() => {});
    if (s.criouCanalRalo && !s.canalRaloCaiu) await Promise.resolve().then(() => ari.hangup(s.canalRalo, 'normal')).catch(() => {});
    if (s.ponte) await Promise.resolve().then(() => ari.destruirPonte(s.ponte)).catch(() => {});
  }

  function registrarFim(s) {
    const duracaoS = Math.max(0, Math.round((relogio() - s.inicio) / 100) / 10);
    const custo = custoUsd(s.modelo, s.uso, precos);
    const arred = (v, casas) => (v == null ? null : Number(v.toFixed(casas)));
    const linha = {
      modelo: s.modelo,
      duracao_s: duracaoS,
      turnos: s.turnos,
      latencia_ms: { p50: percentil(s.latencias, 50), p90: percentil(s.latencias, 90), max: percentil(s.latencias, 100) },
      latencia_modelo_ms: { p50: percentil(s.latenciasModelo, 50) },
      uso: { ...s.uso },
      custo_usd: arred(custo, 6),
      custo_usd_min: custo == null || !duracaoS ? null : arred(custo / (duracaoS / 60), 6),
    };
    log.info(`[ia-prova] fim ${JSON.stringify(linha)}`);
  }

  return {
    casa,
    atender,
    ativas: () => sessoes.size,
  };
}
