import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Assembleia, AssembleiasApi, Votacao } from './assembleias.service';
import { ConfirmService } from '../shared/confirm.service';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { AuthService } from '../auth/auth.service';
import { papelDoToken } from '../auth/papel';
import { ServerClockService } from '../core/server-clock.service';
import { NetworkStatusService } from '../core/network-status.service';
import { recarregarAoReconectar } from '../core/recarregar-ao-reconectar';
import {
  MapaVotacao,
  VotoDoMapa,
  csvMapaVotacao,
  dataHoraBrasilia,
  nomeArquivoMapa,
  nomeOpcaoDoVoto,
  rotuloVinculo,
  situacaoDoVoto,
  MOTIVO_NAO_CONTA,
} from './mapa-votacao';

/** Mensagem do servidor quando houver; senão a do cliente; senão a padrão. */
function msgErro(e: any, padrao: string): string {
  const m = e?.error?.message ?? e?.message;
  return (Array.isArray(m) ? m.join(' ') : m) || padrao;
}

/** "DD/MM/AAAA" → AAAAMMDD (0 se vazio ou fora do padrão). */
function diaDe(data: string | undefined): number {
  const m = String(data ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
}

/** Dia de `d` como AAAA-MM-DD (valor do input date). */
function diaIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'app-assembleias-page',
  standalone: true,
  imports: [CommonModule, FormsModule, SlideIndicatorDirective],
  templateUrl: './assembleias-page.component.html',
})
export class AssembleiasPageComponent implements OnInit {
  private api = inject(AssembleiasApi);
  private confirm = inject(ConfirmService);
  private auth = inject(AuthService);
  /** Hora do servidor: o PC da portaria costuma estar com o relógio errado. */
  private relogio = inject(ServerClockService);
  private network = inject(NetworkStatusService);

  constructor() {
    recarregarAoReconectar(() => !!this.erroCarga(), () => this.carregarGeral());
  }

  /** Hoje (relógio do servidor) como AAAA-MM-DD. */
  private hojeIso(): string {
    return diaIso(this.relogio.agora());
  }

  /**
   * Agendar, criar pauta/enquete, excluir, encerrar e finalizar são do síndico
   * e do funcionário do app: a API recusa o porteiro de login/senha
   * (assertStaff). Mesmo critério de comunicados — papel do token; a API
   * segue decidindo.
   */
  readonly podeGerir = computed(() => {
    this.auth.porteiroInfo(); // recalcula ao entrar / trocar de condomínio
    const papel = papelDoToken(this.auth.token);
    return papel === 'sindico' || papel === 'funcionario';
  });

  /** Erro da página (lista, painel, excluir, encerrar). */
  readonly erro = signal<string | null>(null);
  /** A carga da lista falhou: some o estado vazio (a lista não está vazia, não carregou) e recarrega ao reconectar. */
  readonly erroCarga = signal(false);
  /** Erro dentro do drawer de agendar. */
  readonly erroAssembleia = signal<string | null>(null);

  // Finalizar: a ATA em PDF é obrigatória (a API recusa sem ela).
  readonly modalFinalizar = signal(false);
  readonly finalizando = signal(false);
  /** Convocar / Nova enquete em andamento: trava o botão (duplo clique criava dois e avisava duas vezes). */
  readonly salvandoAssembleia = signal(false);
  readonly salvandoVotacao = signal(false);
  readonly erroAta = signal<string | null>(null);
  readonly ataNomeArquivo = signal('');
  /** PDF da ATA lido (signal: o FileReader termina fora de um evento da tela e o console não usa zone.js). */
  readonly ataBase64 = signal('');
  private assembleiaAFinalizar: Assembleia | null = null;

  readonly assembleias = signal<Assembleia[]>([]);

