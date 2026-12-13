'use strict';

/**
 * agent/src/drivers/comum/fantasmas.js — utilitários compartilhados pela
 * varredura de fantasmas (cleanup de usuários que sumiram do nosso banco),
 * usados pelos drivers sem remoção em lote nativa equivalente ao RPC2 da
 * Dahua (hoje: Hikvision, Control iD).
 *
 * Identificador que NÓS gravamos no aparelho ("morador_42", "visitante_9",
 * "prestador_servico_3", "pessoa_10"). `pessoa_N` é o identificador da
 * modelagem nova (tabela Pessoas: visitantes e prestadores); sem ele a
 * varredura ficava cega para eles e o rosto de quem sumiu do banco ficava
 * no aparelho. Mantenha igual ao NOSSO_EXTERNAL_ID da API
 * (apps/api/src/app/facial/facial-device-client.service.ts) — há teste.
 *
 * A varredura de fantasmas apaga tudo que está no aparelho e não está no
 * nosso banco. Num terminal desses, "tudo" inclui o usuário admin que o
 * instalador criou no próprio aparelho — apagá-lo trancaria o instalador
 * para fora. Restringir a listagem ao nosso padrão mantém a varredura
 * fazendo o trabalho dela (o fantasma que buscamos SEMPRE tem esse formato,
 * porque fomos nós que o cadastramos) sem tocar em quem não é nosso.
 *
 * Não vale para Dahua/Intelbras: lá o UserID é livre e o comportamento atual
 * (varrer tudo) já roda em produção — mudá-lo deixaria lixo antigo sem
 * limpeza; por isso esse driver não usa este módulo.
 */
const NOSSO_EXTERNAL_ID = /^(morador|visitante|prestador_servico|pessoa)_\d+$/;

/*
 * PIN/QR no facial: o usuário do visitante tem ID = PIN (6 dígitos). Só a
 * família Dahua/Intelbras lista esse ID numérico para a varredura de fantasmas
 * (Ruling 12) — e é a NUVEM que decide, pela Facial_Credenciais daquele
 * aparelho, se o número é nosso (número que não está lá é do instalador e nunca
 * é removido). Hikvision e Control iD continuam listando só pelo padrão acima
 * (o Control iD lista ids internos; o numérico deles não entra na varredura): a
 * credencial deles sai pelos caminhos de remoção da pessoa, não pela varredura.
 * O agente nunca remove um ID numérico por conta própria.
 */

/**
 * Remove em lote chamando `removerUm(faceId)` individualmente — usado por
 * drivers sem remoção em lote nativa. Uma falha isolada não aborta o lote —
 * a varredura de fantasmas roda de hora em hora e tenta de novo o que
 * sobrou.
 *
 * `removerUm` recebe um `faceId` e devolve (ou resolve para) `{ ok,
 * statusCode? }` (mesmo formato de `okFrom`), podendo também lançar. 404
 * conta como sucesso (usuário já não existia).
 */
async function removerUsuariosPorLoop(cmd, removerUm) {
  const alvos = cmd.faceIds || [];
  if (alvos.length === 0) return { ok: true };
  const falhas = [];
  for (const faceId of alvos) {
    try {
      const r = await removerUm(faceId);
      if (!r.ok && r.statusCode !== 404) falhas.push(faceId);
    } catch {
      falhas.push(faceId);
    }
  }
  if (falhas.length > 0) {
    return {
      ok: false,
      error: `falha ao remover ${falhas.length}/${alvos.length} usuário(s): ${falhas.slice(0, 10).join(', ')}`,
    };
  }
  return { ok: true };
}

module.exports = { NOSSO_EXTERNAL_ID, removerUsuariosPorLoop };
