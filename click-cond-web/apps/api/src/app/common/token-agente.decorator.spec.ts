import { mascararTokenNoCaminho, tokenDaRequisicao } from './token-agente.decorator';

describe('token do agente no cabeçalho (segurança 11/12, A2/P2)', () => {
  it('o cabeçalho X-Prestare-Token vale mais que o caminho', () => {
    expect(tokenDaRequisicao({ headers: { 'x-prestare-token': 'abc' }, params: { token: '_' } })).toBe('abc');
  });
  it('sem cabeçalho, o caminho continua valendo (agente atual e push direto do aparelho)', () => {
    expect(tokenDaRequisicao({ headers: {}, params: { token: 'tok-do-caminho' } })).toBe('tok-do-caminho');
    expect(tokenDaRequisicao({ headers: { 'x-prestare-token': '  ' }, params: { token: 'p' } })).toBe('p');
    expect(tokenDaRequisicao(null)).toBe('');
  });
  it('mascara o token nos caminhos sensíveis', () => {
    const tok = 'a'.repeat(64);
    expect(mascararTokenNoCaminho(`/api/facial/agent/condo/${tok}/poll?capacidades=x`)).toBe('/api/facial/agent/condo/***/poll?capacidades=x');
    expect(mascararTokenNoCaminho(`/api/facial/agent/${tok}/poll`)).toBe('/api/facial/agent/***/poll');
    expect(mascararTokenNoCaminho(`/api/facial/agent/${tok}/result`)).toBe('/api/facial/agent/***/result');
    expect(mascararTokenNoCaminho(`/api/facial/webhook/${tok}`)).toBe('/api/facial/webhook/***');
    expect(mascararTokenNoCaminho(`/api/convites/publico/${tok}`)).toBe('/api/convites/publico/***');
    expect(mascararTokenNoCaminho(`/api/entrega/publico/${tok}/pedido`)).toBe('/api/entrega/publico/***/pedido');
    expect(mascararTokenNoCaminho('/api/facial/agent/saude')).toBe('/api/facial/agent/saude');
    expect(mascararTokenNoCaminho('/api/moradores/12')).toBe('/api/moradores/12');
  });
});

describe('X-Ray: URL do segmento mascarada (segurança 11/12, A2)', () => {
  it('troca o token pelo marcador e segue', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mascararUrlDoSegmento } = require('./xray');
    const req: any = { segment: { http: { request: { url: 'https://api/x/api/facial/agent/condo/SEGREDO/poll' } } } };
    const next = jest.fn();
    mascararUrlDoSegmento(req, {}, next);
    expect(req.segment.http.request.url).toBe('https://api/x/api/facial/agent/condo/***/poll');
    expect(next).toHaveBeenCalled();
    mascararUrlDoSegmento({}, {}, next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});
