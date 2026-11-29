#!/usr/bin/env node
// Visitante sintético da portaria virtual: roda cenários (deploy/cenarios-sinteticos/*.json) com o
// agente REAL (src/ia/agente.js) e o Nova Sonic REAL, contra uma API interna FALSA em memória e um
// visitante que fala com o Amazon Polly. Sem Asterisk, sem banco, sem a API: só Bedrock e Polly.
//
//   node deploy/visitante-sintetico.mjs --cenarios deploy/cenarios-sinteticos/ --saida /tmp/relatorio.md
//
// Opções:
//   --cenarios <pasta|arquivo>   padrão: deploy/cenarios-sinteticos/
//   --saida <arquivo.md>         relatório markdown (padrão: só o resumo no terminal)
//   --json <arquivo.json>        resultados completos (documento SEM máscara: não compartilhe)
//   --filtro <regex>             só os cenários cujo arquivo ou nome casam
//   --paralelo <n>               cenários ao mesmo tempo (padrão 1)
//   --repetir <n>                roda cada cenário n vezes (padrão 1)
//   --modelo <id>                padrão VOZ_IA_MODELO ou amazon.nova-2-5-sonic
//   --regiao <região>            Bedrock; padrão VOZ_IA_REGIAO ou us-east-1 (o Polly é sempre us-east-1)
//   --voz-ia <voz>               voz da IA; padrão VOZ_IA_VOZ ou carolina
//   --sensibilidade <nível>      LOW | MEDIUM | HIGH; padrão MEDIUM
//   --silencio-ia-ms <ms>        silêncio da IA que conta como "terminou" (padrão 1000)
//   --verbose                    imprime o log do agente
// Sai com 0 se todos passaram, 1 se algum falhou e 2 em erro de uso ou de permissão.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarClienteBedrock, criarMotorNovaSonic, aquecerCliente } from '../src/ia/motor-nova-sonic.js';
import { lerPrecos } from '../src/ia/custo.js';
import { lerCenarios } from './sintetico/cenario.js';
import { executarCenarios } from './sintetico/executor.js';
import { criarPolly } from './sintetico/polly.js';
import { montarRelatorio } from './sintetico/relatorio.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));

