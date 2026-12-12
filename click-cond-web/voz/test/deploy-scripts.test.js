// Frente INFRA (30/11): o que os scripts de deploy da EC2 do voz precisam garantir (o CI só roda bash -n).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerConfig } from '../src/config.js';

const ler = (p) => readFileSync(new URL(`../deploy/${p}`, import.meta.url), 'utf8');

test('instalar.sh: erro do SSM que não seja ParameterNotFound falha o deploy (nada de seguir vazio)', () => {
  const s = ler('instalar.sh');
  const bloco = s.slice(s.indexOf('# 1b.'), s.indexOf('# 2. IP privado'));
  assert.match(bloco, /grep -q ParameterNotFound/);
  assert.match(bloco, /falhar "\/prestare\/voz\/\$nome não lido/);
  // Ausente não pode virar erro: get-parameters (plural) sai 0 com o nome em InvalidParameters.
  assert.match(bloco, /ssm get-parameters --region "\$REGIAO" --names "\/prestare\/voz\/\$nome"/);
  assert.match(bloco, /--query 'Parameters\[0\]\.Value'/);
  assert.doesNotMatch(bloco, /ssm get-parameter --region/);
  assert.doesNotMatch(bloco, /segue vazio/);
});

// 12/12 (revisão da integração): a resolução de um conflito deixou um "\n" literal na lista do for das
// opcionais; o bash lê isso como a palavra "n" e o deploy consultava /prestare/voz/n no SSM (com a policy
// por nome exato, AccessDenied abortaria o deploy). Toda palavra das listas do SSM é um VOZ_*.
test('instalar.sh: todo nome dos laços do SSM começa com VOZ_ (nada de "\n" literal virando a palavra n)', () => {
  const s = ler('instalar.sh');
  const listas = [...s.matchAll(/^for nome in ([\s\S]*?); do$/gm)].map((m) => m[1]);
  assert.equal(listas.length, 2, 'os dois laços do SSM (segredos e opcionais)');
  for (const lista of listas) {
    // A continuação de linha do bash ("\" + quebra) vira espaço; qualquer outra barra fica e falha abaixo.
    const nomes = lista.replace(/\\r?\n/g, ' ').trim().split(/\s+/);
    assert.ok(nomes.length >= 4, lista);
    for (const n of nomes) assert.match(n, /^VOZ_[A-Z0-9_]+$/, `palavra fora do padrão no laço do SSM: ${JSON.stringify(n)}`);
  }
  assert.ok(listas[1].includes('VOZ_WS_TOKEN_OBRIGATORIO'), 'o guarda do WSS continua na lista');
});

test('instalar.sh: drena o voz antes de reiniciar o Asterisk e confere a saúde com o SSM', () => {
  const s = ler('instalar.sh');
  const reinicios = s.slice(s.indexOf('# 9. Reinícios'));
  assert.ok(reinicios.indexOf('systemctl stop prestare-voz') >= 0, 'para (drena) o voz');
  assert.ok(reinicios.indexOf('systemctl stop prestare-voz') < reinicios.indexOf('systemctl restart asterisk'), 'antes do Asterisk');
  assert.match(s, /deploy\/conferir-saude\.mjs/);
});

test('hook do certificado recarrega o prestare-voz (SIGHUP relê o TLS) em vez de reiniciar', () => {
  const s = ler('hook-renovacao.sh');
  assert.match(s, /systemctl reload prestare-voz/);
  assert.doesNotMatch(s, /systemctl restart[^\n]*prestare-voz/);
});

test('prestare-voz.service: TimeoutStopSec maior que a drenagem padrão', () => {
  const s = ler('prestare-voz.service');
  const m = /^TimeoutStopSec=(\d+)$/m.exec(s);
  assert.ok(m, 'TimeoutStopSec definido');
  const { drenarMaxS } = lerConfig({ VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' });
  assert.ok(Number(m[1]) >= drenarMaxS + 20, `${m[1]} s < ${drenarMaxS} s + folga`);
  assert.match(s, /^ExecReload=\/bin\/kill -HUP \$MAINPID$/m);
});

// C07 (12/12): a política promete 30 dias para registros técnicos; o journald da EC2 de voz só tinha
// teto por tamanho (nomes abreviados e falas de consentimento ficavam sem prazo).
test('instalar.sh: journald com MaxRetentionSec=30day', () => {
  const s = ler('instalar.sh');
  assert.match(s, /\/etc\/systemd\/journald\.conf\.d\/prestare\.conf/);
  assert.match(s, /MaxRetentionSec=30day/);
  assert.match(s, /systemctl restart systemd-journald/);
});

// C07 (12/12, revisão): MaxRetentionSec só apaga arquivos já arquivados; o ativo só gira por tamanho ou
// MaxFileSec (padrão 1 mês), então uma EC2 de pouco volume guardava até ~60 dias. E no Debian/Ubuntu o
// rsyslog copia o journal para /var/log/syslog, que segue o logrotate e não esta configuração.
test('instalar.sh: journald gira o arquivo por dia e não repassa ao syslog', () => {
  const s = ler('instalar.sh');
  const bloco = s.match(/JOURNALD_CONF='([^']*)'/);
  assert.ok(bloco, 'JOURNALD_CONF não encontrado');
  assert.match(bloco[1], /^\[Journal\]$/m);
  assert.match(bloco[1], /^MaxRetentionSec=30day$/m);
  assert.match(bloco[1], /^MaxFileSec=1day$/m);
  assert.match(bloco[1], /^ForwardToSyslog=no$/m);
  // rsyslog lendo o journal direto (imjournal) não depende do ForwardToSyslog: o instalador avisa.
  assert.match(s, /imjournal/);
});
