// Prova de voz da portaria virtual (Task 1, gate do dono): o facial de teste
// disca um número da lista e, em vez de ir à API, conversa com o Nova Sonic.
//   facial ──ponte mixing,proxy_media── canal externalMedia ulaw ──UDP── midia-externa ── motor
//            (+ canal mudo de apoio; montagem e saída da ponte em ponte-ia.js)
// Desligada por padrão: só liga com VOZ_IA_PROVA_NUMEROS e VOZ_IA_PROVA_CONTAS.
// A transcrição só vai ao log (nada vai ao banco).
import { randomUUID } from 'node:crypto';
import { custoUsd, PRECOS_USD_POR_MILHAO } from './custo.js';
import { horaSaoPaulo, horaPorExtenso } from './hora.js';
import { mascararTexto } from './mascara.js';
import { criarPonteIa, ESPERA_ACK_MS } from './ponte-ia.js';
// 12/12 (revisão da integração): o aviso de gravação vem do prompt.js; a cópia local ficou sem a imagem
// da câmera depois do C09 e a prova dizia ao visitante o aviso antigo.
import { AVISO_GRAVACAO } from './prompt.js';

const LIMITE_MS = 180_000;
const NUMERO = /^\d{1,10}$/;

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

// Pausa entre atender o facial e juntá-lo à IA (ponte-ia.js). Juntar no mesmo instante do 200 OK (antes do
// ACK do facial) fazia o Asterisk adiar a renegociação de mídia e falhar ao aplicá-la ("Unable to merge
// media states"): o facial recebia 0 pacote de áudio. No interfone normal quem entra é WebRTC, que leva
// centenas de ms.
export { ESPERA_ACK_MS };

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
  // Espera `ms` (o que falta do ACK do facial) antes de juntá-lo à ponte. Injetável nos testes.
  esperarAck = (ms) => new Promise((r) => setTimeout(r, ms)),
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
      // Canal mudo de apoio (ponte-ia.js): nunca toca nada, só existe para a ponte ser de mistura.
      canalRalo: `prestare-ia-ralo-${uuid()}`,
      ponteIa: null,
      inicio: relogio(),
      midia: null,
      motor: null,
      teto: null,
      fim: null,
      visitanteCaiu: false,
      uso: { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 },
      latencias: [],
      latenciasModelo: [],
      turnos: 0,
      esperando: null, // { falaEm, finalEm }: turno do visitante esperando o 1º áudio da IA
    };
    s.ponteIa = criarPonteIa({
      ari,
      abrirMidia,
      canalOrigem: canal,
      canalIa: s.canalIa,
      canalRalo: s.canalRalo,
      relogio,
      temporizador,
      esperarAck,
      parar: () => s.fim != null,
      log,
      tag: '[ia-prova]',
    });
    sessoes.add(s);
    log.info(`[ia-prova] atendendo ${canal} com ${modelo}`);

    // Registra antes de qualquer espera: o visitante pode desligar a qualquer momento.
    registrarCanal(canal, () => { s.visitanteCaiu = true; encerrar(s, 'visitante desligou'); });
    registrarCanal(s.canalIa, () => { s.ponteIa.marcarCaiu('ia'); encerrar(s, 'canal da IA caiu'); });
    registrarCanal(s.canalRalo, () => { s.ponteIa.marcarCaiu('ralo'); encerrar(s, 'canal de apoio caiu'); });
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
      const atendidoEm = relogio();
      // A ponte nasce com a IA e o canal mudo; o facial entra por último, 600 ms depois do answer (ponte-ia.js).
      await s.ponteIa.abrirCanais();
      if (await cancelada()) return;
      s.midia = s.ponteIa.midia;
      await s.ponteIa.juntar({ atendidoEm });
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
          // C07 (12/12): o journald guarda o log; documento e telefone ditos não vão crus para lá.
          log.info(`[ia-prova] ${papel === 'USER' ? 'visitante' : 'IA'}: ${mascararTexto(texto)}`);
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
      await desfazerSobras(s); // o encerrar pode ter rodado antes (canal que nasceu depois do fim)
    }
  }

  function encerrar(s, motivo) {
    if (s.fim) return s.fim;
    s.fim = (async () => {
      if (s.teto != null) { temporizador.cancelar(s.teto); s.teto = null; }
      log.info(`[ia-prova] encerrando ${s.canal}: ${motivo}`);
      if (s.motor) await Promise.resolve().then(() => s.motor.encerrar()).catch((e) => log.warn(`[ia-prova] motor não encerrou: ${e.message}`));
      // A ponte (nossa) é desfeita antes de a IA, o canal mudo e o facial caírem.
      await s.ponteIa.liberar({ destruirPonte: true, facialCaiu: s.visitanteCaiu });
      if (!s.visitanteCaiu) await Promise.resolve().then(() => ari.hangup(s.canal, 'normal')).catch(() => {});
      sessoes.delete(s);
      // Os StasisEnd que ainda vierem destes canais não têm mais dono.
      registrarCanal(s.canal, null);
      soltarRegistros(s);
      registrarFim(s);
    })();
    return s.fim;
  }

  // Canal da IA ou de apoio ainda nascendo fica registrado até a rodada que o derruba.
  function soltarRegistros(s) {
    if (s.ponteIa.resolvido('ia')) registrarCanal(s.canalIa, null);
    if (s.ponteIa.resolvido('ralo')) registrarCanal(s.canalRalo, null);
  }

  async function desfazerSobras(s) {
    if (s.motor) await Promise.resolve().then(() => s.motor.encerrar()).catch(() => {});
    await s.ponteIa.liberar({ destruirPonte: true, facialCaiu: true });
    soltarRegistros(s);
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
