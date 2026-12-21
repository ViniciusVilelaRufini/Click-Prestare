import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ServerClockService } from '../core/server-clock.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  Comunicado, ComunicadosApi, CreateComunicado, DestinosComunicado, PainelLeituras,
} from './comunicados.service';
import {
  AlvoComunicado, alvoDaApi, anexosDaString, blocosDasUnidades, conferirArquivos, conferirDestinatarios,
  marcarUnidades, montarDestinatarios, nomeDoAnexo, rotuloMarcarTodas, tipoDoAnexo,
} from './destinatarios-form';

/** Anexo no formulário: gravado (`url`) ou novo (`dataUrl` quando o FileReader termina). */
export interface AnexoForm {
  id: number;
  nome: string;
  url?: string;
  dataUrl?: string;
  /** Bytes do arquivo novo (0 para o gravado, que não sobe de novo). */
  tamanho: number;
}

/** Mensagem da API (Nest pode mandar lista) ou a do cliente. */
function mensagemDoErro(e: any, padrao: string): string {
  const m = e?.error?.message;
  if (Array.isArray(m) && m.length) return String(m[0]);
  if (typeof m === 'string' && m.trim()) return m;
  return e?.message ?? padrao;
}
import { FocoModalDirective } from './foco-modal.directive';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { papelDoToken } from '../auth/papel';
import { NetworkStatusService } from '../core/network-status.service';
import { recarregarAoReconectar } from '../core/recarregar-ao-reconectar';

@Component({
  selector: 'app-comunicados-page',
  standalone: true,
  imports: [CommonModule, FormsModule, FocoModalDirective],
  templateUrl: './comunicados-page.component.html',
})
export class ComunicadosPageComponent implements OnInit {
  private api = inject(ComunicadosApi);
  private confirm = inject(ConfirmService);
  private route = inject(ActivatedRoute);
  private auth = inject(AuthService);
  private relogio = inject(ServerClockService);
  private network = inject(NetworkStatusService);

