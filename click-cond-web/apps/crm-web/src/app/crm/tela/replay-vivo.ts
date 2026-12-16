import { Replayer } from 'rrweb';
import type { EventoTela } from './tela-eventos';
import type { AlvoReplay, CampoReplay, ReplayVivoLike } from './replay.tipos';

/** Tipos de input que não recebem texto (clicar basta). */
const SEM_TEXTO = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden', 'range', 'color']);

/**
 * Elemento do console sob o clique → campo de texto (ou null). Só input de texto e textarea: o comando `digitar` do
 * console só escreve neles (contenteditable não é campo).
 */
export function campoDe(el: Element | null): CampoReplay | null {
  if (!el) return null;
  const tag = el.tagName.toLowerCase();
  let senha = false;
  if (tag === 'input') {
    const tipo = (el.getAttribute('type') || 'text').toLowerCase();
    if (SEM_TEXTO.has(tipo)) return null;
    senha = tipo === 'password';
  } else if (tag !== 'textarea') {
    return null;
  }
  const rotulo = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || 'campo').trim().slice(0, 60);
  return { rotulo: rotulo || 'campo', senha };
}

/** Rótulo do alvo do comando: até 60 caracteres. */
const MAX_ROTULO = 60;
/** Sem rótulo confiável (texto de algo que não é clicável, campo sem nome): a auditoria diz só isto. */
export const SEM_ROTULO = 'elemento sem rótulo';
/** Quanto subir procurando aria-label/title (o ícone dentro do botão). */
const NIVEIS_ROTULO = 5;
/** Onde se digita: o texto de dentro é dado (valor, nome de morador), nunca rótulo. */
const CAMPOS = 'input, textarea, select, option, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
/** Só o texto destes vira rótulo (é o que o botão diz); `label` também, sem os campos de dentro. */
const CLICAVEIS = 'button, a, [role="button"], [role="menuitem"], [role="tab"]';
const COM_TEXTO = `${CLICAVEIS}, label`;

function textoCurto(t: string | null | undefined): string | null {
  const s = (t ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, MAX_ROTULO) : null;
}

/** Texto do nó sem o conteúdo de campos (valor de textarea, opções do select, contenteditable). */
function textoSemCampos(n: Node): string {
  let s = '';
  n.childNodes.forEach((c) => {
    if (c.nodeType === Node.TEXT_NODE) s += ` ${c.textContent ?? ''} `;
    else if (c.nodeType === Node.ELEMENT_NODE && !(c as Element).matches(CAMPOS)) s += textoSemCampos(c);
  });
  return s;
}

/**
 * O que a operadora clicou, em palavras, para a auditoria do comando (LGPD: nada do que está escrito na tela fora
 * de botões). Ordem:
 *  - campo (input, textarea, select, contenteditable, role=textbox): só aria-label, placeholder ou name;
 *  - aria-label ou title do nó ou de um ancestral próximo (o ícone dentro do botão);
 *  - o texto do botão, link, item de menu ou aba (ou de um label, sem os campos de dentro).
 * Sem nada disso: SEM_ROTULO — o texto de um elemento comum (nome de morador numa linha) nunca entra.
 */
export function rotuloDe(el: Element | null): string {
  if (!el) return SEM_ROTULO;
  const achado = el.closest(CAMPOS);
  const campo = achado?.matches('option') ? (achado.closest('select') ?? achado) : achado;
  if (campo) {
    return textoCurto(campo.getAttribute('aria-label')) ?? textoCurto(campo.getAttribute('placeholder')) ??
      textoCurto(campo.getAttribute('name')) ?? SEM_ROTULO;
  }
  let n: Element | null = el;
  for (let i = 0; n && i < NIVEIS_ROTULO; n = n.parentElement, i++) {
    const nome = textoCurto(n.getAttribute('aria-label')) ?? textoCurto(n.getAttribute('title'));
    if (nome) return nome;
    if (n.matches(COM_TEXTO)) break;
  }
  const base = el.closest(COM_TEXTO);
  return (base && textoCurto(textoSemCampos(base))) || SEM_ROTULO;
}

