import 'package:click/controllers/controller_consentimento.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_dialog.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Mesma página da Configurações > Sobre > Política de privacidade.
const kUrlPoliticaPrivacidade = 'https://www.prestarecondominios.com.br/politica-de-privacidade.html';

/// "Reconhecimento facial": o próprio titular autoriza ou revoga a biometria a
/// qualquer momento (decisão do dono, 16/12).
///
/// Antes, a única resposta era a tela de aceite, que só aparece quando o app
/// vai perguntar: quem recusou ficava sem caminho de volta, e quem autorizou
/// não tinha onde revogar pelo app (Art. 8º, §5º).
///
/// A biometria é dado sensível (Art. 11) e o texto informa o que o Art. 9º
/// pede: para que serve, que é opcional, que dá para mudar a qualquer momento
/// e que o PIN e a portaria continuam.
///
/// Revogar tira o rosto dos faciais e apaga a foto do reconhecimento no
/// servidor, por isso só acontece depois do "Revogar" na confirmação.
class ReconhecimentoFacialPage extends StatefulWidget {
  /// Injetáveis para teste. Sem eles, usa a API.
  final Future<Map?> Function()? carregar;
  final Future<bool> Function(bool)? responder;

  const ReconhecimentoFacialPage({super.key, this.carregar, this.responder});

  @override
  State<ReconhecimentoFacialPage> createState() => _ReconhecimentoFacialPageState();
}

class _ReconhecimentoFacialPageState extends State<ReconhecimentoFacialPage> {
  bool _carregando = true;
  Map? _situacao;
  bool _enviando = false;

  /// Confirmação de revogar aberta: botão desabilitado (um segundo toque não
  /// abre outra confirmação), mas sem o indicador de envio.
  bool _confirmando = false;

  bool get _autorizado => _situacao?['aceita'] == true;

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

  Future<void> _autorizar() async {
    if (_enviando || _confirmando) return;
    setState(() => _enviando = true);
    final ok = await _enviar(true);
    if (!mounted) return;
    setState(() {
      _enviando = false;
      if (ok) _situacao = {'respondida': true, 'aceita': true};
    });
    if (ok) {
      await displayMessage(context, 'Reconhecimento facial',
          'Autorizado. Se o seu cadastro estiver sem foto, envie uma em Perfil > Editar.');
    } else {
      await _avisarErro();
    }
  }

  Future<void> _revogar() async {
    if (_enviando || _confirmando) return;
    setState(() => _confirmando = true);
    final confirmou = await showAppConfirmDialog(
      context,
      title: 'Revogar a autorização',
      message: 'A foto do reconhecimento será apagada e o rosto do seu cadastro de morador, se houver, '
          'será retirado dos faciais do condomínio. '
          'Para voltar a usar, autorize de novo e envie uma foto nova em Perfil > Editar.',
      confirmLabel: 'Revogar',
      cancelLabel: 'Cancelar',
      isDanger: true,
      icon: PhosphorIcons.scan,
    );
    if (!mounted) return;
    setState(() {
      _confirmando = false;
      _enviando = confirmou;
    });
    if (!confirmou) return;
    final ok = await _enviar(false);
    if (!mounted) return;
    setState(() {
      _enviando = false;
      if (ok) _situacao = {'respondida': true, 'aceita': false};
    });
    if (ok) {
      await displayMessage(context, 'Reconhecimento facial',
          'Autorização revogada. Você continua entrando pelo PIN e pela portaria.');
    } else {
      await _avisarErro();
    }
  }

  Future<bool> _enviar(bool aceito) async {
    try {
      return await (widget.responder ?? apiResponderBiometria)(aceito);
    } catch (_) {
      return false;
    }
  }

