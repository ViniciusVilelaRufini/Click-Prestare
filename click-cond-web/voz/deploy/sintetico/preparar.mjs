#!/usr/bin/env node
// Gera deploy/sintetico/logica-api/: as funções PURAS da API que a portaria virtual usa para ler o
// que a IA anotou (unidade, nome, documento), transpiladas dos .ts da API pelo `typescript` do
// node_modules da raiz (click-cond-web). A API falsa do visitante sintético importa daqui, então
// responde com a regra ATUAL da API, sem cópia escrita à mão.
//
//   npm run sintetico:preparar
//
// Os arquivos gerados ficam no git: o CI do voz e a EC2 só têm as dependências do voz (sem o
// typescript nem o código da API). O teste test/ia-sintetico-paridade.test.js gera de novo em
// memória e falha se o que está no git ficou para trás da API (pula sem o node_modules da raiz).
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
/** click-cond-web/ */
export const RAIZ = path.resolve(AQUI, '..', '..', '..');
export const DESTINO = path.join(AQUI, 'logica-api');
const APP = path.join(RAIZ, 'apps', 'api', 'src', 'app');

/** Arquivo da API (relativo a apps/api/src/app) → nome gerado. */
export const FONTES = {
  'interfone/unidade-falada.ts': 'unidade-falada.js',
  'interfone/nome-falado.ts': 'nome-falado.js',
  'interfone/morador-falado.ts': 'morador-falado.js',
  // Análise de 10/12: a busca tolerante do nome falado e o dicionário IBGE + TSE que ela usa.
  'interfone/nome-tolerante.ts': 'nome-tolerante.js',
  'interfone/dados/nomes-brasil.dados.ts': 'nomes-brasil.dados.js',
  // Pedido do dono (10/12): repertório de sobrenomes estrangeiros e a chave de pronúncia por origem.
  'interfone/pronuncia-estrangeira.ts': 'pronuncia-estrangeira.js',
  'interfone/dados/sobrenomes-estrangeiros.dados.ts': 'sobrenomes-estrangeiros.dados.js',
  'interfone/documento-falado.ts': 'documento-falado.js',
  'interfone/empresa-falada.ts': 'empresa-falada.js',
  'interfone/aviso-ia.ts': 'aviso-ia.js',
  'interfone/nomes-conhecidos.ts': 'nomes-conhecidos.js',
  // IA completa o cadastro (14/12): a régua do que falta no cadastro (e a da foto de rosto, pura).
  'interfone/cadastro-incompleto.ts': 'cadastro-incompleto.js',
  'common/foto-registro.util.ts': 'foto-registro.util.js',
  'common/documento.util.ts': 'documento.util.js',
  'common/rotulo-bloco.util.ts': 'rotulo-bloco.util.js',
  'common/formatar-apto.util.ts': 'formatar-apto.util.js',
};
/**
 * Gerados que a VOZ de produção também usa (a conferência do nome, src/ia/nome-suspeito.js, sugere a
 * grafia do sobrenome estrangeiro com a MESMA chave da API): copiados para src/ia/gerado/, que vai na
 * release da EC2. O teste de paridade confere as cópias como confere a logica-api.
 */
export const COPIAS_VOZ = ['pronuncia-estrangeira.js', 'sobrenomes-estrangeiros.dados.js'];
export const DESTINO_VOZ = path.resolve(AQUI, '..', '..', 'src', 'ia', 'gerado');

/** O documento-falado usa só PessoasService.normalizarDoc: sai só esse método (o serviço é Nest/Prisma). */
const PESSOAS = { fonte: 'pessoas/pessoas.service.ts', classe: 'PessoasService', metodo: 'normalizarDoc', gerado: 'pessoas.service.js' };

/** O typescript da raiz; null quando não há (CI e EC2 do voz). */
export function carregarTypescript() {
  try {
    return createRequire(path.join(RAIZ, 'package.json'))('typescript');
  } catch {
    return null;
  }
}

const cabecalho = (rel) =>
  `// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/${rel}.\n` +
  '// Não edite: mude a API e rode `npm run sintetico:preparar`.\n';

