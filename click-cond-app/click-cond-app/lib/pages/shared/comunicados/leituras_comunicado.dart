import 'package:click/pages/shared/comunicados/comunicado_helpers.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Painel de leitura do comunicado (quem gerencia): quem leu, quem falta e
/// "Lembrar quem não leu".
class LeiturasComunicado extends StatefulWidget {
  const LeiturasComunicado({super.key, required this.id, required this.titulo, this.comCiencia = false});
  final int id;
  final String titulo;
  final bool comCiencia;

  static const chaveLembrar = Key('comunicado-lembrar');

  @override
  State<LeiturasComunicado> createState() => _LeiturasComunicadoState();
}

class _LeiturasComunicadoState extends State<LeiturasComunicado> {
  bool _carregando = true;
  bool _lembrando = false;
  String? _erro;
  Map<String, dynamic>? _dados;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  Future<void> _carregar() async {
    if (mounted) setState(() => _carregando = _dados == null);
    final r = await apiLeiturasComunicado(widget.id);
    if (!mounted) return;
    setState(() {
      _carregando = false;
      if (r.dados != null) {
        _dados = r.dados;
        _erro = null;
      } else {
        _erro = r.erro ?? 'Não foi possível carregar as leituras.';
      }
    });
  }

  Future<void> _lembrar() async {
    if (_lembrando) return;
    setState(() => _lembrando = true);
    final r = await apiLembreteComunicado(widget.id);
    if (!mounted) return;
    setState(() => _lembrando = false);
    if (r.enviados != null) {
      displayMessage(context, getText('alert_success'), mensagemLembrete(r.enviados!));
    } else {
      displayMessage(context, getText('alert_error'), r.erro ?? 'Não foi possível enviar o lembrete.');
    }
  }

  List<Map> _lista(String chave) =>
      (_dados?[chave] is List ? _dados![chave] as List : const []).whereType<Map>().toList();

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Leituras',
      body: _carregando
          ? const Center(child: CircularProgressIndicator())
          : _dados == null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_erro ?? '', style: AppTypography.caption(context), textAlign: TextAlign.center),
                        const SizedBox(height: AppSpacing.md),
                        AppButton(label: 'Tentar de novo', variant: AppButtonVariant.secondary, onPressed: _carregar),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(onRefresh: _carregar, child: _conteudo(context)),
    );
  }

  Widget _conteudo(BuildContext context) {
    final leram = _lista('leram');
    final faltam = _lista('faltam');
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        if (widget.titulo.trim().isNotEmpty) ...[
          Text(widget.titulo, style: AppTypography.bodyMedium(context), maxLines: 2, overflow: TextOverflow.ellipsis),
          const SizedBox(height: AppSpacing.xs),
        ],
        Text(textoLeitura(_dados, comCiencia: widget.comCiencia), style: AppTypography.caption(context)),
        const SizedBox(height: AppSpacing.lg),
        AppButton(
          key: LeiturasComunicado.chaveLembrar,
          label: 'Lembrar quem não leu',
          icon: PhosphorIcons.bellRinging,
          onPressed: _lembrando || faltam.isEmpty ? null : _lembrar,
          loading: _lembrando,
        ),
        const SizedBox(height: AppSpacing.xl),
        _secao(context, 'Leram (${leram.length})'),
        if (leram.isEmpty)
          Text('Ninguém leu ainda.', style: AppTypography.caption(context))
        else
          for (final l in leram) _linhaLeu(context, l),
        const SizedBox(height: AppSpacing.xl),
        _secao(context, 'Faltam (${faltam.length})'),
        if (faltam.isEmpty)
          Text('Todas as unidades leram.', style: AppTypography.caption(context))
        else
          for (final f in faltam) _linha(context, '${f['unidade'] ?? ''}', null, null),
        const SizedBox(height: AppSpacing.xxxl),
      ],
    );
  }

  Widget _secao(BuildContext context, String texto) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
        child: Text(texto.toUpperCase(),
            style: AppTypography.captionMedium(context).copyWith(color: AppColors.textSecondary(context))),
      );

  Widget _linhaLeu(BuildContext context, Map l) {
    final leitor = '${l['leitor'] ?? ''}'.trim();
    final ciente = '${l['ciente_em'] ?? ''}'.trim();
    final detalhe = [leitor.isEmpty ? 'Morador' : leitor, if (ciente.isNotEmpty) 'ciente em $ciente'].join(' · ');
    return _linha(context, '${l['unidade'] ?? ''}', detalhe, '${l['lido_em'] ?? ''}'.trim());
  }

  Widget _linha(BuildContext context, String unidade, String? detalhe, String? quando) {
    return Container(
      margin: const EdgeInsets.only(bottom: 1),
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md, vertical: AppSpacing.sm),
      color: AppColors.surface(context),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(unidade, style: AppTypography.body(context), maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
              if (quando != null && quando.isNotEmpty) Text(quando, style: AppTypography.tiny(context)),
            ],
          ),
          if (detalhe != null && detalhe.isNotEmpty) Text(detalhe, style: AppTypography.caption(context)),
        ],
      ),
    );
  }
}
