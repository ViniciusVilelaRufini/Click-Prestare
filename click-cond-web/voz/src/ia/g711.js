// G.711 μ-law (PCMU) e conversão 8 kHz ↔ 16 kHz para o canal da IA.
//
// O externalMedia em slin16 usa payload type dinâmico (118): o Asterisk manda com ele, mas descartava em
// silêncio o que voltava (bancada de 28/11: a IA ouvia, o facial nunca recebia a voz dela). Com PCMU o
// payload é o estático 0, e é o mesmo codec do facial — não há perda de qualidade no caminho.

const VIES = 0x84;
const TETO = 32635;

/** Uma amostra μ-law (0–255) → PCM 16 bits. */
export function ulawParaAmostra(u) {
  const v = ~u & 0xff;
  const sinal = v & 0x80;
  const expoente = (v >> 4) & 0x07;
  const mantissa = v & 0x0f;
  const mag = (((mantissa << 3) + VIES) << expoente) - VIES;
  return sinal ? -mag : mag;
}

/** Uma amostra PCM 16 bits → μ-law (0–255). */
export function amostraParaUlaw(amostra) {
  let s = Math.max(-32768, Math.min(32767, Math.round(amostra)));
  const sinal = s < 0 ? 0x80 : 0;
  if (sinal) s = -s;
  if (s > TETO) s = TETO;
  s += VIES;
  let expoente = 7;
  for (let mascara = 0x4000; (s & mascara) === 0 && expoente > 0; expoente -= 1, mascara >>= 1);
  const mantissa = (s >> (expoente + 3)) & 0x0f;
  return ~(sinal | (expoente << 4) | mantissa) & 0xff;
}

/**
 * μ-law 8 kHz → PCM 8 kHz LE, amostra a amostra (sem reamostrar): o que a escuta manda ao Transcribe
 * com VOZ_ESCUTA_TAXA=8000. São as mesmas amostras ímpares do paraPcm16k, sem as interpoladas.
 */
export function ulawParaPcm8k(ulaw) {
  const saida = Buffer.alloc(ulaw.length * 2);
  for (let i = 0; i < ulaw.length; i += 1) saida.writeInt16LE(ulawParaAmostra(ulaw[i]), i * 2);
  return saida;
}

/**
 * Conversor com estado (interpolação e filtro atravessam os pacotes) entre μ-law 8 kHz e PCM 16 kHz
 * little-endian, que é o que o motor de voz recebe e devolve.
 */
export function criarConversorUlaw() {
  let anteriorEntrada = 0; // última amostra 8 kHz recebida (interpolação linear)
  let anteriorSaida = 0; // última amostra ímpar 16 kHz enviada (filtro 1-2-1 antes de dizimar)
  return {
    /** μ-law 8 kHz → PCM 16 kHz LE (dobra as amostras por interpolação linear). */
    paraPcm16k(ulaw) {
      const saida = Buffer.alloc(ulaw.length * 4);
      for (let i = 0; i < ulaw.length; i += 1) {
        const x = ulawParaAmostra(ulaw[i]);
        saida.writeInt16LE((anteriorEntrada + x) >> 1, i * 4);
        saida.writeInt16LE(x, i * 4 + 2);
        anteriorEntrada = x;
      }
      return saida;
    },
    /** PCM 16 kHz LE → μ-law 8 kHz (filtro passa-baixa 1-2-1 e uma amostra a cada duas). */
    paraUlaw(pcm16le) {
      const n = Math.floor(pcm16le.length / 4);
      const saida = Buffer.alloc(n);
      for (let i = 0; i < n; i += 1) {
        const par = pcm16le.readInt16LE(i * 4);
        const impar = pcm16le.readInt16LE(i * 4 + 2);
        saida[i] = amostraParaUlaw((anteriorSaida + 2 * par + impar) / 4);
        anteriorSaida = impar;
      }
      return saida;
    },
  };
}