function lerArgs(argv) {
  const a = { cenarios: path.join(AQUI, 'cenarios-sinteticos'), paralelo: 1, repetir: 1, verbose: false };
  const valor = (i, nome) => {
    if (i + 1 >= argv.length) throw new Error(`${nome} precisa de valor`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    switch (k) {
      case '--cenarios': a.cenarios = valor(i, k); i += 1; break;
      case '--saida': a.saida = valor(i, k); i += 1; break;
      case '--json': a.json = valor(i, k); i += 1; break;
      case '--filtro': a.filtro = valor(i, k); i += 1; break;
      case '--paralelo': a.paralelo = Number(valor(i, k)); i += 1; break;
      case '--repetir': a.repetir = Number(valor(i, k)); i += 1; break;
      case '--modelo': a.modelo = valor(i, k); i += 1; break;
      case '--regiao': a.regiao = valor(i, k); i += 1; break;
      case '--voz-ia': a.vozIa = valor(i, k); i += 1; break;
      case '--sensibilidade': a.sensibilidade = valor(i, k).toUpperCase(); i += 1; break;
      case '--silencio-ia-ms': a.silencioIaMs = Number(valor(i, k)); i += 1; break;
      case '--verbose': a.verbose = true; break;
      case '-h': case '--help': a.ajuda = true; break;
      default: throw new Error(`opção desconhecida: ${k}`);
    }
  }
  if (!(a.paralelo >= 1) || !(a.repetir >= 1)) throw new Error('--paralelo e --repetir precisam ser 1 ou mais');
  return a;
}

async function main() {
  let args;
  try {
    args = lerArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`erro: ${e.message} (veja o cabeçalho de deploy/visitante-sintetico.mjs)`);
    return 2;
  }
  if (args.ajuda) {
    console.log('uso: node deploy/visitante-sintetico.mjs [--cenarios <pasta>] [--saida relatorio.md] [--filtro regex] [--paralelo n]');
    return 0;
  }
  const modelo = args.modelo || process.env.VOZ_IA_MODELO || 'amazon.nova-2-5-sonic';
  const regiao = args.regiao || process.env.VOZ_IA_REGIAO || 'us-east-1';
  const vozIa = args.vozIa || process.env.VOZ_IA_VOZ || 'carolina';
  const sensibilidade = ['LOW', 'MEDIUM', 'HIGH'].includes(args.sensibilidade) ? args.sensibilidade : 'MEDIUM';

  let cenarios = await lerCenarios(args.cenarios, { filtro: args.filtro });
  if (!cenarios.length) {
    console.error('nenhum cenário encontrado');
    return 2;
  }
  if (args.repetir > 1) cenarios = cenarios.flatMap((c) => Array.from({ length: args.repetir }, (_, i) => ({ ...c, nome: `${c.nome} (${i + 1}/${args.repetir})` })));

  // Polly primeiro: sem permissão, nenhum cenário roda (melhor falhar já e dizer o que falta).
  const polly = criarPolly();
  try {
    await polly.sintetizar('Teste.', { voz: 'Camila' });
  } catch (e) {
    console.error(`erro: o Polly não sintetizou: ${e.message}`);
    if (e.semPermissao) console.error('falta a permissão polly:SynthesizeSpeech (us-east-1) para este papel; veja o README do voz, seção "Visitante sintético".');
    return 2;
  }

  const cliente = criarClienteBedrock(regiao);
  await aquecerCliente(cliente, { info: () => {}, warn: (m) => console.warn(m) });
  const silencioso = { info() {}, warn() {}, error() {} };
  const motorPara = (m) => criarMotorNovaSonic({ regiao, modelo: m, cliente, log: args.verbose ? console : silencioso });
  const precos = lerPrecos(process.env.VOZ_IA_PRECOS, console);

  console.log(`visitante sintético: ${cenarios.length} cenário(s), modelo ${modelo} (${regiao}), voz da IA ${vozIa}`);
  let resultados;
  try {
    resultados = await executarCenarios(cenarios, {
      motorPara,
      sintetizar: (texto, o) => polly.sintetizar(texto, o),
      modelo,
      vozIa,
      sensibilidade,
      precos,
      silencioIaMs: args.silencioIaMs,
      eco: args.verbose ? (l) => console.log(l) : null,
    }, {
      paralelo: args.paralelo,
      aoTerminar: (r, i) => console.log(`[${i + 1}/${cenarios.length}] ${r.passou ? 'PASSOU' : 'FALHOU'} ${r.cenario.nome} (${r.duracao_s} s${r.erro ? `, erro: ${r.erro}` : ''})`),
    });
  } catch (e) {
    console.error(`erro: ${e.message}`);
    if (e.semPermissao) console.error('falta a permissão polly:SynthesizeSpeech (us-east-1).');
    return 2;
  } finally {
    cliente.destroy?.();
  }

  const md = montarRelatorio(resultados, { modelo, vozIa });
  if (args.saida) {
    await writeFile(args.saida, md, 'utf8');
    console.log(`relatório: ${args.saida}`);
  }
  if (args.json) {
    const semLog = resultados.map(({ log, ...r }) => r);
    await writeFile(args.json, JSON.stringify(semLog, null, 2), 'utf8');
    console.log(`resultados (sem máscara): ${args.json}`);
  }
  const passaram = resultados.filter((r) => r.passou).length;
  console.log(`${passaram} de ${resultados.length} passaram`);
  return passaram === resultados.length ? 0 : 1;
}

main().then((codigo) => process.exit(codigo), (e) => {
  console.error(`erro: ${e.stack ?? e.message}`);
  process.exit(2);
});
