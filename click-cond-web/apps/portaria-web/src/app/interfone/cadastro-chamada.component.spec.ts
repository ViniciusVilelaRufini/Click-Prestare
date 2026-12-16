import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { EventoChamada, InterfoneApi, PessoaParaCadastro } from './interfone.api';
import { InterfoneStore, PreCadastroChamada } from './interfone.store';
import { CadastroChamadaComponent, mascaraCpf } from './cadastro-chamada.component';
import { SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import { CHAMADA_FACIAL, CHAMADA_PORTARIA, InterfoneApiStub, RealtimeStub, SipVozFalso, ToqueFalso } from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const PORTEIRO = jwt({ sub: 3, id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

const APTOS = [
  { id: 100, bloco: 'A', apto: '106', fracao: null, id_condominio: 1 },
  { id: 101, bloco: 'A', apto: '107', fracao: null, id_condominio: 1 },
];

describe('CadastroChamadaComponent', () => {
  let api: InterfoneApiStub;
  let rt: RealtimeStub;
  let sip: SipVozFalso;
  let store: InterfoneStore;
  let aptos: { list: jest.Mock };

  async function render(chamada: EventoChamada = CHAMADA_FACIAL) {
    aptos = { list: jest.fn(() => of(APTOS)) };
    TestBed.configureTestingModule({
      imports: [CadastroChamadaComponent],
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
        { provide: ApartamentosApi, useValue: aptos },
      ],
    });
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store = TestBed.inject(InterfoneStore);
    store.iniciar();
    rt.emitir('interfone:chamada', chamada);
    await store.atender(chamada.id);
    sip.ultima!.atender();
    const fixture = TestBed.createComponent(CadastroChamadaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends HTMLElement>(teste: string) => el.querySelector(`[data-teste="${teste}"]`) as T | null;
    const botao = (texto: string) =>
      (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().toUpperCase() === texto.toUpperCase()) ??
        null) as HTMLButtonElement | null;
    const digitar = async (teste: string, valor: string) => {
      const i = q<HTMLInputElement>(teste)!;
      i.value = valor;
      i.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const estavel = () => fixture.whenStable();
    return { fixture, el, q, botao, digitar, estavel };
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('máscara do CPF: 000.000.000-00', () => {
    expect(mascaraCpf('52998224725')).toBe('529.982.247-25');
    expect(mascaraCpf('5299')).toBe('529.9');
    expect(mascaraCpf('529.982.247-2599')).toBe('529.982.247-25');
    expect(mascaraCpf('')).toBe('');
  });

  it('sugestão preenche nome e CPF com a marca "ouvido pela IA — confira"', async () => {
    const { q, estavel } = await render();
    expect(q('marca-nome')).toBeNull();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica Lima', cpf: '52998224725' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Lima');
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('529.982.247-25');
    expect(q('marca-nome')!.textContent).toContain('ouvido pela IA — confira');
    expect(q('marca-cpf')!.textContent).toContain('ouvido pela IA — confira');
    // Campo ainda marcado recebe a sugestão nova.
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica Lima Souza' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Lima Souza');
    expect(q('marca-nome')).not.toBeNull();
  });

  it('campo editado pelo porteiro não é sobrescrito pela sugestão seguinte e perde a marca', async () => {
    const { q, digitar, estavel } = await render();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
    await estavel();
    await digitar('campo-nome', 'Erika Lima');
    expect(q('marca-nome')).toBeNull();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica Souza' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Erika Lima');
    expect(q('marca-nome')).toBeNull();
    // Repetida (a API reenvia a cada janela): continua igual.
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica Souza' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Erika Lima');
    expect(q('marca-nome')).toBeNull();
  });

  it('"Confirmar" tira a marca e a sugestão seguinte não troca o campo confirmado', async () => {
    const { q, estavel } = await render();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
    await estavel();
    q<HTMLButtonElement>('confirmar-nome')!.click();
    await estavel();
    expect(q('marca-nome')).toBeNull();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Outro Nome' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica');
    expect(q('marca-nome')).toBeNull();
  });

  it('estados da escuta: "IA ouvindo", "escuta indisponível", "escuta encerrada"; sem estado, nada', async () => {
    const { q, estavel } = await render();
    expect(q('escuta')).toBeNull();
    rt.emitir('interfone:escuta', { id: 41, estado: 'ouvindo' });
    await estavel();
    expect(q('escuta')!.textContent?.trim()).toBe('IA ouvindo');
    rt.emitir('interfone:escuta', { id: 41, estado: 'indisponivel' });
    await estavel();
    expect(q('escuta')!.textContent?.trim()).toBe('escuta indisponível');
    rt.emitir('interfone:escuta', { id: 41, estado: 'encerrada' });
    await estavel();
    expect(q('escuta')!.textContent?.trim()).toBe('escuta encerrada');
  });

  it('consentimento desmarcado por padrão; corpo enviado com consentimento_rosto false', async () => {
    const { el, q, botao, digitar, estavel } = await render();
    const caixa = q<HTMLInputElement>('consentimento')!;
    expect(caixa.checked).toBe(false);
    expect(el.textContent).toContain('Visitante autorizou o rosto');
    expect(el.textContent).toContain('Só marque se a pessoa tem 18 anos ou mais.');
    await digitar('campo-nome', 'Érica Lima');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).toHaveBeenCalledWith(41, {
      nome: 'Érica Lima',
      cpf: null,
      tipo: 'visita',
      id_apartamento: null,
      consentimento_rosto: false,
      abrir: false,
      assistido: { nome: false, cpf: false },
      foto_nova: false,
      confirmou_mesma_pessoa: false,
    });
  });

  it('consentimento marcado vai true', async () => {
    const { q, botao, digitar, estavel } = await render();
    await digitar('campo-nome', 'Érica Lima');
    const caixa = q<HTMLInputElement>('consentimento')!;
    caixa.checked = true;
    caixa.dispatchEvent(new Event('change'));
    await estavel();
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ consentimento_rosto: true });
  });

  it('"Cadastrar e abrir portão" envia abrir: true; fica desabilitado depois do fim da chamada; "Cadastrar" continua', async () => {
    const { botao, digitar, estavel, el } = await render();
    api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'pessoa_bloqueada' }) as never);
    await digitar('campo-nome', 'Érica Lima');
    expect(botao('Cadastrar e abrir portão')!.disabled).toBe(false);
    expect(botao('Cadastrar e abrir portão')!.closest('[data-tela-bloqueado]')).not.toBeNull(); // a Prestare vendo a tela não abre portão
    expect(botao('Cadastrar')!.closest('[data-tela-bloqueado]')).toBeNull(); // só cadastrar não abre nada
    botao('Cadastrar e abrir portão')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ abrir: true });

    sip.ultima!.acabar({ atendida: true });
    await estavel();
    expect(store.cadastro()).not.toBeNull();
    expect(botao('Cadastrar e abrir portão')!.disabled).toBe(true);
    expect(botao('Cadastrar')!.disabled).toBe(false);
    expect(el.textContent).toContain('A chamada terminou');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).toHaveBeenLastCalledWith(41, expect.objectContaining({ abrir: false, nome: 'Érica Lima' }));
  });

  it('sem nada digitado o formulário fecha no fim da chamada; com o CPF digitado, fica', async () => {
    const r1 = await render();
    sip.ultima!.acabar({ atendida: true });
    await r1.estavel();
    expect(store.cadastro()).toBeNull();
    expect(r1.q('cadastro-chamada')).toBeNull();
    store.parar();
    TestBed.resetTestingModule();

    const { q, digitar, estavel } = await render();
    await digitar('campo-cpf', '529');
    sip.ultima!.acabar({ atendida: true });
    await estavel();
    expect(q('cadastro-chamada')).not.toBeNull();
  });

  it('facial_portaria exige unidade escolhida antes de enviar; facial_unidade mostra a unidade da chamada', async () => {
    const r1 = await render();
    expect(r1.q('unidade-fixa')!.textContent).toContain('Bloco A · Apto 106');
    expect(r1.q('busca-unidade')).toBeNull();
    store.parar();
    TestBed.resetTestingModule();

    const { q, botao, digitar, estavel, el } = await render(CHAMADA_PORTARIA);
    expect(q('unidade-fixa')).toBeNull();
    await digitar('campo-nome', 'Érica Lima');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Escolha a unidade do visitante.');

    await digitar('busca-unidade', '1');
    await digitar('busca-unidade', '10');
    expect(aptos.list).not.toHaveBeenCalled(); // espera ~300 ms sem digitar
    await esperar(350);
    await estavel();
    expect(aptos.list).toHaveBeenCalledTimes(1);
    expect(aptos.list).toHaveBeenLastCalledWith('10');
    botao('Bloco A · Apto 107')!.click();
    await estavel();
    expect(q('unidade-escolhida')!.textContent).toContain('Bloco A · Apto 107');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).toHaveBeenCalledWith(43, expect.objectContaining({ id_apartamento: 101 }));
  });

  it('entrega: sem caixa de rosto e "Cadastrar" desabilitado', async () => {
    const { q, botao, digitar, estavel } = await render();
    botao('Entrega')!.click();
    await estavel();
    expect(q('consentimento')).toBeNull();
    expect(botao('Cadastrar')!.disabled).toBe(true);
    await digitar('campo-nome', 'iFood');
    botao('Encomenda (pacote)')!.click();
    await estavel();
    botao('Cadastrar e abrir portão')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ tipo: 'entrega', abrir: true, consentimento_rosto: false });
  });

  describe('entrega: Delivery ou Encomenda', () => {
    it('com Entrega aparecem os dois botões, nenhum marcado, e o texto de ajuda', async () => {
      const { el, botao, estavel } = await render();
      expect(botao('Delivery (comida)')).toBeNull();
      botao('Entrega')!.click();
      await estavel();
      expect(botao('Delivery (comida)')!.getAttribute('aria-pressed')).toBe('false');
      expect(botao('Encomenda (pacote)')!.getAttribute('aria-pressed')).toBe('false');
      expect(el.textContent).toContain('Delivery vai para a tela Delivery; Encomenda vai para Encomendas. Use "Cadastrar e abrir portão".');
    });

    it('sem escolha: mostra "Escolha Delivery ou Encomenda." e não cadastra', async () => {
      const { el, botao, digitar, estavel } = await render();
      botao('Entrega')!.click();
      await digitar('campo-nome', 'iFood');
      botao('Cadastrar e abrir portão')!.click();
      await estavel();
      expect(el.textContent).toContain('Escolha Delivery ou Encomenda.');
      expect(api.cadastrar).not.toHaveBeenCalled();
    });

    it('escolhendo Encomenda, o payload leva destino_entrega "encomenda"; Delivery marca só ele', async () => {
      const { botao, digitar, estavel } = await render();
      botao('Entrega')!.click();
      await digitar('campo-nome', 'Correios');
      botao('Delivery (comida)')!.click();
      await estavel();
      expect(botao('Delivery (comida)')!.getAttribute('aria-pressed')).toBe('true');
      botao('Encomenda (pacote)')!.click();
      await estavel();
      expect(botao('Delivery (comida)')!.getAttribute('aria-pressed')).toBe('false');
      botao('Cadastrar e abrir portão')!.click();
      await estavel();
      expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ tipo: 'entrega', abrir: true, destino_entrega: 'encomenda' });
    });

    it('trocar para Visita esconde a escolha e não manda destino_entrega', async () => {
      const { botao, digitar, estavel } = await render();
      botao('Entrega')!.click();
      await estavel();
      botao('Delivery (comida)')!.click();
      await estavel();
      botao('Visita')!.click();
      await estavel();
      await digitar('campo-nome', 'Maria');
      expect(botao('Delivery (comida)')).toBeNull();
      botao('Cadastrar')!.click();
      await estavel();
      expect(api.cadastrar.mock.calls[0][1]).not.toHaveProperty('destino_entrega');
    });

    it('outra chamada (novo cadastro no store) zera a escolha', async () => {
      const { botao, estavel } = await render();
      botao('Entrega')!.click();
      await estavel();
      botao('Delivery (comida)')!.click();
      await estavel();
      const atual = store.cadastro()!;
      store.cadastro.set({ ...atual, chamada: { ...atual.chamada, id: atual.chamada.id + 1 } });
      await estavel();
      botao('Entrega')!.click();
      await estavel();
      expect(botao('Delivery (comida)')!.getAttribute('aria-pressed')).toBe('false');
    });

    it('sair de Entrega e voltar descarta a escolha anterior', async () => {
      const { el, botao, digitar, estavel } = await render();
      botao('Entrega')!.click();
      await estavel();
      botao('Encomenda (pacote)')!.click();
      await estavel();
      botao('Visita')!.click();
      await estavel();
      botao('Entrega')!.click();
      await digitar('campo-nome', 'iFood');
      expect(botao('Encomenda (pacote)')!.getAttribute('aria-pressed')).toBe('false');
      botao('Cadastrar e abrir portão')!.click();
      await estavel();
      expect(el.textContent).toContain('Escolha Delivery ou Encomenda.');
      expect(api.cadastrar).not.toHaveBeenCalled();
    });
  });

  it('Prestador vai como tipo servico', async () => {
    const { botao, digitar, estavel } = await render();
    botao('Prestador')!.click();
    await digitar('campo-nome', 'José Eletricista');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ tipo: 'servico' });
  });

  it('assistido marca só os campos enviados com o valor sugerido', async () => {
    const { botao, digitar, estavel } = await render();
    rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica', cpf: '52998224725' });
    await estavel();
    await digitar('campo-nome', 'Erika');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({
      nome: 'Erika',
      cpf: '52998224725',
      assistido: { nome: false, cpf: true },
    });
  });

  it('nome curto ou CPF inválido não saem (e o CPF não aparece na mensagem)', async () => {
    const { el, botao, digitar, estavel } = await render();
    await digitar('campo-nome', 'É');
    botao('Cadastrar')!.click();
    await estavel();
    expect(el.textContent).toContain('Informe o nome do visitante.');
    await digitar('campo-nome', 'Érica Lima');
    await digitar('campo-cpf', '52998224726');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).not.toHaveBeenCalled();
    expect(el.textContent).toContain('CPF inválido. Confira os 11 números.');
    expect(store.erro() ?? '').not.toContain('529');
  });

  it('erro do cadastro aparece dentro do formulário logo depois de um aviso do painel ("Portão aberto.")', async () => {
    const { q, botao, digitar, estavel } = await render();
    store.abrir();
    await estavel();
    expect(store.aviso()).toBe('Portão aberto.');
    api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'pessoa_bloqueada' }) as never);
    await digitar('campo-nome', 'Érica Lima');
    botao('Cadastrar')!.click();
    await estavel();
    expect(q('mensagem-cadastro')!.textContent).toContain('Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico.');
    expect(botao('Cadastrar')).not.toBeNull(); // o formulário continua
  });

  it('cadastrado: o formulário mostra o PIN para o porteiro passar ao visitante e só o Fechar', async () => {
    const { q, botao, digitar, estavel } = await render();
    api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 9, pin: '123456', aberto: null }) as never);
    await digitar('campo-nome', 'Érica Lima');
    botao('Cadastrar')!.click();
    await estavel();
    expect(q('mensagem-cadastro')!.textContent).toContain('Visitante cadastrado. PIN: 123456');
    expect(botao('Cadastrar')).toBeNull();
    expect(q('campo-nome')).toBeNull();
    botao('Fechar')!.click();
    await estavel();
    expect(store.cadastro()).toBeNull();
    expect(api.pararEscuta).not.toHaveBeenCalled();
  });

  it('foto que volta depois de trocar de chamada não vira a prévia da chamada nova', async () => {
    const { q, botao, estavel } = await render();
    const resp = new Subject<{ ok: boolean; foto_url: string }>();
    api.foto.mockReturnValueOnce(resp as never);
    botao('Tirar foto')!.click();
    await estavel();
    store.encerrar();
    rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 44 });
    await store.atender(44);
    sip.ultima!.atender();
    await estavel();
    resp.next({ ok: true, foto_url: 'https://s3/da-41.jpg' });
    resp.complete();
    await esperar(0);
    await estavel();
    expect(store.cadastro()?.chamada.id).toBe(44);
    expect(q('previa-foto')).toBeNull();
  });

  it('formulário manual funciona sem nenhum evento de escuta', async () => {
    const { q, botao, digitar, estavel } = await render();
    expect(q('escuta')).toBeNull();
    await digitar('campo-nome', 'Érica Lima');
    await digitar('campo-cpf', '52998224725');
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('529.982.247-25');
    expect(q('marca-nome')).toBeNull();
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).toMatchObject({
      nome: 'Érica Lima',
      cpf: '52998224725',
      assistido: { nome: false, cpf: false },
    });
    expect(store.cadastro()?.concluido).toBe(true); // ok → resultado no formulário e fecha sozinho
  });

  it('"Tirar foto" mostra a prévia; "Fechar" fecha e para a escuta', async () => {
    const { q, botao, estavel } = await render();
    botao('Tirar foto')!.click();
    await estavel();
    await estavel();
    expect(api.foto).toHaveBeenCalledWith(41);
    expect(q<HTMLImageElement>('previa-foto')!.getAttribute('src')).toBe('https://s3/foto-nova.jpg');
    botao('Fechar')!.click();
    await estavel();
    expect(api.pararEscuta).toHaveBeenCalledWith(41);
    expect(store.cadastro()).toBeNull();
  });

  describe('cadastro encontrado pelo CPF (pedido do dono, 30/11)', () => {
    const ACHADA = { encontrada: true as const, nome: 'Vinicius Vilela Rufini', foto_url: 'https://s3/antiga.jpg?assinada=1', bloqueado: false, nome_bate: true };

    it('CPF válido digitado: consulta depois de parar de digitar e mostra o cadastro com a foto como prévia', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-cpf', '529.982.247-2');
      await digitar('campo-cpf', '529.982.247-25');
      expect(api.pessoaPeloCpf).not.toHaveBeenCalled();
      await esperar(450);
      await estavel();
      expect(api.pessoaPeloCpf).toHaveBeenCalledTimes(1);
      expect(api.pessoaPeloCpf).toHaveBeenCalledWith(41, '52998224725', '');
      expect(q('cadastro-encontrado')!.textContent).toContain('Cadastro encontrado');
      expect(q('cadastro-encontrado')!.textContent).toContain('Vinicius Vilela Rufini');
      expect(q<HTMLImageElement>('previa-foto')!.src).toBe('https://s3/antiga.jpg?assinada=1');
      // Nome vazio: recebe o nome do cadastro (sem nova consulta, sem aviso de nome).
      expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Vinicius Vilela Rufini');
      expect(q('aviso-bloqueado')).toBeNull();
      expect(q('aviso-nome')).toBeNull();
      await esperar(450);
      expect(api.pessoaPeloCpf).toHaveBeenCalledTimes(1);
    });

    it('CPF achado mas nome não confere (API manda nome vazio e sem foto): avisa para conferir o documento, sem "Cadastro encontrado:" vazio, e deixa cadastrar', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of({ encontrada: true as const, nome: '', foto_url: null, bloqueado: false, nome_bate: false }));
      await digitar('campo-nome', 'Fulano de Tal');
      await digitar('campo-cpf', '529.982.247-25');
      await esperar(450);
      await estavel();
      const caixa = q('cadastro-encontrado')!;
      expect(caixa.textContent).toContain('CPF já cadastrado com outro nome');
      expect(caixa.textContent).toContain('confira o documento');
      expect(caixa.textContent).not.toContain('Cadastro encontrado');
      expect(q('aviso-nome')).toBeNull(); // não há nome do cadastro para "usar"
      expect(q('usar-nome-cadastro')).toBeNull();
      expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Fulano de Tal');
      expect(q('previa-foto')).toBeNull();
    });

    it('revisão I4: CPF achado sem nome digitado (API manda nome vazio): pede o nome, sem dizer "outro nome"', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of({ encontrada: true as const, nome: '', foto_url: null, bloqueado: false, nome_bate: false }));
      await digitar('campo-cpf', '529.982.247-25');
      await esperar(450);
      await estavel();
      const caixa = q('cadastro-encontrado')!;
      expect(caixa.textContent).toContain('CPF já cadastrado — digite o nome para conferir');
      expect(caixa.textContent).not.toContain('outro nome');
    });

    it('revisão I4: porteiro digita só o CPF e a API revela o cadastro: nome e foto aparecem e o nome é preenchido', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of({ ...ACHADA, nome_bate: false }));
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(q('cadastro-encontrado')!.textContent).toContain('Cadastro encontrado: Vinicius Vilela Rufini');
      expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Vinicius Vilela Rufini');
    });

    it('nome digitado pelo porteiro nunca é trocado; "Usar o nome do cadastro" troca com um clique', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-nome', 'Vinicius Rufini');
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Vinicius Rufini');
      q<HTMLButtonElement>('usar-nome-cadastro')!.click();
      await estavel();
      expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Vinicius Vilela Rufini');
      expect(q('usar-nome-cadastro')).toBeNull();
    });

    it('CPF sugerido pela IA também consulta', async () => {
      const { q, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      rt.emitir('interfone:sugestao', { id: 41, cpf: '52998224725' });
      await estavel();
      await esperar(450);
      await estavel();
      expect(api.pessoaPeloCpf).toHaveBeenCalledWith(41, '52998224725', '');
      expect(q('cadastro-encontrado')).not.toBeNull();
    });

    it('bloqueado: aviso claro', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of({ ...ACHADA, bloqueado: true }));
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(q('aviso-bloqueado')!.textContent).toContain('bloqueada');
    });

    it('CPF inválido ou incompleto não consulta; não encontrado não mostra nada; apagar o CPF tira o cadastro', async () => {
      const { q, digitar, estavel } = await render();
      await digitar('campo-cpf', '52998224726');
      await esperar(450);
      expect(api.pessoaPeloCpf).not.toHaveBeenCalled();
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(api.pessoaPeloCpf).toHaveBeenCalledTimes(1);
      expect(q('cadastro-encontrado')).toBeNull();

      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-cpf', '11144477735');
      await esperar(450);
      await estavel();
      expect(q('cadastro-encontrado')).not.toBeNull();
      await digitar('campo-cpf', '111');
      expect(q('cadastro-encontrado')).toBeNull();
    });

    it('revisão I3: nome que não bate com o cadastro avisa; mudar o nome consulta de novo', async () => {
      const { q, digitar, estavel } = await render();
      api.pessoaPeloCpf.mockImplementation((_id: number, _cpf: string, nome: string) =>
        of({ ...ACHADA, nome_bate: nome === 'Vinicius Rufini' }),
      );
      await digitar('campo-nome', 'Nisio');
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(api.pessoaPeloCpf).toHaveBeenLastCalledWith(41, '52998224725', 'Nisio');
      expect(q('aviso-nome')!.textContent).toContain('Este CPF é de outra pessoa do cadastro: com este nome o cadastro pede confirmação. Use o nome do cadastro ou confira o CPF.');
      await digitar('campo-nome', 'Vinicius Rufini');
      // O cadastro continua na tela enquanto confere de novo.
      expect(q('cadastro-encontrado')).not.toBeNull();
      await esperar(450);
      await estavel();
      expect(api.pessoaPeloCpf).toHaveBeenLastCalledWith(41, '52998224725', 'Vinicius Rufini');
      expect(q('aviso-nome')).toBeNull();
      // "Usar o nome do cadastro" também resolve o aviso.
      await digitar('campo-nome', 'Nisio');
      await esperar(450);
      await estavel();
      expect(q('aviso-nome')).not.toBeNull();
      q<HTMLButtonElement>('usar-nome-cadastro')!.click();
      await estavel();
      expect(q('aviso-nome')).toBeNull();
    });

    /**
     * Produção 01/12 (chamada 185): o porteiro digitou um nome novo com o CPF de outra Pessoa e o cadastro
     * reaproveitou a visita dela em silêncio. Agora a API recusa (cpf_de_outra_pessoa) e só segue com o
     * "é a mesma pessoa" explícito.
     */
    it('produção 01/12 (chamada 185): CPF de outra pessoa — mostra a recusa com a dica e "É a mesma pessoa", que reenvia com a confirmação e o mesmo abrir', async () => {
      const { q, digitar, botao, estavel, el } = await render();
      api.pessoaPeloCpf.mockReturnValue(of({ ...ACHADA, nome_bate: false }));
      api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'cpf_de_outra_pessoa', dica_nome: 'V******* V. R.' }) as never);
      await digitar('campo-nome', 'João Junior');
      await digitar('campo-cpf', '529.982.247-25');
      expect(q('confirmar-cpf-outra-pessoa')).toBeNull();
      botao('Cadastrar e abrir portão')!.click();
      await estavel();
      expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ nome: 'João Junior', abrir: true, confirmou_mesma_pessoa: false });
      expect(q('mensagem-cadastro')!.textContent).toContain('Este CPF já está no cadastro de outra pessoa (V******* V. R.)');
      expect(el.textContent).not.toContain('529');
      const confirmar = q<HTMLButtonElement>('confirmar-cpf-outra-pessoa')!;
      expect(confirmar.textContent).toContain('É a mesma pessoa');

      api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 9, pin: null, aberto: true }) as never);
      confirmar.click();
      await estavel();
      expect(api.cadastrar).toHaveBeenCalledTimes(2);
      expect(api.cadastrar.mock.calls[1][1]).toMatchObject({ nome: 'João Junior', cpf: '52998224725', abrir: true, confirmou_mesma_pessoa: true });
    });

    it('produção 01/12 (chamada 185): mexer no nome ou no CPF depois da recusa tira o "É a mesma pessoa" (nunca confirma outro par)', async () => {
      const { q, digitar, botao, estavel } = await render();
      for (const campo of ['campo-nome', 'campo-cpf'] as const) {
        api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'cpf_de_outra_pessoa', dica_nome: 'V******* V. R.' }) as never);
        await digitar('campo-nome', 'João Junior');
        await digitar('campo-cpf', '529.982.247-25');
        botao('Cadastrar')!.click();
        await estavel();
        expect(q('confirmar-cpf-outra-pessoa')).not.toBeNull();
        await digitar(campo, campo === 'campo-nome' ? 'João Junior Silva' : '111.444.777-35');
        expect(q('confirmar-cpf-outra-pessoa')).toBeNull();
      }
    });

    it('revisão I1/I2: a confirmação só aparece com foto do cadastro E foto tirada aqui; o corpo leva foto_nova e a confirmação', async () => {
      const { q, digitar, botao, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      expect(q('confirmou-mesma-pessoa')).toBeNull();
      botao('Tirar foto')!.click();
      await estavel();
      await esperar(0);
      await estavel();
      const caixa = q<HTMLInputElement>('confirmou-mesma-pessoa')!;
      expect(caixa.closest('label')!.textContent).toContain('Conferi: é a mesma pessoa da foto do cadastro');
      caixa.checked = true;
      caixa.dispatchEvent(new Event('change'));
      await estavel();
      botao('Cadastrar')!.click();
      await estavel();
      expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ foto_nova: true, confirmou_mesma_pessoa: true });
    });

    it('sem foto tirada neste formulário: foto_nova false e sem confirmação', async () => {
      const { digitar, botao, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      botao('Cadastrar')!.click();
      await estavel();
      expect(api.cadastrar.mock.calls[0][1]).toMatchObject({ foto_nova: false, confirmou_mesma_pessoa: false });
    });

    it('foto nova tirada substitui a do cadastro na prévia', async () => {
      const { q, digitar, botao, estavel } = await render();
      api.pessoaPeloCpf.mockReturnValue(of(ACHADA));
      await digitar('campo-cpf', '52998224725');
      await esperar(450);
      await estavel();
      botao('Tirar foto')!.click();
      await estavel();
      await esperar(0);
      await estavel();
      expect(q<HTMLImageElement>('previa-foto')!.src).toBe('https://s3/foto-nova.jpg');
    });
  });
});