/**
 * Replayer do rrweb em modo ao vivo, num iframe `sandbox="allow-same-origin"` (sem scripts) criado pelo próprio
 * rrweb. O iframe não recebe clique (pointer-events none): o visor põe uma camada por cima e pergunta aqui qual nó
 * fica sob o ponto.
 *
 * Base de tempo: a mais nova entre o snapshot e os eventos que chegaram com ele. Tudo até ali entra na hora; o que
 * vem depois entra no ritmo do console, sem acumular atraso do tempo que o snapshot levou para chegar.
 */
export class ReplayVivo implements ReplayVivoLike {
  private replayer: Replayer | null = null;
  private host: HTMLElement | null = null;
  private largura = 1280;
  private altura = 720;
  private escala = 1;
  private area: { largura: number; altura: number } | null = null;

  montar(host: HTMLElement, snapshot: EventoTela[], depois: EventoTela[]): void {
    this.destruir();
    this.host = host;
    const inicio = Math.max(...snapshot.map((e) => e.timestamp));
    const seguintes = depois.filter((e) => e.timestamp >= inicio);
    const base = Math.max(inicio, ...seguintes.map((e) => e.timestamp)) + 1;
    const meta = snapshot.find((e) => e.type === 4)?.data;
    if (Number.isFinite(meta?.width) && Number.isFinite(meta?.height)) {
      this.largura = meta.width;
      this.altura = meta.height;
    }
    const r = new Replayer([], {
      root: host,
      liveMode: true,
      mouseTail: false,
      showWarning: false,
      triggerFocus: false,
      UNSAFE_replayCanvas: false,
      insertStyleRules: ['[data-tela-bloqueado], .rr-block { background: #1f2937 !important; }'],
    });
    this.replayer = r;
    r.on('resize', (d: any) => {
      if (Number.isFinite(d?.width) && Number.isFinite(d?.height)) {
        this.largura = d.width;
        this.altura = d.height;
        this.aplicarEscala();
      }
    });
    r.startLive(base);
    for (const e of [...snapshot, ...seguintes]) r.addEvent(e as any);
    this.aplicarEscala();
  }

  adicionar(evento: EventoTela): void {
    this.replayer?.addEvent(evento as any);
  }

  ajustar(largura: number, altura: number): void {
    this.area = { largura, altura };
    this.aplicarEscala();
  }

  private aplicarEscala(): void {
    const r = this.replayer;
    if (!r || !this.host) return;
    const a = this.area;
    this.escala = a ? Math.min(a.largura / this.largura, a.altura / this.altura, 1) : 1;
    if (!Number.isFinite(this.escala) || this.escala <= 0) this.escala = 1;
    r.wrapper.style.transform = `scale(${this.escala})`;
    r.wrapper.style.transformOrigin = '0 0';
    this.host.style.width = `${Math.round(this.largura * this.escala)}px`;
    this.host.style.height = `${Math.round(this.altura * this.escala)}px`;
  }

  alvoEm(x: number, y: number): AlvoReplay | null {
    const r = this.replayer;
    const doc = r?.iframe?.contentDocument;
    if (!r || !doc) return null;
    const el = doc.elementFromPoint(x / this.escala, y / this.escala);
    const mirror = r.getMirror();
    for (let n: Node | null = el; n; n = n.parentNode) {
      const id = mirror.getId(n as any);
      if (Number.isInteger(id) && id >= 0) return { id, campo: campoDe(el), rotulo: rotuloDe(el) };
    }
    return null;
  }

  destruir(): void {
    try {
      this.replayer?.destroy();
    } catch {
      /* já desmontado */
    }
    this.replayer = null;
    this.host?.replaceChildren();
  }
}
