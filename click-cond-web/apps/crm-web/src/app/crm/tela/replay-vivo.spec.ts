jest.mock('rrweb', () => ({ Replayer: class {} }));

import { SEM_ROTULO, campoDe, rotuloDe } from './replay-vivo';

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

  it('rótulo: aria-label, depois title, depois o texto curto do botão, link, menu ou aba', () => {
    expect(rotuloDe(el('<button aria-label="Fechar"><svg></svg></button>', 'svg'))).toBe('Fechar');
    expect(rotuloDe(el('<a href="/x" title="Ver detalhes"><span>…</span></a>', 'span'))).toBe('Ver detalhes');
    expect(rotuloDe(el('<button><span>Salvar</span>   morador</button>', 'span'))).toBe('Salvar morador');
    expect(rotuloDe(el('<div role="menuitem">Arquivar</div>'))).toBe('Arquivar');
    expect(rotuloDe(el('<div role="tab"><span>Moradores</span></div>', 'span'))).toBe('Moradores');
  });

  it('texto de elemento que não é clicável nunca vira rótulo (ex.: nome de morador numa linha)', () => {
    expect(rotuloDe(el('<div><p>Maria da Silva</p></div>', 'p'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<table><tr><td>Maria da Silva</td></tr></table>', 'td'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div aria-label="Lista de moradores"><p>Maria da Silva</p></div>', 'p'))).toBe('Lista de moradores');
  });

  it('rótulo tem no máximo 60 caracteres', () => {
    const r = rotuloDe(el(`<button>${'a'.repeat(100)}</button>`));
    expect(r.length).toBeLessThanOrEqual(60);
  });

  it('rótulo de campo nunca usa o valor digitado (só aria-label, placeholder ou name)', () => {
    const input = el('<input placeholder="CPF">') as HTMLInputElement;
    input.value = '123.456.789-00';
    input.setAttribute('value', '123.456.789-00');
    expect(rotuloDe(input)).toBe('CPF');
    expect(rotuloDe(el('<textarea name="obs">segredo</textarea>'))).toBe('obs');
    const semNada = el('<input>') as HTMLInputElement;
    semNada.value = 'segredo';
    expect(rotuloDe(semNada)).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<select><option>Apto 101</option><option>Apto 102</option></select>'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<select name="unidade"><option>Apto 101</option></select>', 'option'))).toBe('unidade');
  });

  it('contenteditable e role=textbox: só aria-label, placeholder ou name; nunca o texto digitado', () => {
    expect(rotuloDe(el('<div contenteditable="true">Maria da Silva 123</div>'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div contenteditable=""><b>segredo</b></div>', 'b'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div contenteditable="true" aria-label="Observação">segredo</div>'))).toBe('Observação');
    expect(rotuloDe(el('<button><div contenteditable="true">segredo</div></button>', '[contenteditable]'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div role="textbox">segredo</div>'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div role="textbox" placeholder="Buscar">segredo</div>'))).toBe('Buscar');
  });

  it('label: usa o texto do label, sem o conteúdo dos campos de dentro', () => {
    const lab = el('<label>Unidade <select><option>Apto 101 Maria</option></select><textarea>segredo</textarea><input value="x"></label>', 'label');
    expect(rotuloDe(lab)).toBe('Unidade');
    expect(rotuloDe(el('<label><input type="checkbox"> Lembrar</label>', 'label'))).toBe('Lembrar');
  });

  it('sem elemento ou sem texto: "elemento sem rótulo"', () => {
    expect(SEM_ROTULO).toBe('elemento sem rótulo');
    expect(rotuloDe(null)).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<div>   </div>'))).toBe(SEM_ROTULO);
    expect(rotuloDe(el('<button>   </button>'))).toBe(SEM_ROTULO);
  });
});
