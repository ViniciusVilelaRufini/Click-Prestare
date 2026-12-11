import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from '../jwt-payload.interface';
import { ehFuncionarioDoApp, type PermissaoFuncionario } from '../tenant-access.service';
import { assertOperador, isOperador } from '../tenant.util';

/**
 * Só para testes: imita `TenantAccessService.assertOperadorCom` sem banco. `flags` são as flags LIGADAS na ficha
 * do funcionário do app (as demais valem 0).
 */
export function operadorComFake(flags: Partial<Record<PermissaoFuncionario, boolean>> = {}) {
  const assertOperadorCom = async (
    _idCondominio: unknown,
    flag: PermissaoFuncionario,
    payload: JwtPayload | undefined,
    contexto = 'ação',
  ) => {
    assertOperador(payload, contexto);
    if (ehFuncionarioDoApp(payload) && !flags[flag]) {
      throw new ForbiddenException('Acesso negado: seu perfil não tem permissão para esta área. Fale com o síndico.');
    }
  };
  const podeOperadorCom = async (c: unknown, flag: PermissaoFuncionario, payload: JwtPayload | undefined) => {
    if (!isOperador(payload)) return false;
    try {
      await assertOperadorCom(c, flag, payload);
      return true;
    } catch {
      return false;
    }
  };
  return { assertOperadorCom, podeOperadorCom };
}
