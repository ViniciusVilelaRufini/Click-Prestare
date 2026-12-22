import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { OcorrenciasApi } from '../../ocorrencias/ocorrencias.service';
import { ConfirmService } from '../../shared/confirm.service';
import { ToastService } from '../../shared/toast.service';
import { AvisosMonitoramentoComponent } from './avisos-monitoramento.component';
import { AvisosMonitoramentoService } from './avisos.service';
import { CamerasAvisosComponent, resumoDasRegras } from './cameras-avisos.component';
import { VigiaService } from './vigia.service';

const aviso = (id: number, extra: any = {}) => ({ id, texto: 'Pessoa em Piscina (fechada desde 22:00)', camera_nome: 'Piscina', foto: null, situacao: 'aberto', criado_em: '2026-12-23T02:42:00Z', resolvido_por: null, ...extra });
const camera = (extra: any = {}) => ({ id: 3, tipo: 'ip', nome: 'Piscina', fabricante: 'dahua', canal: 1, id_area_social: 7, area_nome: 'Piscina', avisar_parado: 1, parado_seg: 120, parado_de: '22:00', parado_ate: '06:00', avisar_sem_imagem: 1, avisar_carona: 0, id_device_passagem: null, sem_imagem_desde: null, visto_em: new Date().toISOString(), ip: '10.0.0.9', porta: 80, api_user: 'admin', tem_senha: true, ...extra });

const svc = {
  abertos: signal<any[]>([]), cadastro: signal<any>(null), versao: signal(0),
  iniciar: jest.fn(), parar: jest.fn(), resolver: jest.fn(), salvarCamera: jest.fn(), removerCamera: jest.fn(), historico: jest.fn(async () => [aviso(1, { situacao: 'ok', resolvido_por: 'Ana' })]),
};
const vigia = { iniciar: jest.fn(), parar: jest.fn(), ligadas: signal<string[]>([]) };
const toast = { show: jest.fn() };
const info = signal<any>({ id_condominio: 5 });
const respirar = () => new Promise((r) => setTimeout(r));

function montar(c: any) {
  TestBed.configureTestingModule({
    imports: [c],
    providers: [
      { provide: AvisosMonitoramentoService, useValue: svc }, { provide: VigiaService, useValue: vigia }, { provide: ToastService, useValue: toast },
      { provide: AuthService, useValue: { porteiroInfo: info } },
      { provide: OcorrenciasApi, useValue: { categorias: () => of([{ id: 4, nome: 'Segurança' }]) } },
      { provide: ConfirmService, useValue: { ask: async () => true, state: () => null } },
    ],
  });
  const f = TestBed.createComponent<any>(c);
  f.detectChanges();
  const el: HTMLElement = f.nativeElement;
  const q = (t: string) => el.querySelector<HTMLElement>(`[data-teste=${t}]`);
  const clicar = async (t: string) => { q(t)!.click(); await respirar(); f.detectChanges(); };
  const escolher = (t: string, valor: string, evento = 'change') => { const e = q(t) as HTMLInputElement; e.value = valor; e.dispatchEvent(new Event(evento)); f.detectChanges(); };
  return { f, el, q, clicar, escolher };
}
beforeEach(() => {
  jest.clearAllMocks();
  svc.abertos.set([]);
  svc.cadastro.set(null);
  svc.resolver.mockResolvedValue(undefined);
  svc.salvarCamera.mockResolvedValue(undefined);
});

describe('AvisosMonitoramentoComponent', () => {
  it('resolver um aviso não fecha o registro que está sendo escrito em outro', async () => {
    const { f, el, q } = montar(AvisosMonitoramentoComponent);
    svc.abertos.set([aviso(1), aviso(2)]);
    f.detectChanges();
    q('registrar')!.click();
    await respirar();
    f.detectChanges();
    el.querySelectorAll('[data-teste=aviso]')[1].querySelector<HTMLElement>('[data-teste=tudo-certo]')!.click();
    await respirar();
    f.detectChanges();
    expect(svc.resolver).toHaveBeenCalledWith(2, { acao: 'ok' });
    expect(q('categoria')).toBeTruthy();
  });

  it('sem aviso não ocupa a tela; mostra três e diz quantos faltam', () => {
    const { f, el, q } = montar(AvisosMonitoramentoComponent);
    expect(el.textContent!.trim()).toBe('');
    svc.abertos.set([1, 2, 3, 4, 5].map((i) => aviso(i)));
    f.detectChanges();
    expect(el.querySelectorAll('[data-teste=aviso]')).toHaveLength(3);
    expect(q('mais-avisos')!.textContent).toContain('Mais 2');
    expect(q('pilha')!.className).toContain('var(--avisos-interfone,0px)'); // abaixo dos avisos do interfone
    expect(el.textContent).toContain('23:42 · Piscina');
  });

  it('está tudo certo resolve; se outro resolveu antes, conta quem foi', async () => {
    svc.abertos.set([aviso(1)]);
    const { clicar } = montar(AvisosMonitoramentoComponent);
    await clicar('tudo-certo');
    expect(svc.resolver).toHaveBeenCalledWith(1, { acao: 'ok' });
    svc.resolver.mockRejectedValueOnce({ error: { message: 'Este aviso já foi resolvido por Ana.' } });
    await clicar('tudo-certo');
    expect(toast.show).toHaveBeenCalledWith('Este aviso já foi resolvido por Ana.', 'error', 5000);
  });

  it('ocorrência só com categoria', async () => {
    svc.abertos.set([aviso(1)]);
    const { clicar, escolher, q } = montar(AvisosMonitoramentoComponent);
    await clicar('registrar');
    expect((q('confirmar-ocorrencia') as HTMLButtonElement).disabled).toBe(true);
    escolher('categoria', '4');
    await clicar('confirmar-ocorrencia');
    expect(svc.resolver).toHaveBeenCalledWith(1, { acao: 'ocorrencia', tipo: 4, descricao: 'Pessoa em Piscina (fechada desde 22:00) (Piscina)' });
  });

  it('troca de condomínio recomeça; sair para tudo', () => {
    const { f } = montar(AvisosMonitoramentoComponent);
    expect(svc.iniciar).toHaveBeenCalledTimes(1);
    info.set({ id_condominio: 6 });
    f.detectChanges();
    expect(svc.iniciar).toHaveBeenCalledTimes(2);
    f.destroy();
    expect(svc.parar).toHaveBeenCalled();
    expect(vigia.parar).toHaveBeenCalled();
  });
});

