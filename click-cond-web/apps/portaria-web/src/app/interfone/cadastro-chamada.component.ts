import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApartamentosApi, Apartamento } from '../apartamentos/apartamentos.service';
import { rotuloUnidade as rotuloApartamento } from '../shared/bloco-label.util';
import { cpfValido, soDigitos } from '../shared/documento.util';
import { CorpoCadastro, EstadoEscuta, InterfoneApi, PessoaParaCadastro } from './interfone.api';
import { rotuloUnidade } from './interfone-lista';
import { CadastroChamada, InterfoneStore, PreCadastroChamada } from './interfone.store';

type TipoVisitante = CorpoCadastro['tipo'];

const TIPOS: { valor: TipoVisitante; rotulo: string }[] = [
  { valor: 'visita', rotulo: 'Visita' },
  { valor: 'servico', rotulo: 'Prestador' },
  { valor: 'entrega', rotulo: 'Entrega' },
];

const TEXTO_ESCUTA: Record<EstadoEscuta, string> = {
  ouvindo: 'IA ouvindo',
  indisponivel: 'escuta indisponível',
  encerrada: 'escuta encerrada',
};

const MAX_RESULTADOS = 8;
const ESPERA_BUSCA_MS = 300;
/** Espera o CPF assentar (digitado ou sugerido) antes de procurar o cadastro. */
const ESPERA_CPF_MS = 400;
/** Lista de pessoas já cadastradas no nome (pedido do dono, 02/12): até 6, a partir de 2 letras, ~250 ms sem digitar. */
const MAX_PESSOAS = 6;
const MIN_LETRAS_PESSOAS = 2;
const ESPERA_PESSOAS_MS = 250;
/** Ids únicos do combobox do nome (acessibilidade) quando há mais de um formulário na página. */
let instancias = 0;

/** Letras e números do termo, sem acento nem sinais ("É." → 1). */
function letrasDoTermo(t: string): number {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]/g, '').length;
}

/** Pessoa do condomínio achada pelo CPF ("Cadastro encontrado"). */
interface CadastroEncontrado {
  cpf: string;
  nome: string;
  foto_url: string | null;
  bloqueado: boolean;
  /** Com o nome do campo, o cadastro usaria o rosto desta Pessoa (revisão I3). */
  nomeBate: boolean;
}

