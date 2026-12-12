// Desencontros da conversa (varredura de 12/12): a resposta natural do visitante e o que a portaria
// virtual aceita, e os tempos da conversa (silêncio, cobranças R1/R2, ferramentas repetidas).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversando, relatorioDoFim } from './apoio/agente-teste.js';

// ------------------------------------------------------------ (e) a mesma ferramenta duas vezes no turno

test('12/12 (sintético): a mesma ferramenta com os mesmos argumentos, ainda em curso, vai uma vez à API e as duas recebem o mesmo resultado', async () => {
  const t = await conversando();
  const [a, b] = await Promise.all([
    t.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'Vinícius', texto: 'bloco B' }),
    // A ordem dos argumentos não muda a chamada.
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B', nome_morador: 'Vinícius' }),
  ]);
  assert.deepEqual(a, b);
  assert.equal(t.api.de('iaUnidade').length, 1);
  // Com outros argumentos, são duas chamadas.
  await Promise.all([
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 12' }),
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 13' }),
  ]);
  assert.equal(t.api.de('iaUnidade').length, 3);
  // Depois da resposta, a mesma chamada de novo é outra rodada (ex.: tirar_foto depois de "de_lado").
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 12' });
  assert.equal(t.api.de('iaUnidade').length, 4);
  const fim = await relatorioDoFim(t);
  assert.equal(fim.metricas.ferramentas.identificar_unidade, 4, 'a repetida em curso não conta como uso');
});

test('12/12: o avisar_morador repetido no mesmo turno cria um pedido só (sem o pedido_pendente da cópia)', async () => {
  const t = await conversando();
  const args = { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false };
  const [a, b] = await Promise.all([
    t.motor.chamarFerramenta('avisar_morador', args),
    t.motor.chamarFerramenta('avisar_morador', { ...args }),
  ]);
  assert.deepEqual(a, { ok: true, estado: 'pendente' });
  assert.deepEqual(b, a);
  assert.equal(t.api.de('iaPedido').length, 1);
});
