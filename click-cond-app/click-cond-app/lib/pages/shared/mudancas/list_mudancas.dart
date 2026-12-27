import 'package:click/widgets/app/abertura_toque.dart';
import 'package:click/utils/rotulo_bloco.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/mudancas/new_mudanca.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/utils/nome_proprio.dart';
import 'package:click/utils/validacao_formularios.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Mensagem do servidor que o controller lança (String ou `Exception(msg)`),
/// sem o prefixo "Exception: ". Erros de rede/timeout caem no [fallback].
String mensagemDaExcecao(Object e, String fallback) {
  var t = e is String ? e : (e.toString().startsWith('Exception:') ? e.toString() : '');
  t = t.replaceFirst(RegExp(r'^Exception:\s*'), '').trim();
  return t.isEmpty ? fallback : t;
}

class ListMudancas extends StatefulWidget {
  const ListMudancas({super.key});
  @override
  _ListMudancasPageState createState() => _ListMudancasPageState();
}

class _ListMudancasPageState extends State<ListMudancas> {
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
      list = await apiGetAll("mudancas");
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> updateStatus(idItem, status, motivo) async {
    try {
      setState(() => _isLoading = true);
      final res = await apiUpdateStatus("mudancas", idItem, status, motivo);
      if (res.toString().isEmpty) {
        loadList();
      } else {
        if (mounted) displayMessage(context, getText('alert_error'), res.toString());
      }
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), mensagemDaExcecao(e, getText('alert_generic_error')));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canAdd = (getUserType() != 'funcionario') || getUserPermission('agendar_mudanca') == 1;
    return AppScaffold(
      title: getText('mudanca_nav'),
      floatingActionButton: canAdd
          ? PontoDeAbertura(
              cor: AppColors.brand,
              icone: const Icon(PhosphorIcons.plus),
              corIcone: AppColors.onBrand,
              builder: (_, origem) => FloatingActionButton(
              onPressed: () => Navigator.push(context,
                      rotaDoToque(origem(), (_) => NewMudanca(isEdit: false)))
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
                    Icon(PhosphorIcons.truck, size: 56, color: AppColors.textTertiary(context)),
                    const SizedBox(height: AppSpacing.md),
                    Text(getText('alert_list_empty_generic'), style: AppTypography.caption(context), maxLines: 2),
                  ]),
                )
              : RefreshIndicator(
                  onRefresh: loadList,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    itemCount: list.length,
                    separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.sm),
                    itemBuilder: (_, i) {
                      final item = list[i];
                      final canEdit = canAdd && item['status'] == 'pendente';
                      return _MudancaCard(
                        item: item,
                        onTap: canAdd
                            ? () {
                                if (item['status'] != 'pendente') {
                                  displayMessage(context, getText('alert'), getText('mudanca_pendente_aprovacao'));
                                  return;
                                }
                                Navigator.push(context,
                                        MaterialPageRoute(builder: (_) => NewMudanca(isEdit: true, myId: item['id'])))
                                    .then((_) => loadList());
                              }
                            : null,
                        onStatusChange: (id, status, motivo) => updateStatus(id, status, motivo),
                      );
                    },
                  ),
                ),
    );
  }
}

/// "Bloco A · Apto 106"; sem apto, só o bloco; sem nada, "Mudança".
String mudancaRotuloUnidade(String? bloco, String? apto) {
  final r = rotuloUnidadeCard(bloco, apto);
  return r.isEmpty ? 'Mudança' : r;
}

/// Nome de quem pediu a mudança, se a API devolveu (`criadoPor.name`).
String mudancaSolicitante(dynamic item) {
  final c = item['criadoPor'];
  final nome = c is Map ? c['name']?.toString() : item['solicitante']?.toString();
  return nomeProprio(nome);
}

class _MudancaCard extends StatelessWidget {
  final dynamic item;
  final VoidCallback? onTap;
  final Function(dynamic, dynamic, dynamic) onStatusChange;
  const _MudancaCard({required this.item, this.onTap, required this.onStatusChange});

