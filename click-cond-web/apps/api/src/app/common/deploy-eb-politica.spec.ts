import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * Deploy da API sem derrubar (R-deploy, 30/11): a política de deploy do Elastic Beanstalk vai no
 * pacote, em `.ebextensions/` (o bundle-eb.mjs copia a pasta), e NÃO por `--option-settings` no
 * update-environment — o ambiente está no limite de 4096 caracteres e o update falha em silêncio.
 */
const WEB = join(__dirname, '..', '..', '..', '..', '..');
const CONFIG = join(WEB, '.ebextensions', 'deploy.config');
const BUNDLE = join(WEB, 'scripts', 'migration', 'bundle-eb.mjs');
const WORKFLOW = join(WEB, '..', '.github', 'workflows', 'deploy-api.yml');

describe('política de deploy do Elastic Beanstalk', () => {
  it('existe .ebextensions/deploy.config', () => {
    expect(existsSync(CONFIG)).toBe(true);
  });

  it('deploy da versão: uma instância a mais por lote (capacidade cheia durante o deploy)', () => {
    const src = readFileSync(CONFIG, 'utf8');
    expect(src).toMatch(/aws:elasticbeanstalk:command:/);
    expect(src).toMatch(/DeploymentPolicy:\s*RollingWithAdditionalBatch/);
    expect(src).toMatch(/BatchSizeType:\s*Fixed/);
    expect(src).toMatch(/BatchSize:\s*1\b/);
    expect(src).toMatch(/IgnoreHealthCheck:\s*false/);
  });

  it('troca de configuração que recria instância também é por lote, com saúde', () => {
    const src = readFileSync(CONFIG, 'utf8');
    expect(src).toMatch(/aws:autoscaling:updatepolicy:rollingupdate:/);
    expect(src).toMatch(/RollingUpdateEnabled:\s*true/);
    expect(src).toMatch(/RollingUpdateType:\s*Health/);
    expect(src).toMatch(/MinInstancesInService:\s*1\b/);
  });

  it('o pacote leva a pasta .ebextensions', () => {
    expect(readFileSync(BUNDLE, 'utf8')).toMatch(/\.ebextensions/);
  });

  it('mudança em .ebextensions dispara o deploy da API, que não usa --option-settings', () => {
    const wf = readFileSync(WORKFLOW, 'utf8');
    expect(wf).toContain("'click-cond-web/.ebextensions/**'");
    expect(wf).not.toMatch(/^\s*--option-settings/m);
  });
});
