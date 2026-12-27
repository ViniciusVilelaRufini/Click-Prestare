import 'package:click/widgets/app/abertura_toque.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/agenda/detail_agenda.dart';
import 'package:click/pages/shared/agenda/new_agenda.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class ListAgenda extends StatefulWidget {
  const ListAgenda({super.key});
  @override
  _ListAgendaPageState createState() => _ListAgendaPageState();
}

class _ListAgendaPageState extends State<ListAgenda> {
  List<dynamic> list = [];
  bool _isLoading = false;

  @override
  void initState() {
    super.initState();
    loadList();
  }

  Future<void> loadList() async {
    try {
      setState(() => _isLoading = true);
      list = await apiGetAll("agenda");
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canAdd = getUserType() == 'sindico' || getUserPermission("manutencoes_programadas") == 1;
    return AppScaffold(
      title: getText('lb_manut_programadas'),
      floatingActionButton: canAdd
          ? PontoDeAbertura(
              cor: AppColors.brand,
              icone: const Icon(PhosphorIcons.plus),
              corIcone: AppColors.onBrand,
              builder: (_, origem) => FloatingActionButton(
              onPressed: () => Navigator.push(context,
                      rotaDoToque(origem(), (_) => NewAgenda(isEdit: false)))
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
              ? Center(
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(PhosphorIcons.calendarBlank, size: 56, color: AppColors.textTertiary(context)),
                    const SizedBox(height: AppSpacing.md),
                    Text('Nenhuma manutenção programada.',
                        style: AppTypography.bodyMedium(context), textAlign: TextAlign.center),
                    if (canAdd) ...[
                      const SizedBox(height: 4),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xl),
                        child: Text('Toque em + para programar uma manutenção.',
                            style: AppTypography.caption(context), textAlign: TextAlign.center),
                      ),
                    ],
                  ]),
                )
              : RefreshIndicator(
                  onRefresh: loadList,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    itemCount: list.length,
                    separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.sm),
                    itemBuilder: (_, i) => _AgendaCard(
                      item: list[i],
                      onTap: () => Navigator.push(context,
                              MaterialPageRoute(builder: (_) => DetailAgenda(id: list[i]['id'])))
                          .then((_) => loadList()),
                    ),
                  ),
                ),
    );
  }
}

class _AgendaCard extends StatelessWidget {
  final dynamic item;
  final VoidCallback onTap;
  const _AgendaCard({required this.item, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(color: AppColors.surface(context), borderRadius: BorderRadius.zero),
        child: Row(
          children: [
            Container(
              width: 44, height: 44,
              decoration: BoxDecoration(color: AppColors.primary.withValues(alpha: 0.1), borderRadius: BorderRadius.zero),
              child: Icon(PhosphorIcons.wrench, color: AppColors.primary, size: 22),
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(item['titulo'] ?? item['descricao'] ?? '', style: AppTypography.bodyMedium(context), maxLines: 1, overflow: TextOverflow.ellipsis),
                  if (item['data'] != null)
                    Row(children: [
                      Icon(PhosphorIcons.calendarBlank, size: 13, color: AppColors.textTertiary(context)),
                      const SizedBox(width: 4),
                      Text(item['data'], style: AppTypography.tiny(context)),
                    ]),
                ],
              ),
            ),
            Icon(PhosphorIcons.caretRight, size: 16, color: AppColors.textTertiary(context)),
          ],
        ),
      ),
    );
  }
}
