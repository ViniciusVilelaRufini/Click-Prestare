import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { CentralApi, ItemHistoricoCentral } from './central-api';
import { CentralHistoricoComponent, resultadoDoHistorico } from './central-historico.component';
import { custoTexto, duracaoTexto, tempoDaFala } from './central-transcricao.component';
import { CentralApiStub, TRANSCRICAO } from './central.testing';

const tique = () => new Promise((r) => setTimeout(r, 0));

function item(id: number, extra: Partial<ItemHistoricoCentral> = {}): ItemHistoricoCentral {
  return {
    id,
    tipo: 'facial_unidade',
    inicio: '2026-11-28T13:00:00.000Z',
    estado: 'encerrada',
    resultado: 'atendida_central',
    atendida_por_nome: 'Olga Operadora',
    foto_url: null,
    porta_aberta: false,
    porta_aberta_por_nome: null,
    unidade: 'Bloco A · Apto 106',
    id_apartamento: 100,
    id_condominio: 1,
    condominio: 'Residencial Boa Vista',
    portao: 'Portão social',
    passou_pela_ia: false,
    ia_resumo: null,
    ia_classificacao: null,
    tem_transcricao: false,
    ...extra,
  };
}

const LISTA: ItemHistoricoCentral[] = [
  item(1),
  item(61, {
    passou_pela_ia: true,
    resultado: 'atendida_ia',
    atendida_por_nome: 'Portaria virtual',
    unidade: 'Bloco B · Apto 204',
    ia_resumo: 'Entrega de móvel para o B·204; o morador autorizou.',
    ia_classificacao: 'normal',
    tem_transcricao: true,
  }),
  item(62, {
    passou_pela_ia: true,
    resultado: 'atendida_ia',
    atendida_por_nome: 'Portaria virtual',
    ia_resumo: 'Visitante não quis dizer a unidade e insistiu para abrir.',
    ia_classificacao: 'suspeita',
    tem_transcricao: true,
  }),
  item(63, {
    passou_pela_ia: true,
    resultado: 'nao_atendida',
    atendida_por_nome: null,
    ia_resumo: 'Visitante relatou fumaça no hall.',
    ia_classificacao: 'urgente',
    tem_transcricao: false,
  }),
];

