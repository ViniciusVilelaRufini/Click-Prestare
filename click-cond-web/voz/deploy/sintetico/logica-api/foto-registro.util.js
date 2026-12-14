// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/common/foto-registro.util.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
/**
 * Foto de REGISTRO da Pessoa (decisão do dono, 30/11 — REVOGADA em 14/12, LGPD "opção A"): o cadastro
 * feito durante a chamada do interfone guardava na ficha o snapshot que o facial tirou mesmo sem o
 * consentimento do rosto. Desde 14/12 a ficha NÃO guarda foto sem consentimento: a foto da chamada fica
 * só na chamada/evento (apagada em 90 dias) e nada novo é gravado nesta pasta.
 *
 * A pasta e o ehFotoSoDeRegistro continuam para as fotos ANTIGAS (gravadas entre 30/11 e 14/12): elas
 * não servem de rosto (o facial nunca as recebe; o recorte aprovado de uma chamada futura, com
 * consentimento, entra no lugar delas como numa Pessoa sem foto) e seguem o expurgo de
 * RETENCAO_FOTO_REGISTRO_DIAS. Ficam dentro de `visitantes/` para o expurgo das fotos de visitante
 * (PREFIXOS_FOTO_VISITANTE) continuar valendo.
 */
export const PASTA_FOTO_REGISTRO = 'visitantes/registro';
/** A foto é um snapshot guardado só como registro (pasta `visitantes/registro/`)? */
export function ehFotoSoDeRegistro(url) {
    if (typeof url !== 'string' || !url.trim())
        return false;
    const semQuery = url.split(/[?#]/)[0];
    return semQuery.startsWith(`${PASTA_FOTO_REGISTRO}/`) || semQuery.includes(`/${PASTA_FOTO_REGISTRO}/`);
}
/** A Pessoa tem foto que serve de rosto (existe e não é só de registro)? */
export function temFotoDeRosto(p) {
    return !!p?.foto_pessoa && !ehFotoSoDeRegistro(p.foto_pessoa);
}