  Future<void> _avisarErro() => displayMessage(
      context, 'Reconhecimento facial', 'Não foi possível salvar agora. Confira a internet e tente de novo.');

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Reconhecimento facial',
      body: _carregando
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xl),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: AppSpacing.lg),
                  _situacao == null ? _semRede() : _estado(),
                  AppSpacing.gapXl,
                  _explicacao(),
                  AppSpacing.gapXl,
                  if (_situacao != null)
                    AppButton(
                      key: const Key('rf-botao'),
                      label: _autorizado ? 'Revogar a autorização' : 'Autorizar o reconhecimento facial',
                      variant: _autorizado ? AppButtonVariant.danger : AppButtonVariant.primary,
                      icon: _autorizado ? PhosphorIcons.prohibit : PhosphorIcons.scan,
                      loading: _enviando,
                      onPressed: _enviando || _confirmando ? null : (_autorizado ? _revogar : _autorizar),
                    ),
                  AppSpacing.gapXl,
                ],
              ),
            ),
    );
  }

  Widget _estado() {
    final respondida = _situacao?['respondida'] == true;
    final (IconData icone, Color cor, String texto) = _autorizado
        ? (
            PhosphorIcons.checkCircle,
            AppColors.signalOk(context),
            'Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial (se você tiver cadastro de morador)',
          )
        : respondida
            ? (PhosphorIcons.prohibit, AppColors.signalDanger(context), 'Não autorizado')
            : (PhosphorIcons.question, AppColors.signalWarn(context), 'Você ainda não respondeu');
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: cor),
      ),
      child: Row(
        children: [
          Icon(icone, color: cor, size: 24),
          AppSpacing.gapMd,
          Expanded(child: Text(texto, style: AppTypography.bodyMedium(context))),
        ],
      ),
    );
  }

  Widget _semRede() {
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
              Icon(PhosphorIcons.wifiSlash, color: AppColors.signalWarn(context), size: 24),
              AppSpacing.gapMd,
              Expanded(
                child: Text('Não foi possível carregar agora', style: AppTypography.bodyMedium(context)),
              ),
            ],
          ),
          AppSpacing.gapLg,
          AppButton(
            label: 'Tentar de novo',
            variant: AppButtonVariant.secondary,
            icon: PhosphorIcons.arrowClockwise,
            onPressed: _carregar,
          ),
        ],
      ),
    );
  }

  Widget _explicacao() {
    Widget item(IconData icone, String titulo, String texto) => Padding(
          padding: const EdgeInsets.only(bottom: AppSpacing.lg),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icone, color: AppColors.textSecondary(context), size: 20),
              AppSpacing.gapMd,
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(titulo, style: AppTypography.bodyMedium(context)),
                    const SizedBox(height: AppSpacing.xs),
                    Text(texto, style: AppTypography.bodySecondary(context)),
                  ],
                ),
              ),
            ],
          ),
        );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        item(
          PhosphorIcons.scan,
          'Para que serve',
          'Com a sua autorização, a foto do seu cadastro é usada só para o seu rosto abrir a portaria '
              'nos terminais de reconhecimento facial do condomínio. A biometria do rosto é um dado sensível.',
        ),
        item(
          PhosphorIcons.handPalm,
          'É opcional',
          'Você não é obrigado a autorizar. Sem o reconhecimento facial, você continua entrando pelo PIN '
              'e pela portaria, e o app funciona normalmente.',
        ),
        item(
          PhosphorIcons.arrowsClockwise,
          'Você decide',
          'Você pode autorizar ou revogar a qualquer momento, nesta tela. Ao revogar, a foto do reconhecimento é apagada e o rosto do seu '
              'cadastro de morador, se houver, sai dos faciais do condomínio.',
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () => launchInBrowser(kUrlPoliticaPrivacidade, context),
            icon: Icon(PhosphorIcons.shieldCheck, size: 18, color: AppColors.accent(context)),
            label: Text('Política de privacidade',
                style: AppTypography.body(context).copyWith(color: AppColors.accent(context))),
          ),
        ),
      ],
    );
  }
}
