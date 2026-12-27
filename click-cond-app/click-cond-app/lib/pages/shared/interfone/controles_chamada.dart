import 'package:click/pages/shared/interfone/rosto_visitante.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/widgets/app/press_scale.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Botão redondo da tela da chamada (Mudo, Alto-falante, Encerrar): círculo
/// de 64 px com o rótulo embaixo. [alternavel] liga o estado "ligado" para o
/// leitor de tela; ligado, o círculo fica cheio (claro), para o estado se ver
/// de longe. [perigo] pinta de vermelho (Encerrar).
class BotaoRedondoChamada extends StatelessWidget {
  final String rotulo;
  final IconData icone;
  final VoidCallback? aoTocar;
  final bool alternavel;
  final bool ligado;
  final bool perigo;

  static const double diametro = 64;

  const BotaoRedondoChamada({
    super.key,
    required this.rotulo,
    required this.icone,
    required this.aoTocar,
    this.alternavel = false,
    this.ligado = false,
    this.perigo = false,
  });

  @override
  Widget build(BuildContext context) {
    final habilitado = aoTocar != null;
    final Color fundo;
    final Color borda;
    if (perigo) {
      fundo = AppColors.signalDanger(context);
      borda = fundo;
    } else if (ligado) {
      fundo = AppColors.accent(context);
      borda = fundo;
    } else {
      fundo = AppColors.surfaceElevated(context);
      borda = AppColors.borderStrong(context);
    }
    final idChave = key is ValueKey<String> ? (key! as ValueKey<String>).value : null;

    return Semantics(
      container: true,
      button: true,
      enabled: habilitado,
      toggled: alternavel ? ligado : null,
      label: rotulo,
      onTap: aoTocar,
      child: ExcludeSemantics(
        child: Opacity(
          opacity: habilitado ? 1 : 0.4,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: aoTocar,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  PressScale(
                    ativo: habilitado,
                    escala: 0.88,
                    filete: false,
                    child: AnimatedContainer(
                    duration: const Duration(milliseconds: 180),
                    key: idChave == null ? null : Key('$idChave-circulo'),
                    width: diametro,
                    height: diametro,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: fundo,
                      border: Border.all(color: borda),
                    ),
                    child: Icon(icone, size: 28, color: AppColors.on(fundo)),
                  )),
                  AppSpacing.gapSm,
                  Text(
                    rotulo,
                    textAlign: TextAlign.center,
                    style: AppTypography.captionMedium(context),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// "Abrir portão" como deslizar para abrir: só dispara quando o polegar
/// chega ao fim; solto antes, volta. Enquanto [carregando], o polegar fica no
/// fim com o indicador e não dispara de novo; quando termina, volta.
///
/// Com o leitor de tela ligado (`MediaQuery.accessibleNavigation`), arrastar
/// não é prático: vira um botão "Abrir portão" com confirmação na própria
/// tela (sem diálogo: a tela da chamada fica fora do Navigator).
class DeslizarParaAbrir extends StatefulWidget {
  final bool habilitado;
  final bool carregando;
  final VoidCallback aoConfirmar;

  /// Abre e cadastra o visitante que a IA ouviu (muda só os textos).
  final bool cadastrar;

  /// Abre para a entrega que a IA ouviu, sem cadastrar (muda só os textos).
  final bool entrega;

  /// Com [cadastrar], o visitante já tem cadastro: "Deslize para liberar
  /// {primeiro nome}" (muda só os textos).
  final String? liberar;

  const DeslizarParaAbrir({
    super.key,
    required this.habilitado,
    required this.carregando,
    required this.aoConfirmar,
    this.cadastrar = false,
    this.entrega = false,
    this.liberar,
  });

  static const double altura = 64;

  @override
  State<DeslizarParaAbrir> createState() => _DeslizarParaAbrirState();
}

class _DeslizarParaAbrirState extends State<DeslizarParaAbrir> with SingleTickerProviderStateMixin {
  /// Posição do polegar: 0 no começo, 1 no fim.
  late final AnimationController _pos;
  double _curso = 1;
  bool _arrastando = false;
  bool _confirmando = false;

  bool get _livre => widget.habilitado && !widget.carregando;

  /// Primeiro nome de quem é liberado (cadastro achado), ou null.
  String? get _liberar {
    final n = (widget.liberar ?? '').trim();
    return widget.cadastrar && n.isNotEmpty ? n : null;
  }

  String get _rotulo => widget.entrega
      ? 'Abrir portão para a entrega'
      : (_liberar != null
          ? 'Abrir portão e liberar $_liberar'
          : (widget.cadastrar ? 'Abrir portão e cadastrar o visitante' : 'Abrir portão'));

  String get _convite => widget.entrega
      ? 'Deslize para abrir para a entrega'
      : (_liberar != null
          ? 'Deslize para liberar $_liberar'
          : (widget.cadastrar ? 'Deslize para abrir e cadastrar' : 'Deslize para abrir'));

  String get _pergunta => widget.entrega
      ? 'Abrir o portão para a entrega?'
      : (_liberar != null
          ? 'Abrir o portão e liberar $_liberar?'
          : (widget.cadastrar ? 'Abrir o portão e cadastrar o visitante?' : 'Abrir o portão agora?'));

  String get _botao => widget.entrega
      ? 'Abrir para a entrega'
      : (_liberar != null ? 'Abrir e liberar' : (widget.cadastrar ? 'Abrir e cadastrar' : 'Abrir portão'));

  @override
  void initState() {
    super.initState();
    _pos = AnimationController(vsync: this, duration: const Duration(milliseconds: 220));
  }

  @override
  void didUpdateWidget(DeslizarParaAbrir antigo) {
    super.didUpdateWidget(antigo);
    if (widget.carregando && !antigo.carregando) {
      _pos.value = 1;
    } else if (!widget.carregando && antigo.carregando) {
      _voltar();
    }
    if (!widget.habilitado && antigo.habilitado) {
      _confirmando = false;
      _voltar();
    }
  }

  @override
  void dispose() {
    _pos.dispose();
    super.dispose();
  }

  void _voltar() {
    _arrastando = false;
    _pos.animateTo(0, curve: Curves.easeOut);
  }

  void _aoArrastar(DragUpdateDetails d) {
    if (!_livre) return;
    _arrastando = true;
    _pos.value = (_pos.value + d.delta.dx / _curso).clamp(0.0, 1.0);
  }

  void _aoSoltar(DragEndDetails _) {
    if (!_arrastando) return;
    _arrastando = false;
    if (!_livre) return;
    if (_pos.value >= 0.95) {
      _pos.value = 1;
      widget.aoConfirmar();
      // Quem chamou não entrou em "carregando" (ex.: já estava abrindo): volta.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !widget.carregando) _voltar();
      });
    } else {
      _voltar();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).accessibleNavigation) return _botaoAcessivel(context);

    final destaque = AppColors.brandOf(context);
    final noDestaque = AppColors.onBrand;
    return Semantics(
      label: _rotulo,
      hint: 'Deslize até o fim para abrir',
      enabled: widget.habilitado,
      child: ExcludeSemantics(
        child: Opacity(
          opacity: widget.habilitado ? 1 : 0.4,
          child: Container(
            height: DeslizarParaAbrir.altura,
            decoration: BoxDecoration(
              color: AppColors.brandSoftOf(context),
              border: Border.all(color: destaque),
            ),
            child: LayoutBuilder(builder: (context, limites) {
              const lado = DeslizarParaAbrir.altura - 2;
              _curso = (limites.maxWidth - lado).clamp(1.0, double.infinity);
              return AnimatedBuilder(
                animation: _pos,
                builder: (context, _) => Stack(
                  children: [
                    // Rastro: a faixa se enche conforme o polegar anda.
                    Positioned(
                      key: const Key('deslizar-rastro'),
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: _pos.value * _curso,
                      child: ColoredBox(color: destaque.withValues(alpha: 0.35)),
                    ),
                    Positioned.fill(
                      child: Center(
                        child: Padding(
                          padding: const EdgeInsets.only(left: lado),
                          child: Text(
                            widget.carregando ? 'Abrindo…' : _convite,
                            style: AppTypography.strong(context).copyWith(color: AppColors.brandInkOf(context)),
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      left: _pos.value * _curso,
                      top: 0,
                      bottom: 0,
                      child: GestureDetector(
                        key: const Key('deslizar-polegar'),
                        behavior: HitTestBehavior.opaque,
                        onHorizontalDragUpdate: _aoArrastar,
                        onHorizontalDragEnd: _aoSoltar,
                        child: Container(
                          width: lado,
                          color: destaque,
                          alignment: Alignment.center,
                          child: widget.carregando
                              ? SizedBox(
                                  width: 22,
                                  height: 22,
                                  child: CircularProgressIndicator(strokeWidth: 2.5, color: noDestaque),
                                )
                              : Icon(PhosphorIcons.caretDoubleRight, size: 26, color: noDestaque),
                        ),
                      ),
                    ),
                  ],
                ),
              );
            }),
          ),
        ),
      ),
    );
  }

  Widget _botaoAcessivel(BuildContext context) {
    final destaque = AppColors.brandOf(context);
    if (_confirmando && widget.habilitado && !widget.carregando) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(_pergunta, textAlign: TextAlign.center, style: AppTypography.strong(context)),
          AppSpacing.gapSm,
          Row(
            children: [
              Expanded(
                child: _botaoTexto(
                  context,
                  'Cancelar',
                  fundo: AppColors.surfaceElevated(context),
                  aoTocar: () => setState(() => _confirmando = false),
                ),
              ),
              AppSpacing.gapSm,
              Expanded(
                child: _botaoTexto(
                  context,
                  'Abrir',
                  fundo: destaque,
                  aoTocar: () {
                    setState(() => _confirmando = false);
                    widget.aoConfirmar();
                  },
                ),
              ),
            ],
          ),
        ],
      );
    }
    return _botaoTexto(
      context,
      widget.carregando ? 'Abrindo…' : _botao,
      fundo: destaque,
      carregando: widget.carregando,
      aoTocar: _livre ? () => setState(() => _confirmando = true) : null,
    );
  }

  Widget _botaoTexto(
    BuildContext context,
    String texto, {
    required Color fundo,
    required VoidCallback? aoTocar,
    bool carregando = false,
  }) {
    final tinta = AppColors.on(fundo);
    return Semantics(
      button: true,
      enabled: aoTocar != null,
      child: Opacity(
        opacity: aoTocar != null || carregando ? 1 : 0.4,
        child: Material(
          color: fundo,
          child: InkWell(
            onTap: aoTocar,
            child: SizedBox(
              height: DeslizarParaAbrir.altura,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (carregando) ...[
                    SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: tinta)),
                    AppSpacing.gapSm,
                  ],
                  Text(texto, style: AppTypography.strong(context).copyWith(color: tinta)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// "Érica Vilela · amigo do morador" (nome e motivo de quem está no portão).
/// Sem nome, nada.
String? textoDoVisitante(String? nome, String? motivo) {
  final n = (nome ?? '').trim();
  if (n.isEmpty) return null;
  final m = (motivo ?? '').trim();
  return m.isEmpty ? n : '$n · $m';
}

/// Faixa com quem está no portão (portaria virtual), acima dos botões.
class FaixaVisitante extends StatelessWidget {
  final String nome;
  final String? motivo;

  const FaixaVisitante({super.key, required this.nome, this.motivo});

  @override
  Widget build(BuildContext context) {
    final texto = textoDoVisitante(nome, motivo);
    if (texto == null) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg, vertical: AppSpacing.md),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Row(
        children: [
          Icon(PhosphorIcons.user, size: 18, color: AppColors.textSecondary(context)),
          AppSpacing.gapSm,
          Expanded(
            child: Text(
              texto,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: AppTypography.captionMedium(context),
            ),
          ),
        ],
      ),
    );
  }
}

/// Selo discreto da escuta da IA na chamada (`ouvindo`, `indisponivel`,
/// `encerrada`).
class SeloEscuta extends StatelessWidget {
  final String estado;

  const SeloEscuta({super.key, required this.estado});

  @override
  Widget build(BuildContext context) {
    final ouvindo = estado == 'ouvindo';
    final texto = switch (estado) {
      'ouvindo' => 'IA ouvindo',
      'indisponivel' => 'Escuta indisponível',
      _ => 'Escuta encerrada',
    };
    final cor = ouvindo ? AppColors.signalOk(context) : AppColors.textTertiary(context);
    return Semantics(
      liveRegion: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(ouvindo ? PhosphorIcons.ear : PhosphorIcons.earSlash, size: 16, color: cor),
          AppSpacing.gapXs,
          Text(texto, style: AppTypography.captionMedium(context).copyWith(color: cor)),
        ],
      ),
    );
  }
}

/// Validades do cadastro pelo morador: valor da API e texto da opção.
const validadesDoCadastro = <(String, String)>[
  ('hoje', 'Só hoje'),
  ('semana', 'Esta semana'),
  ('sempre', 'Sempre que vier'),
];

/// O cadastro achado já tem rosto no facial: nada de rosto vai de novo.
bool cadastroJaTemRosto(SugestaoVisitante s) {
  final c = s.cadastro;
  return c != null && c.encontrado && c.temRosto;
}

/// Nome do cadastro achado pelo CPF ouvido (é o que vai no deslizar), ou null.
String? nomeDoCadastroAchado(SugestaoVisitante s) {
  final c = s.cadastro;
  if (c == null || !c.encontrado) return null;
  final n = (c.nome ?? '').trim();
  return n.isEmpty ? null : n;
}

/// Visita do cadastro achado que já vale agora (null: nenhuma ou sem cadastro).
VisitaVigente? visitaVigenteDoCadastro(SugestaoVisitante s) =>
    nomeDoCadastroAchado(s) == null ? null : s.cadastro?.visitaVigente;

/// Primeiro nome ("Érica" de "Érica Vilela").
String primeiroNome(String nome) => nome.trim().split(RegExp(r'\s+')).first;

/// "Visita válida até dd/mm HH:mm", "Visita válida hoje até HH:mm" ou
/// "Visita válida sem data" ([ate] null).
String textoDaVisitaVigente(DateTime? ate, {DateTime? agora}) {
  if (ate == null) return 'Visita válida sem data';
  String dd(int n) => n.toString().padLeft(2, '0');
  final fim = ate.toLocal();
  final hoje = (agora ?? DateTime.now()).toLocal();
  final hora = '${dd(fim.hour)}:${dd(fim.minute)}';
  if (fim.year == hoje.year && fim.month == hoje.month && fim.day == hoje.day) return 'Visita válida hoje até $hora';
  return 'Visita válida até ${dd(fim.day)}/${dd(fim.month)} $hora';
}

const _semAcento = {
  'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a',
  'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
  'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i',
  'ó': 'o', 'ò': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
  'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u',
  'ç': 'c', 'ñ': 'n', 'ý': 'y', 'ÿ': 'y',
};

/// Nome para comparar: sem acentos, sem caixa e com espaços simples.
String _normalizarNome(String? n) {
  final minusculo = (n ?? '').trim().replaceAll(RegExp(r'\s+'), ' ').toLowerCase();
  final b = StringBuffer();
  for (final c in minusculo.split('')) {
    b.write(_semAcento[c] ?? c);
  }
  return b.toString();
}

/// "Vale …" do PIN: `hoje até 23:59`, `até dd/mm` ou `por 1 ano`.
///
/// [validade] é a escolhida pelo morador; [validadeAte] vem da API. Sem ela, a
/// semana vale até o dia hoje + 6 (7 dias contando hoje; [agora]). "Só hoje"
/// com [validadeAte] mostra o fim real (a visita vigente reaproveitada pode
/// acabar antes das 23:59 — `hoje até HH:MM` — ou depois de hoje — `até
/// dd/mm`). Com
/// [semData] (a API devolveu `validade_ate: null`), só a validade escolhida:
/// `hoje`, `esta semana` ou `sempre que vier`.
String textoDaValidade({required String validade, DateTime? validadeAte, DateTime? agora, bool semData = false}) {
  if (semData) {
    return switch (validade) {
      'semana' => 'esta semana',
      'sempre' => 'sempre que vier',
      _ => 'hoje',
    };
  }
  String dd(int n) => n.toString().padLeft(2, '0');
  switch (validade) {
    case 'semana':
      final ate = validadeAte?.toLocal() ?? (agora ?? DateTime.now()).add(const Duration(days: 6));
      return 'até ${dd(ate.day)}/${dd(ate.month)}';
    case 'sempre':
      return 'por 1 ano';
    default:
      final ate = validadeAte?.toLocal();
      if (ate == null) return 'hoje até 23:59';
      final hoje = (agora ?? DateTime.now()).toLocal();
      if (ate.year != hoje.year || ate.month != hoje.month || ate.day != hoje.day) {
        return 'até ${dd(ate.day)}/${dd(ate.month)}';
      }
      return 'hoje até ${dd(ate.hour)}:${dd(ate.minute)}';
  }
}

/// Mensagem do "Enviar PIN" (sem CPF): `Seu código de acesso ao {condomínio}
/// é {PIN}. Vale {…}. Digite no leitor do portão.`
///
/// [validade] é a escolhida pelo morador; [validadeAte] vem da API. Sem ela, a
/// semana conta até o 7º dia a partir de hoje ([agora]).
String textoDoPin({
  required String condominio,
  required String pin,
  required String validade,
  DateTime? validadeAte,
  DateTime? agora,
  bool semData = false,
  String? instrucao,
}) {
  final cond = condominio.trim().isEmpty ? 'condomínio' : condominio.trim();
  final vale = textoDaValidade(validade: validade, validadeAte: validadeAte, agora: agora, semData: semData);
  // `instrucao` vem da API (como usar o PIN nos terminais do condomínio); sem ela, o texto de sempre.
  final como = (instrucao ?? '').trim().isEmpty ? 'Digite no leitor do portão.' : instrucao!.trim();
  return 'Seu código de acesso ao $cond é $pin. Vale $vale. $como';
}

/// Uma opção do seletor de validade (Só hoje / Esta semana / Sempre que vier).
class OpcaoValidade extends StatelessWidget {
  final String texto;
  final bool selecionada;
  final VoidCallback? aoTocar;

  const OpcaoValidade({super.key, required this.texto, required this.selecionada, required this.aoTocar});

  @override
  Widget build(BuildContext context) {
    final destaque = AppColors.brandOf(context);
    return Semantics(
      container: true,
      button: true,
      selected: selecionada,
      inMutuallyExclusiveGroup: true,
      enabled: aoTocar != null,
      label: texto,
      onTap: aoTocar,
      child: ExcludeSemantics(
        child: Opacity(
          opacity: aoTocar != null ? 1 : 0.4,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: aoTocar,
            child: Container(
              constraints: const BoxConstraints(minHeight: 44),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xs, vertical: AppSpacing.sm),
              decoration: BoxDecoration(
                color: selecionada ? AppColors.brandSoftOf(context) : AppColors.surfaceElevated(context),
                border: Border.all(color: selecionada ? destaque : AppColors.border(context)),
              ),
              child: Text(
                texto,
                textAlign: TextAlign.center,
                style: AppTypography.captionMedium(context)
                    .copyWith(color: selecionada ? AppColors.brandInkOf(context) : null),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// "Motivo: entregar um documento" (o que a IA ouviu), discreto.
class _LinhaMotivo extends StatelessWidget {
  final String motivo;

  const _LinhaMotivo(this.motivo);

  @override
  Widget build(BuildContext context) => Text(
        'Motivo: $motivo',
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: AppTypography.bodySecondary(context),
      );
}

/// Visitante que a IA ouviu na chamada, para o morador conferir antes de
/// abrir e cadastrar: nome editável ([nome]; com cadastro achado, vem o nome
/// do cadastro e o ouvido aparece discreto), CPF mascarado, motivo, cadastro
/// achado (foto, bloqueio), o rosto (já cadastrado, ou o consentimento com a
/// foto que irá ao facial) e a validade.
class BlocoVisitanteOuvido extends StatelessWidget {
  final SugestaoVisitante sugestao;
  final TextEditingController nome;

  /// O morador mexeu no nome: dali em diante a sugestão não o sobrescreve.
  final VoidCallback aoEditarNome;
  final bool consentimentoRosto;
  final ValueChanged<bool> aoMudarConsentimento;

  /// `hoje`, `semana` ou `sempre`.
  final String validade;
  final ValueChanged<String>? aoMudarValidade;
  final bool habilitado;

  /// "Tirar foto agora" (foto centrada no rosto, 30/11); null: sem o botão.
  final Future<ResultadoTirarFoto> Function()? aoTirarFoto;

  /// O botão achou o rosto: quem chama relê o estado (a miniatura vem nele).
  final VoidCallback? aoAcharRosto;

  const BlocoVisitanteOuvido({
    super.key,
    required this.sugestao,
    required this.nome,
    required this.aoEditarNome,
    required this.consentimentoRosto,
    required this.aoMudarConsentimento,
    this.validade = 'hoje',
    this.aoMudarValidade,
    this.habilitado = true,
    this.aoTirarFoto,
    this.aoAcharRosto,
  });

  @override
  Widget build(BuildContext context) {
    final cadastro = sugestao.cadastro;
    final achado = cadastro != null && cadastro.encontrado;
    final cpf = sugestao.temCpf ? sugestao.cpfMascarado : null;
    final foto = achado ? cadastro.fotoUrl : null;
    final ouvido = sugestao.nome;
    final mostrarOuvido = achado &&
        cadastro.nome != null &&
        ouvido != null &&
        _normalizarNome(ouvido) != _normalizarNome(cadastro.nome);
    final motivo = sugestao.motivo;
    // Cadastro achado pelo CPF: o nome é o dele (sem campo para editar).
    final nomeDoCadastro = nomeDoCadastroAchado(sugestao);
    final vigente = visitaVigenteDoCadastro(sugestao);
    final jaTemRosto = cadastroJaTemRosto(sugestao);
    final mudarValidade = aoMudarValidade;
    // R-cpf3 (30/11): bloqueio nunca é mostrado ao morador (a API recusa liberar com motivo genérico).
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'VISITANTE (ouvido pela IA — confira)',
            style: AppTypography.label(context).copyWith(color: AppColors.textSecondary(context)),
          ),
          AppSpacing.gapMd,
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (foto != null) ...[
                SizedBox(
                  key: const Key('visitante-foto'),
                  width: 56,
                  height: 56,
                  child: Image.network(
                    foto,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => ColoredBox(
                      color: AppColors.surfaceElevated(context),
                      child: Icon(PhosphorIcons.user, color: AppColors.textTertiary(context)),
                    ),
                  ),
                ),
                AppSpacing.gapMd,
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (nomeDoCadastro != null)
                      Text(
                        'Já cadastrado: $nomeDoCadastro',
                        key: const Key('visitante-ja-cadastrado'),
                        style: AppTypography.strong(context),
                      )
                    else
                      TextField(
                        key: const Key('visitante-nome'),
                        controller: nome,
                        enabled: habilitado,
                        textCapitalization: TextCapitalization.words,
                        maxLength: 120,
                        decoration: const InputDecoration(labelText: 'Nome do visitante', counterText: ''),
                        onChanged: (_) => aoEditarNome(),
                      ),
                    if (mostrarOuvido) ...[
                      AppSpacing.gapXs,
                      Text(
                        'Ouvido: $ouvido',
                        style: AppTypography.captionMedium(context).copyWith(color: AppColors.textTertiary(context)),
                      ),
                    ],
                    if (cpf != null) ...[
                      AppSpacing.gapSm,
                      Text('CPF $cpf', style: AppTypography.bodySecondary(context)),
                    ],
                    if (achado && nomeDoCadastro == null) ...[
                      AppSpacing.gapXs,
                      Text(
                        'Já tem cadastro no condomínio',
                        style: AppTypography.captionMedium(context).copyWith(color: AppColors.textSecondary(context)),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          if (motivo != null) ...[
            AppSpacing.gapSm,
            _LinhaMotivo(motivo),
          ],
          AppSpacing.gapSm,
          if (jaTemRosto)
            Padding(
              key: const Key('visitante-rosto-cadastrado'),
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
              child: Row(
                children: [
                  Icon(PhosphorIcons.scan, size: 20, color: AppColors.signalOk(context)),
                  AppSpacing.gapSm,
                  Expanded(child: Text('Rosto já cadastrado', style: AppTypography.strong(context))),
                ],
              ),
            )
          else
            LinhaRostoVisitante(
              sugestao: sugestao,
              consentimentoRosto: consentimentoRosto,
              aoMudarConsentimento: aoMudarConsentimento,
              habilitado: habilitado,
              aoTirarFoto: aoTirarFoto,
              aoAcharRosto: aoAcharRosto,
            ),
          AppSpacing.gapMd,
          // Visita que já vale: é ela que libera (sem escolher validade).
          if (vigente != null)
            Row(
              key: const Key('visitante-visita-vigente'),
              children: [
                Icon(PhosphorIcons.calendarCheck, size: 20, color: AppColors.signalOk(context)),
                AppSpacing.gapSm,
                Expanded(child: Text(textoDaVisitaVigente(vigente.ate), style: AppTypography.strong(context))),
              ],
            )
          else ...[
            Text('Validade', style: AppTypography.label(context).copyWith(color: AppColors.textSecondary(context))),
            AppSpacing.gapSm,
            Row(
              children: [
                for (final (i, (valor, texto)) in validadesDoCadastro.indexed) ...[
                  if (i > 0) AppSpacing.gapSm,
                  Expanded(
                    child: OpcaoValidade(
                      key: Key('validade-$valor'),
                      texto: texto,
                      selecionada: validade == valor,
                      aoTocar: habilitado && mudarValidade != null ? () => mudarValidade(valor) : null,
                    ),
                  ),
                ],
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Entrega que a IA ouviu na chamada ("ENTREGA · iFood"): sem nome, CPF,
/// rosto nem validade — o deslizar só abre o portão para a entrega.
/// R-entrega (30/11): antes, o morador responde "Esperava uma entrega?" (o
/// deslizar de entrega só vale depois do "Sim, esperava"); com um pedido do
/// módulo Delivery esperado hoje, ele aparece aqui.
class BlocoEntregaOuvida extends StatelessWidget {
  final SugestaoVisitante sugestao;

  /// "Não é entrega": a IA errou; volta ao modo visita nesta chamada.
  final VoidCallback? aoNaoEhEntrega;

  /// O morador já disse que esperava a entrega.
  final bool esperavaConfirmado;

  /// "Sim, esperava"; null: sem o botão.
  final VoidCallback? aoConfirmarEsperava;

  const BlocoEntregaOuvida({
    super.key,
    required this.sugestao,
    this.aoNaoEhEntrega,
    this.esperavaConfirmado = false,
    this.aoConfirmarEsperava,
  });

  @override
  Widget build(BuildContext context) {
    final empresa = (sugestao.empresa ?? '').trim();
    final motivo = sugestao.motivo;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(PhosphorIcons.package, size: 20, color: AppColors.textSecondary(context)),
              AppSpacing.gapSm,
              Expanded(
                child: Text(
                  'ENTREGA · ${empresa.isEmpty ? 'entregador' : empresa}',
                  style: AppTypography.strong(context),
                ),
              ),
            ],
          ),
          AppSpacing.gapXs,
          Text('Ouvido pela IA — confira', style: AppTypography.captionMedium(context).copyWith(color: AppColors.textTertiary(context))),
          if (motivo != null) ...[
            AppSpacing.gapSm,
            _LinhaMotivo(motivo),
          ],
          if (sugestao.entregaEsperada != null) ...[
            AppSpacing.gapSm,
            Text(
              'Pedido esperado no Delivery: ${sugestao.entregaEsperada}',
              key: const Key('entrega-esperada'),
              style: AppTypography.bodySecondary(context),
            ),
          ],
          if (!esperavaConfirmado && aoConfirmarEsperava != null) ...[
            AppSpacing.gapMd,
            Text('Esperava uma entrega?', key: const Key('entrega-pergunta'), style: AppTypography.strong(context)),
            AppSpacing.gapXs,
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton(
                key: const Key('entrega-esperava'),
                onPressed: aoConfirmarEsperava,
                child: const Text('Sim, esperava'),
              ),
            ),
          ],
          if (aoNaoEhEntrega != null)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                key: const Key('entrega-nao-e'),
                onPressed: aoNaoEhEntrega,
                style: TextButton.styleFrom(padding: EdgeInsets.zero),
                child: const Text('Não é entrega'),
              ),
            ),
        ],
      ),
    );
  }
}
