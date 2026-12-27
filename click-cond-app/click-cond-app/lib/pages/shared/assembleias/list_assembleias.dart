import 'package:click/widgets/app/abertura_toque.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/assembleias/assembleia_helpers.dart';
import 'package:click/pages/shared/assembleias/detail_assembleia.dart';
import 'package:click/pages/shared/assembleias/new_assembleia.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:click/widgets/votacao/votacao_helpers.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class ListAssembleias extends StatefulWidget {
  const ListAssembleias({super.key});
  @override
  _ListAssembleiasPageState createState() => _ListAssembleiasPageState();
}

class _ListAssembleiasPageState extends State<ListAssembleias> {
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
      // A API nova devolve as finalizadas só com este parâmetro (a 1.2.48
      // não manda e recebe só as abertas); a antiga o ignora.
      list = await apiGetAll("assembleias", extras: {'incluir_finalizadas': '1'});
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Abertas primeiro; as finalizadas (API nova) numa seção própria abaixo.
  /// Sem abertas, o aviso de vazio fica no topo.
  Widget _lista(bool isSindico, EdgeInsets padding) {
    final grupos = separarAssembleias(list);
    final itens = <Widget>[
      if (grupos.abertas.isEmpty) _EstadoVazio(isSindico: isSindico),
      for (final a in grupos.abertas) _cartao(a),
      if (grupos.finalizadas.isNotEmpty) const _TituloSecao(texto: 'Finalizadas'),
      for (final a in grupos.finalizadas) _cartao(a),
    ];
    return ListView.separated(
      // Rolável para o "puxar para atualizar" funcionar no vazio.
      physics: const AlwaysScrollableScrollPhysics(),
      padding: padding,
      itemCount: itens.length,
      separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.md),
      itemBuilder: (_, i) => itens[i],
    );
  }

  Widget _cartao(dynamic a) => PontoDeAbertura(
        estilo: EstiloAbertura.faixa,
        builder: (_, origem) => AssembleiaCard(item: a, onTap: () => _abrir(a, origem())),
      );

  void _abrir(dynamic item, OrigemToque? origem) {
    Navigator.push(context, rotaDoToque(origem, (_) => DetailAssembleia(id: item['id'])))
        .then((_) => loadList());
  }

  @override
  Widget build(BuildContext context) {
    final isSindico = getUserType() == 'sindico';
    // Folga para o FAB do síndico não cobrir o último card.
    final folgaFinal = isSindico ? 88.0 : AppSpacing.xl;
    final padding = EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.lg, AppSpacing.lg, folgaFinal);

    return AppScaffold(
      title: getText('lb_assembleias'),
      floatingActionButton: isSindico
          ? PontoDeAbertura(
              cor: AppColors.brand,
              icone: const Icon(PhosphorIcons.plus),
              corIcone: AppColors.onBrand,
              builder: (_, origem) => FloatingActionButton(
              onPressed: () => Navigator.push(context,
                      rotaDoToque(origem(), (_) => NewAssembleia(isEdit: false)))
                  .then((_) => loadList()),
              backgroundColor: AppColors.brand,
              tooltip: 'Nova assembleia',
              child: Icon(PhosphorIcons.plus, color: AppColors.onBrand),
            ))
          : null,
      body: _isLoading
          ? ListView.separated(
              padding: const EdgeInsets.all(AppSpacing.lg),
              physics: const NeverScrollableScrollPhysics(),
              itemCount: 5,
              separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.md),
              itemBuilder: (_, __) => const _CardSkeleton(),
            )
          : RefreshIndicator(
              onRefresh: loadList,
              child: _lista(isSindico, padding),
            ),
    );
  }
}

/// Título de seção da lista ("FINALIZADAS").
class _TituloSecao extends StatelessWidget {
  final String texto;
  const _TituloSecao({required this.texto});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.md),
      child: Semantics(
        header: true,
        child: Text(
          texto.toUpperCase(),
          style: AppTypography.captionMedium(context).copyWith(
            fontWeight: FontWeight.w700,
            color: AppColors.textSecondary(context),
            letterSpacing: 0.8,
          ),
        ),
      ),
    );
  }
}

/// Card de uma assembleia na lista: bloco com dia/mês, título, descrição,
/// data e hora e um selo de "Hoje/Amanhã/Em N dias" para as próximas. Mostra
/// só o que a lista da API devolve (`titulo`, `descricao`, `data`, `hora`) —
/// local e votações ficam no detalhe.
class AssembleiaCard extends StatelessWidget {
  final dynamic item;
  final VoidCallback? onTap;

  /// "Agora" para o selo de proximidade (testes).
  final DateTime? agora;

  const AssembleiaCard({super.key, required this.item, this.onTap, this.agora});

