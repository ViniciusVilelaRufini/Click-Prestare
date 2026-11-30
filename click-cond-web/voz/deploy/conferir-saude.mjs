// Confere o /controle/saude do serviço recém-reiniciado com o que o SSM manda (as mesmas regras do
// src/config.js). Usado no fim do instalar.sh: trava da IA ou da escuta diferente do SSM falha o deploy.
//   node deploy/conferir-saude.mjs '<json da saúde>'   (ambiente com os VOZ_* lidos do SSM)
import { pathToFileURL } from 'node:url';
import { lerConfig } from '../src/config.js';

export function conferirSaude(saude, env) {
  if (!saude?.ia || !saude?.escuta) return ['a saúde não informa ia/escuta (serviço antigo?)'];
  // Só as travas importam aqui: os obrigatórios entram com valor qualquer.
  const cfg = lerConfig({ ...env, VOZ_INTERNAL_TOKEN: 'x', VOZ_TOKEN_SECRET: 'x', VOZ_ARI_SENHA: 'x' });
  const esperado = [
    ['ia.ativa', saude.ia.ativa, cfg.ia.ativa],
    ['ia.max', saude.ia.max, cfg.ia.maxSessoes],
    ['escuta.ativa', saude.escuta.ativa, cfg.escuta.ativa],
    ['escuta.max', saude.escuta.max, cfg.escuta.max],
  ];
  return esperado.filter(([, servico, ssm]) => servico !== ssm).map(([nome, servico, ssm]) => `${nome}: serviço ${servico}, SSM ${ssm}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let saude = null;
  try {
    saude = JSON.parse(process.argv[2] ?? '');
  } catch {
    console.error('saúde ilegível');
    process.exit(1);
  }
  const divergencias = conferirSaude(saude, process.env);
  for (const d of divergencias) console.error(`divergência: ${d}`);
  if (divergencias.length) process.exit(1);
  console.log(`saúde confere com o SSM: ia ${saude.ia.ativa ? 'ligada' : 'desligada'} (máx ${saude.ia.max}), escuta ${saude.escuta.ativa ? 'ligada' : 'desligada'} (máx ${saude.escuta.max})`);
}
