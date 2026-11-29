// Vigia de mídia da portaria virtual (src/ia/vigia-midia.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vigiarMidia, JANELA_VIGIA_MS } from '../src/ia/vigia-midia.js';

const tick = () => new Promise((r) => setImmediate(r));
const assentar = async (n = 5) => { for (let i = 0; i < n; i += 1) await tick(); };

function montar({ tx = [0], enviados = [0], ativo = () => true, semEstatisticas = false } = {}) {
  const pendentes = [];
  const linhas = [];
  const falhas = [];
  let leitura = 0;
  let quadro = 0;
  const ari = semEstatisticas ? {} : {
    async estatisticasRtp(canal) {
      assert.equal(canal, 'fac1');
      const v = tx[Math.min(leitura, tx.length - 1)];
      leitura += 1;
      return v == null ? null : { txcount: v, rxcount: 0 };
    },
  };
  const midia = { quadrosEnviados: () => enviados[Math.min(quadro++, enviados.length - 1)] };
  const log = { info: (m) => linhas.push(['info', m]), warn: (m) => linhas.push(['warn', m]) };
  vigiarMidia({
    ari,
    canal: 'fac1',
    midia,
    agendar: (fn, ms) => pendentes.push({ fn, ms }),
    ativo,
    aoFalhar: (motivo) => falhas.push(motivo),
    log,
    tag: '[ia 1]',
  });
  const janela = async () => {
    await assentar();
    const p = pendentes.shift();
    if (!p) return false;
    assert.equal(p.ms, JANELA_VIGIA_MS);
    p.fn();
    await assentar();
    return true;
  };
  return { pendentes, linhas, falhas, janela };
}

test('áudio saindo para o facial (txcount cresce): tudo certo, a vigia para', async () => {
  const t = montar({ tx: [10, 260], enviados: [0, 250] });
  assert.equal(await t.janela(), true);
  assert.deepEqual(t.falhas, []);
  assert.equal(t.pendentes.length, 0, 'não vigia mais');
  assert.ok(t.linhas.some(([n, l]) => n === 'info' && l.includes('250 pacotes')));
});

test('a IA falou e nenhum pacote saiu para o facial em 5 s: falha com motivo claro', async () => {
  const t = montar({ tx: [10, 10], enviados: [0, 240] });
  await t.janela();
  assert.equal(t.falhas.length, 1);
  assert.match(t.falhas[0], /nenhum pacote de áudio saiu para o facial em 5 s/);
  assert.match(t.falhas[0], /240 quadros da IA/);
  assert.equal(t.pendentes.length, 0);
});

test('a IA ainda não falou: sem conclusão, vigia mais uma janela; depois do limite desiste sem derrubar', async () => {
  const t = montar({ tx: [10, 10, 10, 10, 10, 10, 10], enviados: [0, 0] });
  for (let i = 0; i < 6; i += 1) assert.equal(await t.janela(), true, `janela ${i + 1}`);
  assert.equal(await t.janela(), false, 'parou depois de 6 janelas');
  assert.deepEqual(t.falhas, []);
  assert.ok(t.linhas.some(([, l]) => l.includes('sem conclusão')));
});

test('estatística conta a partir de quando o facial entrou: a IA fala só na segunda janela', async () => {
  const t = montar({ tx: [10, 10, 10], enviados: [0, 3, 80] });
  await t.janela();
  assert.deepEqual(t.falhas, [], '3 quadros na 1ª janela: pouco para concluir');
  await t.janela();
  assert.equal(t.falhas.length, 1);
  assert.match(t.falhas[0], /em 10 s/);
});

test('sem estatística RTP (ARI antiga, canal sumiu): a vigia se desliga sem derrubar', async () => {
  for (const op of [{ semEstatisticas: true }, { tx: [null] }, { tx: [10, null], enviados: [0, 200] }]) {
    const t = montar(op);
    await t.janela();
    await t.janela();
    assert.deepEqual(t.falhas, []);
  }
});

test('conversa encerrada: a vigia não age', async () => {
  let vivo = true;
  const t = montar({ tx: [10, 10], enviados: [0, 300], ativo: () => vivo });
  await assentar();
  vivo = false;
  await t.janela();
  assert.deepEqual(t.falhas, []);
});

test('contador que cai (instância RTP refeita) vira nova base; 0 pacote depois disso com a IA falando ainda falha', async () => {
  const t = montar({ tx: [500, 0, 0], enviados: [0, 100, 200] });
  await t.janela();
  assert.deepEqual(t.falhas, [], 'queda do contador não conta como pacote nem como falha');
  await t.janela();
  assert.equal(t.falhas.length, 1);
  assert.match(t.falhas[0], /100 quadros/, 'conta a fala da IA desde a nova base');
});