describe('CamerasAvisosComponent', () => {
  const cad = (pode_editar: boolean, cameras: any[] = [camera()]) => ({ pode_editar, cameras, areas: [{ id: 7, nome: 'Piscina' }], faciais: [] });

  it('API antiga (sem cadastro): não mostra nada', () => {
    expect(montar(CamerasAvisosComponent).el.textContent!.trim()).toBe('');
  });

  it('porteiro vê as regras e o histórico, sem configurar', async () => {
    svc.cadastro.set(cad(false));
    const { f, q, el } = montar(CamerasAvisosComponent);
    await respirar();
    f.detectChanges();
    expect(q('cameras')!.textContent).toContain('Avisa: pessoa em Piscina fora do horário; alguém parado por 2 min, das 22:00 às 06:00; câmera sem imagem');
    expect(q('cameras')!.textContent).toContain('Vigia ligada, 24 horas');
    expect(q('historico')!.textContent).toContain('Tudo certo (Ana)');
    expect(q('nova-camera')).toBeNull();
    expect(el.textContent).not.toContain('Configurar');
  });

  it('estado da câmera IP é honesto', () => {
    svc.cadastro.set(cad(false, [camera({ visto_em: null }), camera({ id: 4, visto_em: '2026-01-01T00:00:00Z' }), camera({ id: 5, sem_imagem_desde: '2026-01-01T00:00:00Z' })]));
    const t = montar(CamerasAvisosComponent).q('cameras')!.textContent!;
    for (const x of ['Esperando o agente', 'Sem notícia do agente', 'Sem imagem']) expect(t).toContain(x);
  });

  it('síndico cadastra câmera IP; o erro da API aparece no formulário', async () => {
    svc.cadastro.set(cad(true, []));
    const { clicar, escolher, q } = montar(CamerasAvisosComponent);
    await clicar('nova-camera');
    escolher('nome', 'Garagem', 'input');
    escolher('ip', ' 192.168.0.50 ', 'input');
    escolher('senha', 'abc', 'input');
    escolher('area', '7');
    svc.salvarCamera.mockRejectedValueOnce({ error: { message: 'IP inválido.' } });
    await clicar('salvar');
    expect(q('erro')!.textContent).toContain('IP inválido.');
    await clicar('salvar');
    expect(svc.salvarCamera).toHaveBeenLastCalledWith(null, expect.objectContaining({ tipo: 'ip', nome: 'Garagem', ip: '192.168.0.50', porta: 80, api_password: 'abc', id_area_social: 7, avisar_sem_imagem: true, avisar_parado: false }));
    expect(q('salvar')).toBeNull();
  });

  it('editar sem mexer na senha não manda senha', async () => {
    svc.cadastro.set(cad(true));
    const { el, clicar, f } = montar(CamerasAvisosComponent);
    el.querySelector<HTMLButtonElement>('[aria-label="Configurar Piscina"]')!.click();
    f.detectChanges();
    await clicar('salvar');
    const [id, dados] = svc.salvarCamera.mock.calls[0];
    expect(id).toBe(3);
    expect(dados).not.toHaveProperty('api_password');
    expect(dados).toMatchObject({ id_area_social: 7, avisar_parado: true, parado_seg: 120 });
  });

  it('resumo', () => {
    expect(resumoDasRegras(null)).toBe('Sem avisos configurados');
    expect(resumoDasRegras(camera({ area_nome: null, avisar_sem_imagem: 0, parado_seg: 90, parado_de: '00:00', parado_ate: '00:00' }))).toBe('Avisa: alguém parado por 90 s');
  });
});
