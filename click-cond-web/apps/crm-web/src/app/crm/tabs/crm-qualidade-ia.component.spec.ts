import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { InterfoneCrmApi, QualidadeIaApi, QualidadeIaResumo } from '../interfone.service';
import { CrmQualidadeIaComponent } from './crm-qualidade-ia.component';

const RESUMO: QualidadeIaResumo = {
  chamadas_ia: 20,
  resolvidas_ia: 15,
  atendidas_por_humano: 3,
  abandonos: 2,
  pedidos: { total: 10, autorizados: 6, negados: 2, expirados: 1, pendentes: 1 },
  tempo_medio_decisao_s: 75,
  responsavel: { chamadas: 4, atendidas: 3, por_motivo: { emergencia: 1, condominio: 1, sem_resposta: 1, pedido_do_visitante: 1 } },
  urgentes: 1,
  suspeitas: 2,
  custo_usd: 2,
  latencia_p50_ms_media: 800,
  eco: { chamadas_com_corte: 5, cortado_ms_medio: 300 },
};
const RESPOSTA = {
  periodo: { inicio: '2026-12-04T00:00:00Z', fim: '2026-12-11T00:00:00Z', dias: 7 },
  condominios: [{ id_condominio: 3, nome: 'Boa Vista', ...RESUMO }],
  total: RESUMO,
};

describe('CrmQualidadeIaComponent', () => {
  let api: { consultar: jest.Mock };

  function render(consultar: jest.Mock) {
    api = { consultar };
    TestBed.configureTestingModule({
      imports: [CrmQualidadeIaComponent],
      providers: [
        { provide: QualidadeIaApi, useValue: api },
        { provide: InterfoneCrmApi, useValue: { clientes: () => of([{ id: 3, nome: 'Boa Vista' }]) } },
      ],
    });
    const fixture = TestBed.createComponent(CrmQualidadeIaComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, q: <T extends Element>(s: string) => el.querySelector(s) as T };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('mostra cartões, percentuais, R$ estimado e a tabela por condomínio', () => {
    const { el, q } = render(jest.fn(() => of(RESPOSTA)));
    expect(api.consultar).toHaveBeenCalledWith(7, null);
    expect(q('[data-cartao="resolvidas"]').textContent).toContain('75%');
    expect(q('[data-cartao="humano"]').textContent).toContain('15%');
    expect(q('[data-cartao="decisao"]').textContent).toContain('1 min 15 s');
    expect(q('[data-cartao="custo"]').textContent).toContain('US$ 2.00');
    expect(q('[data-cartao="custo"]').textContent).toContain('R$ 11,00');
    expect(el.textContent).toContain('estimativa');
    expect(q('[data-linha="3"]').textContent).toContain('Boa Vista');
  });

  it('troca de período e de condomínio refaz a consulta', () => {
    const { fixture, q } = render(jest.fn(() => of(RESPOSTA)));
    q<HTMLButtonElement>('[data-periodo="30"]').click();
    fixture.detectChanges();
    expect(api.consultar).toHaveBeenLastCalledWith(30, null);
    const sel = q<HTMLSelectElement>('select[data-condominio]');
    sel.value = '3';
    sel.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(api.consultar).toHaveBeenLastCalledWith(30, 3);
  });

  // Revisão do conjunto M6 (11/12): trocar de período rápido não deixa a resposta antiga por cima da nova.
  it('resposta antiga que chega depois da nova é descartada', () => {
    const lento = new Subject<typeof RESPOSTA>();
    const rapido = new Subject<typeof RESPOSTA>();
    const consultar = jest.fn().mockReturnValueOnce(of(RESPOSTA)).mockReturnValueOnce(lento).mockReturnValueOnce(rapido);
    const { fixture, q } = render(consultar);
    q<HTMLButtonElement>('[data-periodo="30"]').click();
    q<HTMLButtonElement>('[data-periodo="90"]').click();
    const novo = { ...RESPOSTA, periodo: { ...RESPOSTA.periodo, dias: 90 }, total: { ...RESUMO, chamadas_ia: 90 } };
    rapido.next(novo);
    lento.next({ ...RESPOSTA, periodo: { ...RESPOSTA.periodo, dias: 30 }, total: { ...RESUMO, chamadas_ia: 30 } });
    fixture.detectChanges();
    expect(fixture.componentInstance.dados()).toBe(novo);
    expect(q('[data-cartao="chamadas"]').textContent).toContain('90');
  });

  it('M5: aviso discreto só quando a API truncou', () => {
    const a = render(jest.fn(() => of(RESPOSTA)));
    expect(a.q('[data-truncado]')).toBeNull();
    TestBed.resetTestingModule();
    const b = render(jest.fn(() => of({ ...RESPOSTA, truncado: true })));
    expect(b.q('[data-truncado]').textContent).toContain('mais recentes');
  });

  it('sem chamadas mostra o estado vazio', () => {
    const vazio = { ...RESPOSTA, condominios: [], total: { ...RESUMO, chamadas_ia: 0 } };
    const { q } = render(jest.fn(() => of(vazio)));
    expect(q('[data-vazio]')).toBeTruthy();
    expect(q('[data-cartoes]')).toBeNull();
  });

  it('erro mostra aviso e permite tentar de novo', () => {
    const consultar = jest.fn().mockReturnValueOnce(throwError(() => new Error('x'))).mockReturnValue(of(RESPOSTA));
    const { fixture, q } = render(consultar);
    expect(q('[data-erro]').textContent).toContain('Não foi possível');
    q<HTMLButtonElement>('[data-erro] button').click();
    fixture.detectChanges();
    expect(q('[data-cartoes]')).toBeTruthy();
  });
});
