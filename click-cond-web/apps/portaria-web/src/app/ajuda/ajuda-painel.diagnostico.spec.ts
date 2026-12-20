import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { RealtimeStub } from '../interfone/interfone.testing';
import { AjudaBotaoComponent } from './ajuda-botao.component';
import { GuiaService } from './guia/guia.service';
import { ConfirmService } from '../shared/confirm.service';

const conversa = () => ({ id: 5, status: 'aberta', atendente_nome: null, ia_ativa: 1, pediu_atendente_em: null });
const msg = (id: number, autor_tipo: string, texto: string, extra: object = {}) => ({
  id, id_conversa: 5, autor_tipo, autor_nome: autor_tipo, tipo: 'texto', texto, dados: null,
  criada_em: '2026-12-15T12:00:00Z', lida_em: null, ...extra,
});
const execucao = (correcoes: object[]) => ({
  id: 'ex1', ficha: 'pessoa', rotulo: 'Maria — unidade 12', achados: [], duracaoMs: 10,
  verificacoes: [
    { codigo: 'cadastro', titulo: 'Cadastro', estado: 'ok', texto: 'Cadastro ativo' },
    { codigo: 'rosto', titulo: 'Rosto', estado: 'problema', texto: 'Rosto não enviado ao terminal' },
    { codigo: 'rede', titulo: 'Antena', estado: 'alerta', texto: 'Antena lenta' },
    { codigo: 'foto', titulo: 'Foto', estado: 'nao_verificado', texto: '' },
  ],
  correcoes,
});
const diag = (id: number, correcoes: object[], extra: object = {}) =>
  msg(id, 'ia', 'Olhei aqui.', { tipo: 'diagnostico', dados: JSON.stringify({ execucao: { ...execucao(correcoes), ...extra } }) });
const corr = (extra: object) => ({ id: 'ex1.reenviar', codigo: 'reenviar', titulo: 'Reenviar o rosto ao terminal', autonomia: 'confirmar', soSindico: false, estado: 'oferecida', ...extra });

