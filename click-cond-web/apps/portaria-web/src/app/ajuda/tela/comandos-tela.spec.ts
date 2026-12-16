import { DURACAO_DESTAQUE_MS, SELETOR_BLOQUEADO, executarComando, linkExterno } from './comandos-tela';

/** Comandos da operadora executados no elemento real do console (o nó vem do mirror do rrweb). */
describe('comandos da tela', () => {
  beforeEach(() => (document.body.textContent = ''));

  function criar<T extends HTMLElement>(html: (doc: Document) => T): T {
    const el = html(document);
    document.body.appendChild(el);
    return el;
  }

  it('clicar chama click() no elemento (e no pai, se o nó for texto)', () => {
    const botao = criar((d) => d.createElement('button'));
    botao.textContent = 'Salvar';
    const clique = jest.fn();
    botao.addEventListener('click', clique);
    expect(executarComando('clicar', botao, undefined)).toBe(true);
    expect(executarComando('clicar', botao.firstChild, undefined)).toBe(true);
    expect(clique).toHaveBeenCalledTimes(2);
  });

  it('digitar define o value e dispara input e change', () => {
    const campo = criar((d) => d.createElement('input'));
    const input = jest.fn();
    const change = jest.fn();
    campo.addEventListener('input', input);
    campo.addEventListener('change', change);
    expect(executarComando('digitar', campo, 'Maria')).toBe(true);
    expect(campo.value).toBe('Maria');
    expect(input).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('digitar respeita o maxlength e recusa senha, desabilitado e o que não é campo', () => {
    const curto = criar((d) => d.createElement('input'));
    curto.maxLength = 3;
    executarComando('digitar', curto, 'abcdef');
    expect(curto.value).toBe('abc');

    const senha = criar((d) => d.createElement('input'));
    senha.type = 'password';
    expect(executarComando('digitar', senha, 'x')).toBe(false);
    expect(senha.value).toBe('');

    const desabilitado = criar((d) => d.createElement('input'));
    desabilitado.disabled = true;
    expect(executarComando('digitar', desabilitado, 'x')).toBe(false);

    expect(executarComando('digitar', criar((d) => d.createElement('div')), 'x')).toBe(false);
  });

  it('digitar num textarea e num select', () => {
    const area = criar((d) => d.createElement('textarea'));
    expect(executarComando('digitar', area, 'linha')).toBe(true);
    expect(area.value).toBe('linha');

    const sel = criar((d) => d.createElement('select'));
    for (const v of ['a', 'b']) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      sel.appendChild(o);
    }
    const change = jest.fn();
    sel.addEventListener('change', change);
    expect(executarComando('digitar', sel, 'b')).toBe(true);
    expect(sel.value).toBe('b');
    expect(change).toHaveBeenCalled();
  });

  it('nó inexistente ou fora da página é ignorado', () => {
    expect(executarComando('clicar', null, undefined)).toBe(false);
    const solto = document.createElement('button');
    const clique = jest.fn();
    solto.addEventListener('click', clique);
    expect(executarComando('clicar', solto, undefined)).toBe(false);
    expect(clique).not.toHaveBeenCalled();
  });

  it('link externo é bloqueado; link do próprio console passa', () => {
    const fora = criar((d) => d.createElement('a'));
    fora.href = 'https://exemplo.com/pagina';
    const dentro = document.createElement('span');
    fora.appendChild(dentro);
    const clique = jest.fn((e: Event) => e.preventDefault());
    fora.addEventListener('click', clique);
    expect(linkExterno(dentro)).toBe(true);
    expect(executarComando('clicar', dentro, undefined)).toBe(false);
    expect(clique).not.toHaveBeenCalled();

    for (const href of ['javascript:alert(1)', 'mailto:a@b.c', 'tel:123']) {
      const a = criar((d) => d.createElement('a'));
      a.setAttribute('href', href);
      expect(linkExterno(a)).toBe(true);
    }

    const local = criar((d) => d.createElement('a'));
    local.setAttribute('href', '/moradores');
    local.addEventListener('click', (e) => e.preventDefault());
    expect(linkExterno(local)).toBe(false);
    expect(executarComando('clicar', local, undefined)).toBe(true);
  });

  it('botão de formulário que envia para outro domínio é bloqueado', () => {
    const form = criar((d) => d.createElement('form'));
    form.action = 'https://exemplo.com/enviar';
    const botao = document.createElement('button');
    botao.type = 'submit';
    form.appendChild(botao);
    expect(linkExterno(botao)).toBe(true);
  });

  it('window.open para fora do domínio durante o clique é barrado', () => {
    const botao = criar((d) => d.createElement('button'));
    const abrir = jest.fn(() => null);
    const original = window.open;
    window.open = abrir as unknown as typeof window.open;
    try {
      botao.addEventListener('click', () => {
        window.open('https://exemplo.com', '_blank');
        window.open('/relatorios', '_blank');
      });
      executarComando('clicar', botao, undefined);
      expect(abrir).toHaveBeenCalledTimes(1);
      expect(abrir).toHaveBeenCalledWith('/relatorios', '_blank');
      expect(window.open).toBe(abrir);
    } finally {
      window.open = original;
    }
  });

  it('nada dentro da faixa do suporte aceita comando', () => {
    const faixa = criar((d) => d.createElement('div'));
    faixa.setAttribute('data-tela-faixa', '');
    const encerrar = document.createElement('button');
    faixa.appendChild(encerrar);
    const clique = jest.fn();
    encerrar.addEventListener('click', clique);
    expect(executarComando('clicar', encerrar, undefined)).toBe(false);
    expect(clique).not.toHaveBeenCalled();
  });

  it('destacar mostra um círculo por 3 s e some', () => {
    jest.useFakeTimers();
    try {
      const alvo = criar((d) => d.createElement('div'));
      expect(executarComando('destacar', alvo, undefined)).toBe(true);
      const circulo = document.querySelector('[data-tela-destaque]') as HTMLElement;
      expect(circulo).not.toBeNull();
      expect(circulo.style.pointerEvents).toBe('none');
      jest.advanceTimersByTime(DURACAO_DESTAQUE_MS);
      expect(document.querySelector('[data-tela-destaque]')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('rolar leva o elemento à posição pedida', () => {
    const caixa = criar((d) => d.createElement('div'));
    expect(executarComando('rolar', caixa, { x: 0, y: 120 })).toBe(true);
    expect(caixa.scrollTop).toBe(120);
  });

  describe('elementos bloqueados (data-tela-bloqueado, guia, vídeo, canvas) não aceitam comando', () => {
    function bloqueado(attr = 'data-tela-bloqueado') {
      const caixa = criar((d) => d.createElement('section'));
      caixa.setAttribute(attr, '');
      const botao = document.createElement('button');
      botao.textContent = 'Abrir portão';
      const campo = document.createElement('input');
      caixa.append(botao, campo);
      const clique = jest.fn();
      botao.addEventListener('click', clique);
      caixa.addEventListener('click', clique);
      return { caixa, botao, campo, clique };
    }

    it('clicar num nó dentro de [data-tela-bloqueado] (e no texto dele) é ignorado', () => {
      const { botao, clique } = bloqueado();
      expect(executarComando('clicar', botao, undefined)).toBe(false);
      expect(executarComando('clicar', botao.firstChild, undefined)).toBe(false);
      expect(clique).not.toHaveBeenCalled();
    });

    it('clicar no próprio [data-tela-bloqueado] é ignorado', () => {
      const { caixa, clique } = bloqueado();
      expect(executarComando('clicar', caixa, undefined)).toBe(false);
      expect(clique).not.toHaveBeenCalled();
    });

    it('o botão marcado ele mesmo também é recusado', () => {
      const botao = criar((d) => d.createElement('button'));
      botao.setAttribute('data-tela-bloqueado', '');
      const clique = jest.fn();
      botao.addEventListener('click', clique);
      expect(executarComando('clicar', botao, undefined)).toBe(false);
      expect(clique).not.toHaveBeenCalled();
    });

    it('digitar e destacar dentro de bloqueado são ignorados', () => {
      const { campo, botao } = bloqueado();
      expect(executarComando('digitar', campo, 'x')).toBe(false);
      expect(campo.value).toBe('');
      expect(executarComando('destacar', botao, undefined)).toBe(false);
      expect(document.querySelector('[data-tela-destaque]')).toBeNull();
    });

    it('vale para a área do guia, vídeo e canvas (o mesmo seletor da gravação)', () => {
      const { botao, clique } = bloqueado('data-guia-livre');
      expect(executarComando('clicar', botao, undefined)).toBe(false);
      const video = criar((d) => d.createElement('video'));
      expect(executarComando('clicar', video, undefined)).toBe(false);
      expect(clique).not.toHaveBeenCalled();
      expect(SELETOR_BLOQUEADO).toBe('video, canvas, [data-guia-livre], [data-tela-bloqueado]');
    });
  });
});