/**
 * Pedido do dono (02/12): ao digitar o nome, a lista das pessoas JÁ cadastradas no condomínio (visitantes e
 * prestadores) para o porteiro escolher em vez de criar outro cadastro.
 */
describe('CadastroChamadaComponent — lista de cadastrados no nome', () => {
  let api: InterfoneApiStub;
  let rt: RealtimeStub;
  let sip: SipVozFalso;
  let store: InterfoneStore;

  const ERIKA: PessoaParaCadastro = {
    id: 2000022,
    nome: 'Erika Vilela',
    tipo: 'visitante',
    foto_url: 'https://s3/erika.jpg',
    cpf_mascarado: '***.***.*47-25',
    bloqueado: false,
    ultima_unidade: { id: 101, rotulo: 'Bloco A · Apto 107' },
  };
  const ERIKA_PRESTADORA: PessoaParaCadastro = {
    id: 2000030,
    nome: 'Erika Souza',
    tipo: 'prestador',
    foto_url: null,
    cpf_mascarado: null,
    bloqueado: false,
    ultima_unidade: null,
  };

  async function render(chamada: EventoChamada = CHAMADA_PORTARIA) {
    TestBed.configureTestingModule({
      imports: [CadastroChamadaComponent],
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of(APTOS)) } },
      ],
    });
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store = TestBed.inject(InterfoneStore);
    api.pessoasParaCadastro.mockReturnValue(of([ERIKA, ERIKA_PRESTADORA]));
    store.iniciar();
    rt.emitir('interfone:chamada', chamada);
    await store.atender(chamada.id);
    sip.ultima!.atender();
    const fixture = TestBed.createComponent(CadastroChamadaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends HTMLElement>(teste: string) => el.querySelector(`[data-teste="${teste}"]`) as T | null;
    const todos = (teste: string) => Array.from(el.querySelectorAll(`[data-teste="${teste}"]`)) as HTMLElement[];
    const botao = (texto: string) =>
      (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().toUpperCase() === texto.toUpperCase()) ??
        null) as HTMLButtonElement | null;
    const estavel = () => fixture.whenStable();
    const digitar = async (teste: string, valor: string) => {
      const i = q<HTMLInputElement>(teste)!;
      i.value = valor;
      i.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const tecla = async (key: string) => {
      q<HTMLInputElement>('campo-nome')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await fixture.whenStable();
    };
    /** Digita o nome e espera o debounce da busca (~250 ms). */
    const buscarNome = async (valor: string) => {
      await digitar('campo-nome', valor);
      await esperar(300);
      await fixture.whenStable();
    };
    return { fixture, el, q, todos, botao, estavel, digitar, tecla, buscarNome };
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('a partir de 2 letras (sem acento/sinais), depois de ~250 ms: busca no condomínio da chamada', async () => {
    const { digitar, estavel } = await render();
    await digitar('campo-nome', 'É');
    await esperar(300);
    await estavel();
    expect(api.pessoasParaCadastro).not.toHaveBeenCalled();
    await digitar('campo-nome', 'Er');
    await digitar('campo-nome', 'Eri');
    expect(api.pessoasParaCadastro).not.toHaveBeenCalled(); // um pedido por pausa, não por tecla
    await esperar(300);
    await estavel();
    expect(api.pessoasParaCadastro).toHaveBeenCalledTimes(1);
    expect(api.pessoasParaCadastro).toHaveBeenCalledWith(43, 'Eri');
  });

  it('lista acessível: foto ou inicial, nome, tipo, última unidade e CPF mascarado; até 6 itens', async () => {
    const { q, todos, buscarNome } = await render();
    api.pessoasParaCadastro.mockReturnValue(
      of([ERIKA, ERIKA_PRESTADORA, ...Array.from({ length: 6 }, (_, i) => ({ ...ERIKA_PRESTADORA, id: 10 + i, nome: `Erika ${i}` }))]),
    );
    await buscarNome('Erika');
    const lista = q('lista-pessoas')!;
    expect(lista.getAttribute('role')).toBe('listbox');
    const itens = todos('pessoa-sugerida');
    expect(itens).toHaveLength(6);
    expect(itens[0].getAttribute('role')).toBe('option');
    expect(itens[0].textContent).toContain('Erika Vilela');
    expect(itens[0].textContent).toContain('Visitante');
    expect(itens[0].textContent).toContain('Bloco A · Apto 107');
    expect(itens[0].textContent).toContain('***.***.*47-25');
    expect(itens[0].querySelector('img')!.getAttribute('src')).toBe('https://s3/erika.jpg');
    expect(itens[1].textContent).toContain('Prestador');
    expect(itens[1].querySelector('img')).toBeNull();
    expect(itens[1].textContent).toContain('E'); // inicial
    const campo = q<HTMLInputElement>('campo-nome')!;
    expect(campo.getAttribute('role')).toBe('combobox');
    expect(campo.getAttribute('aria-expanded')).toBe('true');
    expect(campo.getAttribute('aria-controls')).toBe(lista.id);
  });

  it('teclado: ↓/↑ marcam a opção (aria-activedescendant), Enter escolhe, Esc fecha', async () => {
    const { q, todos, tecla, buscarNome } = await render();
    await buscarNome('Erika');
    const campo = q<HTMLInputElement>('campo-nome')!;
    await tecla('ArrowDown');
    await tecla('ArrowDown');
    let itens = todos('pessoa-sugerida');
    expect(itens[1].getAttribute('aria-selected')).toBe('true');
    expect(campo.getAttribute('aria-activedescendant')).toBe(itens[1].id);
    await tecla('ArrowUp');
    itens = todos('pessoa-sugerida');
    expect(itens[0].getAttribute('aria-selected')).toBe('true');
    await tecla('Escape');
    expect(q('lista-pessoas')).toBeNull();
    expect(campo.getAttribute('aria-expanded')).toBe('false');
    // ↓ reabre a mesma lista; Enter escolhe a marcada.
    await tecla('ArrowDown');
    expect(q('lista-pessoas')).not.toBeNull();
    await tecla('Enter');
    expect(q('lista-pessoas')).toBeNull();
    expect(q('pessoa-escolhida')!.textContent).toContain('Erika Vilela');
  });

  it('escolher: nome preenchido, CPF mascarado somente leitura ("Já cadastrado — documento mantido"), tipo e unidade da última visita', async () => {
    const { q, todos, el, buscarNome, estavel } = await render();
    await buscarNome('Erika');
    todos('pessoa-sugerida')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Erika Souza');
    expect(el.querySelector('[role="radio"][aria-checked="true"]')!.textContent?.trim()).toBe('Prestador');
    todos('pessoa-sugerida'); // a lista fechou
    expect(q('lista-pessoas')).toBeNull();

    // Troca para a Erika (visitante, com CPF e última unidade).
    q<HTMLButtonElement>('limpar-escolha')!.click();
    await estavel();
    await buscarNome('Erika V');
    todos('pessoa-sugerida')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    const cpf = q<HTMLInputElement>('campo-cpf')!;
    expect(cpf.readOnly).toBe(true);
    expect(cpf.value).toBe('***.***.*47-25');
    expect(el.textContent).toContain('Já cadastrado — documento mantido');
    expect(el.querySelector('[role="radio"][aria-checked="true"]')!.textContent?.trim()).toBe('Visita');
    expect(q('unidade-escolhida')!.textContent).toContain('Bloco A · Apto 107');
    expect(q<HTMLImageElement>('previa-foto')!.src).toBe('https://s3/erika.jpg');
  });

  it('cadastrar com a escolha: manda id_pessoa e NÃO manda o CPF mascarado; a unidade sugerida pode ser trocada', async () => {
    const { todos, botao, buscarNome, estavel } = await render();
    await buscarNome('Erika');
    todos('pessoa-sugerida')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).toHaveBeenCalledWith(43, expect.objectContaining({ nome: 'Erika Vilela', cpf: null, tipo: 'visita', id_apartamento: 101, id_pessoa: 2000022 }));
    expect(JSON.stringify(api.cadastrar.mock.calls[0][1])).not.toContain('***');
  });

  it('editar o nome depois de escolher derruba a escolha: CPF volta a ser editável e o envio sai sem id_pessoa', async () => {
    const { q, todos, botao, digitar, buscarNome, estavel, el } = await render(CHAMADA_FACIAL);
    await buscarNome('Erika');
    todos('pessoa-sugerida')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    await digitar('campo-nome', 'Erika Vilela Santos');
    expect(q('pessoa-escolhida')).toBeNull();
    expect(q<HTMLInputElement>('campo-cpf')!.readOnly).toBe(false);
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('');
    expect(el.textContent).not.toContain('Já cadastrado — documento mantido');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar.mock.calls[0][1]).not.toHaveProperty('id_pessoa');
  });

  it('"Limpar seleção" volta ao cadastro novo (sem id_pessoa, CPF editável, unidade sugerida sai)', async () => {
    const { q, todos, botao, buscarNome, estavel } = await render();
    await buscarNome('Erika');
    todos('pessoa-sugerida')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    q<HTMLButtonElement>('limpar-escolha')!.click();
    await estavel();
    expect(q('pessoa-escolhida')).toBeNull();
    expect(q<HTMLInputElement>('campo-cpf')!.readOnly).toBe(false);
    expect(q('unidade-escolhida')).toBeNull();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Erika Vilela');
    botao('Cadastrar')!.click();
    await estavel();
    expect(api.cadastrar).not.toHaveBeenCalled(); // falta a unidade de novo
  });

  it('nome ouvido pela IA também abre a lista (e a marca "ouvido pela IA" continua)', async () => {
    const { q, todos, estavel } = await render();
    rt.emitir('interfone:sugestao', { id: 43, nome: 'Erika Vilela' });
    await estavel();
    expect(q('marca-nome')).not.toBeNull();
    await esperar(300);
    await estavel();
    expect(api.pessoasParaCadastro).toHaveBeenCalledWith(43, 'Erika Vilela');
    expect(todos('pessoa-sugerida')).toHaveLength(2);
  });

  it('pessoa bloqueada na lista: avisa ao escolher', async () => {
    const { q, todos, buscarNome, estavel } = await render();
    api.pessoasParaCadastro.mockReturnValue(of([{ ...ERIKA, bloqueado: true }]));
    await buscarNome('Erika');
    expect(todos('pessoa-sugerida')[0].textContent).toContain('Bloqueado');
    todos('pessoa-sugerida')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await estavel();
    expect(q('aviso-bloqueado')).not.toBeNull();
  });

  it('nada achado: sem lista', async () => {
    const { q, buscarNome } = await render();
    api.pessoasParaCadastro.mockReturnValue(of([]));
    await buscarNome('Zzz');
    expect(q('lista-pessoas')).toBeNull();
  });
});

