import { Logger } from '@nestjs/common';
import { ladoAmazonLiberado, ladoAmazonLiberadoComAviso, reiniciarAvisoAmbiente } from './ambiente-colecao';

describe('ladoAmazonLiberado (C1 + I4: trava de ambiente da coleção de rostos)', () => {
  const antes = process.env['PRESTARE_AMBIENTE'];
  afterEach(() => {
    if (antes === undefined) delete process.env['PRESTARE_AMBIENTE'];
    else process.env['PRESTARE_AMBIENTE'] = antes;
    reiniciarAvisoAmbiente();
    jest.restoreAllMocks();
  });

  it('liberado com --xray na linha de comando (Procfile do EB: web: node main.js --xray)', () => {
    expect(ladoAmazonLiberado(['node', 'main.js', '--xray'], {})).toBe(true);
  });

  it('liberado com PRESTARE_AMBIENTE=producao', () => {
    expect(ladoAmazonLiberado(['node', 'main.js'], { PRESTARE_AMBIENTE: 'producao' })).toBe(true);
  });

  it('bloqueado sem os dois — NODE_ENV=production sozinho não libera (o EB não define NODE_ENV)', () => {
    expect(ladoAmazonLiberado(['node', 'main.js'], {})).toBe(false);
    expect(ladoAmazonLiberado(['node', 'main.js'], { NODE_ENV: 'production' })).toBe(false);
    expect(ladoAmazonLiberado(['node', 'main.js'], { PRESTARE_AMBIENTE: 'dev' })).toBe(false);
  });

  it('padrão lê process.argv e process.env', () => {
    delete process.env['PRESTARE_AMBIENTE'];
    expect(ladoAmazonLiberado()).toBe(process.argv.includes('--xray'));
    process.env['PRESTARE_AMBIENTE'] = 'producao';
    expect(ladoAmazonLiberado()).toBe(true);
  });

  it('bloqueado: avisa (warn) uma vez só por processo; liberado não avisa', () => {
    delete process.env['PRESTARE_AMBIENTE'];
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    expect(ladoAmazonLiberadoComAviso()).toBe(false);
    expect(ladoAmazonLiberadoComAviso()).toBe(false);
    expect(ladoAmazonLiberadoComAviso()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    process.env['PRESTARE_AMBIENTE'] = 'producao';
    expect(ladoAmazonLiberadoComAviso()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