  /** Ainda não finalizadas (a lista vem com as finalizadas: `incluir_finalizadas=1`). */
  readonly assembleiasAtivas = computed(() => this.assembleias().filter((a) => !this.ehFinalizada(a)));
  /** Data de hoje ou futura (ou sem data), na ordem da API (data crescente). */
  readonly assembleiasProximas = computed(() => this.assembleiasAtivas().filter((a) => !this.ehPassada(a)));
  /** Data já passou (e ninguém finalizou): da mais recente para a mais antiga. */
  readonly assembleiasRealizadas = computed(() =>
    this.assembleiasAtivas()
      .filter((a) => this.ehPassada(a))
      .sort((x, y) => diaDe(y.data) - diaDe(x.data)),
  );
  /** Histórico: finalizadas com a ATA, da mais recente para a mais antiga. */
  readonly assembleiasFinalizadas = computed(() =>
    this.assembleias()
      .filter((a) => this.ehFinalizada(a))
      .sort((x, y) => diaDe(y.data) - diaDe(x.data)),
  );
  readonly enquetes = signal<Votacao[]>([]);
  readonly loading = signal(true);
  readonly tab = signal<'assembleias' | 'enquetes'>('assembleias');

  // Controle de Visualização
  readonly selectedAssembleia = signal<{ assembleia: Assembleia; votacoes: Votacao[]; meusVotos: string[] } | null>(null);

  // Modais
  readonly modalAssembleia = signal(false);
  readonly modalEnquete = signal(false);
  /** Erro do backend no modal de votação/enquete — antes o modal só ficava aberto, mudo. */
  readonly erroModal = signal<string | null>(null);

  novaAssembleia: any = { titulo: '', descricao: '', data: '', hora: '', local: '', link: '' };
  novaVotacao: any = { titulo: '', descricao: '', data_inicio: '', data_termino: '', is_enquete: false, id_assembleia: null, opcoes: ['Sim', 'Não'] };

  ngOnInit() {
    this.carregarGeral();
  }

  carregarGeral() {
    this.loading.set(true);
    this.erro.set(null);
    this.erroCarga.set(false);
    this.api.listAssembleias().subscribe({
      next: (assemb) => {
        this.assembleias.set(assemb);
        this.api.listEnquetes().subscribe({
          next: (enq) => {
            this.enquetes.set(enq);
            this.loading.set(false);
          },
          error: (e) => {
            this.loading.set(false);
            this.erroCarga.set(true);
            this.erro.set(this.network.getFriendlyErrorMessage(e, 'Não foi possível carregar as enquetes'));
          },
        });
      },
      error: (e) => {
        this.loading.set(false);
        this.erroCarga.set(true);
        this.erro.set(this.network.getFriendlyErrorMessage(e, 'Não foi possível carregar as assembleias'));
      },
    });
  }

  verAssembleia(id: number) {
    this.loading.set(true);
    this.erro.set(null);
    this.api.getAssembleia(id).subscribe({
      next: (data) => {
        this.selectedAssembleia.set(data);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.erro.set(msgErro(e, 'Falha ao abrir a assembleia.'));
      },
    });
  }

  voltarLista() {
    this.selectedAssembleia.set(null);
    this.carregarGeral();
  }

  /** "Finalizar e Gerar ATA": pede o PDF da ATA antes de chamar a API. */
  abrirFinalizar(assemb: Assembleia) {
    this.assembleiaAFinalizar = assemb;
    this.ataBase64.set('');
    this.ataNomeArquivo.set('');
    this.erroAta.set(null);
    this.modalFinalizar.set(true);
  }

  fecharFinalizar() {
    if (this.finalizando()) return;
    this.modalFinalizar.set(false);
  }

