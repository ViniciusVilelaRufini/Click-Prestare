// Gera os módulos de produção que a bancada usa, para rodar a pasta sozinha (CloudShell):
//   extrator.cjs           ← apps/api/src/app/interfone/escuta-porteiro.ts (+ fala-escutada, unidade-falada...)
//   voz-producao.mjs       ← voz/src/escuta/escuta.js e voz/src/ia/g711.js (sem dependências)
//   transcribe-producao.mjs← voz/src/escuta/transcribe.js (o @aws-sdk fica de fora: npm i na pasta)
//   bundle-info.json       ← de onde e de qual commit veio cada um
//
// Uso: npm run bundle                       (código deste repositório)
//      npm run bundle -- --raiz C:/w/escuta/click-cond-web   (outro worktree, ex.: a lógica corrigida)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const aqui = dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf('--raiz');
const raiz = resolve(i > 0 ? process.argv[i + 1] : join(aqui, '..', '..', '..'));
const interfone = join(raiz, 'apps/api/src/app/interfone');
const vozSrc = join(raiz, 'voz/src');
for (const p of [join(interfone, 'escuta-porteiro.ts'), join(vozSrc, 'escuta/transcribe.js')]) {
  if (!existsSync(p)) { console.error(`não achei ${p} (use --raiz <pasta click-cond-web>)`); process.exit(1); }
}
const J = (p) => JSON.stringify(p.replace(/\\/g, '/'));

// documento-falado.ts importa o PessoasService (Nest + Prisma) só pelo normalizarDoc estático: entra um
// stub com o MESMO corpo do método, lido do arquivo de produção.
const pessoasStub = {
  name: 'pessoas-stub',
  setup(b) {
    b.onResolve({ filter: /pessoas[\\/]pessoas\.service$/ }, (a) => ({ path: resolve(a.resolveDir, a.path) + '.ts', namespace: 'pessoas-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'pessoas-stub' }, (a) => {
      const fonte = readFileSync(a.path, 'utf8');
      const m = /static normalizarDoc\([^)]*\)[^{]*\{[\s\S]*?\n  \}/.exec(fonte);
      if (!m) throw new Error('PessoasService.normalizarDoc não encontrado: atualize o stub do bundle');
      return { contents: `export class PessoasService {\n  ${m[0]}\n}\n`, loader: 'ts' };
    });
  },
};

function git(...a) {
  try { return execFileSync('git', ['-C', raiz, ...a], { encoding: 'utf8' }).trim(); } catch { return null; }
}
const info = {
  gerado_em: new Date().toISOString(),
  raiz,
  commit: git('rev-parse', '--short', 'HEAD'),
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  alterado: (git('status', '--porcelain', '--', 'apps/api/src/app/interfone', 'apps/api/src/app/common', 'voz/src') ?? '') !== '',
};
const banner = `/* gerado por bundle.mjs a partir de ${info.branch ?? '?'}@${info.commit ?? '?'}${info.alterado ? ' (com alterações locais)' : ''} — não editar */`;
const comum = { bundle: true, platform: 'node', target: 'node20', logLevel: 'warning', legalComments: 'none', banner: { js: banner } };

await build({
  ...comum,
  stdin: {
    contents: [
      `export { ouvirFala, escutaPorteiroVazia } from ${J(join(interfone, 'escuta-porteiro.ts'))};`,
      `export { entregaNaFala } from ${J(join(interfone, 'fala-escutada.ts'))};`,
      `export { textoSimples, trocarNumerosPorExtenso } from ${J(join(interfone, 'unidade-falada.ts'))};`,
      `export { cpfValido } from ${J(join(raiz, 'apps/api/src/app/common/documento.util.ts'))};`,
    ].join('\n'),
    resolveDir: interfone, loader: 'ts', sourcefile: 'extrator-entrada.ts',
  },
  format: 'cjs',
  outfile: join(aqui, 'extrator.cjs'),
  plugins: [pessoasStub],
});

await build({
  ...comum,
  stdin: {
    contents: [
      `export { criarEscuta, JANELA_TRECHOS, JANELA_MAX_CARACTERES } from ${J(join(vozSrc, 'escuta/escuta.js'))};`,
      `export { criarConversorUlaw, amostraParaUlaw, ulawParaAmostra } from ${J(join(vozSrc, 'ia/g711.js'))};`,
    ].join('\n'),
    resolveDir: vozSrc, sourcefile: 'voz-entrada.js',
  },
  format: 'esm',
  outfile: join(aqui, 'voz-producao.mjs'),
});

await build({
  ...comum,
  stdin: {
    contents: `export { criarTranscritor, criarClienteTranscribe, BLOCO_BYTES, FILA_MAX_BLOCOS } from ${J(join(vozSrc, 'escuta/transcribe.js'))};`,
    resolveDir: vozSrc, sourcefile: 'transcribe-entrada.js',
  },
  format: 'esm',
  external: ['@aws-sdk/*'],
  outfile: join(aqui, 'transcribe-producao.mjs'),
});

writeFileSync(join(aqui, 'bundle-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`bundle ok: ${info.branch}@${info.commit}${info.alterado ? ' (com alterações locais)' : ''} → extrator.cjs, voz-producao.mjs, transcribe-producao.mjs`);
