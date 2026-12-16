import * as fs from 'fs';
import * as path from 'path';
import { MODS_PC, TECLAS_PC, codigoParaTecla, ehMac } from './teclas-pc';

/**
 * Cópia da lista da API (apps/api/src/app/suporte-tela/tela-pc.ts), lida como texto: um import entre apps faria o
 * Nx ver o crm-web dependendo do api.
 */
const ARQUIVO_API = path.resolve(__dirname, '../../../../../api/src/app/suporte-tela/tela-pc.ts');

function avaliar(fonte: string, nome: string): unknown {
  const m = fonte.match(new RegExp(String.raw`export const ${nome}(?::[^=]+)?\s*=\s*([\s\S]*?\]\)?)(?:\s*as const)?;`));
  if (!m) throw new Error(`${nome} não encontrado`);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`return ${m[1]};`)();
}

describe('teclas-pc (cópia da API)', () => {
  const api = fs.readFileSync(ARQUIVO_API, 'utf8');

  it('TECLAS_PC é igual à da API (71 teclas)', () => {
    expect([...(avaliar(api, 'TECLAS_PC') as string[])]).toEqual([...TECLAS_PC]);
    expect(TECLAS_PC).toHaveLength(71);
  });

  it('MODS_PC é igual ao da API', () => {
    expect(avaliar(api, 'MODS_PC')).toEqual([...MODS_PC]);
  });

  it('codigoParaTecla aceita só a lista', () => {
    expect(codigoParaTecla('Enter')).toBe('Enter');
    expect(codigoParaTecla('F5')).toBe('F5');
    expect(codigoParaTecla('Minus')).toBeNull();
  });

  it('NumpadEnter vira Enter; fora da lista tenta o key (numpad sem NumLock); key que não é tecla da lista não sai', () => {
    expect(codigoParaTecla('NumpadEnter')).toBe('Enter');
    expect(codigoParaTecla('NumpadEnter', 'Enter')).toBe('Enter');
    expect(codigoParaTecla('Numpad4', 'ArrowLeft')).toBe('ArrowLeft');
    expect(codigoParaTecla('Numpad7', 'Home')).toBe('Home');
    expect(codigoParaTecla('NumpadDecimal', 'Delete')).toBe('Delete');
    expect(codigoParaTecla('Numpad0', 'Insert')).toBe('Insert');
    expect(codigoParaTecla('Minus', '-')).toBeNull();
    expect(codigoParaTecla('IntlBackslash', 'KeyA')).toBeNull();
  });

  it('ehMac pelo userAgentData ou pelo platform', () => {
    expect(ehMac({ platform: 'MacIntel' } as any)).toBe(true);
    expect(ehMac({ platform: 'Win32' } as any)).toBe(false);
    expect(ehMac({ platform: '', userAgentData: { platform: 'macOS' } } as any)).toBe(true);
    expect(ehMac(undefined)).toBe(false);
  });
});