  onAtaSelecionada(event: any) {
    const file: File | undefined = event.target.files?.[0];
    this.ataBase64.set('');
    this.ataNomeArquivo.set('');
    this.erroAta.set(null);
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      this.erroAta.set('Escolha um arquivo PDF.');
      return;
    }
    this.ataNomeArquivo.set(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      // Sem o tipo no arquivo, o navegador devolve "data:application/octet-stream".
      this.ataBase64.set(String(reader.result ?? '').replace(/^data:[^;,]*/, 'data:application/pdf'));
    };
    reader.onerror = () => this.erroAta.set('Não foi possível ler o arquivo.');
    reader.readAsDataURL(file);
  }

  confirmarFinalizacao() {
    const assemb = this.assembleiaAFinalizar;
    if (!assemb || !this.ataBase64() || this.finalizando()) return;
    this.finalizando.set(true);
    this.erroAta.set(null);
    this.api.finishAssembleia({ ...assemb, doc: this.ataBase64() }).subscribe({
      next: (res) => {
        this.finalizando.set(false);
        this.modalFinalizar.set(false);
        alert(res?.message || 'Assembleia finalizada com sucesso!');
        this.voltarLista();
      },
      error: (e) => {
        this.finalizando.set(false);
        this.erroAta.set(msgErro(e, 'Não foi possível finalizar a assembleia.'));
      },
    });
  }

  async excluirAssembleia(id: number) {
    const ok = await this.confirm.ask({
      title: 'Cancelar assembleia',
      message: 'Esta assembleia será removida. Se alguma pauta já tiver votos, a exclusão é recusada: finalize-a com a ATA.',
      confirmLabel: 'Cancelar assembleia',
      variant: 'danger',
    });
    if (!ok) return;
    this.erro.set(null);
    this.api.removeAssembleia(id).subscribe({
      next: () => this.assembleias.update(l => l.filter(a => a.id !== id)),
      error: (e) => this.erro.set(msgErro(e, 'Não foi possível excluir a assembleia.')),
    });
  }

  /** Finalizada com a ATA: somente leitura. Campo ausente (API antiga) = não. */
  ehFinalizada(a: Assembleia | null | undefined): boolean {
    return a?.finalizada === true;
  }

  /** Data/hora para a tela. ISO → "DD/MM/AAAA HH:mm" no horário de Brasília; outro texto segue como veio. */
  dataHora(v: string | null | undefined): string {
    return dataHoraBrasilia(v);
  }

  // Mapa de votação (nominal): só pauta/enquete encerrada e só para quem gere.
  readonly modalMapa = signal(false);
  readonly carregandoMapa = signal(false);
  readonly erroMapa = signal<string | null>(null);
  readonly mapa = signal<MapaVotacao | null>(null);
  /** Título da votação aberta no drawer (antes de o mapa chegar). */
  readonly tituloMapa = signal('');

  abrirMapa(v: Votacao) {
    this.tituloMapa.set(v?.titulo ?? '');
    this.mapa.set(null);
    this.erroMapa.set(null);
    this.carregandoMapa.set(true);
    this.modalMapa.set(true);
    this.api.mapaVotacao(v.id).subscribe({
      next: (m) => {
        this.carregandoMapa.set(false);
        this.mapa.set({
          ...m,
          votacao: m?.votacao ?? { id: v.id, titulo: v.titulo },
          opcoes: Array.isArray(m?.opcoes) ? m.opcoes : [],
          votos: Array.isArray(m?.votos) ? m.votos : [],
        });
      },
      error: (e) => {
        this.carregandoMapa.set(false);
        // 404 sem mensagem da API ("Cannot GET …"): a rota ainda não existe (console publicado
        // antes da API). O 404 com mensagem própria (ex.: "Votação não encontrada") segue como veio.
        const m = e?.error?.message;
        const rotaAusente = e?.status === 404 && (!m || /^Cannot /i.test(String(m)));
        this.erroMapa.set(
          rotaAusente
            ? 'O mapa de votação ainda não está disponível. Tente de novo em alguns minutos.'
            : msgErro(e, 'Não foi possível carregar o mapa de votação.'),
        );
      },
    });
  }

  fecharMapa() {
    this.modalMapa.set(false);
  }

  rotuloVinculo(t: string | null | undefined): string {
    return rotuloVinculo(t) || '—';
  }

  /** Vigente / Substituído em … / Não conta (tabela do mapa). */
  readonly situacaoDoVoto = situacaoDoVoto;
  readonly motivoNaoConta = MOTIVO_NAO_CONTA;

  opcaoDoVoto(m: MapaVotacao, voto: VotoDoMapa): string {
    return nomeOpcaoDoVoto(m, voto);
  }

  /** CSV gerado no navegador (Blob + link), pronto para o Excel pt-BR. */
  exportarMapaCsv() {
    const m = this.mapa();
    if (!m) return;
    const blob = new Blob([csvMapaVotacao(m)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivoMapa(m);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // Ações de Votação/Enquete
  /** A data da assembleia já passou (hoje ainda conta como próxima). */
  ehPassada(a: Assembleia): boolean {
    const dia = diaDe(a.data);
    return dia > 0 && dia < Number(this.hojeIso().replace(/-/g, ''));
  }

  abrirModalAssembleia() {
    // Campo de data (AAAA-MM-DD): a API aceita esse formato e o DD/MM/AAAA.
    this.novaAssembleia = { titulo: '', descricao: '', data: '', hora: '', local: '', link: '' };
    this.erroAssembleia.set(null);
    this.modalAssembleia.set(true);
  }

  async salvarAssembleia() {
    if (this.salvandoAssembleia()) return;
    const n = this.novaAssembleia;
    if (!n.titulo?.trim() || !n.data || !n.hora?.trim() || (!n.local?.trim() && !n.link?.trim())) {
      this.erroAssembleia.set('Informe título, data, horário e o local (ou o link da videoconferência): a convocação sai exatamente com o que estiver aqui.');
      return;
    }
    this.salvandoAssembleia.set(true); // segura o duplo clique enquanto a confirmacao esta aberta
    const ok = await this.confirm.ask({
      title: 'Convocar assembleia',
      message: `Isto avisa todos os moradores agora: ${n.data.split('-').reverse().join('/')} às ${n.hora}, ${n.local?.trim() ? `em ${n.local}` : `por videoconferência (${n.link})`}.`,
      confirmLabel: 'Convocar',
    });
    if (!ok) {
      this.salvandoAssembleia.set(false);
      return;
    }
    this.erroAssembleia.set(null);
    this.api.insertAssembleia(this.novaAssembleia).subscribe({
      next: () => {
        this.salvandoAssembleia.set(false);
        this.modalAssembleia.set(false);
        this.carregarGeral();
      },
      error: (e) => {
        this.salvandoAssembleia.set(false);
        this.erroAssembleia.set(msgErro(e, 'Não foi possível agendar. Confira os dados e tente novamente.'));
      },
    });
  }

  abrirModalEnquete() {
    this.novaVotacao = {
      titulo: '', descricao: '', data_inicio: '', data_termino: '',
      is_enquete: true, id_assembleia: null, opcoes: ['Sim, concordo', 'Não concordo'],
      somente_proprietarios: false,
    };
    this.erroModal.set(null);
    this.modalEnquete.set(true);
  }

  abrirModalPauta(idAssembleia: number) {
    this.novaVotacao = {
      titulo: '', descricao: '', data_inicio: '', data_termino: '',
      is_enquete: false, id_assembleia: idAssembleia, opcoes: ['Aprovar', 'Rejeitar', 'Abster'],
      somente_proprietarios: false,
    };
    this.erroModal.set(null);
    this.modalEnquete.set(true);
  }

  salvarVotacao() {
    if (this.salvandoVotacao()) return;
    // Datas explicitas: a votacao abre e fecha exatamente nas datas escolhidas (sem padrao silencioso).
    const brParaNum = (s: unknown) => {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim());
      return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : null;
    };
    const ini = brParaNum(this.novaVotacao.data_inicio);
    const fim = brParaNum(this.novaVotacao.data_termino);
    if (ini === null || fim === null) {
      this.erroModal.set('Informe as datas de início e término no formato DD/MM/AAAA.');
      return;
    }
    if (fim < ini) {
      this.erroModal.set('O término precisa ser no mesmo dia ou depois do início.');
      return;
    }
    // Filtra opções vazias
    const filtradas = this.novaVotacao.opcoes.filter((o: string) => o.trim() !== '');
    const payload = { ...this.novaVotacao, opcoes: filtradas, somente_proprietarios: this.novaVotacao.somente_proprietarios === true };

    this.erroModal.set(null);
    this.salvandoVotacao.set(true);
    this.api.insertVotacao(payload).subscribe({
      next: () => {
        this.salvandoVotacao.set(false);
        this.modalEnquete.set(false);
        if (this.novaVotacao.id_assembleia) {
          this.verAssembleia(this.novaVotacao.id_assembleia);
        } else {
          this.carregarGeral();
        }
      },
      error: (e) => {
        this.salvandoVotacao.set(false);
        this.erroModal.set(msgErro(e, 'Não foi possível salvar. Confira os dados e tente novamente.'));
      },
    });
  }

  async removerVotacao(id: number, idAssembleiaRefresh?: number) {
    const ok = await this.confirm.ask({
      title: idAssembleiaRefresh ? 'Excluir pauta' : 'Excluir enquete',
      // Pauta de assembleia com voto não se apaga mais (a API recusa); enquete avulsa sim.
      message: idAssembleiaRefresh
        ? 'A pauta será removida. Se já tiver votos, a exclusão é recusada: encerre a votação.'
        : 'A enquete e seus votos serão removidos.',
      confirmLabel: 'Excluir',
      variant: 'danger',
    });
    if (!ok) return;
    this.erro.set(null);
    this.api.removeVotacao(id).subscribe({
      next: () => {
        if (idAssembleiaRefresh) {
          this.verAssembleia(idAssembleiaRefresh);
        } else {
          this.enquetes.update(l => l.filter(e => e.id !== id));
        }
      },
      error: (e) => this.erro.set(msgErro(e, 'Não foi possível excluir a votação.')),
    });
  }

  /** Enquete: recarrega a lista. Pauta (`idAssembleiaRefresh`): recarrega o painel da assembleia. */
  encerrarVotacao(id: number, idAssembleiaRefresh?: number) {
    this.erro.set(null);
    this.api.finishVotacao(id).subscribe({
      next: () => (idAssembleiaRefresh ? this.verAssembleia(idAssembleiaRefresh) : this.carregarGeral()),
      error: (e) =>
        this.erro.set(msgErro(e, idAssembleiaRefresh ? 'Não foi possível encerrar a votação.' : 'Não foi possível encerrar a enquete.')),
    });
  }

  /** A API esconde a contagem enquanto a votação está aberta. Campo ausente (API antiga): mostra como antes. */
  resultadoOculto(v: Votacao): boolean {
    return v?.resultado_oculto === true;
  }

  /** Pauta/enquete em que inquilinos não votam (1 ou true; ausente = não). */
  somenteProprietarios(v: Votacao): boolean {
    return v?.somente_proprietarios === true || Number(v?.somente_proprietarios) === 1;
  }

  /** "X de Y unidades votaram" (quórum); vazio quando a API não manda a participação. */
  textoParticipacao(v: Votacao): string {
    const p = v?.participacao;
    if (!p || p.unidades_votaram === null || p.unidades_votaram === undefined) return '';
    const votaram = Number(p.unidades_votaram);
    if (!Number.isFinite(votaram)) return '';
    const total = Number(p.unidades_total);
    // Total 0/ausente (condomínio sem apartamentos cadastrados): nada de "X de 0".
    if (p.unidades_total === null || p.unidades_total === undefined || !Number.isFinite(total) || total <= 0) {
      return votaram === 1 ? '1 unidade votou' : `${votaram} unidades votaram`;
    }
    return `${votaram} de ${total} unidades votaram`;
  }

  // Parse de strings do formato "id;nome;votos"
  parseOpcoes(opcoesStrArray: string[]) {
    if (!Array.isArray(opcoesStrArray)) return [];
    return opcoesStrArray.map(str => {
      const p = str.split(';');
      return { id: p[0], nome: p[1] || 'Opção', votos: Number(p[2] || 0) };
    });
  }

  /** Só os nomes das opções ("Aprovar · Rejeitar"), sem números. */
  nomesOpcoes(opcoesStrArray: string[]): string {
    return this.parseOpcoes(opcoesStrArray).map((o) => o.nome).join(' · ');
  }

  getTotalVotos(opcoesStrArray: string[]) {
    return this.parseOpcoes(opcoesStrArray).reduce((acc, curr) => acc + curr.votos, 0);
  }

  calcPerc(votos: number, total: number) {
    if (total === 0) return 0;
    return Math.round((votos / total) * 100);
  }
}
