import { calcularIdade, temTermoResponsavel } from '../common/idade.util';
import { REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';

/**
 * Base de consentimento do morador (a regra da varredura noturna e da coleção de rostos): aceite vigente
 * (`autorizado`), sem a marca do operador, maior de idade ou menor com o termo do responsável. Sem data de
 * nascimento não há base. Fica num arquivo só dela para a coleção de rostos usar sem importar a varredura (ciclo).
 */
export function baseDoMorador(
  m: { data_nascimento: Date | null; extra2: string | null; face_sync_error: string | null },
  autorizado: boolean,
): boolean {
  const idadeOk = !!m.data_nascimento && (calcularIdade(m.data_nascimento) >= 18 || temTermoResponsavel(m.extra2));
  return idadeOk && m.face_sync_error !== REVOGADO_PELO_OPERADOR && autorizado === true;
}
