import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/comunicados/comunicado_helpers.dart';
import 'package:click/pages/shared/comunicados/leituras_comunicado.dart';
import 'package:click/pages/shared/comunicados/new_Comunicado.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:flutter/material.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class DetailComunicado extends StatefulWidget {
  const DetailComunicado({super.key, required this.id});
  final int id;
  @override
  _DetailComunicadoPageState createState() => _DetailComunicadoPageState();
}

class _DetailComunicadoPageState extends State<DetailComunicado> {
  bool _isLoading = false;
  bool _registrandoCiencia = false;
  dynamic obj;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      setState(() => _isLoading = true);
      obj = await apiGetDetails('comunicados', widget.id);
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _registrarCiencia() async {
    if (_registrandoCiencia) return;
    setState(() => _registrandoCiencia = true);
    final r = await apiCienciaComunicado(widget.id);
    if (!mounted) return;
    setState(() {
      _registrandoCiencia = false;
      if (r.ok && obj is Map) obj['ciente'] = true;
    });
    if (!r.ok) {
      displayMessage(context, getText('alert_error'), r.mensagemOu('Não foi possível registrar a ciência. Tente de novo.'));
    }
  }

  void _abrirLeituras() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => LeiturasComunicado(
          id: widget.id,
          titulo: (obj['titulo'] ?? '').toString(),
          comCiencia: exigeCiencia(obj),
        ),
      ),
    ).then((_) => load());
  }

  List<Widget> _extras(BuildContext context, bool canEdit) {
    final anexos = anexosDaString(obj['anexos']);
    final recorte = textoRecorte(obj);
    final leitura = textoLeitura(obj['leitura'], comCiencia: exigeCiencia(obj));
    return [
      if (anexos.isNotEmpty) ...[
        const SizedBox(height: AppSpacing.lg),
        Text(getText('lb_anexos'),
            style: AppTypography.captionMedium(context).copyWith(color: AppColors.textSecondary(context))),
        const SizedBox(height: AppSpacing.sm),
        Wrap(
          spacing: AppSpacing.sm,
          runSpacing: AppSpacing.sm,
          children: [
            for (var i = 0; i < anexos.length; i++)
              _ChipAnexo(
                rotulo: nomeDoAnexo(anexos[i], i),
                onTap: () => launchInBrowser(anexos[i], context),
              ),
          ],
        ),
      ],
      if (mostraBotaoCiencia(obj)) ...[
        const SizedBox(height: AppSpacing.xl),
        AppButton(
          key: const Key('comunicado-ciencia'),
          label: 'Li e estou ciente',
          icon: PhosphorIcons.checkCircle,
          onPressed: _registrandoCiencia ? null : _registrarCiencia,
          loading: _registrandoCiencia,
        ),
      ] else if (exigeCiencia(obj) && obj['ciente'] == true) ...[
        const SizedBox(height: AppSpacing.lg),
        const AppTag(label: 'Você está ciente', signal: AppSignal.ok),
      ],
      if (canEdit && (recorte.isNotEmpty || leitura.isNotEmpty)) ...[
        const SizedBox(height: AppSpacing.xl),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(AppSpacing.lg),
          decoration: BoxDecoration(color: AppColors.surface(context), borderRadius: BorderRadius.zero),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (recorte.isNotEmpty)
                Row(
                  children: [
                    Icon(PhosphorIcons.usersThree, size: 14, color: AppColors.textTertiary(context)),
                    const SizedBox(width: 6),
                    Expanded(child: Text('Para: $recorte', style: AppTypography.caption(context))),
                  ],
                ),
              if (leitura.isNotEmpty) ...[
                if (recorte.isNotEmpty) const SizedBox(height: AppSpacing.sm),
                Text(leitura, style: AppTypography.bodyMedium(context)),
                const SizedBox(height: AppSpacing.md),
                AppButton(
                  key: const Key('comunicado-ver-leituras'),
                  label: 'Ver leituras',
                  icon: PhosphorIcons.eye,
                  variant: AppButtonVariant.secondary,
                  onPressed: _abrirLeituras,
                ),
              ],
            ],
          ),
        ),
      ],
    ];
  }

  @override
  Widget build(BuildContext context) {
    final canEdit = (getUserType() == 'sindico') || getUserPermission('comunicados') == 1;
    return AppScaffold(
      title: getText('lb_comunicado'),
      floatingActionButton: canEdit
          ? FloatingActionButton(
              onPressed: () => Navigator.push(context,
                      MaterialPageRoute(builder: (_) => NewComunicado(isEdit: true, myId: widget.id)))
                  .then((_) => load()),
              backgroundColor: AppColors.brand,
              child: Icon(PhosphorIcons.pencilSimple, color: AppColors.onBrand),
            )
          : null,
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : obj == null
              ? const SizedBox()
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(AppSpacing.lg),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        width: 52, height: 52,
                        decoration: BoxDecoration(
                          color: AppColors.primary.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.zero,
                        ),
                        child: Icon(PhosphorIcons.megaphone, color: AppColors.primary, size: 26),
                      ),
                      const SizedBox(height: AppSpacing.lg),
                      Text(obj['titulo'] ?? '', style: AppTypography.title(context)),
                      const SizedBox(height: AppSpacing.sm),
                      Row(
                        children: [
                          Icon(PhosphorIcons.clock, size: 14, color: AppColors.textTertiary(context)),
                          const SizedBox(width: 4),
                          Text(obj['created_at'] ?? '', style: AppTypography.tiny(context)),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.xl),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(AppSpacing.lg),
                        decoration: BoxDecoration(
                          color: AppColors.surface(context),
                          borderRadius: BorderRadius.zero,
                        ),
                        child: Text(obj['descricao'] ?? '', style: AppTypography.body(context)),
                      ),
                      ..._extras(context, canEdit),
                      const SizedBox(height: AppSpacing.xxxl),
                    ],
                  ),
                ),
    );
  }
}

/// Anexo do comunicado: abre o arquivo no navegador (como os da assembleia).
class _ChipAnexo extends StatelessWidget {
  final String rotulo;
  final VoidCallback onTap;
  const _ChipAnexo({required this.rotulo, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: 'Abrir $rotulo',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: AppColors.surface(context),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.tag),
          side: BorderSide(color: AppColors.border(context)),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48, maxWidth: 280),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(PhosphorIcons.paperclip, size: 18, color: AppColors.textPrimary(context)),
                  const SizedBox(width: AppSpacing.xs),
                  Flexible(
                    child: Text(
                      rotulo,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.caption(context).copyWith(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimary(context),
                      ),
                    ),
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
