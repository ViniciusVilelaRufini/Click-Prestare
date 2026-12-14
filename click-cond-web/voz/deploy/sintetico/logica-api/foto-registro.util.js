// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/common/foto-registro.util.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
/**
 * Foto de REGISTRO da Pessoa (decisão do dono, 30/11): o cadastro feito durante a chamada do interfone
 * guarda a foto que o facial tirou mesmo sem o consentimento do rosto — a ficha do visitante deixa de
 * ficar só com a inicial. Foto de registro NÃO é rosto: o enrolamento no facial continua dependendo
 * do consentimento gravado (FacialService.syncPessoa confere a declaração).
 *
 * Quando a foto de registro é o snapshot da chamada (não passou pela conferência do rosto, ver
 * interfone/foto-rosto.ts), ela vai para esta subpasta de `visitantes/` — a marca de que não serve
 * de rosto: o cadastro na chamada nunca a manda ao facial e o recorte aprovado de uma chamada futura
 * (com consentimento) entra no lugar dela como entraria numa Pessoa sem foto. Fica dentro de
 * `visitantes/` para o expurgo das fotos de visitante (PREFIXOS_FOTO_VISITANTE) continuar valendo.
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
