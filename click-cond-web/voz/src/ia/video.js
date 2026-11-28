// Ponte do facial com o canal da IA (externalMedia, só áudio).

/**
 * Fixa o facial como fonte de vídeo da ponte, como o servico.js faz nas chamadas normais. Sem isso o
 * Asterisk renegocia a mídia do facial ao juntá-lo a um canal só de áudio (externalMedia), o facial não
 * aceita ("Unable to merge media states") e o áudio para o facial deixa de sair (bancada de 28/11).
 */
export async function fixarVideoDoFacial(ari, ponte, canal, log) {
  if (!ari.definirVideo) return;
  await Promise.resolve()
    .then(() => ari.definirVideo(ponte, canal))
    .catch((e) => log?.info?.(`[ia] fonte de vídeo não definida: ${e.message}`));
}
