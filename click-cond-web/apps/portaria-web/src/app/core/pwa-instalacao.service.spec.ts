import { readFileSync } from 'fs';
import { join } from 'path';
import { TestBed } from '@angular/core/testing';
import { PwaInstalacaoService } from './pwa-instalacao.service';

describe('PwaInstalacaoService', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('guarda o beforeinstallprompt, oferece a instalação e dispara o prompt ao instalar', async () => {
    const pwa = TestBed.inject(PwaInstalacaoService);
    expect(pwa.disponivel()).toBe(false);
    const prompt = jest.fn(() => Promise.resolve());
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(pwa.disponivel()).toBe(true);
    expect(await pwa.instalar()).toBe(true);
    expect(prompt).toHaveBeenCalled();
    expect(pwa.disponivel()).toBe(false);
  });

  it('appinstalled marca como instalado', () => {
    const pwa = TestBed.inject(PwaInstalacaoService);
    window.dispatchEvent(new Event('appinstalled'));
    expect(pwa.instalado()).toBe(true);
  });
});

describe('manifest do console', () => {
  const raiz = join(__dirname, '..', '..', '..');
  it('tem nome, display standalone, start_url /dashboard e ícones que existem; o index.html aponta para ele', () => {
    const m = JSON.parse(readFileSync(join(raiz, 'public', 'manifest.webmanifest'), 'utf8'));
    expect(m.name).toBe('Prestare Console');
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/dashboard');
    for (const i of m.icons) expect(() => readFileSync(join(raiz, 'public', i.src))).not.toThrow();
    expect(readFileSync(join(raiz, 'src', 'index.html'), 'utf8')).toContain('rel="manifest" href="manifest.webmanifest"');
  });
});
