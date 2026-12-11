import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { estadoDoAlarme } from './alarme-estado';
import { ResponsaveisService } from './responsaveis.service';

const linha = (id: number, id_user: number) => ({
  id, id_condominio: 1, id_user, papel: 'zelador', ordem: id, emergencia: 1, condominio: 1, sem_resposta: 0,
  alarmes: 1, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: 1,
});
const aparelho = (id: number, id_user: number, alarme_versao: number, alarme_pronto: number) => ({
  id, id_user, fcm_token: `f${id}`, plataforma: 'android', alarme_versao, alarme_pronto, alarme_critico: 0,
});

function montar(linhas: object[], aparelhos: object[]) {
  const { prisma } = criarBancoFalso({
    users: [
      { id: 50, name: 'Síndica Ana', is_sindico: 1 },
      { id: 60, name: 'Pronto' },
      { id: 61, name: 'Sem permissão' },
      { id: 62, name: 'App antigo' },
      { id: 63, name: 'Sem app' },
    ],
    sindicos_Condominios: [{ id: 1, id_user: 50, id_condominio: 1 }],
    funcionarios: [60, 61, 62, 63].map((u, i) => ({ id: i + 1, id_user: u, id_condominio: 1, nome: `F${u}` })),
    portaria_Responsaveis: linhas,
    users_Devices: aparelhos,
  });
  return new ResponsaveisService(prisma as any);
}

describe('estadoDoAlarme (de Users_Devices)', () => {
  it('algum aparelho com alarme_versao>=1 e pronto → pronto', () => {
    expect(estadoDoAlarme([{ alarme_versao: 0, alarme_pronto: 0 }, { alarme_versao: 1, alarme_pronto: 1 }])).toBe('pronto');
  });
  it('alarme_versao>=1 sem pronto → falta_permissao', () => {
    expect(estadoDoAlarme([{ alarme_versao: 1, alarme_pronto: 0 }, { alarme_versao: 0, alarme_pronto: 0 }])).toBe('falta_permissao');
  });
  it('só aparelho sem alarme (versão 0) → app_antigo', () => {
    expect(estadoDoAlarme([{ alarme_versao: 0, alarme_pronto: 1 }])).toBe('app_antigo');
  });
  it('nenhum aparelho → sem_app', () => {
    expect(estadoDoAlarme([])).toBe('sem_app');
  });
});

describe('ResponsaveisService.listar — alarme_estado por responsável', () => {
  it('cada item da lista traz o estado do alarme do aparelho', async () => {
    const s = montar(
      [linha(1, 60), linha(2, 61), linha(3, 62), linha(4, 63)],
      [aparelho(1, 60, 1, 1), aparelho(2, 61, 1, 0), aparelho(3, 62, 0, 0), aparelho(4, 99, 1, 1)],
    );
    const r = await s.listar(1);
    expect(r.itens.map((i) => [i.id_user, i.alarme_estado])).toEqual([
      [60, 'pronto'],
      [61, 'falta_permissao'],
      [62, 'app_antigo'],
      [63, 'sem_app'],
    ]);
  });

  it('o padrão (síndicos) também traz o estado', async () => {
    const r = await montar([], [aparelho(1, 50, 1, 1)]).listar(1);
    expect(r.padrao).toEqual([{ idUser: 50, nome: 'Síndica Ana', papel: 'sindico', alarme_estado: 'pronto' }]);
  });
});
