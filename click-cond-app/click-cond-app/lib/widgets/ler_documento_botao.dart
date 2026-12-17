import 'package:click/controllers/controller_documento.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/utils/leitura_documento.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

const String textoLerDocumento = 'Ler documento';
const String textoLendoDocumento = 'Lendo documento…';
const String textoLeituraVazia = 'Não consegui ler o documento. Tente outra foto ou preencha à mão.';

/// Botão "Ler documento" do cadastro de dependente. Pede a foto, manda ler e
/// entrega a leitura a quem preenche o formulário (regra "preencher só o
/// vazio"). A foto do documento só existe durante a chamada: é descartada
/// depois de ler, nunca vira a foto de rosto.
class LerDocumentoBotao extends StatefulWidget {
  const LerDocumentoBotao({super.key, required this.escolherFoto, required this.ler, required this.aoLer});

  /// Devolve a data URL da foto ou null (cancelou).
  final Future<String?> Function() escolherFoto;
  final Future<({LeituraDocumento? leitura, String? erro})> Function(String dataUrl) ler;
  final void Function(LeituraDocumento) aoLer;

  @override
  State<LerDocumentoBotao> createState() => _LerDocumentoBotaoState();
}

class _LerDocumentoBotaoState extends State<LerDocumentoBotao> {
  bool _ocupado = false;
  bool _lendo = false;
  String? _aviso;

  Future<void> _tocar() async {
    if (_ocupado) return;
    _ocupado = true;
    setState(() => _aviso = null);
    try {
      final dataUrl = await widget.escolherFoto();
      if (!mounted || dataUrl == null || dataUrl.isEmpty) return;
      setState(() => _lendo = true);
      final r = await widget.ler(dataUrl);
      if (!mounted) return;
      final leitura = r.leitura;
      if (r.erro != null) {
        setState(() => _aviso = r.erro);
      } else if (leitura == null || leitura.vazia) {
        setState(() => _aviso = textoLeituraVazia);
      } else {
        widget.aoLer(leitura);
      }
    } catch (_) {
      if (mounted) setState(() => _aviso = textoErroLeituraDocumento);
    } finally {
      _ocupado = false;
      if (mounted) setState(() => _lendo = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        OutlinedButton.icon(
          key: const Key('btn-ler-documento'),
          onPressed: _lendo ? null : _tocar,
          icon: _lendo
              ? const SizedBox(width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2))
              : Icon(PhosphorIcons.identificationCard, size: 16, color: AppColors.primary),
          label: Text(_lendo ? textoLendoDocumento : textoLerDocumento),
        ),
        if (_aviso != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              _aviso!,
              key: const Key('aviso-ler-documento'),
              style: TextStyle(fontSize: 12, color: Colors.amber.shade800),
            ),
          ),
      ],
    );
  }
}
