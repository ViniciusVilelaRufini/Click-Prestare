/**
 * Selo "Facial sincronizado" (14/12): o `face_sync_status = 'synced'` também fica depois que a REMOÇÃO
 * do rosto foi sincronizada (Pessoa sem foto, ex.: sem o consentimento — LGPD "opção A"), e o selo
 * aparecia em quem não tem rosto nenhum. Só com uma foto que serve de rosto E o status synced.
 * O snapshot antigo da pasta `visitantes/registro/` (de 30/11 a 14/12) não é rosto (a mesma régua de
 * common/foto-registro.util.ts da API).
 */
const PASTA_FOTO_REGISTRO = 'visitantes/registro';

/** A foto serve de rosto (existe e não é só o snapshot de registro)? */
export function temFotoDeRosto(foto: string | null | undefined): boolean {
  if (typeof foto !== 'string' || !foto.trim()) return false;
  const semQuery = foto.split(/[?#]/)[0];
  return !(semQuery.startsWith(`${PASTA_FOTO_REGISTRO}/`) || semQuery.includes(`/${PASTA_FOTO_REGISTRO}/`));
}

/** Mostra o selo de facial sincronizado? */
export function facialSincronizado(p: { foto_pessoa?: string | null; face_sync_status?: string | null } | null | undefined): boolean {
  return !!p && p.face_sync_status === 'synced' && temFotoDeRosto(p.foto_pessoa);
}
