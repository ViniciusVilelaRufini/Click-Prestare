import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { UnidadeLabelPipe } from '../shared/unidade-label.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  Apartamento, ApartamentosApi, CreateApartamento,
} from './apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';
import { HttpClient } from '@angular/common/http';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';
import { MoradoresApi } from '../moradores/moradores.service';
import { VagasApi, VagasResumo, VagaBeneficiarios } from './vagas.service';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { BlocoLabelPipe } from '../shared/bloco-label.pipe';
import { chaveBloco, rotuloBloco, rotuloUnidade } from '../shared/bloco-label.util';
import { InputMaskDirective } from '../shared/input-mask.directive';
import { papelDoToken } from '../auth/papel';
import { ServerClockService } from '../core/server-clock.service';
import { formatarSaoPauloLocal, instanteSaoPaulo } from '../core/sao-paulo-time';

declare var require: any;

/** Grupo dos apartamentos sem bloco. */
const SEM_BLOCO = 'Sem bloco';

@Component({
  selector: 'app-apartamentos-page',
  standalone: true,
  imports: [CommonModule, FormsModule, SlideIndicatorDirective, InputMaskDirective, BlocoLabelPipe, UnidadeLabelPipe],
  templateUrl: './apartamentos-page.component.html',
})
export class ApartamentosPageComponent implements OnInit {
  private api = inject(ApartamentosApi);
  /** Hora do servidor (o PC da portaria costuma estar com o relogio errado). */
  private relogio = inject(ServerClockService);
  private confirm = inject(ConfirmService);
  private toast = inject(ToastService);
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private moradoresApi = inject(MoradoresApi);
  private vagasApi = inject(VagasApi);

  // Painel de moradores
  showMoradoresPanel = false;
  moradoresBlocoNome = '';
  moradoresApto: Apartamento | null = null;
  readonly moradores = signal<any[]>([]);
  readonly loadingMoradores = signal(false);