/**
 * Adendo 11/12: "Ligar para o facial" do painel Liberar. O formulário já está na tela (o shell o renderiza sempre);
 * quando a ligação conecta, o cadastro abre sozinho com o que o porteiro digitou no painel, como se digitado aqui.
 */
describe('CadastroChamadaComponent — pré-preenchido pelo painel Liberar', () => {
  let api: InterfoneApiStub;
  let rt: RealtimeStub;
  let sip: SipVozFalso;
  let store: InterfoneStore;
  let aptos: { list: jest.Mock };

  const PRE: PreCadastroChamada = {
    nome: 'Érica Lima', cpf: '52998224725', id_apartamento: 100, tipo: 'servico', rotulo_apartamento: 'Bloco A · Apto 106',
  };

  async function ligar(pre: PreCadastroChamada = PRE) {
    aptos = { list: jest.fn(() => of(APTOS)) };
    TestBed.configureTestingModule({
      imports: [CadastroChamadaComponent],
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
        { provide: ApartamentosApi, useValue: aptos },
      ],
    });
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store = TestBed.inject(InterfoneStore);
    store.iniciar();
    const fixture = TestBed.createComponent(CadastroChamadaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends HTMLElement>(teste: string) => el.querySelector(`[data-teste="${teste}"]`) as T | null;
    const estavel = () => fixture.whenStable();
    await store.ligarFacialComCadastro(12, 'Facial principal', pre);
    await estavel();
    expect(q('cadastro-chamada')).toBeNull(); // ainda conectando
    sip.ultima!.atender();
    await estavel();
    return { fixture, el, q, estavel };
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('conectou: abre sozinho com nome, CPF, tipo e unidade como digitados (sem marca da IA) e consome o pré-cadastro', async () => {
    const { el, q } = await ligar();
    expect(q('cadastro-chamada')).not.toBeNull();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Lima');
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('529.982.247-25');
    expect(q('marca-nome')).toBeNull();
    expect(q('marca-cpf')).toBeNull();
    const prestador = Array.from(el.querySelectorAll('[role="radio"]')).find((b) => b.textContent?.trim() === 'Prestador')!;
    expect(prestador.getAttribute('aria-checked')).toBe('true');
    expect(q('unidade-escolhida')!.textContent).toContain('Bloco A · Apto 106');
    expect(store.preCadastro()).toBeNull();
  });

  it('a sugestão da IA não sobrescreve o que veio do painel', async () => {
    const { q, estavel } = await ligar();
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Érica Souza', cpf: '11144477735' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Lima');
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('529.982.247-25');
    expect(q('marca-nome')).toBeNull();
    expect(q('marca-cpf')).toBeNull();
  });

  it('campo vazio no painel continua recebendo a sugestão da IA (com a marca)', async () => {
    const { q, estavel } = await ligar({ ...PRE, cpf: null });
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('');
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Érica Souza', cpf: '11144477735' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Lima');
    expect(q<HTMLInputElement>('campo-cpf')!.value).toBe('111.444.777-35');
    expect(q('marca-cpf')).not.toBeNull();
  });

  it('nome vazio no painel: a IA preenche o nome', async () => {
    const { q, estavel } = await ligar({ ...PRE, nome: '  ' });
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('');
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Érica Souza' });
    await estavel();
    expect(q<HTMLInputElement>('campo-nome')!.value).toBe('Érica Souza');
    expect(q('marca-nome')).not.toBeNull();
  });

  it('o CPF do painel consulta o cadastro como o digitado ("Cadastro encontrado")', async () => {
    const { q, estavel } = await ligar();
    api.pessoaPeloCpf.mockReturnValue(of({ encontrada: true as const, nome: 'Érica Lima', foto_url: null, bloqueado: false, nome_bate: true }));
    await esperar(450);
    await estavel();
    expect(api.pessoaPeloCpf).toHaveBeenCalledWith(82, '52998224725', 'Érica Lima');
    expect(q('cadastro-encontrado')!.textContent).toContain('Cadastro encontrado: Érica Lima');
  });

  it('sem o rótulo da unidade: procura a unidade pelo id e mostra o rótulo', async () => {
    const { q, estavel } = await ligar({ ...PRE, rotulo_apartamento: undefined });
    await estavel();
    expect(aptos.list).toHaveBeenCalled();
    expect(q('unidade-escolhida')!.textContent).toContain('Bloco A · Apto 106');
  });

  it('enviar leva o que veio do painel (id_apartamento e tipo servico)', async () => {
    const { el, estavel } = await ligar();
    const cadastrar = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cadastrar')!;
    cadastrar.click();
    await estavel();
    expect(api.cadastrar).toHaveBeenCalledWith(82, expect.objectContaining({
      nome: 'Érica Lima', cpf: '52998224725', tipo: 'servico', id_apartamento: 100, assistido: { nome: false, cpf: false },
    }));
  });

  it('como digitado: no fim da chamada o formulário fica (prazo de 5 min)', async () => {
    const { q, estavel } = await ligar();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    await estavel();
    expect(q('cadastro-chamada')).not.toBeNull();
    expect(q('prazo')).not.toBeNull();
  });

  describe('Task 7b: rascunho para devolver ao painel global', () => {
    it('rascunho() traz o que está no formulário (nome, CPF, tipo, unidade, caixa do rosto e foto tirada)', async () => {
      const { fixture, q, estavel } = await ligar();
      const comp = fixture.componentInstance;
      q<HTMLInputElement>('consentimento')!.click();
      await comp.tirarFoto();
      await estavel();
      expect(comp.rascunho()).toEqual({
        nome: 'Érica Lima', cpf: '52998224725', id_apartamento: 100, tipo: 'servico', rotulo_apartamento: 'Bloco A · Apto 106',
        consentimento: true, previa: 'https://s3/foto-nova.jpg',
      });
    });

    it('sem cadastro aberto ou já concluído: rascunho() é null', async () => {
      const { fixture, el, estavel } = await ligar();
      const comp = fixture.componentInstance;
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cadastrar')!.click();
      await estavel();
      expect(store.cadastro()?.concluido).toBe(true);
      expect(comp.rascunho()).toBeNull();
      store.fecharCadastro();
      expect(comp.rascunho()).toBeNull();
    });

    it('pré-cadastro com caixa do rosto e foto: o formulário volta com as duas', async () => {
      const { q } = await ligar({ ...PRE, consentimento: true, previa: 'https://s3/foto-nova.jpg' });
      expect(q<HTMLInputElement>('consentimento')!.checked).toBe(true);
      expect(q<HTMLImageElement>('previa-foto')!.src).toBe('https://s3/foto-nova.jpg');
    });
  });
});