  Color _statusColor(String? s) {
    switch (s?.toLowerCase()) {
      case 'aprovada':
      case 'aceito':
        return AppColors.success; // Emerald
      case 'rejeitada':
      case 'recusado':
        return AppColors.error; // Red
      default:
        return AppColors.warning; // Amber
    }
  }

  IconData _statusIcon(String? s) {
    switch (s?.toLowerCase()) {
      case 'aprovada':
      case 'aceito':
        return PhosphorIcons.checkCircle;
      case 'rejeitada':
      case 'recusado':
        return PhosphorIcons.xCircle;
      default:
        return PhosphorIcons.clock;
    }
  }

  String _statusLabel(String? s) {
    switch (s?.toLowerCase()) {
      case 'aprovada':
      case 'aceito':
        return 'ACEITO';
      case 'rejeitada':
      case 'recusado':
        return 'RECUSADO';
      default:
        return 'PENDENTE';
    }
  }

  Future<void> _recusar(BuildContext context) async {
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.surface(ctx),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
        title: Text('Recusar Mudança',
            style: AppTypography.bodyMedium(ctx).copyWith(fontWeight: FontWeight.bold)),
        content: TextField(
          controller: ctrl,
          maxLines: 3,
          style: AppTypography.body(ctx),
          decoration: InputDecoration(
            hintText: 'Motivo da recusa (opcional)',
            hintStyle: AppTypography.caption(ctx),
            border: OutlineInputBorder(borderRadius: BorderRadius.zero),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text('Cancelar'.toUpperCase(), style: TextStyle(color: AppColors.textSecondary(ctx)))),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.error,
              foregroundColor: AppColors.onPrimary,
              elevation: 0,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('Recusar'.toUpperCase()),
          ),
        ],
      ),
    );
    if (ok == true) onStatusChange(item['id'], false, ctrl.text.trim());
  }

  @override
  Widget build(BuildContext context) {
    final rawStatus = item['status']?.toString() ?? 'pendente';
    final String apto = item['apto']?.toString() ?? '';
    // A API manda o bloco como `apto_bloco` (a chave `bloco` nunca existiu).
    final String blocoRaw = (item['apto_bloco'] ?? item['bloco'])?.toString() ?? '';
    final String aptoBloco = mudancaRotuloUnidade(blocoRaw, apto);
    final solicitante = mudancaSolicitante(item);

    final data = item['data']?.toString() ?? '';
    final hora = item['hora_inicio']?.toString() ?? '';

    // Aprovar/recusar libera elevador e portaria, então exige a MESMA permissão
    // que o botão de agendar (linha 59) — não basta "não ser morador". O
    // servidor revalida em updateStatus; isto aqui só evita oferecer o que vai
    // ser recusado.
    final isSindico = getUserType() == 'sindico';
    final podeGerenciarMudanca = isSindico || getUserPermission('agendar_mudanca') == 1;
    final canDecide = podeGerenciarMudanca && rawStatus.toLowerCase() == 'pendente';
    // Dia que já passou: o servidor recusa a aprovação, então só oferece RECUSAR.
    final dataPassada = canDecide && mudancaDataPassada(data);
    // Pendente de um dia que já passou não vai mais ser aprovada: vira VENCIDO
    // (neutro); o síndico ainda pode recusar para encerrar.
    final color = dataPassada ? AppColors.textTertiary(context) : _statusColor(rawStatus);
    final icon = dataPassada ? PhosphorIcons.calendarX : _statusIcon(rawStatus);
    final label = dataPassada ? 'VENCIDO' : _statusLabel(rawStatus);

    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        borderRadius: BorderRadius.zero,
        border: Border.all(color: AppColors.border(context)),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.zero,
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Borda lateral com cor do status
              Container(
                width: 4,
                color: color,
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Top Row: Ícone de Caminhão + Unidade e Badge de Status
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(8),
                            decoration: BoxDecoration(
                              color: AppColors.accentGhost(context),
                              borderRadius: BorderRadius.zero,
                            ),
                            child: Icon(PhosphorIcons.truck, color: color, size: 20),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: GestureDetector(
                              onTap: onTap,
                              child: Text(
                                aptoBloco,
                                style: TextStyle(
                                  color: AppColors.textPrimary(context),
                                  fontSize: 16,
                                  fontWeight: FontWeight.bold,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          // Status Pill Badge
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                            decoration: BoxDecoration(
                              color: AppColors.accentGhost(context),
                              borderRadius: BorderRadius.zero,
                              border: Border.all(color: AppColors.border(context)),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(icon, size: 12, color: color),
                                const SizedBox(width: 4),
                                Text(
                                  label,
                                  style: TextStyle(
                                    color: color,
                                    fontSize: 11,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      if (solicitante.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Row(children: [
                          Icon(PhosphorIcons.user, size: 14, color: AppColors.textTertiary(context)),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(solicitante,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppTypography.caption(context)),
                          ),
                        ]),
                      ],
                      const SizedBox(height: 10),
                      // Data e Hora Box
                      if (data.isNotEmpty || hora.isNotEmpty)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: AppColors.bg(context),
                            borderRadius: BorderRadius.zero,
                          ),
                          child: Row(
                            children: [
                              if (data.isNotEmpty) ...[
                                Icon(PhosphorIcons.calendarBlank, size: 15, color: AppColors.primary),
                                const SizedBox(width: 6),
                                Text(
                                  data,
                                  style: TextStyle(
                                    color: AppColors.textPrimary(context),
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                              if (data.isNotEmpty && hora.isNotEmpty)
                                const SizedBox(width: 14),
                              if (hora.isNotEmpty) ...[
                                Icon(PhosphorIcons.clock, size: 15, color: AppColors.primary),
                                const SizedBox(width: 6),
                                Text(
                                  'às $hora',
                                  style: TextStyle(
                                    color: AppColors.textPrimary(context),
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      // Action buttons se o usuário puder aceitar/recusar
                      if (canDecide) ...[
                        if (dataPassada) ...[
                          const SizedBox(height: 10),
                          Row(children: [
                            Icon(PhosphorIcons.warning, size: 14, color: AppColors.warning),
                            const SizedBox(width: 6),
                            Text('Data passada',
                                style: TextStyle(
                                    color: AppColors.warning, fontSize: 12, fontWeight: FontWeight.bold)),
                          ]),
                        ],
                        const SizedBox(height: 12),
                        Row(
                          children: [
                            Expanded(
                              child: OutlinedButton.icon(
                                onPressed: () => _recusar(context),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: AppColors.error,
                                  padding: const EdgeInsets.symmetric(vertical: 10),
                                  side: BorderSide(color: AppColors.error),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                                ),
                                icon: const Icon(PhosphorIcons.x, size: 16),
                                label: Text('Recusar'.toUpperCase(), style: TextStyle(fontWeight: FontWeight.bold)),
                              ),
                            ),
                            if (!dataPassada) ...[
                            const SizedBox(width: 10),
                            Expanded(
                              child: ElevatedButton.icon(
                                onPressed: () => onStatusChange(item['id'], true, ''),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppColors.success,
                                  foregroundColor: AppColors.onPrimary,
                                  padding: const EdgeInsets.symmetric(vertical: 10),
                                  elevation: 0,
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                                ),
                                icon: const Icon(PhosphorIcons.check, size: 16),
                                label: Text('Aceitar'.toUpperCase(), style: TextStyle(fontWeight: FontWeight.bold)),
                              ),
                            ),
                            ],
                          ],
                        ),
                      ] else if (onTap != null) ...[
                        const SizedBox(height: 8),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            Text(
                              'Ver detalhes',
                              style: TextStyle(
                                color: AppColors.textTertiary(context),
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                            const SizedBox(width: 4),
                            Icon(PhosphorIcons.caretRight, size: 14, color: AppColors.textTertiary(context)),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
