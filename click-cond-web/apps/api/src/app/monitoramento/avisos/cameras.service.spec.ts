import { CamerasService } from './cameras.service';

const user = { nome: 'Síndico' } as any;
const nova = { tipo: 'ip', nome: ' Piscina ', fabricante: 'dahua', ip: '192.168.0.20', porta: 80, api_user: 'admin', api_password: 'segredo' };

function montar(existentes: any[] = []) {
  process.env['FACIAL_CRED_KEY'] = 'chave-de-teste';
  const linhas = [...existentes];
  const prisma: any = {
    monitoramento_Cameras: {
      findMany: jest.fn(async () => linhas),
      findFirst: jest.fn(async ({ where }: any) => linhas.find((l) => l.id === where.id && l.id_condominio === where.id_condominio) ?? null),
      create: jest.fn(async ({ data }: any) => { const l = { id: linhas.length + 1, ...data }; linhas.push(l); return l; }),
      updateMany: jest.fn(async ({ where, data }: any) => Object.assign(linhas.find((l) => l.id === where.id), data)),
      deleteMany: jest.fn(),
    },
    monitoramento_Avisos: { updateMany: jest.fn() },
    areas_Sociais: { findFirst: jest.fn(async ({ where }: any) => (where.id === 7 && where.id_condominio === 5 ? { id: 7 } : null)) },
    facial_Devices: { findFirst: jest.fn(async () => null) },
    $transaction: jest.fn(async (l: any[]) => Promise.all(l)),
  };
  const auditoria = { registrar: jest.fn() };
  return { s: new CamerasService(prisma, auditoria as any), linhas, prisma, auditoria };
}

describe('CamerasService', () => {
  it('guarda a senha cifrada, não mostra a ninguém e entrega aberta só ao agente', async () => {
    const { s, linhas, auditoria } = montar();
    await s.criar(5, nova, user);
    expect(linhas[0]).toMatchObject({ nome: 'Piscina', id_condominio: 5, avisar_sem_imagem: 1 });
    expect(linhas[0].api_password).toMatch(/^enc:v1:/);
    const sindico = await s.listar(5, true);
    expect(sindico[0]).toMatchObject({ ip: '192.168.0.20', tem_senha: true });
    const portaria = await s.listar(5, false);
    expect(portaria[0]).not.toHaveProperty('ip');
    expect(portaria[0]).not.toHaveProperty('api_user');
    expect(JSON.stringify([sindico, portaria, auditoria.registrar.mock.calls])).not.toMatch(/segredo|enc:v1|api_password/);
    expect((await s.paraAgente(5))[0]).toMatchObject({ ip: '192.168.0.20', api_password: 'segredo' });
  });

  it('editar sem senha mantém a gravada, e só muda o que veio', async () => {
    const { s, linhas, prisma } = montar();
    await s.criar(5, nova, user);
    const antes = linhas[0].api_password;
    await s.editar(5, 1, { avisar_parado: true, parado_seg: 180, api_password: '' }, user);
    expect(prisma.monitoramento_Cameras.updateMany.mock.calls[0][0].data).toEqual({ avisar_parado: 1, parado_seg: 180 });
    expect(linhas[0].api_password).toBe(antes);
  });

  it.each([
    [{ ...nova, tipo: 'drone' }, 'Tipo de câmera'],
    [{ ...nova, nome: ' ' }, 'nome'],
    [{ ...nova, fabricante: 'outra' }, 'marca'],
    [{ ...nova, ip: '127.0.0.1' }, 'loopback'],
    [{ ...nova, ip: '169.254.169.254' }, 'link-local'],
    [{ ...nova, ip: undefined }, 'IP'],
    [{ ...nova, parado_seg: 5 }, '30 segundos'],
    [{ ...nova, parado_de: '25:00' }, 'Horário'],
    [{ ...nova, id_area_social: 8 }, 'Área não encontrada'],
    [{ ...nova, id_device_passagem: 1 }, 'Facial não encontrado'],
    [null, 'inválidos'],
  ])('recusa %j', async (c, erro) => {
    await expect(montar().s.criar(5, c, user)).rejects.toThrow(erro);
  });

  it('uma webcam por condomínio; câmera de outro condomínio não existe', async () => {
    const { s } = montar([{ id: 1, id_condominio: 5, tipo: 'webcam', nome: 'Webcam' }]);
    await expect(s.criar(5, { tipo: 'webcam', nome: 'Outra' }, user)).rejects.toThrow('já está cadastrada');
    await expect(s.editar(6, 1, { nome: 'x' }, user)).rejects.toThrow('não encontrada');
    await expect(s.remover(6, 1, user)).rejects.toThrow('não encontrada');
  });
});
