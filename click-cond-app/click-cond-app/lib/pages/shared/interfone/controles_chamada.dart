import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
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
                  Container(
                    key: idChave == null ? null : Key('$idChave-circulo'),
                    width: diametro,
                    height: diametro,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: fundo,
                      border: Border.all(color: borda),
                    ),
                    child: Icon(icone, size: 28, color: AppColors.on(fundo)),
                  ),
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

  const DeslizarParaAbrir({
    super.key,
    required this.habilitado,
    required this.carregando,
    required this.aoConfirmar,
    this.cadastrar = false,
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
      label: widget.cadastrar ? 'Abrir portão e cadastrar o visitante' : 'Abrir portão',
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
                    Positioned.fill(
                      child: Center(
                        child: Padding(
                          padding: const EdgeInsets.only(left: lado),
                          child: Text(
                            widget.carregando
                                ? 'Abrindo…'
                                : (widget.cadastrar ? 'Deslize para abrir e cadastrar' : 'Deslize para abrir'),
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
          Text(
              widget.cadastrar ? 'Abrir o portão e cadastrar o visitante?' : 'Abrir o portão agora?',
              textAlign: TextAlign.center, style: AppTypography.strong(context)),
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
      widget.carregando ? 'Abrindo…' : (widget.cadastrar ? 'Abrir e cadastrar' : 'Abrir portão'),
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

/// Visitante que a IA ouviu na chamada, para o morador conferir antes de
/// abrir e cadastrar: nome editável ([nome]), CPF mascarado, cadastro achado
/// (foto, bloqueio) e o consentimento do rosto (desmarcado por padrão).
class BlocoVisitanteOuvido extends StatelessWidget {
  final SugestaoVisitante sugestao;
  final TextEditingController nome;

  /// O morador mexeu no nome: dali em diante a sugestão não o sobrescreve.
  final VoidCallback aoEditarNome;
  final bool consentimentoRosto;
  final ValueChanged<bool> aoMudarConsentimento;
  final bool habilitado;

  const BlocoVisitanteOuvido({
    super.key,
    required this.sugestao,
    required this.nome,
    required this.aoEditarNome,
    required this.consentimentoRosto,
    required this.aoMudarConsentimento,
    this.habilitado = true,
  });

  @override
  Widget build(BuildContext context) {
    final cadastro = sugestao.cadastro;
    final achado = cadastro != null && cadastro.encontrado;
    final bloqueado = achado && cadastro.bloqueado;
    final cpf = sugestao.temCpf ? sugestao.cpfMascarado : null;
    final foto = achado ? cadastro.fotoUrl : null;
    final perigo = AppColors.signalDanger(context);
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: bloqueado ? perigo : AppColors.border(context)),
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
                    TextField(
                      key: const Key('visitante-nome'),
                      controller: nome,
                      enabled: habilitado,
                      textCapitalization: TextCapitalization.words,
                      maxLength: 120,
                      decoration: const InputDecoration(labelText: 'Nome do visitante', counterText: ''),
                      onChanged: (_) => aoEditarNome(),
                    ),
                    if (cpf != null) ...[
                      AppSpacing.gapSm,
                      Text('CPF $cpf', style: AppTypography.bodySecondary(context)),
                    ],
                    if (achado && !bloqueado) ...[
                      AppSpacing.gapXs,
                      Text(
                        cadastro.nome == null
                            ? 'Já tem cadastro no condomínio'
                            : 'Já tem cadastro no condomínio: ${cadastro.nome}',
                        style: AppTypography.captionMedium(context).copyWith(color: AppColors.textSecondary(context)),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          if (bloqueado) ...[
            AppSpacing.gapMd,
            Container(
              key: const Key('visitante-bloqueado'),
              padding: const EdgeInsets.all(AppSpacing.md),
              color: perigo,
              child: Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    Icon(PhosphorIcons.prohibit, size: 20, color: AppColors.on(perigo)),
                    AppSpacing.gapSm,
                    Expanded(
                      child: Text(
                        'Visitante BLOQUEADO no condomínio',
                        style: AppTypography.strong(context).copyWith(color: AppColors.on(perigo)),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
          AppSpacing.gapSm,
          CheckboxListTile(
            key: const Key('visitante-consentimento'),
            value: consentimentoRosto,
            onChanged: habilitado ? (v) => aoMudarConsentimento(v ?? false) : null,
            controlAffinity: ListTileControlAffinity.leading,
            contentPadding: EdgeInsets.zero,
            title: Text('Visitante autorizou o rosto', style: AppTypography.strong(context)),
            subtitle: Text('Só marque se a pessoa tem 18 anos ou mais.', style: AppTypography.bodySecondary(context)),
          ),
        ],
      ),
    );
  }
}
