import 'package:click/controllers/controller_consentimento.dart';
import 'package:click/pages/shared/configuracoes/reconhecimento_facial_page.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_dialog.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Cartão "Reconhecimento facial" no Perfil > Editar, ao lado da foto (pedido
/// do dono, 17/12): o titular autoriza ou nega a biometria ali mesmo, numa
/// linha só (pedido do dono, 27/12: o cartão estava grande). Quem ainda não
/// respondeu vê os dois botões. A explicação completa continua na tela
/// [ReconhecimentoFacialPage] ("Saiba mais").
///
/// Negar tira o rosto dos faciais e apaga a foto do reconhecimento no servidor,
/// por isso só acontece depois da confirmação. [aoMudar] avisa a tela de cima
/// (ela relê a foto depois de negar).
class CartaoBiometria extends StatefulWidget {
  /// Injetáveis para teste. Sem eles, usa a API.
  final Future<Map?> Function()? carregar;
  final Future<bool> Function(bool)? responder;

  /// Chamado depois que o servidor gravou a resposta (true = autorizou).
  final void Function(bool aceita)? aoMudar;

  const CartaoBiometria({super.key, this.carregar, this.responder, this.aoMudar});

  @override
  State<CartaoBiometria> createState() => _CartaoBiometriaState();
}

class _CartaoBiometriaState extends State<CartaoBiometria> {
  bool _carregando = true;
  Map? _situacao;
  bool _ocupado = false;

  bool get _respondida => _situacao?['respondida'] == true;
  bool get _autorizado => _situacao?['aceita'] == true;
  bool get _negado => _respondida && !_autorizado;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  Future<void> _carregar() async {
    setState(() => _carregando = true);
    Map? r;
    try {
      r = await (widget.carregar ?? apiSituacaoBiometria)();
    } catch (_) {
      r = null;
    }
    if (!mounted) return;
    setState(() {
      _situacao = r;
      _carregando = false;
    });
  }

  Future<bool> _enviar(bool aceito) async {
    try {
      return await (widget.responder ?? apiResponderBiometria)(aceito);
    } catch (_) {
      return false;
    }
  }

  Future<void> _autorizar() async {
    if (_ocupado) return;
    setState(() => _ocupado = true);
    final ok = await _enviar(true);
    if (!mounted) return;
    setState(() {
      _ocupado = false;
      if (ok) _situacao = {'respondida': true, 'aceita': true};
    });
    if (!ok) return _avisarErro();
    widget.aoMudar?.call(true);
    await displayMessage(context, 'Reconhecimento facial',
        'Autorizado. Se o seu cadastro estiver sem foto, toque na foto acima para enviar uma.');
  }

  Future<void> _negar() async {
    if (_ocupado) return;
    setState(() => _ocupado = true);
    final confirmou = await showAppConfirmDialog(
      context,
      title: 'Negar o reconhecimento facial',
      message: 'A foto do reconhecimento será apagada e o rosto do seu cadastro de morador, se houver, '
          'será retirado dos faciais do condomínio. Você continua entrando pelo PIN e pela portaria.',
      confirmLabel: 'Sim, negar',
      cancelLabel: 'Cancelar',
      isDanger: true,
      icon: PhosphorIcons.scan,
    );
    if (!mounted) return;
    if (!confirmou) {
      setState(() => _ocupado = false);
      return;
    }
    final ok = await _enviar(false);
    if (!mounted) return;
    setState(() {
      _ocupado = false;
      if (ok) _situacao = {'respondida': true, 'aceita': false};
    });
    if (!ok) return _avisarErro();
    widget.aoMudar?.call(false);
    await displayMessage(context, 'Reconhecimento facial',
        'Reconhecimento facial negado. Você continua entrando pelo PIN e pela portaria.');
  }

  Future<void> _avisarErro() => displayMessage(
      context, 'Reconhecimento facial', 'Não foi possível salvar agora. Confira a internet e tente de novo.');

  Future<void> _saibaMais() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => const ReconhecimentoFacialPage()));
    if (!mounted) return;
    final antes = _situacao?['aceita'];
    await _carregar();
    // A resposta pode ter mudado na outra tela: a de cima relê a foto.
    if (mounted && _situacao != null && _situacao?['aceita'] != antes) {
      widget.aoMudar?.call(_situacao?['aceita'] == true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md, vertical: AppSpacing.sm),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: _corDoEstado(context)),
      ),
      child: _carregando
          ? const Center(
              child: Padding(
                padding: EdgeInsets.all(AppSpacing.sm),
                child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2)),
              ),
            )
          : (_situacao == null ? _semRede(context) : _conteudo(context)),
    );
  }

  Color _corDoEstado(BuildContext context) {
    if (_carregando || _situacao == null) return AppColors.border(context);
    if (_autorizado) return AppColors.signalOk(context);
    if (_negado) return AppColors.signalDanger(context);
    return AppColors.signalWarn(context);
  }

  Widget _conteudo(BuildContext context) {
    final (IconData icone, String texto) = _autorizado
        ? (PhosphorIcons.checkCircle, 'Autorizado')
        : _negado
            ? (PhosphorIcons.prohibit, 'Não autorizado')
            : (PhosphorIcons.question, 'Você ainda não respondeu');
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Icon(icone, color: _corDoEstado(context), size: 22),
            AppSpacing.gapMd,
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text('Reconhecimento facial', style: AppTypography.bodyMedium(context)),
                  ),
                  Text(texto, style: AppTypography.tiny(context).copyWith(color: _corDoEstado(context))),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Saiba mais',
              icon: Icon(PhosphorIcons.info, size: 20, color: AppColors.textSecondary(context)),
              onPressed: _ocupado ? null : _saibaMais,
            ),
            // Respondida: só a ação que muda alguma coisa, na mesma linha.
            if (_autorizado) SizedBox(width: 84, child: _botaoNegar()),
            if (_negado) SizedBox(width: 110, child: _botaoAutorizar()),
          ],
        ),
        // Autorizar é consentimento: quem ainda pode dar lê antes que é opcional.
        if (!_autorizado) ...[
          const SizedBox(height: AppSpacing.xs),
          Text(
            'Seu rosto abre a portaria. É opcional: sem ele, você entra pelo PIN e pela portaria.',
            style: AppTypography.tiny(context),
          ),
        ],
        if (!_respondida) ...[
          AppSpacing.gapSm,
          Row(
            children: [
              Expanded(child: _botaoAutorizar()),
              AppSpacing.gapSm,
              Expanded(child: _botaoNegar()),
            ],
          ),
        ],
      ],
    );
  }

  Widget _botaoAutorizar() => AppButton(
        key: const Key('cb-autorizar'),
        label: 'Autorizar',
        size: AppButtonSize.sm,
        onPressed: _ocupado ? null : _autorizar,
      );

  Widget _botaoNegar() => AppButton(
        key: const Key('cb-negar'),
        label: 'Negar',
        size: AppButtonSize.sm,
        variant: AppButtonVariant.danger,
        onPressed: _ocupado ? null : _negar,
      );

  Widget _semRede(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Icon(PhosphorIcons.wifiSlash, color: AppColors.signalWarn(context), size: 20),
            AppSpacing.gapMd,
            Expanded(child: Text('Não foi possível carregar agora', style: AppTypography.bodyMedium(context))),
          ],
        ),
        AppSpacing.gapMd,
        AppButton(
          label: 'Tentar de novo',
          variant: AppButtonVariant.secondary,
          icon: PhosphorIcons.arrowClockwise,
          onPressed: _carregar,
        ),
      ],
    );
  }
}
