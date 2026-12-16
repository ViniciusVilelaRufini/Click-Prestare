import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';

// Quarta 10h em Brasília.
const agora = new Date('2026-12-09T13:00:00Z');

const users = [
  { id: 50, name: 'Síndica Ana', is_sindico: 1 },
  { id: 51, name: 'Síndico Beto', is_sindico: 1 },
  { id: 52, name: 'Síndico de outro', is_sindico: 1 },
  // Revisão final F2/F10: vínculo antigo em Sindicos_Condominios, mas não é mais síndico.
  { id: 53, name: 'Ex-síndico', is_sindico: 0 },
  { id: 60, name: 'Zelador Caio' },
  { id: 61, name: 'Sub Dani' },
  { id: 62, name: null },
  { id: 63, name: 'Ex-zelador' },
  { id: 64, name: 'Ex-morador' },
];
const linha = (extra: object) => ({
  id_condominio: 1, papel: 'zelador', ordem: 0, emergencia: 1, condominio: 1, sem_resposta: 0,
  alarmes: 1, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: 1, ...extra,
});

function montar(linhas: object[]) {
  const { prisma } = criarBancoFalso({
    users,
    sindicos_Condominios: [
      { id: 1, id_user: 50, id_condominio: 1 },
      { id: 2, id_user: 51, id_condominio: 1 },
      { id: 3, id_user: 52, id_condominio: 2 },
      { id: 4, id_user: 53, id_condominio: 1 },
    ],
    // Vínculo atual de quem está na lista (revisão final F1/F11): 63 e 64 perderam o deles.
    funcionarios: [
      { id: 1, id_user: 60, id_condominio: 1, nome: 'Caio' },
      { id: 2, id_user: 63, id_condominio: 2, nome: 'Ex-zelador (hoje em outro prédio)' },
    ],
    apartamentos: [
      { id: 10, id_condominio: 1, bloco: null, apto: '1' },
      { id: 20, id_condominio: 2, bloco: null, apto: '9' },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 10, id_user: 61 },
      { id: 2, id_apto: 10, id_user: 62 },
      { id: 3, id_apto: 20, id_user: 64 },
    ],
    portaria_Responsaveis: linhas,
  });
  return new ResponsaveisService(prisma as any);
}

describe('ResponsaveisService.sindicosDoCondominio', () => {
  it('sindicosDoCondominio exige is_sindico=1', async () => {
    const s = montar([{ id_user: 60, papel: 'zelador' }]);
    const r = await s.sindicosDoCondominio(1);
    // 53 tem o vínculo antigo mas is_sindico=0; 52 é síndico de outro condomínio.
    expect(r.map((u) => u.id).sort()).toEqual([50, 51]);
    expect(r.find((u) => u.id === 50)).toEqual({ id: 50, name: 'Síndica Ana' });
  });

  it('condomínio sem síndico devolve lista vazia', async () => {
    expect(await montar([]).sindicosDoCondominio(99)).toEqual([]);
  });
});

describe('ResponsaveisService.daHora', () => {
  it('sem configuração, os síndicos do condomínio atendem', async () => {
    const s = montar([]);
    const r = await s.daHora(1, 'emergencia', agora);
    expect(r.map((x) => x.idUser)).toEqual([50, 51]);
    expect(r[0]).toEqual({ idUser: 50, nome: 'Síndica Ana', papel: 'sindico' });
    expect(await s.configurado(1)).toBe(false);
  });

  it('sem configuração, "sem resposta" não chama ninguém', async () => {
    expect(await montar([]).daHora(1, 'sem_resposta', agora)).toEqual([]);
  });

  it('com linhas, filtra por ativo, motivo e horário, na ordem', async () => {
    const s = montar([
      linha({ id: 1, id_user: 61, papel: 'subsindico', ordem: 2 }),
      linha({ id: 2, id_user: 60, ordem: 1 }),
      linha({ id: 3, id_user: 50, ordem: 0, ativo: 0 }),
      linha({ id: 4, id_user: 51, ordem: 0, emergencia: 0 }),
      linha({ id: 5, id_user: 62, ordem: 3, hora_inicio: '22:00', hora_fim: '06:00' }),
    ]);
    const r = await s.daHora(1, 'emergencia', agora);
    expect(r.map((x) => x.idUser)).toEqual([60, 61]);
    expect(await s.configurado(1)).toBe(true);
  });

  it('nome vazio vira "Responsável"', async () => {
    const r = await montar([linha({ id: 1, id_user: 62 })]).daHora(1, 'alarmes', agora);
    expect(r[0].nome).toBe('Responsável');
  });

  it('todas inativas: lista vazia, não volta ao padrão dos síndicos', async () => {
    const s = montar([linha({ id: 1, id_user: 60, ativo: 0 })]);
    expect(await s.daHora(1, 'emergencia', agora)).toEqual([]);
  });

  it('ex-síndico (is_sindico 0 com vínculo antigo) fica fora do padrão', async () => {
    const r = await montar([]).daHora(1, 'alarmes', agora);
    expect(r.map((x) => x.idUser)).not.toContain(53);
  });

  it('quem perdeu o vínculo com o condomínio depois de salvo não é chamado (ex-zelador, ex-morador, ex-síndico)', async () => {
    const s = montar([
      linha({ id: 1, id_user: 63, ordem: 0 }),
      linha({ id: 2, id_user: 64, papel: 'outro', ordem: 1 }),
      linha({ id: 3, id_user: 53, papel: 'sindico', ordem: 2 }),
      linha({ id: 4, id_user: 60, ordem: 3 }),
      linha({ id: 5, id_user: 51, papel: 'sindico', ordem: 4 }),
    ]);
    expect((await s.daHora(1, 'emergencia', agora)).map((x) => x.idUser)).toEqual([60, 51]);
  });

  it('linhas de outro condomínio não contam', async () => {
    const s = montar([linha({ id: 1, id_user: 60, id_condominio: 2 })]);
    expect((await s.daHora(1, 'emergencia', agora)).map((x) => x.idUser)).toEqual([50, 51]);
  });
});
