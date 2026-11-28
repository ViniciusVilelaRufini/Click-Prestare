#!/usr/bin/env node
// Confere, na EC2, o acesso ao Nova Sonic sem facial (IAM, modelo habilitado,
// rede até o Bedrock): abre uma sessão, pede uma frase por texto, conta os
// bytes de áudio recebidos e imprime a latência até o primeiro áudio e o uso.
//
//   sudo node /opt/prestare-voz/atual/deploy/ia-checar.mjs <modelo> [região]
//   ex.: sudo node /opt/prestare-voz/atual/deploy/ia-checar.mjs amazon.nova-2-5-sonic
//
// Voz: VOZ_IA_VOZ (padrão carolina). Sai com 0 e "ok" se veio áudio; 1 senão.
import { criarMotorNovaSonic } from '../src/ia/motor-nova-sonic.js';
import { custoUsd } from '../src/ia/custo.js';

const TETO_MS = 20_000; // sessão inteira
const SILENCIO_FIM_MS = 1500; // sem áudio novo por este tempo = a fala acabou
const QUADRO = Buffer.alloc(640); // 20 ms de silêncio a 16 kHz (o modelo espera áudio contínuo)

const modelo = process.argv[2];
const regiao = process.argv[3] || process.env.VOZ_IA_REGIAO || 'us-east-1';
const voz = process.env.VOZ_IA_VOZ || 'carolina';
if (!modelo) {
  console.error('uso: ia-checar.mjs <modelo> [região]');
  process.exit(2);
}

const uso = { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 };
let bytes = 0;
let primeiroAudioEm = null;
let ultimoAudioEm = null;
let erro = null;
const textos = [];

const motor = criarMotorNovaSonic({ regiao, modelo, log: console });
const inicio = Date.now();
let silencio = null;
let fimSessao;
const acabou = new Promise((r) => { fimSessao = r; });

try {
  await motor.iniciar({
    sistema: 'Você está num teste técnico da portaria virtual. Responda em português do Brasil, numa frase curta.',
    voz,
    ferramentas: [],
    sensibilidade: 'MEDIUM',
    aoAudio: (pcm) => {
      const agora = Date.now();
      if (primeiroAudioEm == null) primeiroAudioEm = agora;
      ultimoAudioEm = agora;
      bytes += pcm.length;
    },
    aoTexto: ({ papel, texto, final }) => { if (final) textos.push(`${papel}: ${texto}`); },
    aoInterrompido: () => {},
    aoFerramenta: async () => ({}),
    aoUso: (u) => { for (const k of Object.keys(uso)) uso[k] += u[k] || 0; },
    aoFim: ({ motivo, erro: e }) => {
      if (motivo === 'erro') erro = e;
      fimSessao();
    },
  });
} catch (e) {
  console.error(`falhou ao abrir a sessão: ${e.name ?? 'Erro'}: ${e.message}`);
  process.exit(1);
}

const abertaEm = Date.now();
silencio = setInterval(() => motor.enviarAudio(QUADRO), 20);
motor.enviarTexto('diga em português: a prova da portaria virtual está funcionando');

await new Promise((resolve) => {
  const conferir = setInterval(() => {
    const agora = Date.now();
    const falou = ultimoAudioEm != null && agora - ultimoAudioEm >= SILENCIO_FIM_MS;
    if (falou || erro || agora - inicio >= TETO_MS) {
      clearInterval(conferir);
      resolve();
    }
  }, 100);
  acabou.then(() => { clearInterval(conferir); resolve(); });
});
clearInterval(silencio);
await motor.encerrar();

for (const t of textos) console.log(`  ${t}`);
const resumo = {
  modelo,
  regiao,
  voz,
  bytes_audio: bytes,
  audio_s: Number((bytes / 32000).toFixed(2)),
  abertura_ms: abertaEm - inicio,
  latencia_primeiro_audio_ms: primeiroAudioEm == null ? null : primeiroAudioEm - abertaEm,
  uso,
  custo_usd: custoUsd(modelo, uso),
};
if (bytes > 0 && !erro) {
  console.log(`ok ${JSON.stringify(resumo)}`);
  process.exit(0);
}
console.error(`falhou: ${erro ? `${erro.name ?? 'Erro'}: ${erro.message}` : 'nenhum áudio recebido'} ${JSON.stringify(resumo)}`);
process.exit(1);
