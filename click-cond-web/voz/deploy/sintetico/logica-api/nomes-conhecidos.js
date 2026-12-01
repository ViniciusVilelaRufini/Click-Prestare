// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/nomes-conhecidos.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
/**
 * Nomes conhecidos do condomínio para o detector de língua da portaria virtual (serviço de voz,
 * voz/src/ia/lingua-estrangeira.js): um "Pedro Dias" ou "Rafael Del Nero" do próprio condomínio não
 * pode contar como evidência de que o visitante fala outra língua.
 *
 * Só palavras soltas, minúsculas e sem acento, ordenadas e sem repetição: nenhuma ligação entre um
 * nome e uma pessoa, unidade, telefone ou documento. Ficam no serviço de voz (nunca vão para a IA).
 */
export const MAX_TOKENS_NOMES = 20_000;
const MIN_LETRAS = 2;
const MAX_LETRAS = 30;
export function tokensDeNomes(nomes, max = MAX_TOKENS_NOMES) {
    const tokens = new Set();
    for (const nome of nomes) {
        if (typeof nome !== 'string')
            continue;
        const simples = nome
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase();
        for (const w of simples.split(/[^a-z]+/)) {
            if (w.length >= MIN_LETRAS && w.length <= MAX_LETRAS)
                tokens.add(w);
        }
    }
    return [...tokens].sort().slice(0, Math.max(0, max));
}