  // Form de adicionar morador no modal
  showAddMoradorForm = false;
  novoMorador = this.novoMoradorVazio();
  readonly savingMorador = signal(false);
  readonly errorMorador = signal<string | null>(null);
  readonly apartamentos = signal<Apartamento[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly search = signal('');
  /** Termo da última busca feita no servidor (a mensagem de vazio cita ele, não o que está sendo digitado). */
  readonly termoBuscado = signal('');
  readonly viewMode = signal<'grid' | 'tabela'>('grid');

  /** Título do grupo de bloco: "Sem bloco" como está (o rótulo daria "Bloco Sem bloco"). */
  nomeBloco(nome: string | null | undefined): string {
    return nome === SEM_BLOCO ? nome : rotuloBloco(nome);
  }

  readonly blocos = computed(() => {
    // Agrupa pela chave normalizada: "A" e "Bloco A" são o mesmo grupo (o título é a 1ª grafia).
    const map = new Map<string, { nome: string; aptos: Apartamento[] }>();
    for (const a of this.apartamentos()) {
      const k = chaveBloco(a.bloco) || SEM_BLOCO;
      if (!map.has(k)) map.set(k, { nome: (chaveBloco(a.bloco) ? a.bloco : null) || SEM_BLOCO, aptos: [] });
      map.get(k)!.aptos.push(a);
    }
    return Array.from(map.values())
      .map(({ nome, aptos }) => ({ nome, aptos: aptos.sort((x,y) => x.apto.localeCompare(y.apto, 'pt', { numeric: true })) }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
  });

  readonly apartamentosOrdenados = computed(() => {
    return [...this.apartamentos()].sort((x, y) => {
      const blocoA = x.bloco || '';
      const blocoB = y.bloco || '';
      const blocoComp = blocoA.localeCompare(blocoB);
      if (blocoComp !== 0) return blocoComp;
      return x.apto.localeCompare(y.apto, 'pt', { numeric: true });
    });
  });

  /**
   * Soma das frações ideais (o condomínio inteiro deve fechar em 1 = 100%). Só com a lista completa (busca
   * vazia) e ao menos uma fração preenchida; aceita "0,025" e "0.025". null = nada a avisar.
   */
  readonly somaFracoes = computed<number | null>(() => {
    if (this.search().trim()) return null;
    let soma = 0;
    let algum = false;
    for (const a of this.apartamentos()) {
      const n = Number(String(a.fracao ?? '').trim().replace(',', '.'));
      if (!String(a.fracao ?? '').trim() || !Number.isFinite(n)) continue;
      soma += n;
      algum = true;
    }
    return algum && Math.abs(soma - 1) > 0.001 ? soma : null;
  });

  /** "85" ou "85,5": percentual em pt-BR, sem zeros sobrando. */
  percentualFracoes(soma: number): string {
    return (Math.round(soma * 10000) / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  }

  readonly totalMoradores = computed(() =>
    this.apartamentos().reduce((sum, a) => sum + (a.qtdMoradores ?? 0), 0),
  );
  readonly aptosOcupados = computed(() =>
    this.apartamentos().filter((a) => (a.qtdMoradores ?? 0) > 0).length,
  );
  readonly aptosVazios = computed(() => this.apartamentos().length - this.aptosOcupados());

  /**
   * Cadastrar, editar, excluir e importar unidades é do síndico e do funcionário do app (inclusive
   * no console por QR Code) que tem a permissão "apartamentos": a API recusa o porteiro de
   * login/senha (assertStaff) e o funcionário sem a permissão (assertPermissaoFuncionario).
   * A flag vem de GET apartamentos/acesso; a API segue decidindo em cada rota.
   */
  private readonly papelGerencia = computed(() => {
    this.auth.porteiroInfo(); // recalcula ao entrar / trocar de condomínio
    const papel = papelDoToken(this.auth.token);
    return papel === 'sindico' || papel === 'funcionario';
  });
  /** Resposta de GET apartamentos/acesso (null enquanto não chegou). */
  readonly acessoGerenciar = signal<boolean | null>(null);
  readonly podeGerenciarUnidades = computed(() => this.papelGerencia() && this.acessoGerenciar() === true);

  novo: CreateApartamento = { apto: '', bloco: '', fracao: '' };
  showForm = false;
  editingId: number | null = null;
  readonly saving = signal(false);

  ngOnInit() {
    this.carregar();
    this.carregarAcesso();
  }

  /** API sem a rota (tela publicada antes da API): segue o papel do token. Outro erro esconde os botões. */
  private carregarAcesso() {
    if (!this.papelGerencia()) {
      this.acessoGerenciar.set(false);
      return;
    }
    this.api.acesso().subscribe({
      next: (a) => this.acessoGerenciar.set(a?.gerenciar === true),
      error: (e) => {
        if (e?.status === 404) {
          this.acessoGerenciar.set(true);
          return;
        }
        this.acessoGerenciar.set(false);
        this.error.set(e?.error?.message ?? e?.message ?? 'Erro ao carregar as permissões da sessão.');
      },
    });
  }

  carregar() {
    this.loading.set(true);
    this.termoBuscado.set(this.search().trim());
    this.api.list(this.search() || undefined).subscribe({
      next: (data) => { this.apartamentos.set(data); this.loading.set(false); },
      error: (e) => { this.error.set(e?.message ?? 'Erro'); this.loading.set(false); },
    });
  }
  abrirNovo() {
    this.editingId = null;
    this.novo = { apto: '', bloco: '', fracao: '', qtd_vagas: 0 };
    this.error.set(null);
    this.showForm = true;
  }
  abrirEditar(a: Apartamento) {
    this.editingId = a.id;
    this.novo = { apto: a.apto, bloco: a.bloco ?? '', fracao: a.fracao ?? '', qtd_vagas: a.qtd_vagas ?? 0 };
    this.error.set(null);
    this.showForm = true;
  }
  cancelarForm() {
    this.showForm = false;
    this.editingId = null;
    this.error.set(null);
  }
  salvar() {
    if (!this.novo.apto?.trim()) { this.error.set('Apto é obrigatório.'); return; }
    this.saving.set(true);
    const obs = this.editingId
      ? this.api.update(this.editingId, this.novo)
      : this.api.create(this.novo);
    obs.subscribe({
      next: () => {
        this.saving.set(false);
        this.cancelarForm();
        this.novo = { apto: '', bloco: '', fracao: '', qtd_vagas: 0 };
        this.carregar();
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.message ?? e?.message ?? 'Erro');
      },
    });
  }
  async remover(a: Apartamento) {
    const ok = await this.confirm.ask({
      title: 'Remover apartamento',
      message: `O apto ${rotuloUnidade(a.bloco, a.apto)} será removido. Moradores vinculados serão desvinculados.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    this.error.set(null);
    this.api.remove(a.id).subscribe({
      next: () => this.carregar(),
      // 409 (unidade com visitas no histórico) e 403 traziam a explicação e a tela não dizia nada.
      error: (e) => this.error.set(e?.error?.message ?? e?.message ?? 'Não foi possível remover o apartamento.'),
    });
  }

  abrirMoradoresBloco(blocoNome: string) {
    this.moradoresBlocoNome = blocoNome;
    this.moradoresApto = null;
    this.showMoradoresPanel = true;
    this.carregarMoradores(blocoNome);
  }

  abrirMoradoresApto(a: Apartamento) {
    this.moradoresApto = a;
    this.moradoresBlocoNome = a.bloco ?? '';
    this.showMoradoresPanel = true;
    this.carregarMoradores(a.bloco ?? '', a.id);
  }

  fecharMoradores() {
    this.showMoradoresPanel = false;
    this.showAddMoradorForm = false;
    this.errorMorador.set(null);
    this.moradores.set([]);
  }

  salvarNovoMorador() {
    if (!this.novoMorador.nome?.trim()) {
      this.errorMorador.set('Nome é obrigatório.');
      return;
    }
    
    const aptoId = this.moradoresApto?.id;
    if (!aptoId) return;

    // O e-mail cria a conta do app, e a conta exige a data de nascimento (Cláusula 8.3).
    const email = this.novoMorador.email.trim();
    const digitosNasc = this.novoMorador.data_nascimento.replace(/\D/g, '');
    if (digitosNasc.length > 0 && digitosNasc.length < 8) {
      this.errorMorador.set('Data de nascimento incompleta. Use DD/MM/AAAA.');
      return;
    }
    if (email && digitosNasc.length !== 8) {
      this.errorMorador.set('Com e-mail, informe a data de nascimento: o e-mail cria o acesso ao app. Sem ela, deixe o e-mail em branco.');
      return;
    }
    let dataNascimento: string | undefined;
    let ehMenor = false;
    if (digitosNasc.length === 8) {
      const dia = Number(digitosNasc.slice(0, 2));
      const mes = Number(digitosNasc.slice(2, 4));
      const ano = Number(digitosNasc.slice(4, 8));
      const d = new Date(ano, mes - 1, dia);
      // 31/02 vira 03/03 no Date: a data só vale se os três campos voltam iguais.
      if (d.getFullYear() !== ano || d.getMonth() !== mes - 1 || d.getDate() !== dia || d > new Date()) {
        this.errorMorador.set('Data de nascimento inválida.');
        return;
      }
      dataNascimento = `${digitosNasc.slice(4, 8)}-${digitosNasc.slice(2, 4)}-${digitosNasc.slice(0, 2)}`;
      const hoje = new Date();
      let idade = hoje.getFullYear() - ano;
      if (hoje.getMonth() < mes - 1 || (hoje.getMonth() === mes - 1 && hoje.getDate() < dia)) idade--;
      ehMenor = idade < 18;
    }
    // Menor: sem acesso ao app e cadastrado como dependente, como na tela de moradores (Cláusula 8.3).
    if (ehMenor && email) {
      this.errorMorador.set('Morador menor de 18 anos não recebe acesso ao app: deixe o e-mail em branco.');
      return;
    }

    this.savingMorador.set(true);
    this.errorMorador.set(null);

    const dto = {
      nome: this.novoMorador.nome.trim(),
      documento: this.novoMorador.documento.trim() || undefined,
      email: email || undefined,
      telefone: this.novoMorador.telefone.trim() || undefined,
      data_nascimento: dataNascimento,
      tipo: ehMenor ? 'dependente' : this.novoMorador.tipo,
      id_apartamento: aptoId,
      sendCredentials: !!email
    };

    this.moradoresApi.create(dto).subscribe({
      next: (res) => {
        this.savingMorador.set(false);
        // O cadastro entrou, mas o e-mail de acesso não saiu: diz isso em vez de ficar calado.
        if (res?.credenciais_enviadas === false && res?.aviso_email) this.toast.warning(res.aviso_email);
        this.showAddMoradorForm = false;
        this.novoMorador = this.novoMoradorVazio();
        this.carregarMoradores(this.moradoresBlocoNome, aptoId);
        this.carregar();
      },
      error: (err) => {
        this.savingMorador.set(false);
        this.errorMorador.set(err?.error?.message ?? err?.message ?? 'Erro ao cadastrar morador');
      }
    });
  }

  async removerMorador(m: any) {
    const ok = await this.confirm.ask({
      title: 'Remover morador',
      message: `Tem certeza que deseja remover o morador ${m.nome || m.name}? Esta ação é irreversível e revogará seu acesso.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;

    const aptoId = this.moradoresApto?.id;
    this.moradoresApi.remove(m.id).subscribe({
      next: () => {
        if (aptoId) {
          this.carregarMoradores(this.moradoresBlocoNome, aptoId);
        } else {
          this.carregarMoradores(this.moradoresBlocoNome);
        }
        this.carregar();
      },
      error: (err) => {
        alert(err?.error?.message ?? err?.message ?? 'Erro ao remover morador');
      }
    });
  }

  private novoMoradorVazio() {
    return { nome: '', documento: '', email: '', telefone: '', data_nascimento: '', tipo: 'proprietario' };
  }

  private carregarMoradores(bloco?: string, aptoId?: number) {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    this.loadingMoradores.set(true);
    let url = `${API_BASE}/condominios/${cid}/moradores`;
    const params: any = {};
    if (aptoId) params['id_apto'] = aptoId;
    this.http.get<any[]>(url, { params }).subscribe({
      next: (data) => {
        if (aptoId) {
          this.moradores.set(data);
        } else {
          // Filtrar por bloco usando a lista de aptos do bloco
          const aptosBloco = this.apartamentos()
            .filter(a => (chaveBloco(a.bloco) || SEM_BLOCO) === (bloco === SEM_BLOCO ? SEM_BLOCO : chaveBloco(bloco)))
            .map(a => a.id);
          this.moradores.set(data.filter((m: any) =>
            aptosBloco.includes(m.id_apartamento)
          ));
        }
        this.loadingMoradores.set(false);
      },
      error: () => this.loadingMoradores.set(false),
    });
  }

  // Controle de Importação em Lote (Excel/CSV)
  showBulkModal = false;
  bulkLinhas = signal<any[]>([]);
  bulkStatus = signal<'idle' | 'reading' | 'ready' | 'uploading' | 'done'>('idle');
  bulkResult = signal<{ total?: number; criados?: any[]; ignorados?: Array<{ apto: string; bloco: string; motivo: string }> }>({});

  downloadTemplate() {
    try {
      const xlsx = require('xlsx');
      const data = [
        { 'Quadra/Bloco': 'Bloco A', 'Lote/Apto': '101', 'Fração Ideal': '0.0125' },
        { 'Quadra/Bloco': 'Bloco A', 'Lote/Apto': '102', 'Fração Ideal': '0.0125' },
        { 'Quadra/Bloco': 'Quadra B', 'Lote/Apto': 'Lote 12', 'Fração Ideal': '0.0150' }
      ];
      const ws = xlsx.utils.json_to_sheet(data);
      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, ws, 'Template');
      const wbout = xlsx.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/octet-stream' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'template_importacao_apartamentos.xlsx';
      link.click();
    } catch {
      const headers = 'Quadra/Bloco;Lote/Apto;Fração Ideal\nBloco A;101;0.0125\nBloco A;102;0.0125\nQuadra B;Lote 12;0.0150';
      const blob = new Blob(['\ufeff' + headers], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'template_importacao_apartamentos.csv';
      link.click();
    }
  }

  onFileSelected(event: any) {
    const file = event.target?.files[0];
    if (!file) return;
    this.bulkStatus.set('reading');
    const reader = new FileReader();
    reader.onload = (e: any) => {
      try {
        const data = e.target.result;
        const linhas: any[] = [];
        if (file.name.endsWith('.csv')) {
          const text = new TextDecoder().decode(data);
          const rows = text.split('\n').map(r => r.trim()).filter(r => r);
          if (rows.length > 0) {
            const header = rows[0];
            const separator = (header.split(';').length > header.split(',').length) ? ';' : ',';
            for (let i = 1; i < rows.length; i++) {
              const cols = rows[i].split(separator).map(c => c.replace(/^"|"$/g, '').trim());
              const apto = cols[1];
              if (apto) {
                linhas.push({
                  bloco: cols[0] || '',
                  apto: apto,
                  fracao: cols[2] || '',
                });
              }
            }
          }
        } else {
          try {
            const xlsx = require('xlsx');
            const wb = xlsx.read(data, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const json: any[] = xlsx.utils.sheet_to_json(ws);
            json.forEach(row => {
              const apto = row['Lote/Apto'] || row['Lote'] || row['Apto'] || row['apto'] || row['lote'];
              const bloco = row['Quadra/Bloco'] || row['Quadra'] || row['Bloco'] || row['bloco'] || row['quadra'] || '';
              const fracao = row['Fração Ideal'] || row['Fração'] || row['Fracao'] || row['fracao'] || '';
              if (apto) {
                linhas.push({
                  bloco,
                  apto,
                  fracao,
                });
              }
            });
          } catch {
            alert('Para arquivos .xlsx nativos, por favor converta para .csv ou baixe nosso template em CSV padronizado.');
            this.bulkStatus.set('idle');
            return;
          }
        }
        this.bulkLinhas.set(linhas);
        this.bulkStatus.set('ready');
      } catch {
        alert('Erro ao decodificar a planilha.');
        this.bulkStatus.set('idle');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  confirmBulkImport() {
    const list = this.bulkLinhas();
    if (!list.length) return;
    this.bulkStatus.set('uploading');
    this.api.importBulk(list).subscribe({
      next: (res) => {
        this.bulkStatus.set('done');
        this.bulkResult.set(res);
        this.carregar();
      },
      error: (e) => {
        alert(e?.error?.message ?? e?.message ?? 'Erro ao importar em lote');
        this.bulkStatus.set('ready');
      },
    });
  }

  fecharBulkModal() {
    this.showBulkModal = false;
    this.bulkLinhas.set([]);
    this.bulkStatus.set('idle');
    this.bulkResult.set({});
  }

  // ==========================================
  // VAGAS DE VISITANTE (por apartamento)
  // ==========================================
  readonly showVagasPanel = signal(false);
  readonly vagasApto = signal<Apartamento | null>(null);
  readonly vagasResumo = signal<VagasResumo | null>(null);
  readonly loadingVagas = signal(false);
  readonly erroVagas = signal<string | null>(null);

  readonly vagasLivres = computed(() => {
    const r = this.vagasResumo();
    if (!r) return 0;
    return Math.max(0, r.qtd_vagas - r.ocupadas);
  });

  abrirVagas(a: Apartamento) {
    this.vagasApto.set(a);
    this.vagasResumo.set(null);
    this.erroVagas.set(null);
    this.showVagasPanel.set(true);
    this.carregarVagas();
  }

  fecharVagas() {
    this.showVagasPanel.set(false);
    this.vagasApto.set(null);
    this.vagasResumo.set(null);
  }

  carregarVagas() {
    const apto = this.vagasApto();
    if (!apto) return;
    this.loadingVagas.set(true);
    this.vagasApi.list(apto.id).subscribe({
      next: (data) => { this.vagasResumo.set(data); this.loadingVagas.set(false); },
      error: (e) => {
        this.erroVagas.set(e?.error?.message ?? e?.message ?? 'Falha ao carregar vagas.');
        this.loadingVagas.set(false);
      },
    });
  }

  // ---- Modal de liberar vaga ----
  readonly modalVaga = signal(false);
  readonly beneficiariosVaga = signal<VagaBeneficiarios | null>(null);
  readonly carregandoBeneficiarios = signal(false);
  readonly salvandoVaga = signal(false);
  readonly erroVaga = signal<string | null>(null);
  novaVaga: {
    id_morador_titular: number | null;
    tipo: 'visitante' | 'inquilino';
    id_visitante: number | null;
    id_morador_beneficiario: number | null;
    placa: string;
    /** Prazo da vaga de visitante, no formato do `datetime-local` (hora local). */
    fim: string;
  } = { id_morador_titular: null, tipo: 'visitante', id_visitante: null, id_morador_beneficiario: null, placa: '', fim: '' };

  abrirModalVaga() {
    const apto = this.vagasApto();
    if (!apto) return;
    this.novaVaga = {
      // Sem titular pre-escolhido quando ha mais de um morador: a vaga fica no nome de quem o operador marcar.
      id_morador_titular: (this.vagasResumo()?.moradores?.length ?? 0) === 1 ? (this.vagasResumo()?.moradores?.[0]?.id ?? null) : null,
      tipo: 'visitante',
      id_visitante: null,
      id_morador_beneficiario: null,
      placa: '',
      fim: this.prazoPadraoVaga(null),
    };
    this.prazoVagaDigitado = false;
    this.erroVaga.set(null);
    this.modalVaga.set(true);
    this.carregandoBeneficiarios.set(true);
    this.vagasApi.beneficiarios(apto.id).subscribe({
      next: (data) => { this.beneficiariosVaga.set(data); this.carregandoBeneficiarios.set(false); },
      error: (e) => {
        this.carregandoBeneficiarios.set(false);
        this.erroVaga.set(e?.error?.message ?? e?.message ?? 'Falha ao carregar visitantes e inquilinos.');
      },
    });
  }

  /** O porteiro já mexeu no prazo: trocar o visitante não sobrescreve. */
  private prazoVagaDigitado = false;

  editarPrazoVaga(valor: string) {
    this.novaVaga.fim = valor;
    this.prazoVagaDigitado = true;
  }

  /** Ao escolher o visitante, o prazo sugerido passa a ser o fim da visita dele. */
  escolherVisitanteVaga(id: number | null) {
    this.novaVaga.id_visitante = id;
    if (this.prazoVagaDigitado) return;
    const v = this.beneficiariosVaga()?.visitantes?.find((x) => x.id === id);
    this.novaVaga.fim = this.prazoPadraoVaga(v?.termino ?? null);
  }

  /**
   * Fim da visita se ainda for futuro; senão, hoje às 23:59. Nunca menos que
   * agora + 1 h (perto da meia-noite, "hoje 23:59" já teria passado).
   */
  private prazoPadraoVaga(termino: string | null): string {
    const agora = this.relogio.agora().getTime();
    const minimo = agora + 60 * 60 * 1000;
    const t = termino ? new Date(termino).getTime() : NaN;
    // Tudo em horario de Brasilia, como o resto do console e a API.
    let ms = Number.isFinite(t) && t > agora ? t : instanteSaoPaulo(`${formatarSaoPauloLocal(agora).slice(0, 10)}T23:59`);
    if (ms < minimo) ms = minimo;
    return formatarSaoPauloLocal(ms);
  }

  fecharModalVaga() {
    this.modalVaga.set(false);
  }

  salvarVaga() {
    const apto = this.vagasApto();
    if (!apto) return;
    if (!this.novaVaga.id_morador_titular) {
      this.erroVaga.set('Selecione o morador titular da vaga.');
      return;
    }
    if (this.novaVaga.tipo === 'visitante' && !this.novaVaga.id_visitante) {
      this.erroVaga.set('Selecione um visitante cadastrado neste apartamento.');
      return;
    }
    if (this.novaVaga.tipo === 'inquilino' && !this.novaVaga.id_morador_beneficiario) {
      this.erroVaga.set('Selecione um inquilino deste apartamento.');
      return;
    }
    // Vaga de visitante sem prazo nunca vencia: a API recusa, e a tela avisa antes.
    let fim: string | undefined;
    if (this.novaVaga.tipo === 'visitante') {
      const ms = instanteSaoPaulo(this.novaVaga.fim);
      if (isNaN(ms)) {
        this.erroVaga.set('Informe até quando a vaga do visitante vale.');
        return;
      }
      if (ms <= this.relogio.agora().getTime()) {
        this.erroVaga.set('O prazo da vaga precisa ser no futuro.');
        return;
      }
      // Sem fuso: a API le como horario de Brasilia (o mesmo que o campo mostra).
      fim = this.novaVaga.fim;
    }

    this.salvandoVaga.set(true);
    this.erroVaga.set(null);
    this.vagasApi.liberar(apto.id, {
      id_morador_titular: this.novaVaga.id_morador_titular,
      tipo: this.novaVaga.tipo,
      id_visitante: this.novaVaga.id_visitante ?? undefined,
      id_morador_beneficiario: this.novaVaga.id_morador_beneficiario ?? undefined,
      placa: this.novaVaga.placa.trim() || undefined,
      fim,
    }).subscribe({
      next: () => {
        this.salvandoVaga.set(false);
        this.fecharModalVaga();
        this.carregarVagas();
      },
      error: (e) => {
        this.salvandoVaga.set(false);
        this.erroVaga.set(e?.error?.message ?? e?.message ?? 'Falha ao liberar vaga.');
      },
    });
  }

  async revogarVaga(v: { id: number | null; ocupante_nome: string | null; vencida?: boolean }) {
    const apto = this.vagasApto();
    if (!apto || !v.id) return;
    // Vaga vencida só sai da lista: a API não mexe mais na visita, que pode ter
    // sido autorizada de novo pelo morador depois do prazo.
    const ok = await this.confirm.ask({
      title: 'Revogar vaga',
      message: v.vencida
        ? `A vaga vencida de ${v.ocupante_nome ?? 'ocupante'} sai da lista. O acesso do visitante não muda.`
        : `A vaga de ${v.ocupante_nome ?? 'ocupante'} será revogada.`,
      confirmLabel: 'Revogar',
      variant: 'danger',
    });
    if (!ok) return;
    this.erroVagas.set(null);
    this.vagasApi.revogar(apto.id, v.id).subscribe({
      next: () => this.carregarVagas(),
      error: (e) => this.erroVagas.set(e?.error?.message ?? e?.message ?? 'Falha ao revogar a vaga.'),
    });
  }

  /** "dd/mm HH:mm" no relógio do navegador (o prazo da vaga vem em ISO). */
  dataHoraCurta(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}
