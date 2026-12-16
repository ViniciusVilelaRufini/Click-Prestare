/**
 * Gera o executável único do Agente Local (Node SEA — Single Executable App).
 *
 * Produz um .exe (Windows) / binário (Linux/macOS) que roda sozinho, SEM
 * precisar de Node instalado na máquina do condomínio.
 *
 * No Windows, antes do blob, compila o ajudante nativo da tela inteira
 * (`tela-nativa/*.cs` → `dist/prestare-tela.exe`) com o `csc.exe` do .NET
 * Framework 4.x que vem no Windows e o embute no exe como asset do SEA
 * (`sea.getAsset('prestare-tela.exe')`). O release continua sendo um exe +
 * `.sha256`, e o hash cobre também o nativo. Fora do Windows o exe sai sem o
 * asset (o agente não declara a capacidade `tela`).
 *
 * Uso:  node build-exe.mjs          (ou: npm run build:exe)
 *       node build-exe.mjs --seco   só compila o nativo e gera o sea-config.gerado.json (sem bundle nem exe)
 * Requer: o mesmo Node que vai ser embutido (use Node 20+; ideal Node 24).
 */
import { execSync, execFileSync } from 'node:child_process';
import { copyFileSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundle } from './build-bundle.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const isWin = platform() === 'win32';
const isMac = platform() === 'darwin';
const out = isWin ? 'click-agent.exe' : 'click-agent';
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

export const ASSET_TELA = 'prestare-tela.exe';
export const SAIDA_TELA = join(__dirname, 'dist', ASSET_TELA);
export const CONFIG_GERADO = join(__dirname, 'sea-config.gerado.json');

function run(cmd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: __dirname });
}

/** csc.exe do .NET Framework 4.x do Windows (64 bits primeiro). null se não houver. */
export function acharCsc(windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows') {
  for (const fw of ['Framework64', 'Framework']) {
    const c = join(windir, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe');
    if (existsSync(c)) return c;
  }
  return null;
}

/**
 * Compila `tela-nativa/*.cs` em `dist/prestare-tela.exe` (C# 5, WinExe, sem elevação, dpiAware pelo
 * manifesto). Só no Windows; erro claro se o csc.exe não existir.
 */
export function compilarTelaNativa() {
  if (!isWin) throw new Error('o ajudante nativo da tela só compila no Windows');
  const csc = acharCsc();
  if (!csc) {
    throw new Error(
      'csc.exe não encontrado (procurei em %WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319 e Framework\\v4.0.30319). ' +
        'O build do agente precisa do .NET Framework 4.x do Windows para compilar o prestare-tela.exe.',
    );
  }
  const pasta = join(__dirname, 'tela-nativa');
  const fontes = readdirSync(pasta)
    .filter((f) => f.endsWith('.cs'))
    .sort()
    .map((f) => join(pasta, f));
  mkdirSync(dirname(SAIDA_TELA), { recursive: true });
  const args = [
    '-nologo',
    '-langversion:5',
    '-target:winexe',
    '-platform:anycpu',
    '-optimize+',
    `-win32manifest:${join(pasta, 'app.manifest')}`,
    `-out:${SAIDA_TELA}`,
    '-r:System.Windows.Forms.dll',
    '-r:System.Drawing.dll',
    '-r:System.Web.Extensions.dll',
    ...fontes,
  ];
  console.log(`> csc ${ASSET_TELA} (${fontes.length} arquivos)`);
  try {
    execFileSync(csc, args, { stdio: 'pipe', cwd: __dirname, windowsHide: true });
  } catch (e) {
    const saida = `${e.stdout || ''}${e.stderr || ''}`.trim();
    throw new Error(`falha ao compilar o ${ASSET_TELA}:\n${saida || e.message}`);
  }
  return SAIDA_TELA;
}

/** Gera o sea-config.gerado.json a partir do sea-config.json (a base), com o asset do nativo se houver. */
export function gerarSeaConfig({ comTela }) {
  const base = JSON.parse(readFileSync(join(__dirname, 'sea-config.json'), 'utf8'));
  const cfg = { ...base };
  if (comTela) cfg.assets = { ...(base.assets || {}), [ASSET_TELA]: `dist/${ASSET_TELA}` };
  writeFileSync(CONFIG_GERADO, `${JSON.stringify(cfg, null, 2)}\n`);
  return cfg;
}

function construir({ seco }) {
  console.log(`Empacotando o agente com o Node ${process.version} (${platform()})...\n`);

  // Ajudante nativo da tela inteira: só no Windows (é lá que ele roda).
  if (isWin) compilarTelaNativa();
  gerarSeaConfig({ comTela: isWin });
  if (seco) {
    console.log(`\nModo seco: ${CONFIG_GERADO} gerado${isWin ? ` com o asset ${ASSET_TELA}` : ''}.`);
    return;
  }

  // 0. Gera o bundle (agent/src/entrada.js → dist/click-agent.cjs) — é ele que o
  //    sea-config aponta como "main".
  bundle();

  // 1. Gera o blob com o código (e o asset do nativo) embutido
  run('node --experimental-sea-config sea-config.gerado.json');

  // 2. Copia o binário do Node atual para o nome final
  const destino = join(__dirname, out);
  if (existsSync(destino)) rmSync(destino);
  copyFileSync(process.execPath, destino);

  // 3. Injeta o blob no binário (postject vem via npx)
  const macArg = isMac ? ' --macho-segment-name NODE_SEA' : '';
  run(`npx --yes postject ${out} NODE_SEA_BLOB sea-prep.blob --sentinel-fuse ${FUSE}${macArg}`);

  // 4. Limpa o blob temporário
  const blob = join(__dirname, 'sea-prep.blob');
  if (existsSync(blob)) rmSync(blob);

  // 5. Grava o SHA-256 do exe ao lado — permite ao instalador/operador conferir
  //    a integridade do binário antes de rodar na máquina da portaria.
  const hash = createHash('sha256').update(readFileSync(destino)).digest('hex');
  writeFileSync(`${destino}.sha256`, `${hash}\n`);
  console.log(`SHA-256: ${hash}`);

  console.log(`\n✅ Gerado: ${out}`);
  console.log('Copie esse arquivo + um .env (veja .env.example) para a máquina da portaria.');
  if (isWin) {
    console.log('Para iniciar com o Windows, rode install-windows.bat na mesma pasta.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    construir({ seco: process.argv.includes('--seco') });
  } catch (e) {
    console.error(`\n❌ ${e.message}`);
    process.exit(1);
  }
}