  readonly comunicados = signal<Comunicado[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  /** Erro da carga da lista (some o estado vazio; recarrega ao reconectar). */
  readonly erroLista = signal<string | null>(null);
  readonly saving = signal(false);

  /**
   * Drawer aberto. Guardado em signal: sem zone.js, abrir pelo `?novo=true`
   * (fora de um evento da tela) não redesenhava a página.
   */
  private readonly formAberto = signal(false);
  get showForm(): boolean {
    return this.formAberto();
  }
  set showForm(v: boolean) {
    this.formAberto.set(v);
  }
  editingId: number | null = null;
  form: CreateComunicado = { titulo: '', descricao: '' };

  // Recorte, ciência e anexos do formulário. Signals: as respostas da API e o
  // FileReader terminam fora de um evento da tela e o console não usa zone.js.
  readonly alvo = signal<AlvoComunicado>('todos');
  readonly blocosSel = signal<string[]>([]);
  readonly unidadesSel = signal<number[]>([]);
  readonly exigeCiencia = signal(false);
  readonly anexos = signal<AnexoForm[]>([]);
  readonly destinos = signal<DestinosComunicado | null>(null);
  readonly carregandoDestinos = signal(false);
  readonly destinosErro = signal<string | null>(null);
  /** Edição: o recorte gravado vem do GET por id. */
  readonly carregandoRecorte = signal(false);
  /** Edição: o GET por id falhou (mensagem). O recorte gravado não é conhecido: não deixa trocar. */
  readonly recorteIndisponivel = signal<string | null>(null);
  readonly filtroUnidade = signal('');
  readonly unidadesFiltradas = computed(() => {
    const todas = this.destinos()?.unidades ?? [];
    const f = this.filtroUnidade().trim().toLowerCase();
    return f ? todas.filter((u) => u.rotulo.toLowerCase().includes(f)) : todas;
  });
  /** "Marcar bloco X": todas as unidades do bloco (a busca não restringe). */
  readonly blocosParaMarcar = computed(() => blocosDasUnidades(this.destinos()?.unidades ?? []));
  readonly rotuloMarcarTodas = computed(() =>
    rotuloMarcarTodas(this.unidadesFiltradas().length, this.filtroUnidade().trim() !== ''),
  );
  readonly lendoAnexos = computed(() => this.anexos().some((a) => !a.url && !a.dataUrl));
  readonly podeAnexar = computed(() => this.anexos().length < 5);
  /** Edição: só reenvia o que o síndico mexeu (ausente = a API mantém). */
  private recorteAlterado = false;
  private anexosAlterados = false;
  private enviarCiencia = false;
  private seqAnexo = 0;
  /** Só a resposta de destinos da abertura atual do formulário vale. */
  private consultaDestinos = 0;

  // Painel "Ver leituras" e lembrete.
  readonly leiturasDe = signal<Comunicado | null>(null);
  readonly painel = signal<PainelLeituras | null>(null);
  readonly painelCarregando = signal(false);
  readonly painelErro = signal<string | null>(null);
  readonly lembrando = signal(false);
  readonly lembreteMsg = signal<string | null>(null);
  readonly lembreteErro = signal<string | null>(null);

  /**
   * Resposta de `comunicados/acesso` (null: ainda não respondeu). O funcionário
   * do app sem a flag `comunicados` passa pelo papel, mas a API o recusa.
   */
  readonly gerenciar = signal<boolean | null>(null);

  /**
   * Publicar, editar e excluir é do síndico e do funcionário do app com a
   * permissão `comunicados` (inclusive no console por QR Code): a API recusa o
   * porteiro de login/senha (assertStaff) e o funcionário sem a flag, que viam
   * os botões e tomavam 403. O papel vem do token — o `turno` é texto livre do
   * cadastro do porteiro — e a flag, da API. A API segue decidindo.
   */
  readonly podePublicar = computed(() => {
    this.auth.porteiroInfo(); // recalcula ao entrar / trocar de condomínio
    return this.ehEquipe() && this.gerenciar() === true;
  });

  private ehEquipe(): boolean {
    const papel = papelDoToken(this.auth.token);
    return papel === 'sindico' || papel === 'funcionario';
  }

  /** Condomínio da sessão: trocar de condomínio reconsulta a permissão. */
  private readonly idCondominio = computed(() => this.auth.porteiroInfo()?.id_condominio ?? null);
  /** Só a resposta da consulta mais recente vale (troca de condomínio no meio). */
  private consultaAcesso = 0;
  /** `?novo=true` chegou antes da resposta de `acesso`: decide quando ela chegar. */
  private novoPendente = false;

  private condominioAnterior: number | null | undefined;

  constructor() {
    effect(() => {
      const id = this.idCondominio();
      untracked(() => {
        // Trocou de condomínio: painel e formulário abertos eram do anterior.
        if (this.condominioAnterior != null && this.condominioAnterior !== id) {
          this.cancelar();
          this.fecharLeituras();
        }
        this.condominioAnterior = id;
        this.carregarAcesso();
      });
    });
    recarregarAoReconectar(() => !!this.erroLista(), () => this.carregar());
  }

  readonly ultimo = computed(() => this.comunicados()[0] ?? null);
  readonly recentes = computed(
    () => this.comunicados().filter((c) => this.isRecent(c)).length,
  );

  ngOnInit() {
    this.carregar();
    this.route.queryParams.subscribe((params) => {
      if (params['novo'] === 'true') {
        if (this.gerenciar() === null) this.novoPendente = true;
        else this.abrirNovo();
      }
    });
  }

  /** Porteiro nem pergunta (só leitura). Falha na consulta: vale o papel, e a API decide no salvar. */
  carregarAcesso() {
    const n = ++this.consultaAcesso;
    if (!this.ehEquipe()) {
      this.aplicarAcesso(false);
      return;
    }
    this.gerenciar.set(null);
    this.api.acesso().subscribe({
      next: (r) => n === this.consultaAcesso && this.aplicarAcesso(r?.gerenciar === true),
      error: (e) => {
        if (n !== this.consultaAcesso) return;
        console.warn('Permissão de comunicados não consultada:', e?.error?.message ?? e?.message);
        this.aplicarAcesso(true);
      },
    });
  }

  private aplicarAcesso(gerenciar: boolean) {
    this.gerenciar.set(gerenciar);
    // Drawer aberto no condomínio anterior, sem permissão neste: fecha.
    if (!this.podePublicar() && this.showForm) this.cancelar();
    if (!this.podePublicar() && this.leiturasDe()) this.fecharLeituras();
    if (this.novoPendente) {
      this.novoPendente = false;
      this.abrirNovo();
    }
  }

  carregar() {
    this.loading.set(true);
    this.erroLista.set(null);
    this.api.list().subscribe({
      next: (data) => {
        this.comunicados.set(data);
        this.loading.set(false);
      },
      error: (e) => {
        this.erroLista.set(this.network.getFriendlyErrorMessage(e, 'Não foi possível carregar os comunicados'));
        this.loading.set(false);
      },
    });
  }

  abrirNovo() {
    if (!this.podePublicar()) return;
    this.editingId = null;
    this.form = { titulo: '', descricao: '' };
    this.limparExtras();
    this.error.set(null);
    this.showForm = true;
  }

  abrirEditar(c: Comunicado) {
    this.editingId = c.id;
    this.form = { titulo: c.titulo, descricao: c.descricao ?? '' };
    this.limparExtras();
    this.error.set(null);
    this.showForm = true;
    // API antiga não manda os campos: o formulário fica como hoje.
    const alvo = alvoDaApi(c.alvo);
    this.alvo.set(alvo);
    this.exigeCiencia.set(this.pedeCiencia(c));
    this.enviarCiencia = c.exige_ciencia !== undefined && c.exige_ciencia !== null;
    this.anexos.set(anexosDaString(c.anexos).map((url, i) => ({ id: ++this.seqAnexo, nome: nomeDoAnexo(url, i), url, tamanho: 0 })));
    if (alvo !== 'todos') {
      this.carregarDestinos();
      this.carregandoRecorte.set(true);
      this.api.get(c.id).subscribe({
        next: (r) => {
          if (this.editingId !== c.id) return;
          this.blocosSel.set(r?.blocos ?? []);
          this.unidadesSel.set(r?.unidades ?? []);
          this.carregandoRecorte.set(false);
        },
        error: (e) => {
          if (this.editingId !== c.id) return;
          this.carregandoRecorte.set(false);
          this.recorteIndisponivel.set(mensagemDoErro(e, 'Não foi possível carregar os destinatários do comunicado.'));
        },
      });
    }
  }

  cancelar() {
    this.showForm = false;
    this.editingId = null;
    this.limparExtras();
    this.error.set(null);
  }

  private limparExtras() {
    this.alvo.set('todos');
    this.blocosSel.set([]);
    this.unidadesSel.set([]);
    this.exigeCiencia.set(false);
    this.anexos.set([]);
    this.consultaDestinos++;
    this.destinos.set(null);
    this.destinosErro.set(null);
    this.carregandoDestinos.set(false);
    this.carregandoRecorte.set(false);
    this.recorteIndisponivel.set(null);
    this.filtroUnidade.set('');
    this.recorteAlterado = false;
    this.anexosAlterados = false;
    this.enviarCiencia = false;
  }

  escolherAlvo(alvo: AlvoComunicado) {
    if (this.recorteIndisponivel()) return;
    this.alvo.set(alvo);
    this.recorteAlterado = true;
    if (alvo !== 'todos') this.carregarDestinos();
  }

  alternarBloco(bloco: string) {
    if (this.recorteIndisponivel()) return;
    this.blocosSel.update((l) => (l.includes(bloco) ? l.filter((b) => b !== bloco) : [...l, bloco]));
    this.recorteAlterado = true;
  }

  alternarUnidade(id: number) {
    if (this.recorteIndisponivel()) return;
    this.unidadesSel.update((l) => (l.includes(id) ? l.filter((u) => u !== id) : [...l, id]));
    this.recorteAlterado = true;
  }

  /** Marca as unidades visíveis pela busca (todas, sem busca). */
  marcarTodasVisiveis() {
    if (this.recorteIndisponivel()) return;
    this.unidadesSel.update((l) => marcarUnidades(l, this.unidadesFiltradas().map((u) => u.id_apto)));
    this.recorteAlterado = true;
  }

  marcarBloco(bloco: string) {
    if (this.recorteIndisponivel()) return;
    const g = this.blocosParaMarcar().find((b) => b.bloco === bloco);
    if (!g) return;
    this.unidadesSel.update((l) => marcarUnidades(l, g.ids));
    this.recorteAlterado = true;
  }

  /** Desmarca todas as escolhidas (inclusive as escondidas pela busca). */
  limparUnidades() {
    if (this.recorteIndisponivel()) return;
    this.unidadesSel.set([]);
    this.recorteAlterado = true;
  }

  alternarCiencia(valor: boolean) {
    this.exigeCiencia.set(valor);
    this.enviarCiencia = true;
  }

  /** Blocos e unidades para escolher (uma vez por abertura do formulário). */
  private carregarDestinos() {
    if (this.destinos() || this.carregandoDestinos()) return;
    this.carregandoDestinos.set(true);
    this.destinosErro.set(null);
    const n = ++this.consultaDestinos;
    this.api.destinos().subscribe({
      next: (d) => {
        if (!this.showForm || n !== this.consultaDestinos) return;
        this.destinos.set({
          blocos: (d?.blocos ?? []).filter((b) => !!b?.trim()),
          unidades: d?.unidades ?? [],
        });
        this.carregandoDestinos.set(false);
      },
      error: (e) => {
        if (!this.showForm || n !== this.consultaDestinos) return;
        this.carregandoDestinos.set(false);
        this.destinosErro.set(mensagemDoErro(e, 'Não foi possível carregar os blocos e unidades.'));
      },
    });
  }

  onArquivosSelecionados(event: Event) {
    const input = event.target as HTMLInputElement;
    const arquivos = Array.from(input.files ?? []);
    input.value = '';
    if (arquivos.length) this.adicionarArquivos(arquivos);
  }

  /** Confere quantidade, tipo e tamanho ANTES de ler; recusa a seleção inteira com a mensagem. */
  adicionarArquivos(arquivos: File[]) {
    this.error.set(null);
    const bytesNovos = this.anexos().reduce((s, a) => s + a.tamanho, 0);
    const problema = conferirArquivos(arquivos, this.anexos().length, bytesNovos);
    if (problema) {
      this.error.set(problema);
      return;
    }
    this.anexosAlterados = true;
    for (const arquivo of arquivos) {
      const id = ++this.seqAnexo;
      const tipo = tipoDoAnexo(arquivo)!;
      this.anexos.update((l) => [...l, { id, nome: arquivo.name, tamanho: arquivo.size }]);
      const reader = new FileReader();
      reader.onload = () => {
        // Sem o tipo no arquivo, o navegador devolve "data:application/octet-stream".
        const dataUrl = String(reader.result ?? '').replace(/^data:[^;,]*/, `data:${tipo}`);
        this.anexos.update((l) => l.map((a) => (a.id === id ? { ...a, dataUrl } : a)));
      };
      reader.onerror = () => {
        if (!this.anexos().some((a) => a.id === id)) return;
        this.anexos.update((l) => l.filter((a) => a.id !== id));
        this.error.set('Não foi possível ler o arquivo.');
      };
      reader.readAsDataURL(arquivo);
    }
  }

  removerAnexo(indice: number) {
    this.anexos.update((l) => l.filter((_, i) => i !== indice));
    this.anexosAlterados = true;
  }

  tamanhoLegivel(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  salvar() {
    if (!this.form.titulo?.trim()) {
      this.error.set('Título é obrigatório.');
      return;
    }
    if (this.lendoAnexos()) {
      this.error.set('Aguarde os anexos terminarem de carregar.');
      return;
    }
    if (this.carregandoRecorte() && this.alvo() !== 'todos') {
      this.error.set('Aguarde os destinatários do comunicado carregarem.');
      return;
    }
    const criando = !this.editingId;
    const mandarRecorte = criando || this.recorteAlterado;
    if (mandarRecorte) {
      const problema = conferirDestinatarios(this.alvo(), this.blocosSel(), this.unidadesSel());
      if (problema) {
        this.error.set(problema);
        return;
      }
    }
    const anexos = this.anexos().map((a) => (a.url ?? a.dataUrl) as string);
    const payload: CreateComunicado = {
      titulo: this.form.titulo.trim(),
      descricao: this.form.descricao?.trim() ?? '',
      ...(mandarRecorte ? montarDestinatarios(this.alvo(), this.blocosSel(), this.unidadesSel()) : {}),
      ...(criando || this.enviarCiencia ? { exige_ciencia: this.exigeCiencia() } : {}),
      ...((criando && anexos.length > 0) || (!criando && this.anexosAlterados) ? { anexos } : {}),
    };
    this.saving.set(true);
    const obs = this.editingId
      ? this.api.update(this.editingId, payload)
      : this.api.create(payload);

    obs.subscribe({
      next: () => {
        this.saving.set(false);
        this.cancelar();
        this.carregar();
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(mensagemDoErro(e, 'Falha ao salvar comunicado.'));
      },
    });
  }

  async remover(c: Comunicado) {
    const ok = await this.confirm.ask({
      title: 'Excluir comunicado',
      message: `O comunicado "${c.titulo}" será removido permanentemente.`,
      confirmLabel: 'Excluir',
      variant: 'danger',
    });
    if (!ok) return;
    this.api.remove(c.id).subscribe({
      next: () => this.carregar(),
      error: (e) =>
        this.error.set(e?.error?.message ?? 'Falha ao excluir comunicado.'),
    });
  }

  // ---- Cartão ----

  pedeCiencia(c: Comunicado): boolean {
    return c.exige_ciencia === 1 || c.exige_ciencia === true;
  }

  anexosDe(c: Comunicado): { url: string; nome: string }[] {
    return anexosDaString(c.anexos).map((url, i) => ({ url, nome: nomeDoAnexo(url, i) }));
  }

  // ---- Painel de leituras ----

  abrirLeituras(c: Comunicado) {
    if (!this.podePublicar()) return;
    this.leiturasDe.set(c);
    this.painel.set(null);
    this.painelErro.set(null);
    this.lembreteMsg.set(null);
    this.lembreteErro.set(null);
    this.painelCarregando.set(true);
    this.api.leituras(c.id).subscribe({
      next: (r) => {
        if (this.leiturasDe()?.id !== c.id) return;
        this.painel.set({ ...r, leram: r?.leram ?? [], faltam: r?.faltam ?? [] });
        this.painelCarregando.set(false);
        this.atualizarContagem(c.id, r);
      },
      error: (e) => {
        if (this.leiturasDe()?.id !== c.id) return;
        this.painelCarregando.set(false);
        this.painelErro.set(mensagemDoErro(e, 'Não foi possível carregar as leituras.'));
      },
    });
  }

  fecharLeituras() {
    this.leiturasDe.set(null);
    this.painel.set(null);
    this.painelErro.set(null);
    this.lembreteMsg.set(null);
    this.lembreteErro.set(null);
    this.lembrando.set(false);
  }

  lembrar() {
    const c = this.leiturasDe();
    if (!c || this.lembrando()) return;
    this.lembrando.set(true);
    this.lembreteMsg.set(null);
    this.lembreteErro.set(null);
    this.api.lembrete(c.id).subscribe({
      next: (r) => {
        if (this.leiturasDe()?.id !== c.id) return;
        this.lembrando.set(false);
        this.lembreteMsg.set(`Lembrete enviado para ${r?.enviados ?? 0} pessoa(s).`);
        this.recarregarLeituras(c.id);
      },
      error: (e) => {
        if (this.leiturasDe()?.id !== c.id) return;
        this.lembrando.set(false);
        this.lembreteErro.set(mensagemDoErro(e, 'Não foi possível enviar o lembrete.'));
      },
    });
  }

  /** Contagem "Lido por" do cartão acompanha o que o painel acabou de trazer. */
  private atualizarContagem(id: number, r: PainelLeituras | null | undefined) {
    if (!r) return;
    const leitura = {
      unidades_total: r.unidades_total,
      unidades_leram: r.unidades_leram,
      unidades_cientes: r.unidades_cientes,
    };
    this.comunicados.update((l) => l.map((x) => (x.id === id ? { ...x, leitura } : x)));
  }

  /** Depois do lembrete: leituras de novo, sem piscar o painel; falha aqui não atrapalha. */
  private recarregarLeituras(id: number) {
    this.api.leituras(id).subscribe({
      next: (r) => {
        if (this.leiturasDe()?.id !== id) return;
        this.painel.set({ ...r, leram: r?.leram ?? [], faltam: r?.faltam ?? [] });
        this.atualizarContagem(id, r);
      },
      error: () => undefined,
    });
  }

  isRecent(c: Comunicado): boolean {
    const created = new Date(c.created_at).getTime();
    return this.relogio.agora().getTime() - created < 7 * 86400000;
  }
}
