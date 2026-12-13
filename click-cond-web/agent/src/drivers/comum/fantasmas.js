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

/**
 * PIN/QR no facial: o usuário do visitante tem ID = PIN (6 dígitos,
 * 100000–999999). Na LISTAGEM que vai para a nuvem (list_users → varredura
 * de fantasmas) ele também tem de aparecer — senão a credencial órfã nunca
 * sai. Quem decide se um número é nosso é a NUVEM, pela Facial_Credenciais
 * daquele aparelho (número que não está lá é do instalador e nunca é
 * removido); o agente nunca remove um ID numérico por conta própria. Por isso
 * o numérico fica FORA de NOSSO_EXTERNAL_ID (que segue igual ao da API).
 *
 * Um driver só passa a filtrar a listagem por aqui junto com a nuvem que já
 * separa os numéricos pela Facial_Credenciais: a varredura antiga trataria
 * todo número listado que não é face_id como fantasma e o apagaria.
 */
const NOSSO_ID_NA_LISTAGEM = new RegExp(`${NOSSO_EXTERNAL_ID.source}|^[1-9]\\d{5}$`);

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

module.exports = { NOSSO_EXTERNAL_ID, NOSSO_ID_NA_LISTAGEM, removerUsuariosPorLoop };
