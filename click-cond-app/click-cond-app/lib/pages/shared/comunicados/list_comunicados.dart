import 'package:click/widgets/app/abertura_toque.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/comunicados/comunicado_helpers.dart';
import 'package:click/pages/shared/comunicados/detail_comunidado.dart';
import 'package:click/pages/shared/comunicados/new_Comunicado.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class ListComunicados extends StatefulWidget {
  const ListComunicados({super.key});
  @override
  _ListComunicadosPageState createState() => _ListComunicadosPageState();
}

class _ListComunicadosPageState extends State<ListComunicados> {
  List<dynamic> list = [];
  bool _isLoading = false;

  @override
  void initState() {
    super.initState();
    loadList();
  }

  Future<void> loadList() async {
    try {
      if (list.isEmpty) setState(() => _isLoading = true);
      list = await apiGetAll("comunicados");
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canAdd = (getUserType() == 'sindico') || getUserPermission('comunicados') == 1;
    return AppScaffold(
      title: getText('lb_comunicados'),
      floatingActionButton: canAdd
          ? PontoDeAbertura(
              cor: AppColors.brand,
              icone: const Icon(PhosphorIcons.plus),
              corIcone: AppColors.onBrand,
              builder: (_, origem) => FloatingActionButton(
              onPressed: () => Navigator.push(context,
                      rotaDoToque(origem(), (_) => NewComunicado(isEdit: false)))
                  .then((_) => loadList()),
              backgroundColor: AppColors.brand,
              child: Icon(PhosphorIcons.plus, color: AppColors.onBrand),
            ))
          : null,
      body: _isLoading
          ? ListView.separated(
              padding: const EdgeInsets.all(AppSpacing.lg),
              itemCount: 6,
              separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.sm),
              itemBuilder: (_, __) => AppSkeleton.listTile(context),
            )
          : list.isEmpty
              ? _EmptyState(getText('alert_list_empty_generic'))
              : RefreshIndicator(
                  onRefresh: loadList,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    itemCount: list.length,
                    separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.sm),
                    itemBuilder: (_, i) => PontoDeAbertura(
                      estilo: EstiloAbertura.faixa,
                      builder: (_, origem) => _ComunicadoCard(
                      item: list[i],
                      onTap: () => Navigator.push(context,
                              rotaDoToque(origem(), (_) => DetailComunicado(id: list[i]['id'])))
                          .then((_) => loadList()),
                    )),
                  ),
                ),
    );
  }
}

class _ComunicadoCard extends StatelessWidget {
  final dynamic item;
  final VoidCallback onTap;
  const _ComunicadoCard({required this.item, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final naoLido = mostraSeloNaoLido(item);
    final temAnexo = anexosDaString(item['anexos']).isNotEmpty;
    final recorte = textoRecorte(item);
    final leitura = textoLeitura(item['leitura'], comCiencia: exigeCiencia(item));
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: AppColors.surface(context),
          borderRadius: BorderRadius.zero,
        ),
        child: Row(
          children: [
            Container(
              width: 44, height: 44,
              decoration: BoxDecoration(
                color: AppColors.primary.withValues(alpha: 0.1),
                borderRadius: BorderRadius.zero,
              ),
              child: Icon(PhosphorIcons.megaphone, color: AppColors.primary, size: 22),
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(item['titulo'] ?? '', style: AppTypography.bodyMedium(context), maxLines: 1, overflow: TextOverflow.ellipsis),
                      ),
                      if (temAnexo) ...[
                        const SizedBox(width: AppSpacing.xs),
                        Semantics(
                          label: 'Com anexo',
                          child: Icon(PhosphorIcons.paperclip, size: 14, color: AppColors.textTertiary(context)),
                        ),
                      ],
                      if (naoLido) ...[
                        const SizedBox(width: AppSpacing.xs),
                        const AppTag(label: 'Não lido', signal: AppSignal.warn),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(item['descricao'] ?? '', style: AppTypography.caption(context), maxLines: 2, overflow: TextOverflow.ellipsis),
                  if (recorte.isNotEmpty || leitura.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      [recorte, leitura].where((t) => t.isNotEmpty).join(' · '),
                      style: AppTypography.tiny(context),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                  if ((item['created_at']?.toString() ?? '').trim().isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Row(
                      children: [
                        Icon(PhosphorIcons.clock, size: 12, color: AppColors.textTertiary(context)),
                        const SizedBox(width: 4),
                        Text(item['created_at'].toString().trim(), style: AppTypography.tiny(context)),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Icon(PhosphorIcons.caretRight, size: 16, color: AppColors.textTertiary(context)),
          ],
        ),
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  final String message;
  const _EmptyState(this.message);
  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(PhosphorIcons.megaphone, size: 56, color: AppColors.textTertiary(context)),
          const SizedBox(height: AppSpacing.md),
          Text(message, style: AppTypography.caption(context), textAlign: TextAlign.center),
        ],
      ),
    );
  }
}
