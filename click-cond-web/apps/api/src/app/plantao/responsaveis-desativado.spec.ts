import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';
import { limparCacheLoginPortariaDesativado } from '../auth/login-portaria-desativado.util';

/**
 * Seg-pessoas (11/12), achado 3: funcionário com o login de portaria DESATIVADO na aba "Equipe da
 * portaria" não é responsável de plantão (não é tocado, não atende, não abre) — o resto do sistema
 * já o cortava (tenant-access, JwtStrategy). Síndico e morador não passam por esta regra.
 */
const agora = new Date('2026-12-09T13:00:00Z');
const linha = (extra: object) => ({
  id_condominio: 1, papel: 'zelador', ordem: 0, emergencia: 1, condominio: 1, sem_resposta: 0,
  alarmes: 1, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: 1, ...extra,
});

function montar(portaria: Array<{ login: string; ativo: number }>) {
  limparCacheLoginPortariaDesativado();
  const { prisma } = criarBancoFalso({
    users: [
      { id: 60, name: 'Zelador Caio', login: 'caio@x', email: 'caio@x' },
      { id: 61, name: 'Porteira Duda', login: 'duda@x', email: 'duda@x' },
      { id: 62, name: 'Morador Edu', login: 'edu@x', email: 'edu@x' },
    ],
    sindicos_Condominios: [],
    funcionarios: [
      { id: 1, id_user: 60, id_condominio: 1 },
      { id: 2, id_user: 61, id_condominio: 1 },
    ],
    funcionarios_Portaria: portaria.map((p, i) => ({ id: i + 1, id_condominio: 1, login: p.login, email: p.login, ativo: p.ativo })),
    apartamentos: [{ id: 10, id_condominio: 1, bloco: null, apto: '1' }],
    // Edu é morador e TAMBÉM tem login de portaria desativado: como morador, segue valendo.
    apartamentos_Users: [{ id: 1, id_apto: 10, id_user: 62 }],
    portaria_Responsaveis: [
      linha({ id: 1, id_user: 60, ordem: 1 }),
      linha({ id: 2, id_user: 61, ordem: 2 }),
      linha({ id: 3, id_user: 62, ordem: 3, papel: 'morador' }),
    ],
  });
  return new ResponsaveisService(prisma as any);
}

describe('Responsáveis de plantão: login de portaria desativado', () => {
  afterEach(() => limparCacheLoginPortariaDesativado());

  it('funcionário desativado não é chamado; o ativo e o morador seguem', async () => {
    const s = montar([
      { login: 'caio@x', ativo: 1 },
      { login: 'duda@x', ativo: 0 },
      { login: 'edu@x', ativo: 0 },
    ]);
    const r = await s.daHora(1, 'emergencia', agora);
    expect(r.map((x) => x.idUser)).toEqual([60, 62]);
  });

  it('o console mostra o desativado como sem vínculo', async () => {
    const s = montar([{ login: 'duda@x', ativo: 0 }]);
    const lista = (await s.listar(1)).itens;
    expect(lista.find((l: any) => l.id_user === 61)?.sem_vinculo).toBe(true);
    expect(lista.find((l: any) => l.id_user === 60)?.sem_vinculo).toBe(false);
  });

  it('temVinculo confere a pessoa na hora (usado no atender/abrir da IA e no alarme)', async () => {
    const s = montar([{ login: 'duda@x', ativo: 0 }]);
    expect(await s.temVinculo(1, 60)).toBe(true);
    expect(await s.temVinculo(1, 61)).toBe(false);
    expect(await s.temVinculo(2, 60)).toBe(false);
  });
});