  @override
  Widget build(BuildContext context) {
    final m = item is Map ? item as Map : const {};
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final titulo = textoLimpo(m['titulo']);
    final descricao = textoLimpo(m['descricao']);
    final data = dataAssembleia(m['data']);
    final finalizada = assembleiaFinalizada(m);
    final finalizadaEm = dataFinalizacao(m['finalizada_em']);
    // Finalizada: no lugar de "Hoje/Em N dias", quando foi finalizada.
    final quando = finalizada
        ? (finalizadaEm.isEmpty ? 'Finalizada' : 'Finalizada em $finalizadaEm')
        : quandoAssembleia(m['data'], agora: agora);
    final passou = finalizada || assembleiaPassou(m['data'], agora: agora);
    final dataHora = dataHoraAssembleia(m['data'], m['hora']);
    // A data já está no bloco ao lado: na linha fica só a hora (sem data
    // válida, o texto completo continua valendo).
    final horaTexto = textoLimpo(m['hora']);
    final horaNaLinha = data == null ? dataHora : horaTexto;

    final destaque = corDestaqueVotacao(context);
    final corBloco = passou ? AppColors.textTertiary(context) : destaque;
    final corQuando = finalizada
        ? AppColors.textSecondary(context)
        : assembleiaEhHoje(m['data'], agora: agora)
            ? statusVotacaoInfo(1).corTexto(context)
            : statusVotacaoInfo(0).corTexto(context);
    final secundario = AppTypography.caption(context).copyWith(fontSize: 13);

    final semantica = [
      titulo,
      if (descricao.isNotEmpty) descricao,
      if (dataHora.isNotEmpty) dataHora,
      if (quando.isNotEmpty) quando,
    ].join(', ');

    return Semantics(
      container: true,
      button: onTap != null,
      label: semantica,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: AppColors.surface(context),
        shape: RoundedRectangleBorder(
          borderRadius: AppRadius.rlg,
          side: BorderSide(color: AppColors.border(context)),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 72),
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Bloco de data (dia + mês); sem data válida, o ícone.
                  Container(
                    width: 48,
                    constraints: const BoxConstraints(minHeight: 52),
                    decoration: BoxDecoration(
                      color: corBloco.withValues(alpha: isDark ? 0.18 : 0.08),
                      borderRadius: AppRadius.rmd,
                      border: Border.all(color: corBloco.withValues(alpha: isDark ? 0.35 : 0.2)),
                    ),
                    alignment: Alignment.center,
                    child: data == null
                        ? Icon(PhosphorIcons.usersThree, size: 22, color: corBloco)
                        : FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                '${data.day}',
                                style: AppTypography.title(context).copyWith(
                                  fontWeight: FontWeight.w800,
                                  color: corBloco,
                                  height: 1.1,
                                ),
                              ),
                              Text(
                                mesCurtoAssembleia(data),
                                style: AppTypography.tiny(context).copyWith(
                                  fontWeight: FontWeight.w700,
                                  color: corBloco,
                                  letterSpacing: 0.6,
                                  height: 1.2,
                                ),
                              ),
                            ],
                            ),
                          ),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          titulo,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.bodyMedium(context).copyWith(fontWeight: FontWeight.w600, height: 1.35),
                        ),
                        if (descricao.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(descricao, maxLines: 2, overflow: TextOverflow.ellipsis, style: secundario),
                        ],
                        ...[
                          const SizedBox(height: AppSpacing.sm),
                          Wrap(
                            spacing: AppSpacing.md,
                            runSpacing: AppSpacing.xs,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              AppTag(
                                label: passou ? 'ENCERRADA' : 'AGENDADA',
                                signal: passou ? AppSignal.neutral : AppSignal.ok,
                              ),
                              if (horaNaLinha.isNotEmpty)
                                Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(PhosphorIcons.clock, size: 15, color: AppColors.textTertiary(context)),
                                    const SizedBox(width: AppSpacing.xs),
                                    Flexible(
                                      child: Text(horaNaLinha,
                                          maxLines: 1, overflow: TextOverflow.ellipsis, style: secundario),
                                    ),
                                  ],
                                ),
                              if (quando.isNotEmpty)
                                Text(
                                  quando,
                                  style: secundario.copyWith(color: corQuando, fontWeight: FontWeight.w700),
                                ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (onTap != null) ...[
                    const SizedBox(width: AppSpacing.sm),
                    Padding(
                      padding: const EdgeInsets.only(top: 14),
                      child: Icon(PhosphorIcons.caretRight, size: 18, color: AppColors.textTertiary(context)),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Mesmo contorno do [AssembleiaCard] para a troca skeleton → lista não pular.
class _CardSkeleton extends StatelessWidget {
  const _CardSkeleton();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        borderRadius: AppRadius.rlg,
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const AppSkeleton(width: 48, height: 52, borderRadius: AppRadius.md),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: LayoutBuilder(
              builder: (_, c) => Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  AppSkeleton(width: c.maxWidth * 0.85, height: 14),
                  const SizedBox(height: AppSpacing.sm),
                  AppSkeleton(width: c.maxWidth * 0.55, height: 12),
                  const SizedBox(height: AppSpacing.md),
                  AppSkeleton(width: c.maxWidth * 0.45, height: 12),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _EstadoVazio extends StatelessWidget {
  final bool isSindico;
  const _EstadoVazio({required this.isSindico});

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xl, vertical: AppSpacing.xxl),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        borderRadius: AppRadius.rlg,
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Column(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: AppColors.primary.withValues(alpha: isDark ? 0.2 : 0.08),
            ),
            child: Icon(PhosphorIcons.usersThree, size: 26, color: corDestaqueVotacao(context)),
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            getText('alert_list_empty_generic'),
            textAlign: TextAlign.center,
            style: AppTypography.bodyMedium(context).copyWith(
              fontWeight: FontWeight.w600,
              color: AppColors.textPrimary(context),
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            isSindico
                ? 'Nenhuma assembleia marcada. Toque em + para criar uma.'
                : 'Nenhuma assembleia marcada no momento.',
            textAlign: TextAlign.center,
            style: AppTypography.caption(context).copyWith(color: AppColors.textSecondary(context)),
          ),
        ],
      ),
    );
  }
}
