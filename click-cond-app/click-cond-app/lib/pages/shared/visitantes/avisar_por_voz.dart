import 'package:click/controllers/controller_autorizacao_voz.dart';
import 'package:click/services/ditado.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_input.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

const String textoAvisoNaoEntendido = 'Não entendi quem vem e quando. Tente de novo ou preencha à mão.';
const String textoSemMicrofone = 'Não consegui usar o microfone. Verifique a permissão nas configurações ou escreva o aviso.';
const String textoAvisoLongo = 'O aviso ficou longo. Diga só quem vem e quando.';

/// O mesmo limite da API (TAMANHO_MAXIMO_AVISO).
const int tamanhoMaximoAviso = 400;

/// "Minha irmã Paula chega às 19h": o morador fala ou escreve, a API separa os
/// dados e a folha devolve o rascunho para o formulário. Aqui nada é
/// autorizado, e a frase só é enviada quando ele toca em Continuar.
Future<RascunhoAutorizacao?> abrirAvisarPorVoz(BuildContext context, {Ditado? ditado}) {
  return showModalBottomSheet<RascunhoAutorizacao>(
    context: context,
    isScrollControlled: true,
    backgroundColor: AppColors.surface(context),
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
    builder: (_) => AvisarPorVozSheet(ditado: ditado ?? Ditado()),
  );
}

class AvisarPorVozSheet extends StatefulWidget {
  const AvisarPorVozSheet({super.key, required this.ditado, this.interpretar = apiInterpretarAvisoVisita});

  final Ditado ditado;
  final Future<({RascunhoAutorizacao? rascunho, String? aviso, String? erro})> Function(String) interpretar;

  @override
  State<AvisarPorVozSheet> createState() => _AvisarPorVozSheetState();
}

class _AvisarPorVozSheetState extends State<AvisarPorVozSheet> {
  final _texto = TextEditingController();
  bool _ouvindo = false;
  bool _abrindoMicrofone = false;
  bool _lendo = false;
  String? _aviso;

  @override
  void dispose() {
    widget.ditado.parar();
    _texto.dispose();
    super.dispose();
  }

  Future<void> _alternarMicrofone() async {
    if (_abrindoMicrofone || _lendo) return;
    if (_ouvindo) {
      setState(() => _ouvindo = false);
      await widget.ditado.parar();
      return;
    }
    _abrindoMicrofone = true;
    setState(() {
      _aviso = null;
      _ouvindo = true;
    });
    var abriu = false;
    try {
      abriu = await widget.ditado.iniciar(
        aoOuvir: (t) {
          // Resultado atrasado não pode trocar a frase que já foi enviada.
          if (!mounted || _lendo) return;
          _texto.value = TextEditingValue(text: t, selection: TextSelection.collapsed(offset: t.length));
        },
        aoTerminar: () {
          if (mounted) setState(() => _ouvindo = false);
        },
      );
    } catch (_) {}
    _abrindoMicrofone = false;
    if (!mounted) {
      // A folha fechou enquanto a permissão estava aberta: não fica ouvindo.
      await widget.ditado.parar();
      return;
    }
    if (!abriu) {
      setState(() {
        _ouvindo = false;
        _aviso = textoSemMicrofone;
      });
    }
  }

  Future<void> _continuar() async {
    final frase = _texto.text.trim();
    if (_lendo) return;
    if (frase.length < 3) {
      setState(() => _aviso = 'Diga ou escreva quem vem e quando.');
      return;
    }
    if (frase.length > tamanhoMaximoAviso) {
      setState(() => _aviso = textoAvisoLongo);
      return;
    }
    setState(() {
      _lendo = true;
      _ouvindo = false;
      _aviso = null;
    });
    await widget.ditado.parar();
    final r = await widget.interpretar(frase);
    if (!mounted) return;
    if (r.rascunho != null) {
      Navigator.of(context).pop(r.rascunho);
      return;
    }
    setState(() {
      _lendo = false;
      _aviso = r.erro ?? r.aviso ?? textoAvisoNaoEntendido;
    });
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
            AppSpacing.lg, AppSpacing.lg, AppSpacing.lg, AppSpacing.lg + MediaQuery.of(context).viewInsets.bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('QUEM VEM E QUANDO?', style: AppTypography.title(context)),
            const SizedBox(height: AppSpacing.xs),
            Text(
              'Toque no microfone ou escreva. Exemplo: "minha irmã Paula chega hoje às 19h e fica até as 22h".',
              style: AppTypography.caption(context).copyWith(color: AppColors.textSecondary(context)),
            ),
            const SizedBox(height: AppSpacing.lg),
            AppInput(
              label: 'Aviso',
              controller: _texto,
              keyboard: TextInputType.multiline,
              textCapitalization: TextCapitalization.sentences,
              maxLines: 3,
              readOnly: _lendo,
            ),
            const SizedBox(height: AppSpacing.md),
            AppButton(
              key: const Key('btn-ditar-aviso'),
              label: _ouvindo ? 'Ouvindo… toque para parar' : 'Falar',
              icon: _ouvindo ? PhosphorIcons.microphoneFill : PhosphorIcons.microphone,
              variant: AppButtonVariant.secondary,
              onPressed: _lendo ? null : _alternarMicrofone,
            ),
            if (_aviso != null)
              Padding(
                padding: const EdgeInsets.only(top: AppSpacing.md),
                child: Text(
                  _aviso!,
                  key: const Key('aviso-voz'),
                  style: AppTypography.caption(context).copyWith(color: AppColors.signalDanger(context)),
                ),
              ),
            const SizedBox(height: AppSpacing.md),
            AppButton(
              key: const Key('btn-continuar-aviso'),
              label: 'Continuar',
              loading: _lendo,
              onPressed: _lendo ? null : _continuar,
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              'Nada é autorizado agora: você confere e confirma na próxima tela.',
              style: AppTypography.tiny(context).copyWith(color: AppColors.textSecondary(context)),
            ),
          ],
        ),
      ),
    );
  }
}