describe('Ajuda — mensagem de diagnóstico', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<AjudaBotaoComponent>;
  let el: HTMLElement;
  let guia: GuiaService;

  const q = <T extends HTMLElement>(t: string) => el.querySelector(`[data-teste="${t}"]`) as T | null;
  const assentar = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
  };
  const req = (metodo: string, url: RegExp): TestRequest => http.expectOne((r) => r.method === metodo && url.test(r.urlWithParams));

  async function abrirPainel(mensagens: unknown[], turno: string | null = 'Manhã') {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal<any>({ id: 1, id_condominio: 7, turno }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores', navigateByUrl: jest.fn() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    guia = TestBed.inject(GuiaService);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    const atual = { conversa: conversa(), mensagens, nao_lidas: 0 };
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    http.match((r) => /\/lidas$/.test(r.url)).forEach((l) => l.flush({ ok: true }));
    await assentar();
  }

  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
    sessionStorage.clear();
  });

  it('renderiza o rótulo e uma linha por verificação com ✓ ✗ ! e "não consegui verificar" (problemas primeiro)', async () => {
    await abrirPainel([msg(1, 'porteiro', 'não entra'), diag(2, [])]);
    expect(q('ajuda-diag-titulo')!.textContent).toContain('Maria — unidade 12');
    const linhas = Array.from(el.querySelectorAll('[data-teste="ajuda-diag-linha"]')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
    expect(linhas).toEqual(['✗Rosto não enviado ao terminal', '!Antena lenta', '✓Cadastro ativo', '—Foto: não consegui verificar']);
  });

  it('confirmar: um POST, botão some (resultado no lugar) e o segundo clique não repete', async () => {
    await abrirPainel([msg(1, 'porteiro', 'não entra'), diag(2, [corr({})])]);
    const b = q<HTMLButtonElement>('ajuda-correcao')!;
    expect(b.textContent).toContain('Reenviar o rosto ao terminal');
    b.click();
    b.click();
    await assentar();
    const r = req('POST', /conversas\/5\/correcoes\/ex1\.reenviar$/);
    expect(q('ajuda-correcao')).toBeNull();
    r.flush({ ok: true, texto: 'Rosto reenviado.', estado: 'aplicada' });
    await assentar();
    http.match((x) => /mensagens\?depois/.test(x.url)).forEach((x) => x.flush([]));
    await assentar();
    expect(q('ajuda-correcao-resultado')!.textContent).toContain('✓ feito: Rosto reenviado.');
  });

  it('17/12: correção com texto de confirmação pede confirmação antes; recusada não aplica, aceita faz um POST', async () => {
    const confirmacao = 'A foto de Carla Dias sai do cadastro e o rosto sai dos faciais. O cadastro continua; a foto não volta.';
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({ id: 'ex1.tirar_foto:31:pessoa:40', codigo: 'tirar_foto:31:pessoa:40', titulo: 'Tirar a foto de Carla Dias', confirmacao })])]);
    const ask = jest.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValueOnce(false);
    q<HTMLButtonElement>('ajuda-correcao')!.click();
    await assentar();
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Tirar a foto de Carla Dias', message: confirmacao, variant: 'danger' }));
    http.expectNone((r) => /correcoes/.test(r.url));
    expect(q('ajuda-correcao')).not.toBeNull();

    ask.mockResolvedValueOnce(true);
    q<HTMLButtonElement>('ajuda-correcao')!.click();
    await assentar();
    const post = req('POST', /conversas\/5\/correcoes\/ex1\.tirar_foto%3A31%3Apessoa%3A40$/);
    // I1: a API só aplica com a confirmação no corpo.
    expect(post.request.body).toEqual({ confirmado: true });
    post.flush({ ok: true, texto: 'Pronto.', estado: 'aplicada' });
    await assentar();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('correção sem texto de confirmação não pede confirmação (como antes)', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({})])]);
    const ask = jest.spyOn(TestBed.inject(ConfirmService), 'ask');
    q<HTMLButtonElement>('ajuda-correcao')!.click();
    await assentar();
    expect(ask).not.toHaveBeenCalled();
    const post = req('POST', /conversas\/5\/correcoes\/ex1\.reenviar$/);
    expect(post.request.body).toEqual({});
    post.flush({ ok: true, texto: 'ok', estado: 'aplicada' });
  });

  it('guia: "Mostrar na tela" chama GuiaService.iniciar e fecha o painel', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({ id: 'ex1.guia', autonomia: 'guia', roteiroId: 'roteiro-x', titulo: 'Recadastrar' })])]);
    const iniciar = jest.spyOn(guia, 'iniciar').mockReturnValue(true);
    q<HTMLButtonElement>('ajuda-correcao-guia')!.click();
    await assentar();
    expect(iniciar).toHaveBeenCalledWith('roteiro-x');
    expect(q('ajuda-painel')).toBeNull();
  });

  it('porteiro não vê o botão de correção soSindico; síndico vê', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({ soSindico: true })])], 'Manhã');
    expect(q('ajuda-correcao')).toBeNull();
    expect(q('ajuda-correcao-sindico')!.textContent).toContain('o síndico faz isso');
    TestBed.resetTestingModule();
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({ soSindico: true })])], 'Síndico');
    expect(q('ajuda-correcao')).not.toBeNull();
  });

  it('correção sozinha aplicada mostra "✓ feito: …" sem botão', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({ autonomia: 'sozinha', estado: 'aplicada', texto: 'Rosto reenviado' })])]);
    expect(q('ajuda-correcao')).toBeNull();
    expect(q('ajuda-correcao-resultado')!.textContent).toContain('✓ feito: Rosto reenviado');
  });

  it('"Resolveu?": Sim faz POST uma vez e a pergunta some', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [])]);
    q<HTMLButtonElement>('ajuda-resolveu-sim')!.click();
    q<HTMLButtonElement>('ajuda-resolveu-sim')?.click();
    await assentar();
    const r = req('POST', /conversas\/5\/diagnosticos\/ex1\/resolveu$/);
    expect(r.request.body).toEqual({ resolveu: true });
    r.flush({ ok: true });
    await assentar();
    expect(q('ajuda-resolveu')).toBeNull();
  });

  it('"Verificando…" substitui "digitando" depois de 4 s sem resposta', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    await abrirPainel([msg(1, 'porteiro', 'não entra')]);
    expect(q('ajuda-digitando')!.textContent).toContain('digitando');
    jest.advanceTimersByTime(4100);
    await assentar();
    expect(q('ajuda-digitando')!.textContent).toContain('Verificando…');
  });

  it('execucao.resolveu já respondido (após F5): não pergunta de novo', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [], { resolveu: false })]);
    expect(q('ajuda-resolveu')).toBeNull();
    expect(q('ajuda-resolveu-ok')).not.toBeNull();
  });

  it('erro 500 no POST de correção devolve o botão; 400 mantém o erro no lugar', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({})])]);
    q<HTMLButtonElement>('ajuda-correcao')!.click();
    await assentar();
    req('POST', /correcoes\/ex1\.reenviar$/).flush({ message: 'x' }, { status: 500, statusText: 'err' });
    await assentar();
    expect(q('ajuda-correcao')).not.toBeNull();
    q<HTMLButtonElement>('ajuda-correcao')!.click();
    await assentar();
    req('POST', /correcoes\/ex1\.reenviar$/).flush({ message: 'Correção expirada.' }, { status: 400, statusText: 'bad' });
    await assentar();
    expect(q('ajuda-correcao')).toBeNull();
    expect(q('ajuda-correcao-resultado')!.textContent).toContain('Correção expirada.');
  });

  it('correção e verificação sem id/codigo são ignoradas', async () => {
    await abrirPainel([msg(1, 'porteiro', 'x'), diag(2, [corr({}), { titulo: 'sem id', autonomia: 'confirmar' }])]);
    expect(el.querySelectorAll('[data-teste="ajuda-correcao"]')).toHaveLength(1);
  });
});
