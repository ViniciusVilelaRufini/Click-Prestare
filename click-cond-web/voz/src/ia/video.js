// Ponte do facial com o canal da IA (externalMedia, só áudio).

/**
 * Fixa o facial como fonte de vídeo da ponte, como o servico.js faz nas chamadas normais. Isto NÃO evita
 * a renegociação de mídia do facial: numa ponte de 2 (facial + canal só de áudio) o Asterisk usa o
 * simple_bridge, que iguala as mídias e tira o vídeo do facial mesmo com a fonte fixada, e o facial para
 * de tocar o áudio recebido (bancada de 28/11; o hotfix c2ade088, só com isto, não bastou). O que evita é
 * a montagem de ponte-ia.js: IA e canal mudo de apoio primeiro, o facial por último (softmix). Aqui só
 * fica garantido que, na mistura, o vídeo que sai da ponte é o do facial.
 */
export async function fixarVideoDoFacial(ari, ponte, canal, log) {
  if (!ari.definirVideo) return;
  await Promise.resolve()
    .then(() => ari.definirVideo(ponte, canal))
    .catch((e) => log?.info?.(`[ia] fonte de vídeo não definida: ${e.message}`));
}