function transpilar(ts, codigo, arquivo) {
  const r = ts.transpileModule(codigo, {
    fileName: arquivo,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      removeComments: false,
      isolatedModules: true,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  if (r.diagnostics?.length) {
    throw new Error(`${arquivo}: ${r.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; ')}`);
  }
  return r.outputText;
}

/** Importes relativos → o arquivo gerado ao lado; importe que não foi gerado é erro (não cai na API inteira). */
function trocarImportes(js, rel, gerados) {
  return js.replace(/(from\s+['"])([^'"]+)(['"])/g, (_, a, spec, z) => {
    if (!spec.startsWith('.')) throw new Error(`${rel}: importe "${spec}" fora da lista do preparar.mjs`);
    const alvo = `${path.posix.basename(spec)}.js`;
    if (!gerados.has(alvo)) throw new Error(`${rel}: importe "${spec}" não é gerado (acrescente em FONTES)`);
    return `${a}./${alvo}${z}`;
  });
}

/** Só o método estático da classe, numa classe do mesmo nome (sem decorators, sem Prisma). */
function extrairMetodo(ts, codigo, { classe, metodo, fonte }) {
  const sf = ts.createSourceFile(fonte, codigo, ts.ScriptTarget.ES2022, true);
  let texto = null;
  sf.forEachChild((n) => {
    if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
    for (const m of n.members) {
      if (ts.isMethodDeclaration(m) && m.name.getText(sf) === metodo) texto = m.getText(sf);
    }
  });
  if (!texto) throw new Error(`${fonte}: ${classe}.${metodo} não encontrado`);
  return `export class ${classe} {\n  ${texto}\n}\n`;
}

/** { nomeGerado: conteúdo } a partir do código da API de agora. */
export async function gerarLogica(ts = carregarTypescript()) {
  if (!ts) throw new Error('typescript não encontrado no node_modules da raiz (click-cond-web): rode npm install lá');
  const gerados = new Set([...Object.values(FONTES), PESSOAS.gerado]);
  const saida = {};
  for (const [rel, nome] of Object.entries(FONTES)) {
    const codigo = await readFile(path.join(APP, rel), 'utf8');
    saida[nome] = cabecalho(rel) + trocarImportes(transpilar(ts, codigo, rel), rel, gerados);
  }
  const pessoas = await readFile(path.join(APP, PESSOAS.fonte), 'utf8');
  const classe = extrairMetodo(ts, pessoas, PESSOAS);
  saida[PESSOAS.gerado] =
    cabecalho(`${PESSOAS.fonte} (só ${PESSOAS.classe}.${PESSOAS.metodo})`) + transpilar(ts, classe, PESSOAS.fonte);
  return saida;
}

/** As cópias de COPIAS_VOZ que estão em src/ia/gerado/ (para o teste de paridade). */
export async function lerCopiasVoz() {
  const saida = {};
  for (const n of COPIAS_VOZ) {
    try {
      saida[n] = (await readFile(path.join(DESTINO_VOZ, n), 'utf8')).replace(/\r\n/g, '\n');
    } catch {
      saida[n] = null;
    }
  }
  return saida;
}

/** Arquivos gerados que estão no disco (para o teste de paridade). */
export async function lerGerados() {
  const saida = {};
  for (const n of (await readdir(DESTINO)).filter((x) => x.endsWith('.js'))) {
    saida[n] = (await readFile(path.join(DESTINO, n), 'utf8')).replace(/\r\n/g, '\n');
  }
  return saida;
}

async function principal() {
  const arquivos = await gerarLogica();
  await rm(DESTINO, { recursive: true, force: true });
  await mkdir(DESTINO, { recursive: true });
  for (const [n, c] of Object.entries(arquivos)) await writeFile(path.join(DESTINO, n), c);
  await mkdir(DESTINO_VOZ, { recursive: true });
  for (const n of COPIAS_VOZ) await writeFile(path.join(DESTINO_VOZ, n), arquivos[n]);
  console.log(`logica-api: ${Object.keys(arquivos).length} arquivos gerados em ${path.relative(process.cwd(), DESTINO) || DESTINO}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