/** CPF digitado ou sugerido em 000.000.000-00 (só os 11 primeiros dígitos). */
export function mascaraCpf(valor: string): string {
  const d = soDigitos(valor).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/**
 * Cadastro do visitante na ligação do facial (painel do interfone). O porteiro preenche à mão; quando a escuta da IA
 * está ligada, o nome e o CPF ouvidos chegam como sugestão ("ouvido pela IA — confira") e só valem com o clique dele.
 *
 * Regras da sugestão: campo vazio ou ainda marcado recebe a sugestão nova e fica marcado; campo que o porteiro
 * editou nunca é sobrescrito (nem volta a marca); "Confirmar" tira a marca e o campo deixa de receber sugestões.
 *
 * Pedido do dono (02/12): o nome (digitado ou ouvido) lista as pessoas JÁ cadastradas no condomínio; escolher uma
 * reaproveita ESSA Pessoa (id_pessoa) com o documento dela; mexer no nome ou "Limpar seleção" volta ao cadastro novo.
 *
 * Zoneless: os eventos do socket chegam pelo store (signals); as respostas da busca de unidade gravam em signal.
 */
@Component({
  selector: 'app-cadastro-chamada',
  standalone: true,
  template: `
    @if (store.cadastro(); as cad) {
      <section class="ps-panel px-4 py-4 flex flex-col gap-3" aria-label="Cadastro do visitante" data-teste="cadastro-chamada">
        <div class="flex items-center justify-between gap-2">
          <p class="ps-label">Cadastro do visitante</p>
          @if (textoEscuta(); as t) {
            <span class="ps-cap flex items-center gap-1.5" data-teste="escuta" role="status">
              <span class="ps-dot" [class.ps-dot-ok]="cad.escuta === 'ouvindo'" [class.ps-dot-pulse]="cad.escuta === 'ouvindo'" [class.ps-dot-ink]="cad.escuta !== 'ouvindo'"></span>{{ t }}
            </span>
          }
        </div>

        @if (cad.concluido) {
          @if (cad.mensagem; as m) {
            <p class="text-sm flex items-center gap-2" role="status" data-teste="mensagem-cadastro"><span class="ps-dot ps-dot-ok"></span>{{ m.texto }}</p>
          }
          <div class="flex"><button type="button" class="ps-btn ps-btn-sec" (click)="store.fecharCadastro()">Fechar</button></div>
        } @else {
        <div role="radiogroup" aria-label="Tipo de visitante" class="flex gap-1.5">
          @for (t of tipos; track t.valor) {
            <button
              type="button"
              role="radio"
              class="ps-btn flex-1 !py-1.5 !px-2 text-xs"
              [class.ps-btn-sec]="tipo() !== t.valor"
              [attr.aria-checked]="tipo() === t.valor"
              (click)="escolherTipo(t.valor)"
            >{{ t.rotulo }}</button>
          }
        </div>

        <div class="flex flex-col gap-1">
          <label class="ps-cap" [attr.for]="idCampoNome">Nome</label>
          <div class="ps-field">
            <input
              type="text"
              maxlength="120"
              autocomplete="off"
              data-teste="campo-nome"
              role="combobox"
              aria-autocomplete="list"
              [id]="idCampoNome"
              [attr.aria-expanded]="listaAberta()"
              [attr.aria-controls]="idLista"
              [attr.aria-activedescendant]="listaAberta() && ativo() >= 0 ? idOpcao(ativo()) : null"
              [value]="nome()"
              (input)="editarNome($any($event.target).value)"
              (keydown)="teclaNoNome($event)"
              (focus)="reabrirLista()"
              (blur)="listaAberta.set(false)"
            />
          </div>
          <!-- Pedido do dono (02/12): pessoas JÁ cadastradas no condomínio com esse nome, para não criar outra. -->
          @if (listaAberta()) {
            <ul
              [id]="idLista"
              role="listbox"
              aria-label="Pessoas já cadastradas"
              class="flex flex-col border border-[var(--line-200)] bg-[var(--bg-100)]"
              data-teste="lista-pessoas"
            >
              @for (p of pessoas(); track p.id; let i = $index) {
                <li
                  role="option"
                  class="flex items-center gap-2 px-2 py-1.5 cursor-pointer border-b border-[var(--line-100)] last:border-b-0"
                  data-teste="pessoa-sugerida"
                  [id]="idOpcao(i)"
                  [attr.aria-selected]="i === ativo()"
                  [style.background]="i === ativo() ? 'var(--bg-300)' : null"
                  [style.box-shadow]="i === ativo() ? 'inset 3px 0 0 var(--brand)' : null"
                  (mousedown)="$event.preventDefault(); escolherPessoa(p)"
                  (mouseenter)="ativo.set(i)"
                >
                  @if (p.foto_url) {
                    <img [src]="p.foto_url" alt="" class="w-9 h-9 shrink-0 object-cover border border-[var(--line-200)]" />
                  } @else {
                    <span aria-hidden="true" class="w-9 h-9 shrink-0 grid place-items-center border border-[var(--line-200)] text-sm">{{ inicial(p.nome) }}</span>
                  }
                  <span class="flex flex-col min-w-0">
                    <span class="text-sm truncate">{{ p.nome }}</span>
                    <span class="ps-cap truncate text-[var(--ink-muted)]">
                      {{ p.tipo === 'prestador' ? 'Prestador' : 'Visitante' }}{{ p.ultima_unidade ? ' · ' + p.ultima_unidade.rotulo : '' }}{{ p.cpf_mascarado ? ' · CPF ' + p.cpf_mascarado : '' }}{{ p.bloqueado ? ' · Bloqueado' : '' }}
                    </span>
                  </span>
                </li>
              }
            </ul>
          }
        </div>
        @if (escolhida(); as esc) {
          <div class="flex flex-wrap items-center justify-between gap-2 border border-[var(--line-200)] px-3 py-2 -mt-1" role="status" data-teste="pessoa-escolhida">
            <p class="text-sm flex items-center gap-2 min-w-0"><span class="ps-dot ps-dot-ok"></span><span>Já cadastrado: {{ esc.nome }}</span></p>
            <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs shrink-0" data-teste="limpar-escolha" (click)="limparEscolha()">Limpar seleção</button>
          </div>
          @if (esc.bloqueado) {
            <p class="text-sm flex items-center gap-2" role="alert" data-teste="aviso-bloqueado"><span class="ps-dot ps-dot-danger"></span>Atenção: esta pessoa está bloqueada no condomínio. Fale com o síndico antes de liberar.</p>
          }
        }
        @if (marcaNome()) {
          <div class="flex items-center justify-between gap-2 -mt-2">
            <p class="ps-cap text-[var(--ink-muted)]" data-teste="marca-nome">ouvido pela IA — confira</p>
            <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs" data-teste="confirmar-nome" (click)="marcaNome.set(false)">Confirmar</button>
          </div>
        }

        @if (tipo() !== 'entrega') {
          <label class="flex flex-col gap-1">
            <span class="ps-cap">CPF (opcional)</span>
            <div class="ps-field">
              <input
                type="text"
                inputmode="numeric"
                class="tabular-nums"
                maxlength="14"
                autocomplete="off"
                data-teste="campo-cpf"
                [attr.placeholder]="escolhida() ? 'sem CPF no cadastro' : '000.000.000-00'"
                [readOnly]="!!escolhida()"
                [attr.aria-readonly]="escolhida() ? 'true' : null"
                [value]="escolhida() ? (escolhida()?.cpf_mascarado ?? '') : cpf()"
                (input)="editarCpf($any($event.target))"
              />
            </div>
          </label>
          @if (escolhida()) {
            <p class="ps-cap text-[var(--ink-muted)] -mt-2" data-teste="documento-mantido">Já cadastrado — documento mantido</p>
          }
          @if (marcaCpf()) {
            <div class="flex items-center justify-between gap-2 -mt-2">
              <p class="ps-cap text-[var(--ink-muted)]" data-teste="marca-cpf">ouvido pela IA — confira</p>
              <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs" data-teste="confirmar-cpf" (click)="marcaCpf.set(false)">Confirmar</button>
            </div>
          }
          @if (encontrado(); as enc) {
            <div class="flex flex-col gap-1.5 border border-[var(--line-200)] px-3 py-2" role="status" data-teste="cadastro-encontrado">
              @if (enc.nome) {
                <p class="text-sm flex items-center gap-2"><span class="ps-dot ps-dot-ok"></span>Cadastro encontrado: {{ enc.nome }}</p>
              } @else if (nome().trim()) {
                <p class="text-sm flex items-center gap-2"><span class="ps-dot ps-dot-warn"></span>CPF já cadastrado com outro nome — confira o documento</p>
              } @else {
                <p class="text-sm flex items-center gap-2"><span class="ps-dot ps-dot-warn"></span>CPF já cadastrado — digite o nome para conferir</p>
              }
              @if (enc.foto_url) {
                <p class="ps-cap">Já tem foto. Tirar outra é opcional: a nova entra no lugar da antiga.</p>
              }
              @if (enc.nome && nome().trim() !== enc.nome) {
                <div class="flex">
                  <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs" data-teste="usar-nome-cadastro" (click)="usarNomeDoCadastro()">Usar o nome do cadastro</button>
                </div>
              }
            </div>
            @if (!enc.nomeBate && enc.nome && nome().trim()) {
              <p class="text-sm flex items-center gap-2" role="alert" data-teste="aviso-nome"><span class="ps-dot ps-dot-danger"></span>Este CPF é de outra pessoa do cadastro: com este nome o cadastro pede confirmação. Use o nome do cadastro ou confira o CPF.</p>
            }
            @if (enc.bloqueado) {
              <p class="text-sm flex items-center gap-2" role="alert" data-teste="aviso-bloqueado"><span class="ps-dot ps-dot-danger"></span>Atenção: esta pessoa está bloqueada no condomínio. Fale com o síndico antes de liberar.</p>
            }
          }
        }

        <div class="flex flex-col gap-1">
          <span class="ps-cap">Unidade</span>
          @if (cad.chamada.tipo === 'facial_unidade') {
            <p class="text-sm" data-teste="unidade-fixa">{{ unidadeDaChamada(cad) }}</p>
          } @else {
            @if (unidade(); as u) {
              <div class="flex items-center justify-between gap-2">
                <p class="text-sm" data-teste="unidade-escolhida">{{ u.rotulo }}</p>
                <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs" (click)="trocarUnidade()">Trocar</button>
              </div>
              @if (unidadeSugerida() === u.id) {
                <p class="ps-cap text-[var(--ink-muted)]" data-teste="unidade-sugerida">Unidade da última visita — confira com o visitante.</p>
              }
            } @else {
              <div class="ps-field">
                <input
                  type="search"
                  aria-label="Buscar unidade"
                  placeholder="Buscar bloco ou apartamento"
                  autocomplete="off"
                  data-teste="busca-unidade"
                  [value]="busca()"
                  (input)="buscar($any($event.target).value)"
                />
              </div>
              @if (resultados().length) {
                <div class="flex flex-col gap-1" data-teste="resultados-unidade">
                  @for (a of resultados(); track a.id) {
                    <button type="button" class="ps-btn ps-btn-sec !py-1 text-left text-sm" (click)="escolher(a)">{{ rotuloDe(a) }}</button>
                  }
                </div>
              }
            }
          }
        </div>

        @if (tipo() !== 'entrega') {
          <div class="flex items-center gap-3">
            <button
              type="button"
              class="ps-btn ps-btn-sec !py-1 !px-3 text-xs disabled:opacity-40"
              [disabled]="!emConversa() || store.fotografando()"
              (click)="tirarFoto()"
            >{{ store.fotografando() ? 'Tirando…' : 'Tirar foto' }}</button>
            @if (previa() ?? fotoDoCadastro(); as f) {
              <img [src]="f" [alt]="previa() ? 'Prévia da foto do visitante' : 'Foto do cadastro do visitante'" class="w-14 h-14 object-cover border border-[var(--line-200)]" data-teste="previa-foto" />
            }
          </div>

          @if (pedeConfirmacao()) {
            <label class="flex items-start gap-2">
              <input
                type="checkbox"
                class="mt-1"
                data-teste="confirmou-mesma-pessoa"
                [checked]="confirmouMesma()"
                (change)="confirmouMesma.set($any($event.target).checked)"
              />
              <span class="flex flex-col">
                <span class="text-sm">Conferi: é a mesma pessoa da foto do cadastro</span>
                <span class="ps-cap">Sem isso, a foto do cadastro fica como está.</span>
              </span>
            </label>
          }

          <label class="flex items-start gap-2">
            <input
              type="checkbox"
              class="mt-1"
              data-teste="consentimento"
              [checked]="consentimento()"
              (change)="consentimento.set($any($event.target).checked)"
            />
            <span class="flex flex-col">
              <span class="text-sm">Visitante autorizou o rosto</span>
              <span class="ps-cap">Só marque se a pessoa tem 18 anos ou mais.</span>
            </span>
          </label>
        }

        <!-- Resultado do cadastro e da foto fica aqui, junto dos botões (não no aviso solto do painel). -->
        @if (erroLocal() ?? cad.mensagem?.texto; as e) {
          <p class="text-sm text-[var(--ink-muted)] flex items-center gap-2" role="alert" data-teste="mensagem-cadastro"><span class="ps-dot ps-dot-danger"></span>{{ e }}</p>
        }
        @if (cpfDeOutra(); as c) {
          <div class="flex flex-col gap-1.5 border border-[var(--line-200)] px-3 py-2" data-teste="cpf-de-outra-pessoa">
            <p class="ps-cap">Só confirme se conferiu o documento: o visitante entra como a pessoa do cadastro{{ c.dica ? ' (' + c.dica + ')' : '' }}, não com o nome digitado.</p>
            <div class="flex">
              <button
                type="button"
                class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs disabled:opacity-40"
                data-teste="confirmar-cpf-outra-pessoa"
                [attr.data-tela-bloqueado]="c.abrir ? '' : null"
                [disabled]="store.cadastrando() || (c.abrir && !podeAbrirAqui())"
                (click)="confirmarCpfDeOutraPessoa()"
              >É a mesma pessoa — {{ c.abrir ? 'cadastrar e abrir' : 'cadastrar' }}</button>
            </div>
          </div>
        }
        @if (cad.fim !== null) {
          <p class="ps-cap" data-teste="prazo">A chamada terminou. Dá para cadastrar até 5 min depois do fim, sem abrir o portão.</p>
        }
        @if (tipo() === 'entrega') {
          <div class="flex flex-col gap-1.5">
            <div class="flex gap-1.5" role="group" aria-label="Destino da entrega">
              @for (d of destinos; track d.valor) {
                <button
                  type="button"
                  class="ps-btn flex-1 !py-1.5 !px-2 text-xs"
                  [class.ps-btn-sec]="destinoEntrega() !== d.valor"
                  [attr.aria-pressed]="destinoEntrega() === d.valor"
                  (click)="destinoEntrega.set(d.valor); erroLocal.set(null)"
                >{{ d.rotulo }}</button>
              }
            </div>
            <p class="ps-cap">Delivery vai para a tela Delivery; Encomenda vai para Encomendas. Use "Cadastrar e abrir portão".</p>
          </div>
        }

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="ps-btn flex-1 disabled:opacity-40"
            [disabled]="!podeAbrirAqui() || store.cadastrando()"
            (click)="enviar(true)"
            data-tela-bloqueado
          >Cadastrar e abrir portão</button>
          <button
            type="button"
            class="ps-btn ps-btn-sec disabled:opacity-40"
            [disabled]="tipo() === 'entrega' || store.cadastrando()"
            (click)="enviar(false)"
          >Cadastrar</button>
          <button type="button" class="ps-btn ps-btn-sec" (click)="store.fecharCadastro()">Fechar</button>
        </div>
        }
      </section>
    }
  `,
})
export class CadastroChamadaComponent {
  readonly store = inject(InterfoneStore);
  private readonly aptos = inject(ApartamentosApi);
  private readonly api = inject(InterfoneApi);

  readonly tipos = TIPOS;
  readonly nome = signal('');
  /** CPF como aparece no campo (com a máscara). */
  readonly cpf = signal('');
  readonly tipo = signal<TipoVisitante>('visita');
  readonly destinoEntrega = signal<'delivery' | 'encomenda' | null>(null);
  readonly destinos = [
    { valor: 'delivery' as const, rotulo: 'Delivery (comida)' },
    { valor: 'encomenda' as const, rotulo: 'Encomenda (pacote)' },
  ];
  readonly consentimento = signal(false);
  readonly marcaNome = signal(false);
  readonly marcaCpf = signal(false);
  readonly busca = signal('');
  readonly resultados = signal<Apartamento[]>([]);
  readonly unidade = signal<{ id: number; rotulo: string } | null>(null);
  readonly previa = signal<string | null>(null);
  readonly erroLocal = signal<string | null>(null);
  /** Cadastro achado pelo CPF do campo (some quando o CPF muda). */
  readonly encontrado = signal<CadastroEncontrado | null>(null);
  /** Pessoa já cadastrada escolhida na lista do nome (pedido do dono, 02/12): o cadastro reaproveita ESSA Pessoa. */
  readonly escolhida = signal<PessoaParaCadastro | null>(null);
  /** Lista de pessoas já cadastradas que casam com o nome; `ativo` = opção marcada pelo teclado (-1: nenhuma). */
  readonly pessoas = signal<PessoaParaCadastro[]>([]);
  readonly listaAberta = signal(false);
  readonly ativo = signal(-1);
  /** Unidade preenchida pela última visita da pessoa escolhida (o porteiro pode trocar). */
  readonly unidadeSugerida = signal<number | null>(null);
  /** Sem foto nova, a prévia é a foto do cadastro encontrado (pelo CPF) ou escolhido (na lista). */
  readonly fotoDoCadastro = computed(() => this.encontrado()?.foto_url ?? this.escolhida()?.foto_url ?? null);
  /** "Conferi: é a mesma pessoa" (revisão I1): só com foto no cadastro E foto tirada neste formulário. */
  readonly confirmouMesma = signal(false);
  readonly pedeConfirmacao = computed(() => !!this.fotoDoCadastro() && !!this.previa());
  /**
   * Produção 01/12 (chamada 185): a API recusou porque o CPF é de outra Pessoa, com outro nome (`dica` = nome dela
   * mascarado). "É a mesma pessoa" reenvia o mesmo nome/CPF/abrir com a confirmação; mexer no nome ou no CPF some.
   */
  readonly cpfDeOutra = signal<{ dica: string; abrir: boolean } | null>(null);

  /** O porteiro digitou no campo: a sugestão nunca mais o sobrescreve. */
  private editadoNome = false;
  private editadoCpf = false;
  /** Última sugestão já tratada de cada campo (a API reenvia a mesma a cada janela). */
  private tratado: { nome?: string; cpf?: string } = {};
  private idChamada: number | null = null;
  private pedidoBusca = 0;
  private timerBusca: ReturnType<typeof setTimeout> | null = null;
  private pedidoCpf = 0;
  private timerCpf: ReturnType<typeof setTimeout> | null = null;
  /** CPF|nome da última consulta (o mesmo par não é consultado de novo). */
  private consultado = '';
  private pedidoPessoas = 0;
  private timerPessoas: ReturnType<typeof setTimeout> | null = null;
  private readonly instancia = ++instancias;
  readonly idCampoNome = `cadastro-nome-${this.instancia}`;
  readonly idLista = `cadastro-pessoas-${this.instancia}`;

  readonly textoEscuta = computed(() => {
    const e = this.store.cadastro()?.escuta;
    return e ? TEXTO_ESCUTA[e] : null;
  });

  /** A chamada do cadastro ainda é a conversa deste console. */
  readonly emConversa = computed(() => {
    const cad = this.store.cadastro();
    return !!cad && this.store.emChamada()?.id === cad.chamada.id && this.store.estado() === 'em_chamada';
  });

  readonly podeAbrirAqui = computed(() => this.emConversa() && this.store.podeAbrir());

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.timerBusca) clearTimeout(this.timerBusca);
      if (this.timerCpf) clearTimeout(this.timerCpf);
      if (this.timerPessoas) clearTimeout(this.timerPessoas);
    });
    effect(() => {
      const cad = this.store.cadastro();
      untracked(() => this.aplicar(cad));
    });
  }

  unidadeDaChamada(cad: CadastroChamada): string {
    return rotuloUnidade(cad.chamada);
  }

  rotuloDe(a: Apartamento): string {
    return rotuloApartamento(a.bloco, a.apto);
  }

  editarNome(valor: string): void {
    // Mexer no nome depois de escolher um cadastro derruba a escolha (o nome passa a ser de outra pessoa).
    if (this.escolhida()) this.soltarEscolha();
    this.nome.set(valor);
    this.editadoNome = true;
    this.store.marcarCadastroMexido();
    this.marcaNome.set(false);
    this.erroLocal.set(null);
    this.cpfDeOutra.set(null);
    this.procurarCadastro();
    this.procurarPessoas(valor);
  }

  idOpcao(i: number): string {
    return `${this.idLista}-${i}`;
  }

  inicial(nome: string): string {
    return (nome.trim()[0] ?? '?').toUpperCase();
  }

  /**
   * Pedido do dono (02/12): o nome digitado (ou ouvido pela IA) com 2+ letras procura, depois de assentar, as pessoas
   * já cadastradas no condomínio. Resposta velha (outro termo, outra chamada ou já escolhida) é ignorada.
   */
  private procurarPessoas(texto: string): void {
    const termo = texto.trim();
    const pedido = ++this.pedidoPessoas;
    if (this.timerPessoas) clearTimeout(this.timerPessoas);
    this.timerPessoas = null;
    const id = this.idChamada;
    if (id === null || this.escolhida() || letrasDoTermo(termo) < MIN_LETRAS_PESSOAS) {
      this.fecharLista(true);
      return;
    }
    this.timerPessoas = setTimeout(() => {
      this.timerPessoas = null;
      this.api.pessoasParaCadastro(id, termo).subscribe({
        next: (lista) => {
          if (pedido !== this.pedidoPessoas || id !== this.idChamada || this.escolhida()) return;
          const l = Array.isArray(lista) ? lista.slice(0, MAX_PESSOAS) : [];
          this.pessoas.set(l);
          this.ativo.set(-1);
          this.listaAberta.set(l.length > 0);
        },
        error: () => {
          if (pedido === this.pedidoPessoas) this.fecharLista(true);
        },
      });
    }, ESPERA_PESSOAS_MS);
  }

  private fecharLista(esvaziar = false): void {
    this.listaAberta.set(false);
    if (esvaziar) {
      this.pessoas.set([]);
      this.ativo.set(-1);
    }
  }

  /** Voltar ao campo com a lista ainda valendo (sem escolha) mostra de novo. */
  reabrirLista(): void {
    if (!this.escolhida() && this.pessoas().length) this.listaAberta.set(true);
  }

  /** ↑/↓ marcam a opção, Enter escolhe a marcada, Esc fecha a lista (sem fechar o painel). */
  teclaNoNome(ev: KeyboardEvent): void {
    const n = this.pessoas().length;
    if (!n || this.escolhida()) return;
    const aberta = this.listaAberta();
    switch (ev.key) {
      case 'ArrowDown':
        ev.preventDefault();
        if (!aberta) {
          this.listaAberta.set(true);
          if (this.ativo() < 0) this.ativo.set(0);
        } else this.ativo.set(Math.min(this.ativo() + 1, n - 1));
        break;
      case 'ArrowUp':
        if (!aberta) return;
        ev.preventDefault();
        this.ativo.set(Math.max(this.ativo() - 1, 0));
        break;
      case 'Enter': {
        const p = aberta ? this.pessoas()[this.ativo()] : undefined;
        if (!p) return;
        ev.preventDefault();
        this.escolherPessoa(p);
        break;
      }
      case 'Escape':
        if (!aberta) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.listaAberta.set(false);
        break;
    }
  }

  /**
   * Escolher na lista: o nome é o do cadastro, o CPF fica o dele (mascarado, só leitura, nunca reenviado), o tipo
   * vem do cadastro e, sem unidade escolhida, a da última visita vira sugestão. O envio leva o id da Pessoa.
   */
  escolherPessoa(p: PessoaParaCadastro): void {
    const cad = this.store.cadastro();
    if (!cad || cad.concluido) return;
    this.pedidoPessoas++;
    if (this.timerPessoas) clearTimeout(this.timerPessoas);
    this.timerPessoas = null;
    this.escolhida.set(p);
    this.fecharLista(true);
    this.nome.set(p.nome);
    this.editadoNome = true;
    this.marcaNome.set(false);
    // O CPF digitado/sugerido sai: vale o documento do cadastro escolhido.
    this.cpf.set('');
    this.marcaCpf.set(false);
    this.pedidoCpf++;
    if (this.timerCpf) clearTimeout(this.timerCpf);
    this.timerCpf = null;
    this.consultado = '';
    this.encontrado.set(null);
    this.cpfDeOutra.set(null);
    this.erroLocal.set(null);
    this.confirmouMesma.set(false);
    this.escolherTipo(p.tipo === 'prestador' ? 'servico' : 'visita');
    if (cad.chamada.tipo !== 'facial_unidade' && p.ultima_unidade && !this.unidade()) {
      this.unidade.set({ id: p.ultima_unidade.id, rotulo: p.ultima_unidade.rotulo });
      this.unidadeSugerida.set(p.ultima_unidade.id);
      this.busca.set('');
      this.resultados.set([]);
    }
    this.store.marcarCadastroMexido();
  }

  /** "Limpar seleção": volta ao cadastro novo (o nome fica para o porteiro conferir; o CPF volta a ser digitável). */
  limparEscolha(): void {
    this.soltarEscolha();
    this.fecharLista(true);
    this.erroLocal.set(null);
    this.cpfDeOutra.set(null);
    this.confirmouMesma.set(false);
    this.store.marcarCadastroMexido();
  }

  private soltarEscolha(): void {
    this.escolhida.set(null);
    const sugerida = this.unidadeSugerida();
    if (sugerida !== null && this.unidade()?.id === sugerida) this.unidade.set(null);
    this.unidadeSugerida.set(null);
  }

  editarCpf(input: HTMLInputElement): void {
    input.value = this.digitarCpf(input.value);
  }

  /** CPF digitado pelo porteiro (no campo ou no painel Liberar): devolve o valor com a máscara. */
  private digitarCpf(valor: string): string {
    const m = mascaraCpf(valor);
    this.cpf.set(m);
    this.editadoCpf = true;
    this.store.marcarCadastroMexido();
    this.marcaCpf.set(false);
    this.erroLocal.set(null);
    this.cpfDeOutra.set(null);
    this.procurarCadastro();
    return m;
  }

  /**
   * Adendo 11/12: o que o porteiro digitou no painel Liberar entra pelos mesmos caminhos da digitação aqui — o campo
   * fica como editado por ele (a sugestão da IA não sobrescreve) e o CPF/nome consultam o cadastro. Campo vazio no
   * painel fica livre para a sugestão.
   */
  private aplicarPreCadastro(cad: CadastroChamada, pre: PreCadastroChamada): void {
    this.escolherTipo(pre.tipo);
    const nome = pre.nome.trim();
    if (nome) this.editarNome(nome);
    const cpf = soDigitos(pre.cpf);
    if (cpf) this.digitarCpf(cpf);
    // Rascunho de um formulário devolvido (Task 7b): a caixa do rosto e a foto tirada lá.
    if (pre.consentimento) this.consentimento.set(true);
    if (pre.previa) {
      this.previa.set(pre.previa);
      this.store.marcarCadastroMexido();
    }
    const id = pre.id_apartamento;
    if (id === null || cad.chamada.tipo === 'facial_unidade') return;
    const rotulo = pre.rotulo_apartamento?.trim();
    if (rotulo) {
      this.unidade.set({ id, rotulo });
      return;
    }
    // Sem o rótulo: procura a unidade pelo id (resposta de outra chamada ou com unidade já escolhida não vale).
    const idChamada = cad.chamada.id;
    this.aptos.list().subscribe({
      next: (lista) => {
        const a = Array.isArray(lista) ? lista.find((x) => x.id === id) : undefined;
        if (a && idChamada === this.idChamada && !this.unidade()) this.escolher(a);
      },
      error: () => undefined,
    });
  }

  /**
   * Task 7b: o formulário vai sair da tela com a chamada ainda aberta (o painel Liberar devolve a ligação ao painel
   * global): o que dá para refazer no outro formulário. A pessoa escolhida na lista, a marca "ouvido pela IA" e o
   * "Conferi: é a mesma pessoa" não vão (o outro formulário recebe tudo como digitado pelo porteiro).
   */
  rascunho(): PreCadastroChamada | null {
    const cad = this.store.cadastro();
    if (!cad || cad.concluido || cad.chamada.id !== this.idChamada) return null;
    const u = this.unidade();
    return {
      nome: this.nome().trim(),
      cpf: this.escolhida() ? null : soDigitos(this.cpf()) || null,
      id_apartamento: u?.id ?? null,
      tipo: this.tipo(),
      rotulo_apartamento: u?.rotulo ?? null,
      consentimento: this.consentimento(),
      previa: this.previa(),
    };
  }

  /** "Usar o nome do cadastro": um clique do porteiro (nunca automático sobre um nome digitado). */
  usarNomeDoCadastro(): void {
    const enc = this.encontrado();
    if (!enc?.nome) return;
    this.nome.set(enc.nome);
    this.marcaNome.set(false);
    this.cpfDeOutra.set(null);
    this.editadoNome = true;
    this.store.marcarCadastroMexido();
    this.nomeDoCadastroNoCampo(enc);
  }

  /** O nome do cadastro no campo bate por definição: sem aviso e sem consultar de novo. */
  private nomeDoCadastroNoCampo(enc: CadastroEncontrado): void {
    this.pedidoCpf++;
    if (this.timerCpf) clearTimeout(this.timerCpf);
    this.timerCpf = null;
    this.consultado = `${enc.cpf}|${enc.nome}`;
    this.encontrado.set({ ...enc, nomeBate: true });
  }

  /**
   * Pedido do dono (30/11): CPF válido no campo (digitado ou sugerido), depois de assentar, procura o
   * cadastro da Pessoa — com a foto, "Tirar foto" vira opcional. Resposta velha (outro CPF ou outra
   * chamada) é ignorada. Nome vazio (ou só sugerido pela IA) recebe o do cadastro.
   */
  private procurarCadastro(): void {
    const cpf = soDigitos(this.cpf());
    const nome = this.nome().trim();
    const id = this.idChamada;
    const valido = id !== null && cpf.length === 11 && cpfValido(cpf);
    // Outro CPF: o cadastro na tela some. Só o nome mudou: fica enquanto confere de novo (I3).
    if (this.encontrado()?.cpf !== cpf) this.encontrado.set(null);
    if (!valido) this.consultado = '';
    const chave = `${cpf}|${nome}`;
    if (!valido || chave === this.consultado) return;
    const pedido = ++this.pedidoCpf;
    if (this.timerCpf) clearTimeout(this.timerCpf);
    this.timerCpf = setTimeout(() => {
      this.timerCpf = null;
      this.consultado = chave;
      this.api.pessoaPeloCpf(id, cpf, nome).subscribe({
        next: (r) => {
          if (pedido !== this.pedidoCpf || id !== this.idChamada) return;
          if (!r?.encontrada) return this.encontrado.set(null);
          const enc: CadastroEncontrado = {
            cpf,
            nome: (r.nome ?? '').trim(),
            foto_url: r.foto_url ?? null,
            bloqueado: !!r.bloqueado,
            nomeBate: r.nome_bate === true,
          };
          this.encontrado.set(enc);
          if (enc.nome && !this.editadoNome && (this.nome().trim() === '' || this.marcaNome())) {
            this.nome.set(enc.nome);
            this.marcaNome.set(false);
            this.nomeDoCadastroNoCampo(enc);
          }
        },
        error: () => {
          if (pedido !== this.pedidoCpf) return;
          this.encontrado.set(null);
          this.consultado = '';
        },
      });
    }, ESPERA_CPF_MS);
  }

  buscar(texto: string): void {
    this.busca.set(texto);
    const termo = texto.trim();
    const pedido = ++this.pedidoBusca;
    if (this.timerBusca) clearTimeout(this.timerBusca);
    this.timerBusca = null;
    if (!termo) {
      this.resultados.set([]);
      return;
    }
    // Espera o porteiro parar de digitar: um pedido por busca, não por tecla.
    this.timerBusca = setTimeout(() => {
      this.timerBusca = null;
      this.pesquisar(termo, pedido);
    }, ESPERA_BUSCA_MS);
  }

  private pesquisar(termo: string, pedido: number): void {
    if (pedido !== this.pedidoBusca) return;
    this.aptos.list(termo).subscribe({
      next: (lista) => {
        if (pedido !== this.pedidoBusca) return; // resposta de uma busca mais velha
        this.resultados.set(Array.isArray(lista) ? lista.slice(0, MAX_RESULTADOS) : []);
      },
      error: () => {
        if (pedido === this.pedidoBusca) this.resultados.set([]);
      },
    });
  }

  escolher(a: Apartamento): void {
    this.unidade.set({ id: a.id, rotulo: this.rotuloDe(a) });
    this.resultados.set([]);
    this.erroLocal.set(null);
  }

  trocarUnidade(): void {
    this.unidade.set(null);
    this.unidadeSugerida.set(null);
  }

  async tirarFoto(): Promise<void> {
    const id = this.store.cadastro()?.chamada.id;
    const r = await this.store.tirarFoto();
    // A foto que volta depois de trocar de chamada não é a deste visitante.
    if (r?.ok && r.foto_url && id !== undefined && this.store.cadastro()?.chamada.id === id) {
      this.previa.set(r.foto_url);
      // Foto nova: a conferência vale para ela, não para uma anterior.
      this.confirmouMesma.set(false);
    }
  }

  /** "É a mesma pessoa" depois da recusa `cpf_de_outra_pessoa`: o mesmo envio, com a confirmação explícita. */
  confirmarCpfDeOutraPessoa(): Promise<void> {
    const c = this.cpfDeOutra();
    return c ? this.enviar(c.abrir, true) : Promise.resolve();
  }

  /** Sair de Entrega descarta a escolha Delivery/Encomenda (voltar exige escolher de novo). */
  escolherTipo(t: TipoVisitante): void {
    this.tipo.set(t);
    if (t !== 'entrega') this.destinoEntrega.set(null);
  }

  async enviar(abrir: boolean, confirmouCpf = false): Promise<void> {
    const cad = this.store.cadastro();
    if (!cad || cad.concluido || this.store.cadastrando()) return;
    const tipo = this.tipo();
    if (abrir ? !this.podeAbrirAqui() : tipo === 'entrega') return;
    this.erroLocal.set(null);
    this.cpfDeOutra.set(null);
    const destino = tipo === 'entrega' ? this.destinoEntrega() : null;
    if (tipo === 'entrega' && !destino) return this.erroLocal.set('Escolha Delivery ou Encomenda.');

    const nome = this.nome().trim();
    if (nome.length < 2) return this.erroLocal.set('Informe o nome do visitante.');
    // Cadastro escolhido na lista: o documento dele fica (o mascarado nunca vai por cima).
    const escolhida = tipo === 'entrega' ? null : this.escolhida();
    const cpf = tipo === 'entrega' || escolhida ? '' : soDigitos(this.cpf());
    if (cpf && !cpfValido(cpf)) return this.erroLocal.set('CPF inválido. Confira os 11 números.');
    let idApartamento: number | null = null;
    if (cad.chamada.tipo !== 'facial_unidade') {
      const u = this.unidade();
      if (!u) return this.erroLocal.set('Escolha a unidade do visitante.');
      idApartamento = u.id;
    }

    const sug = cad.sugestao;
    const r = await this.store.cadastrar({
      nome,
      cpf: cpf || null,
      tipo,
      id_apartamento: idApartamento,
      consentimento_rosto: tipo !== 'entrega' && this.consentimento(),
      abrir,
      assistido: { nome: !!sug.nome && nome === sug.nome, cpf: !!cpf && cpf === sug.cpf },
      // Revisão I2: só a foto tirada neste formulário pode entrar no cadastro encontrado.
      foto_nova: tipo !== 'entrega' && !!this.previa(),
      // Produção 01/12 (chamada 185): também o "É a mesma pessoa" do CPF de outra Pessoa (só por clique).
      confirmou_mesma_pessoa: tipo !== 'entrega' && (confirmouCpf || (this.pedeConfirmacao() && this.confirmouMesma())),
      ...(escolhida ? { id_pessoa: escolhida.id } : {}),
      ...(destino ? { destino_entrega: destino } : {}),
    });
    if (r && !r.ok && r.motivo === 'cpf_de_outra_pessoa' && this.store.cadastro()?.chamada.id === cad.chamada.id) {
      this.cpfDeOutra.set({ dica: typeof r.dica_nome === 'string' ? r.dica_nome : '', abrir });
    }
  }

  /** Cadastro novo (outra chamada) zera o formulário; sugestão nova só entra nos campos que o porteiro não editou. */
  private aplicar(cad: CadastroChamada | null): void {
    if (!cad) return;
    if (cad.chamada.id !== this.idChamada) this.zerar(cad.chamada.id);
    // Ligação pedida pelo painel Liberar: o que o porteiro digitou lá entra antes da sugestão da IA.
    const pre = cad.concluido ? null : this.store.consumirPreCadastro(cad.chamada.id);
    if (pre) this.aplicarPreCadastro(cad, pre);
    const { nome, cpf } = cad.sugestao;
    if (nome && nome !== this.tratado.nome) {
      this.tratado.nome = nome;
      if (!this.editadoNome && (this.nome() === '' || this.marcaNome())) {
        this.nome.set(nome);
        this.marcaNome.set(true);
        this.procurarCadastro();
        // O nome ouvido pela IA também mostra os cadastros com esse nome.
        this.procurarPessoas(nome);
      }
    }
    if (cpf && cpf !== this.tratado.cpf) {
      this.tratado.cpf = cpf;
      if (!this.editadoCpf && !this.escolhida() && (this.cpf() === '' || this.marcaCpf())) {
        this.cpf.set(mascaraCpf(cpf));
        this.marcaCpf.set(true);
        this.procurarCadastro();
      }
    }
  }

  private zerar(id: number): void {
    this.idChamada = id;
    this.editadoNome = this.editadoCpf = false;
    this.tratado = {};
    this.nome.set('');
    this.cpf.set('');
    this.tipo.set('visita');
    this.destinoEntrega.set(null);
    this.consentimento.set(false);
    this.marcaNome.set(false);
    this.marcaCpf.set(false);
    this.busca.set('');
    this.resultados.set([]);
    this.unidade.set(null);
    this.previa.set(null);
    this.erroLocal.set(null);
    this.pedidoBusca++;
    this.encontrado.set(null);
    this.confirmouMesma.set(false);
    this.cpfDeOutra.set(null);
    this.consultado = '';
    this.pedidoCpf++;
    if (this.timerCpf) clearTimeout(this.timerCpf);
    this.timerCpf = null;
    this.escolhida.set(null);
    this.unidadeSugerida.set(null);
    this.pedidoPessoas++;
    if (this.timerPessoas) clearTimeout(this.timerPessoas);
    this.timerPessoas = null;
    this.fecharLista(true);
  }
}