describe('CentralHistoricoComponent', () => {
  let api: CentralApiStub;

  async function montar(lista: ItemHistoricoCentral[] = LISTA) {
    TestBed.configureTestingModule({
      imports: [CentralHistoricoComponent],
      providers: [{ provide: CentralApi, useClass: CentralApiStub }],
    });
    api = TestBed.inject(CentralApi) as unknown as CentralApiStub;
    api.historico.mockReturnValue(of(lista) as never);
    const f = TestBed.createComponent(CentralHistoricoComponent);
    f.detectChanges();
    await tique();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const linha = (id: number) => el.querySelector(`[data-chamada="${id}"]`) as HTMLElement | null;
    const ia = (id: number) => el.querySelector(`[data-ia="${id}"]`) as HTMLElement | null;
    return { f, el, linha, ia };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.querySelectorAll('[role="dialog"]').forEach((d) => d.remove());
  });

  it('resultado atendida_ia vira "Atendida pela portaria virtual"', () => {
    expect(resultadoDoHistorico({ resultado: 'atendida_ia', estado: 'encerrada', tipo: 'facial_unidade' })).toBe('Atendida pela portaria virtual');
    expect(resultadoDoHistorico({ resultado: 'atendida_central', estado: 'encerrada', tipo: 'facial_unidade' })).toBe('Atendida pela central');
  });

  it('o selo segue passou_pela_ia da API; sem o campo (API antiga), a heurística decide', async () => {
    const { linha, ia } = await montar([
      item(70, { passou_pela_ia: true, resultado: 'nao_atendida', atendida_por_nome: null }),
      item(71, { passou_pela_ia: false, ia_classificacao: 'normal' }),
      item(72, { passou_pela_ia: undefined, resultado: 'atendida_ia' }),
    ]);
    // Passou pela IA sem relatório (erro do Bedrock): selo, sem a linha do resumo.
    expect(linha(70)!.querySelector('[data-teste="selo-ia"]')).not.toBeNull();
    expect(ia(70)).toBeNull();
    expect(linha(71)!.querySelector('[data-teste="selo-ia"]')).toBeNull();
    expect(linha(72)!.querySelector('[data-teste="selo-ia"]')).not.toBeNull();
  });

  it('"Portaria virtual" aparece só no selo da linha (resultado e "Atendeu" não repetem)', async () => {
    const { linha } = await montar();
    const texto = linha(61)!.textContent!;
    expect(texto.match(/portaria virtual/gi)).toHaveLength(1);
    expect(linha(61)!.querySelector('[data-teste="selo-ia"]')!.textContent!.trim()).toBe('Portaria virtual');
    expect(linha(61)!.querySelector('[data-teste="resultado"]')!.textContent!.trim()).toBe('Atendida');
    // Na coluna "Atendeu" fica o traço: quem atendeu já está no selo.
    expect(linha(61)!.querySelector('[data-teste="atendeu"]')!.textContent!.trim()).toBe('—');
    // O resultado por extenso continua na dica.
    expect(linha(61)!.querySelector('[data-teste="resultado"]')!.getAttribute('title')).toBe('Atendida pela portaria virtual');
  });

  it('chamada da IA tem o selo "Portaria virtual" e o resumo; a da central não', async () => {
    const { linha, ia } = await montar();
    expect(linha(1)!.textContent).toContain('Atendida pela central');
    expect(linha(1)!.querySelector('[data-teste="selo-ia"]')).toBeNull();
    expect(ia(1)).toBeNull();

    expect(linha(61)!.querySelector('[data-teste="selo-ia"]')!.textContent!.trim()).toBe('Portaria virtual');
    expect(ia(61)!.textContent).toContain('Entrega de móvel para o B·204; o morador autorizou.');
    // Classificação normal não ganha destaque.
    expect(ia(61)!.querySelector('[data-teste="classificacao"]')).toBeNull();
  });

  it('suspeita e urgente aparecem em destaque', async () => {
    const { linha, ia } = await montar();
    const suspeita = ia(62)!.querySelector('[data-teste="classificacao"]')!;
    expect(suspeita.textContent!.trim()).toBe('Suspeita');
    expect(suspeita.querySelector('.ps-dot-warn')).not.toBeNull();
    expect(linha(62)!.classList).toContain('central-ia-suspeita');

    const urgente = ia(63)!.querySelector('[data-teste="classificacao"]')!;
    expect(urgente.textContent!.trim()).toBe('Urgente');
    expect(urgente.querySelector('.ps-dot-danger')).not.toBeNull();
    expect(linha(63)!.classList).toContain('central-ia-urgente');
    // Passou pela IA mesmo sem atendida_ia: tem o selo.
    expect(linha(63)!.querySelector('[data-teste="selo-ia"]')).not.toBeNull();
  });

  it('"Ver transcrição" só aparece com transcrição e abre o diálogo com as falas, a duração e o custo', async () => {
    const { f, el, ia } = await montar();
    expect(ia(63)!.querySelector('[data-teste="ver-transcricao"]')).toBeNull();
    (ia(61)!.querySelector('[data-teste="ver-transcricao"]') as HTMLButtonElement).click();
    f.detectChanges();
    await tique();
    f.detectChanges();
    expect(api.transcricao).toHaveBeenCalledWith(61);
    const dialogo = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialogo).not.toBeNull();
    const texto = dialogo.textContent!;
    expect(texto).toContain('Portaria virtual Prestare. Para qual unidade?');
    expect(texto).toContain('Bloco B, 204. Sou o Rodrigo, entrega de móvel.');
    expect(texto).toContain('Visitante');
    expect(texto).toContain('1 min 32 s');
    expect(texto).toContain('US$ 0,0213');
    const falas = dialogo.querySelectorAll('[data-teste="fala"]');
    expect(falas).toHaveLength(3);
    expect(falas[2].textContent).toContain('0:07');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('503 (auditoria indisponível) mostra a mensagem da API', async () => {
    const { f, el, ia } = await montar();
    api.transcricao.mockReturnValueOnce(
      throwError(() => ({ status: 503, error: { message: 'Não foi possível registrar o acesso à transcrição. Tente de novo.' } })) as never,
    );
    (ia(61)!.querySelector('[data-teste="ver-transcricao"]') as HTMLButtonElement).click();
    f.detectChanges();
    await tique();
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')!.textContent).toContain('Não foi possível registrar o acesso à transcrição. Tente de novo.');
  });

  it('métricas nulas mostram "—" (nunca 0 s ou US$ 0,00)', async () => {
    const { f, el, ia } = await montar();
    api.transcricao.mockReturnValueOnce(of({ ...TRANSCRICAO, metricas: { duracao_s: null, latencia_ms: null, custo_usd: null } }) as never);
    (ia(61)!.querySelector('[data-teste="ver-transcricao"]') as HTMLButtonElement).click();
    f.detectChanges();
    await tique();
    f.detectChanges();
    const m = el.querySelector('[data-teste="metricas"]') as HTMLElement;
    expect(m.textContent).not.toContain('0 s');
    expect(m.textContent).not.toContain('US$');
    expect(m.querySelectorAll('dd')[0].textContent!.trim()).toBe('—');
    expect(m.querySelectorAll('dd')[1].textContent!.trim()).toBe('—');
  });

  it('transcrição apagada (404) avisa no diálogo', async () => {
    const { f, el, ia } = await montar();
    api.transcricao.mockReturnValueOnce(throwError(() => ({ status: 404 })) as never);
    (ia(62)!.querySelector('[data-teste="ver-transcricao"]') as HTMLButtonElement).click();
    f.detectChanges();
    await tique();
    f.detectChanges();
    const dialogo = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialogo.textContent).toContain('Chamada não encontrada ou não passou pela portaria virtual.');
    (dialogo.querySelector('button[aria-label="Fechar transcrição"]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('sem métricas, o diálogo mostra só as falas', async () => {
    const { f, el, ia } = await montar();
    api.transcricao.mockReturnValueOnce(of({ ...TRANSCRICAO, metricas: null }) as never);
    (ia(61)!.querySelector('[data-teste="ver-transcricao"]') as HTMLButtonElement).click();
    f.detectChanges();
    await tique();
    f.detectChanges();
    const dialogo = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialogo.querySelectorAll('[data-teste="fala"]')).toHaveLength(3);
    expect(dialogo.querySelector('[data-teste="metricas"]')).toBeNull();
  });

  it('formatos de duração, custo e tempo da fala', () => {
    expect(duracaoTexto(45)).toBe('45 s');
    expect(duracaoTexto(null)).toBe('—');
    expect(custoTexto(null)).toBe('—');
    expect(duracaoTexto(0)).toBe('0 s');
    expect(duracaoTexto(92)).toBe('1 min 32 s');
    expect(duracaoTexto(180)).toBe('3 min');
    expect(custoTexto(0.0213)).toBe('US$ 0,0213');
    expect(custoTexto(0.5)).toBe('US$ 0,50');
    expect(tempoDaFala(7)).toBe('0:07');
    expect(tempoDaFala(75.6)).toBe('1:15');
  });
});
