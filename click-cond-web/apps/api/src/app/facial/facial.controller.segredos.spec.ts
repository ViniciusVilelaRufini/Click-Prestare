import { semSegredosDoDispositivo } from './facial.controller';

/**
 * A senha SIP do terminal (interfone_senha) nunca sai na listagem, nem para o
 * síndico: a tela só precisa saber se há uma gravada (tem_interfone_senha).
 */
describe('semSegredosDoDispositivo', () => {
  const porteiro = { sub: 3, id_condominio: 1, tipo_sub: 'funcionario_portaria' } as any;
  const sindico = { sub: 1, id_condominio: 1, typeAccess: 'Sindico' } as any;
  const dispositivo = () => ({
    id: 5,
    tipo: 'facial',
    nome: 'T',
    interfone_senha: 'senha-sip-24-caracteres!',
    token_entrega: 'tok-entrega',
    webhook_token: 'wh',
    api_password: 'x',
    api_user: 'u',
  });

  it('porteiro: sem senha SIP nem token de entrega, só o indicador', () => {
    const r: any = semSegredosDoDispositivo(dispositivo(), porteiro);
    expect(r.interfone_senha).toBeUndefined();
    expect(r.token_entrega).toBeUndefined();
    expect(r.tem_interfone_senha).toBe(true);
  });

  it('porteiro: sem credenciais do aparelho', () => {
    const r: any = semSegredosDoDispositivo(dispositivo(), porteiro);
    expect(r.api_password).toBeUndefined();
    expect(r.api_user).toBeUndefined();
    expect(r.webhook_token).toBeUndefined();
  });

  it('síndico: nunca recebe a senha SIP, mas mantém as credenciais do aparelho', () => {
    const r: any = semSegredosDoDispositivo(dispositivo(), sindico);
    expect(r.interfone_senha).toBeUndefined();
    expect(r.tem_interfone_senha).toBe(true);
    expect(r.api_password).toBe('x');
  });

  it('sem senha gravada, tem_interfone_senha é false', () => {
    const r: any = semSegredosDoDispositivo({ ...dispositivo(), interfone_senha: null }, sindico);
    expect(r.tem_interfone_senha).toBe(false);
  });

  it('guarita continua com tem_palavra', () => {
    const r: any = semSegredosDoDispositivo({ ...dispositivo(), tipo: 'guarita' }, sindico);
    expect(r.api_password).toBeUndefined();
    expect(r.tem_palavra).toBe(true);
  });
});
