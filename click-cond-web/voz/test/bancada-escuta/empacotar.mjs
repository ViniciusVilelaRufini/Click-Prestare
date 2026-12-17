// Monta o pacote para o CloudShell (sem node_modules): npm run pacote -- <destino.zip>
// Zip (bsdtar do Windows ou zip no Linux); sem eles, tar.gz.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const ARQUIVOS = ['README.md', 'package.json', 'rodar.mjs', 'teste.mjs', 'cenarios.json', 'bundle.mjs', 'empacotar.mjs',
  'extrator.cjs', 'voz-producao.mjs', 'transcribe-producao.mjs', 'bundle-info.json'];
// O vocabulário da escuta vai junto (o CloudShell cria com o script, da mesma pasta).
const VOCABULARIO = ['vocabulario-escuta-ptbr.txt', 'criar-vocabulario-escuta.sh'].map((a) => [join(aqui, '..', '..', 'deploy', a), join('vocabulario', a)]);
const faltam = [...ARQUIVOS.filter((a) => !existsSync(join(aqui, a))), ...VOCABULARIO.filter(([de]) => !existsSync(de)).map(([de]) => de)];
if (faltam.length) { console.error(`faltam ${faltam.join(', ')} (rode npm run bundle)`); process.exit(1); }

let destino = resolve(process.argv[2] ?? join(aqui, 'bancada-escuta.zip'));
const palco = mkdtempSync(join(tmpdir(), 'pacote-escuta-'));
try {
  for (const a of ARQUIVOS) cpSync(join(aqui, a), join(palco, 'bancada-escuta', a));
  for (const [de, para] of VOCABULARIO) cpSync(de, join(palco, 'bancada-escuta', para));
  try {
    // Windows: o bsdtar do sistema faz zip (-a); o tar do Git Bash é GNU e não faz. Linux: zip, se houver.
    if (process.platform === 'win32') {
      execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', destino, '-C', palco, 'bancada-escuta'], { stdio: 'pipe' });
    } else execFileSync('zip', ['-qr', destino, 'bancada-escuta'], { cwd: palco, stdio: 'pipe' });
  } catch {
    destino = destino.replace(/\.zip$/, '') + '.tar.gz';
    execFileSync('tar', ['-c', '-z', '-f', destino, 'bancada-escuta'], { cwd: palco, stdio: 'pipe' });
  }
  console.log(`pacote: ${destino}`);
} finally {
  rmSync(palco, { recursive: true, force: true });
}
