jest.mock('rrweb', () => ({ Replayer: class {} }));

import { campoDe, rotuloDe } from './replay-vivo';

/** Elemento solto a partir de HTML de teste (só para montar a árvore do jsdom). */
function el(html: string, seletor = '*'): Element {
  const caixa = document.createElement('div');
  caixa.innerHTML = html;
  return caixa.querySelector(seletor)!;
}

describe('replay-vivo: campo e rótulo do alvo', () => {
  it('campo de texto: input de texto, senha (marcada) e textarea; contenteditable não é campo', () => {
    expect(campoDe(el('<input placeholder="Nome">'))).toEqual({ rotulo: 'Nome', senha: false });
    expect(campoDe(el('<input type="password" name="senha">'))).toEqual({ rotulo: 'senha', senha: true });
    expect(campoDe(el('<textarea aria-label="Observação"></textarea>'))).toEqual({ rotulo: 'Observação', senha: false });
    expect(campoDe(el('<div contenteditable="true">x</div>'))).toBeNull();
    expect(campoDe(el('<div contenteditable="">x</div>'))).toBeNull();
    expect(campoDe(el('<input type="checkbox">'))).toBeNull();
  });

  it('rótulo: aria-label, depois title, depois o texto curto do botão ou link mais próximo', () => {
    expect(rotuloDe(el('<button aria-label="Fechar"><svg></svg></button>', 'svg'))).toBe('Fechar');
    expect(rotuloDe(el('<a href="/x" title="Ver detalhes"><span>…</span></a>', 'span'))).toBe('Ver detalhes');
    expect(rotuloDe(el('<button><span>Salvar</span>\n   morador</button>', 'span'))).toBe('Salvar morador');
    expect(rotuloDe(el('<div><p>Um texto qualquer</p></div>', 'p'))).toBe('Um texto qualquer');
  });

  it('rótulo tem no máximo 60 caracteres', () => {
    const r = rotuloDe(el(`<button>${'a'.repeat(100)}</button>`));
    expect(r!.length).toBeLessThanOrEqual(60);
  });

  it('rótulo de campo nunca usa o valor digitado (só aria-label, title, placeholder ou name)', () => {
    const input = el('<input placeholder="CPF">') as HTMLInputElement;
    input.value = '123.456.789-00';
    input.setAttribute('value', '123.456.789-00');
    expect(rotuloDe(input)).toBe('CPF');
    const area = el('<textarea name="obs">segredo</textarea>');
    expect(rotuloDe(area)).toBe('obs');
    const semNada = el('<input>') as HTMLInputElement;
    semNada.value = 'segredo';
    expect(rotuloDe(semNada)).toBeNull();
    const sel = el('<select><option>Apto 101</option><option>Apto 102</option></select>');
    expect(rotuloDe(sel)).toBeNull();
  });

  it('sem elemento ou sem texto: null', () => {
    expect(rotuloDe(null)).toBeNull();
    expect(rotuloDe(el('<div>   </div>'))).toBeNull();
  });
});
