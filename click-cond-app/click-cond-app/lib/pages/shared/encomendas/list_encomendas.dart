import 'package:click/pages/singleton.dart';
import 'package:click/utils/rotulo_bloco.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:click/controllers/controller_encomendas.dart';
import 'package:click/models/encomenda_model.dart';
import 'package:click/pages/shared/encomendas/encomenda_card_style.dart';
import 'package:click/pages/shared/encomendas/new_encomenda.dart';
import 'package:click/services/atualizacoes_app.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/widgets/app/app_card.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_segmented_control.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';
import 'package:intl/intl.dart';

class ListEncomendas extends StatefulWidget {
  final bool allCondos;
  final bool hideAppBar;
  final bool showFab;
  /// Altura da barra inferior da aba (a ilha sobrepõe a tela): o botão
  /// flutuante e o fim da lista sobem esse tanto.
  final double fabBottomInset;
  final int? destacarId;
  /// Força a visão do morador ("Minhas encomendas"): só as encomendas do
  /// apartamento do próprio usuário, mesmo que ele seja síndico/funcionário.
  /// A aba Encomendas da barra inferior não usa: continua na visão da portaria.
  final bool visaoMorador;
  const ListEncomendas({
    super.key,
    this.allCondos = false,
    this.hideAppBar = false,
    this.showFab = true,
    this.fabBottomInset = 0,
    this.destacarId,
    this.visaoMorador = false,
  });

  @override
  ListEncomendasState createState() => ListEncomendasState();
}

class ListEncomendasState extends State<ListEncomendas> {
  bool _isLoading = false;
  List<EncomendaModel> _encomendas = [];
  bool _jaAbriuDestaque = false;
  /// Aviso de encomenda (pré-registro) sendo enviado: trava o "Cadastrar".
  bool _salvandoRastreio = false;
  EncomendaFiltro _filtro = EncomendaFiltro.todas;
  String _searchQuery = '';
  final TextEditingController _searchController = TextEditingController();

  bool get _isStaff {
    if (widget.visaoMorador) return false;
    final type = getUserType().toLowerCase();
    return type == 'sindico' || type == 'funcionario';
  }

  /// Push de encomenda (chegou, retirada) ou volta ao app: recarrega a lista.
  StreamSubscription<DominioApp>? _atualizacoes;

  @override
  void initState() {
    super.initState();
    _atualizacoes = ouvirAtualizacoes({DominioApp.encomenda}, () {
      if (mounted) _loadList(recarga: true);
    });
    _loadList();
  }

  @override
  void dispose() {
    _atualizacoes?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  /// [recarga] na atualização automática, depois de retirar/cadastrar/
  /// editar/remover e no puxar-para-atualizar: se a busca falhar (sem rede,
  /// 401/5xx), fica a lista atual e não abre alerta.
  Future<void> _loadList({bool recarga = false}) async {
    if (!mounted) return;
    if (_encomendas.isEmpty) setState(() => _isLoading = true);
    try {
      final List<dynamic>? result = recarga
          ? await apiGetAllEncomendasOuNull(allCondos: widget.allCondos)
          : await apiGetAllEncomendas(allCondos: widget.allCondos);
      if (result != null && mounted) {
        setState(() {
          _encomendas = _soDoMeuApto(
            result.map((e) => EncomendaModel.fromJson(e)).toList(),
          );
        });
        _abrirDestaqueSeNecessario();
      }
    } catch (e) {
      if (mounted && !recarga) {
        displayMessage(context, getText('alert_error'), 'Erro ao carregar encomendas');
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Na visão do morador de quem também é síndico/funcionário, a API devolve
  /// o condomínio inteiro: fica só o que é do apartamento vinculado a ele. Para
  /// o morador comum a API já filtra, então nada muda.
  List<EncomendaModel> _soDoMeuApto(List<EncomendaModel> lista) {
    final type = getUserType().toLowerCase();
    if (!widget.visaoMorador || (type != 'sindico' && type != 'funcionario')) {
      return lista;
    }
    String norm(String? v) => (v ?? '').trim().toLowerCase();
    final apto = norm(Singleton.instance.apartamento);
    final bloco = norm(Singleton.instance.bloco);
    final idCond = Singleton.instance.id_condominio;
    if (apto.isEmpty) return [];
    return lista
        .where((e) =>
            norm(e.destinatarioApto) == apto &&
            norm(e.destinatarioBloco) == bloco &&
            (idCond == 0 || e.idCondominio == null || e.idCondominio == idCond))
        .toList();
  }

  void openAddEncomenda(BuildContext context) {
    if (_isStaff) {
      Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const NewEncomenda()),
      ).then((res) {
        if (res == true) _loadList(recarga: true);
      });
    } else {
      showRegisterTrackingDialog(context);
    }
  }

  void _abrirDestaqueSeNecessario() {
    if (widget.destacarId == null || _jaAbriuDestaque) return;
    final match = _encomendas.where((e) => e.id == widget.destacarId).toList();
    if (match.isEmpty) return;
    _jaAbriuDestaque = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        _EncomendaCard.abrir(
          context,
          match.first,
          isStaff: _isStaff,
          onRetirada: () => _loadList(recarga: true),
          onEdit: (enc) => _editarEncomenda(enc),
          onDelete: (enc) => _confirmDeleteEncomenda(enc),
        );
      }
    });
  }

  void _editarEncomenda(EncomendaModel enc) {
    Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => NewEncomenda(encomenda: enc)),
    ).then((res) {
      if (res == true) _loadList(recarga: true);
    });
  }

  List<EncomendaModel> get _encomendasFiltradas {
    return _encomendas.where((e) {
      if (!encomendaNoFiltro(e, _filtro)) return false;

      if (_searchQuery.isNotEmpty) {
        final query = _searchQuery.toLowerCase().trim();
        final apto = (e.destinatarioApto ?? '').toLowerCase();
        final bloco = (e.destinatarioBloco ?? '').toLowerCase();
        final desc = (e.descricao ?? '').toLowerCase();
        final rem = (e.recebidoDe ?? '').toLowerCase();
        final rastreio = (e.codigoRastreio ?? '').toLowerCase();
        final retPor = (e.retiradoPor ?? '').toLowerCase();

        final matchApto = '$bloco $apto'.contains(query) || '$apto $bloco'.contains(query) || apto.contains(query);
        final matchDesc = desc.contains(query) || rem.contains(query) || rastreio.contains(query) || retPor.contains(query);
        if (!matchApto && !matchDesc) return false;
      }

      return true;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final title = _isStaff ? 'Encomendas do Condomínio' : 'Minhas Encomendas';
    final lista = _encomendasFiltradas;

    return AppScaffold(
      title: title,
      showBackButton: !widget.hideAppBar,
      safeAreaBottom: !widget.hideAppBar,
      floatingActionButton: widget.showFab
          ? Padding(
              padding: EdgeInsets.only(bottom: widget.fabBottomInset),
              child: FloatingActionButton.extended(
              heroTag: 'register_tracking_fab',
              backgroundColor: AppColors.brand,
              foregroundColor: AppColors.onBrand,
              shape: const RoundedRectangleBorder(),
              onPressed: () => openAddEncomenda(context),
              icon: Icon(PhosphorIcons.plus, color: AppColors.onBrand, size: 20),
              label: Text(
                (widget.hideAppBar || _isStaff
                    ? 'Registrar encomenda'
                    : 'Avisar Encomenda')
                .toUpperCase(),
                style: AppTypography.button(context).copyWith(color: AppColors.onBrand),
              ),
            ))
          : null,
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.md, AppSpacing.lg, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Barra de Busca
                Container(
                  height: 44,
                  decoration: BoxDecoration(
                    color: AppColors.surface(context),
                    border: Border.all(color: AppColors.border(context)),
                  ),
                  child: TextField(
                    controller: _searchController,
                    onChanged: (val) => setState(() => _searchQuery = val),
                    decoration: InputDecoration(
                      hintText: _isStaff ? 'Buscar por apto, bloco, descrição, rastreio...' : 'Buscar nas encomendas...',
                      hintStyle: AppTypography.caption(context),
                      prefixIcon: Icon(PhosphorIcons.magnifyingGlass, size: 18, color: AppColors.textTertiary(context)),
                      suffixIcon: _searchQuery.isNotEmpty
                          ? IconButton(
                              icon: const Icon(PhosphorIcons.x, size: 16),
                              onPressed: () {
                                _searchController.clear();
                                setState(() => _searchQuery = '');
                              },
                            )
                          : null,
                      border: InputBorder.none,
                      contentPadding: const EdgeInsets.symmetric(vertical: 12, horizontal: 16),
                      isDense: true,
                    ),
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                const SizedBox(height: AppSpacing.xs),
                // Filtro por situação (contagens sobre todas as encomendas).
                AppSegmentedControl(
                  selectedIndex: _filtro.index,
                  onChanged: (i) => setState(() => _filtro = EncomendaFiltro.values[i]),
                  segments: [
                    AppSegment(label: 'Todas', count: encomendaCount(_encomendas, EncomendaFiltro.todas)),
                    AppSegment(label: 'Aguardando', count: encomendaCount(_encomendas, EncomendaFiltro.aguardando)),
                    AppSegment(label: 'Entregues', count: encomendaCount(_encomendas, EncomendaFiltro.entregues)),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.sm),

          // Lista de Encomendas
          Expanded(
            child: _isLoading
                ? ListView.separated(
                    padding: EdgeInsets.only(
                      left: AppSpacing.lg,
                      right: AppSpacing.lg,
                      top: AppSpacing.sm,
                      bottom: fabClearance(context) + widget.fabBottomInset,
                    ),
                    itemCount: 6,
                    separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.md),
                    itemBuilder: (_, __) => AppSkeleton.listTile(context),
                  )
                : RefreshIndicator(
                    onRefresh: () => _loadList(recarga: true),
                    child: lista.isEmpty
                        ? _buildEmptyState()
                        : _buildSections(lista),
                  ),
          ),
        ],
      ),
    );
  }

  /// Aguardando primeiro (a mais antiga no topo), depois 'A caminho (n)'
  /// (só avisadas, ainda não chegaram) e as encerradas por dia ('Hoje',
  /// 'Ontem', '27 de set').
  Widget _buildSections(List<EncomendaModel> lista) {
    final showUnit = showUnitBadge(lista, isStaff: _isStaff);
    final sections = encomendaSections(lista, _filtro);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.only(
        left: AppSpacing.lg,
        right: AppSpacing.lg,
        top: AppSpacing.sm,
        bottom: fabClearance(context) + widget.fabBottomInset,
      ),
      children: [
        for (final section in sections) ...[
          if (section.title != null) _SectionHeader(section.title!, major: section.major),
          if (section.items.isNotEmpty)
            Container(height: 1, color: AppColors.border(context)),
          for (final enc in section.items)
            _EncomendaCard(
              key: ValueKey(enc.id),
              encomenda: enc,
              isStaff: _isStaff,
              showUnit: showUnit,
              onRetirada: () => _loadList(recarga: true),
              onEdit: (e) => _editarEncomenda(e),
              onDelete: (e) => _confirmDeleteEncomenda(e),
            ),
        ],
      ],
    );
  }

  Widget _buildEmptyState() {
    return Center(
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xxl),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AppIconBox(icon: PhosphorIcons.package, size: 56, iconSize: 24),
              const SizedBox(height: AppSpacing.lg),
              Text(
                (_searchQuery.isNotEmpty
                    ? 'Nenhuma encomenda corresponde à busca'
                    : _filtro == EncomendaFiltro.aguardando
                        ? 'Nada aguardando retirada'
                        : _filtro == EncomendaFiltro.entregues
                            ? 'Nenhuma encomenda entregue ainda'
                            : (_isStaff
                                ? 'Nenhuma encomenda registrada no condomínio'
                                : 'Nenhuma encomenda encontrada'))
                    .toUpperCase(),
                style: AppTypography.section(context),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                _filtro == EncomendaFiltro.aguardando && _searchQuery.isEmpty
                    ? 'Tudo retirado por aqui. Quando um volume chegar à portaria, ele aparece nesta aba.'
                    : _filtro == EncomendaFiltro.entregues && _searchQuery.isEmpty
                        ? 'As encomendas retiradas aparecem aqui, organizadas por dia.'
                        : _isStaff
                            ? 'Toque no botão "+ Nova Encomenda" abaixo para registrar a chegada de um pacote.'
                            : 'Suas encomendas recebidas pela portaria aparecerão aqui.',
                style: AppTypography.bodySecondary(context),
                textAlign: TextAlign.center,
              ),
              if (_isStaff) ...[
                const SizedBox(height: AppSpacing.xl),
                ElevatedButton.icon(
                  onPressed: () => openAddEncomenda(context),
                  icon: const Icon(PhosphorIcons.plus, size: 18),
                  label: const Text('Cadastrar Nova Encomenda'),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.brand,
                    foregroundColor: AppColors.onBrand,
                    padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _confirmDeleteEncomenda(EncomendaModel enc) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: AppColors.surface(ctx),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: AppColors.accentGhost(context),
                ),
                child: Icon(PhosphorIcons.trash, color: AppColors.error, size: 32),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text(
                'Excluir Encomenda',
                style: AppTypography.headline(ctx).copyWith(fontWeight: FontWeight.bold),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                'Tem certeza que deseja excluir o volume "${enc.descricao}" destinado ao Apto ${enc.destinatarioApto}? Esta ação não pode ser desfeita.',
                style: AppTypography.bodySecondary(ctx),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.xl),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                        side: BorderSide(color: AppColors.border(ctx)),
                      ),
                      onPressed: () => Navigator.pop(ctx, false),
                      child: Text('Cancelar', style: TextStyle(color: AppColors.textSecondary(ctx))),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppColors.error,
                        foregroundColor: AppColors.onPrimary,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                        elevation: 0,
                      ),
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Excluir', style: TextStyle(fontWeight: FontWeight.bold)),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );

    if (ok == true && enc.id != null) {
      final success = await apiRemoveEncomenda(enc.id!);
      if (mounted) {
        if (success) {
          displayMessage(context, 'Sucesso', 'Encomenda removida com sucesso');
          _loadList(recarga: true);
        } else {
          displayMessage(context, 'Erro', 'Falha ao remover encomenda');
        }
      }
    }
  }

  /// Dialog de aviso de encomenda esperado pelo morador (iFood/Correios)
  void showRegisterTrackingDialog(BuildContext context) {
    final formKey = GlobalKey<FormState>();
    final txtDescricao = TextEditingController();
    final txtCodigo = TextEditingController();
    final txtValidacao = TextEditingController();
    // Dono 01/12: nada pré-selecionado — sem escolha, a loja vai vazia (lojaDoAviso).
    String? selectedCarrier;
    _salvandoRastreio = false;

    showDialog(
      context: context,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setState) {
            return AlertDialog(
              backgroundColor: AppColors.surface(context),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
              title: Text(
                'Aviso de Encomenda',
                style: AppTypography.body(context).copyWith(fontWeight: FontWeight.bold),
              ),
              content: Form(
                key: formKey,
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        'Avise que uma encomenda vai chegar. Para iFood/delivery, informe o código de validação para a portaria receber por você.',
                        style: AppTypography.caption(context),
                      ),
                      const SizedBox(height: 16),
                      TextFormField(
                        controller: txtDescricao,
                        decoration: InputDecoration(
                          labelText: 'Descrição (Ex: Livro, Roupa)',
                          labelStyle: AppTypography.caption(context),
                          border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                        ),
                        validator: (value) => value == null || value.isEmpty ? 'Campo obrigatório' : null,
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String?>(
                        value: selectedCarrier,
                        isExpanded: true,
                        hint: Text('Não informar', style: AppTypography.caption(context)),
                        decoration: InputDecoration(
                          labelText: 'Loja ou transportadora (opcional)',
                          labelStyle: AppTypography.caption(context),
                          border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                          contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                        ),
                        dropdownColor: AppColors.surface(context),
                        icon: const Icon(PhosphorIcons.caretDown, size: 18),
                        items: [
                          const DropdownMenuItem<String?>(value: null, child: Text('Não informar')),
                          ...['Correios', 'iFood', 'Mercado Livre', 'Amazon', 'Loggi', 'Outro']
                              .map((c) => DropdownMenuItem<String?>(value: c, child: Text(c))),
                        ],
                        onChanged: (val) => setState(() => selectedCarrier = val),
                      ),
                      const SizedBox(height: 12),
                      if (_isDeliveryCarrier(selectedCarrier))
                        TextFormField(
                          controller: txtValidacao,
                          keyboardType: TextInputType.number,
                          decoration: InputDecoration(
                            labelText: 'Código de validação (opcional)',
                            hintText: 'Ex.: código que o iFood pede na entrega',
                            labelStyle: AppTypography.caption(context),
                            border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                          ),
                        )
                      else
                        TextFormField(
                          controller: txtCodigo,
                          decoration: InputDecoration(
                            labelText: 'Código de Rastreio (opcional)',
                            labelStyle: AppTypography.caption(context),
                            border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              actions: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    OutlinedButton(
                      onPressed: () => Navigator.pop(context),
                      style: OutlinedButton.styleFrom(
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                      ),
                      child: Text('Cancelar', style: AppTypography.body(context).copyWith(color: AppColors.textSecondary(context))),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppColors.brand,
                        foregroundColor: AppColors.onBrand,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                        elevation: 0,
                      ),
                      // Trava de toque duplo: o segundo toque durante o envio
                      // cadastrava o mesmo aviso duas vezes.
                      onPressed: _salvandoRastreio ? null : () async {
                        if (_salvandoRastreio) return;
                        if (formKey.currentState?.validate() ?? false) {
                          final isDelivery = _isDeliveryCarrier(selectedCarrier);
                          setState(() => _salvandoRastreio = true);
                          bool success = false;
                          try {
                            success = await apiCadastrarRastreio(
                              txtDescricao.text,
                              selectedCarrier,
                              codigoRastreio: isDelivery ? null : (txtCodigo.text.trim().isEmpty ? null : txtCodigo.text.trim()),
                              codigoValidacao: isDelivery ? (txtValidacao.text.trim().isEmpty ? null : txtValidacao.text.trim()) : null,
                            );
                          } finally {
                            _salvandoRastreio = false;
                          }
                          if (!context.mounted) return;
                          if (!success) setState(() {});
                          if (success) {
                            Navigator.pop(context);
                            _loadList(recarga: true);
                            displayMessage(context, 'Sucesso', 'Encomenda cadastrada com sucesso!');
                          } else {
                            displayMessage(context, 'Erro', 'Não foi possível cadastrar encomenda.');
                          }
                        }
                      },
                      child: Text('Cadastrar', style: TextStyle(color: AppColors.onBrand, fontWeight: FontWeight.bold)),
                    ),
                  ],
                ),
              ],
            );
          },
        );
      },
    );
  }

  bool _isDeliveryCarrier(String? carrier) {
    final c = (carrier ?? '').toLowerCase();
    return c.contains('ifood') || c.contains('food') || c.contains('delivery');
  }
}

class _EncomendaCard extends StatelessWidget {
  final EncomendaModel encomenda;
  final bool isStaff;

  /// Selo 'Bloco A • Apto 106' (só quando há unidades a distinguir).
  final bool showUnit;
  final VoidCallback? onRetirada;
  final void Function(EncomendaModel)? onEdit;
  final void Function(EncomendaModel)? onDelete;

  const _EncomendaCard({
    super.key,
    required this.encomenda,
    this.isStaff = false,
    this.showUnit = false,
    this.onRetirada,
    this.onEdit,
    this.onDelete,
  });

  static void abrir(
    BuildContext context,
    EncomendaModel encomenda, {
    bool isStaff = false,
    VoidCallback? onRetirada,
    void Function(EncomendaModel)? onEdit,
    void Function(EncomendaModel)? onDelete,
  }) {
    final statusLower = (encomenda.status ?? '').toLowerCase();
    final isRetirado = statusLower == 'retirado' || statusLower == 'retirada' || statusLower == 'entregue';
    Color statusColor;
    if (isRetirado) {
      statusColor = AppColors.success;
    } else if (statusLower == 'cancelado' || statusLower == 'recusado') {
      statusColor = AppColors.error;
    } else if (statusLower == 'esperando') {
      statusColor = AppColors.primary;
    } else {
      statusColor = AppColors.warning;
    }

    String dataFormatada = '';
    if (encomenda.recebidoEm != null) {
      try {
        final dt = DateTime.parse(encomenda.recebidoEm!).toLocal();
        dataFormatada = DateFormat('dd/MM/yyyy HH:mm').format(dt);
      } catch (_) {
        dataFormatada = encomenda.recebidoEm!;
      }
    } else if (statusLower == 'esperando') {
      dataFormatada = 'Aguardando chegada';
    }

    _EncomendaCard(
      encomenda: encomenda,
      isStaff: isStaff,
      onRetirada: onRetirada,
      onEdit: onEdit,
      onDelete: onDelete,
    )._showEncomendaDetails(context, dataFormatada, statusColor);
  }

  bool get _jaRetirada {
    final s = (encomenda.status ?? '').toLowerCase();
    return s == 'retirado' || s == 'retirada' || s == 'entregue';
  }

  Future<void> _abrirRetirada(BuildContext detailContext) async {
    final txtRetiradoPor = TextEditingController(text: isStaff ? '' : getUsername());
    final txtDoc = TextEditingController();
    Uint8List? fotoBytes;
    bool enviando = false;

    await showModalBottomSheet(
      context: detailContext,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      isDismissible: true,
      builder: (sheetContext) {
        return StatefulBuilder(
          builder: (context, setSheetState) {
            Future<void> anexarFoto() async {
              final img = await getPhoto(context);
              if (img == null) return;
              final bytes = await img.readAsBytes();
              setSheetState(() => fotoBytes = bytes);
            }

            Future<void> confirmar() async {
              final nome = txtRetiradoPor.text.trim().isNotEmpty
                  ? txtRetiradoPor.text.trim()
                  : (isStaff ? 'Morador' : getUsername());

              setSheetState(() => enviando = true);
              // Pego antes do envio: a folha (e até o detalhe) pode ser fechada
              // enquanto a rede responde, e o aviso e a recarga seguem valendo.
              final messenger = ScaffoldMessenger.of(detailContext);

              final foto = fotoBytes == null
                  ? null
                  : 'data:image/jpeg;base64,${base64Encode(fotoBytes!)}';

              final ok = await apiRetirarEncomenda(
                encomenda.id ?? 0,
                nome,
                retiradoFoto: foto,
              );

              // Folha fechada durante o envio: antes, a lista ficava velha e
              // sem aviso, e o porteiro repetia a retirada e levava erro.
              if (ok) onRetirada?.call();
              if (sheetContext.mounted) Navigator.pop(sheetContext);
              if (detailContext.mounted) Navigator.pop(detailContext);
              messenger.showSnackBar(
                SnackBar(
                  content: Text(ok
                      ? 'Entrega / Retirada confirmada com sucesso!'
                      : 'Não foi possível confirmar a retirada. Tente novamente.'),
                  backgroundColor: ok ? AppColors.success : AppColors.error,
                ),
              );
            }

            return Container(
              decoration: BoxDecoration(
                color: AppColors.surface(context),
                border: Border(top: BorderSide(color: AppColors.borderStrong(context))),
              ),
              padding: EdgeInsets.fromLTRB(
                AppSpacing.xl,
                AppSpacing.md,
                AppSpacing.xl,
                MediaQuery.of(context).viewInsets.bottom + MediaQuery.of(context).padding.bottom + AppSpacing.xl,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                      child: Container(
                        width: 40,
                        height: 3,
                        decoration: BoxDecoration(
                          color: AppColors.borderStrong(context),
                        ),
                      ),
                    ),
                    const SizedBox(height: AppSpacing.xl),
                    Row(
                      children: [
                        Icon(PhosphorIcons.checkCircle, color: AppColors.success, size: 24),
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(
                          child: Text(
                            isStaff ? 'Entregar Encomenda' : 'Confirmar Retirada',
                            style: AppTypography.headline(context).copyWith(fontWeight: FontWeight.bold),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      isStaff
                          ? 'Confirme a entrega do pacote ao morador ou responsável.'
                          : 'Confirme que você retirou este volume.',
                      style: AppTypography.caption(context),
                    ),
                    const SizedBox(height: AppSpacing.lg),

                    if (isStaff) ...[
                      TextFormField(
                        controller: txtRetiradoPor,
                        decoration: InputDecoration(
                          labelText: 'Nome de quem está retirando *',
                          hintText: 'Ex.: Morador, Cônjuge, Filho...',
                          labelStyle: AppTypography.caption(context),
                          border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                          prefixIcon: const Icon(PhosphorIcons.user, size: 20),
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      TextFormField(
                        controller: txtDoc,
                        decoration: InputDecoration(
                          labelText: 'Documento / RG (opcional)',
                          labelStyle: AppTypography.caption(context),
                          border: OutlineInputBorder(borderRadius: BorderRadius.zero),
                          prefixIcon: const Icon(PhosphorIcons.identificationCard, size: 20),
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],

                    if (fotoBytes == null)
                      OutlinedButton.icon(
                        onPressed: enviando ? null : anexarFoto,
                        icon: const Icon(PhosphorIcons.camera, size: 18),
                        label: const Text('Anexar foto do comprovante (opcional)'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppColors.primary,
                          side: BorderSide(color: AppColors.primary.withValues(alpha: 0.5)),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.zero,
                          ),
                        ),
                      )
                    else ...[
                      ClipRRect(
                        borderRadius: BorderRadius.zero,
                        child: Image.memory(
                          fotoBytes!,
                          height: 160,
                          width: double.infinity,
                          fit: BoxFit.cover,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      Row(
                        children: [
                          Expanded(
                            child: TextButton.icon(
                              onPressed: enviando ? null : anexarFoto,
                              icon: const Icon(PhosphorIcons.arrowsClockwise, size: 16),
                              label: const Text('Trocar'),
                            ),
                          ),
                          Expanded(
                            child: TextButton.icon(
                              onPressed: enviando ? null : () => setSheetState(() => fotoBytes = null),
                              icon: Icon(PhosphorIcons.trash, size: 16, color: AppColors.error),
                              label: Text('Remover', style: TextStyle(color: AppColors.error)),
                            ),
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(height: AppSpacing.lg),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppColors.brand,
                        foregroundColor: AppColors.onBrand,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.zero,
                        ),
                      ),
                      onPressed: enviando ? null : confirmar,
                      child: enviando
                          ? SizedBox(
                              height: 20,
                              width: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: AppColors.onBrand,
                              ),
                            )
                          : Text(
                              isStaff ? 'Confirmar Entrega' : 'Confirmar Retirada',
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget _buildBrandIcon(BuildContext context) {
    final recebidoDe = (encomenda.recebidoDe ?? '').toLowerCase();
    
    IconData iconData = PhosphorIcons.package;
    Color iconColor = AppColors.primary;
    Color bgColor = AppColors.primary.withValues(alpha: 0.12);

    if (recebidoDe.contains('ifood') || recebidoDe.contains('food') || recebidoDe.contains('delivery') || recebidoDe.contains('pizza') || recebidoDe.contains('lanche')) {
      iconData = PhosphorIcons.hamburger;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('mercado livre') || recebidoDe.contains('mercado') || recebidoDe.contains('ml')) {
      iconData = PhosphorIcons.handshake;
      iconColor = AppColors.warning;
      bgColor = AppColors.warning.withValues(alpha: 0.15);
    } else if (recebidoDe.contains('amazon')) {
      iconData = PhosphorIcons.shoppingCart;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('correios') || recebidoDe.contains('sedex') || recebidoDe.contains('pac')) {
      iconData = PhosphorIcons.envelopeSimple;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('shopee')) {
      iconData = PhosphorIcons.shoppingBag;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('dhl') || recebidoDe.contains('jadlog')) {
      iconData = PhosphorIcons.truck;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('fedex')) {
      iconData = PhosphorIcons.truck;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    } else if (recebidoDe.contains('loggi')) {
      iconData = PhosphorIcons.truck;
      iconColor = AppColors.textSecondary(context);
      bgColor = AppColors.textSecondary(context).withValues(alpha: 0.12);
    }

    return AppIconBox(icon: iconData);
  }

  /// Mesmos valores que os detalhes sempre receberam.
  (String, Color) _detailsArgs() {
    final statusLower = (encomenda.status ?? '').toLowerCase();
    final isRetirado = statusLower == 'retirado' || statusLower == 'retirada' || statusLower == 'entregue';
    Color statusColor;
    if (isRetirado) {
      statusColor = AppColors.success;
    } else if (statusLower == 'cancelado' || statusLower == 'recusado') {
      statusColor = AppColors.error;
    } else if (statusLower == 'esperando') {
      statusColor = AppColors.primary;
    } else {
      statusColor = AppColors.warning;
    }

    String dataFormatada = '';
    if (encomenda.recebidoEm != null) {
      try {
        DateTime dt = DateTime.parse(encomenda.recebidoEm!).toLocal();
        dataFormatada = DateFormat('dd/MM/yyyy HH:mm').format(dt);
      } catch (_) {
        dataFormatada = encomenda.recebidoEm!;
      }
    } else if (statusLower == 'esperando') {
      dataFormatada = 'Aguardando chegada';
    }
    return (dataFormatada, statusColor);
  }

  static const double _largFoto = 104;
  static const double _inicioTexto = 92;

  Widget _fotoDegrade(BuildContext context) => ShaderMask(
        blendMode: BlendMode.dstIn,
        shaderCallback: (r) => const LinearGradient(
          colors: [Colors.white, Colors.white, Colors.transparent],
          stops: [0, 0.35, 1],
        ).createShader(r),
        child: Image.network(
          encomenda.fotoVolume!,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => Container(
            color: AppColors.surfaceElevated(context),
            alignment: Alignment.centerLeft,
            padding: const EdgeInsets.only(left: 18),
            child: Icon(PhosphorIcons.imageSquare, size: 22, color: AppColors.textTertiary(context)),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final kind = encomendaKind(encomenda.status);
    final encerrada = kind == EncomendaKind.entregue || kind == EncomendaKind.cancelada;
    final isRetirado = kind == EncomendaKind.entregue;
    final linha = encomendaStatusLine(encomenda);
    final linhaColor = encomendaTierColor(context, linha.tier);
    // Encerradas: a data fica na linha discreta, separada do nome.
    final meta = encerrada ? encomendaDoneDate(encomenda) : encomendaMetaLine(encomenda);
    final unidade = showUnit ? encomendaUnitLabel(encomenda) : null;
    final titulo = (encomenda.descricao ?? '').trim().isEmpty ? 'Encomenda sem descrição' : encomenda.descricao!.trim();
    final hasPhoto = encomenda.fotoVolume != null && encomenda.fotoVolume!.isNotEmpty;
    void abrirDetalhes() {
      final (data, cor) = _detailsArgs();
      _showEncomendaDetails(context, data, cor);
    }

    // Ícone/miniatura: foto do volume quando houver; senão, nas encerradas,
    // check verde ou X vermelho; nas que aguardam, o ícone da transportadora.
    // Com foto, ela vira o degradê ponta a ponta à esquerda do cartão (abaixo).
    final Widget? leading;
    if (hasPhoto) {
      leading = null;
    } else if (encerrada) {
      leading = AppIconBox(icon: isRetirado ? PhosphorIcons.check : PhosphorIcons.x);
    } else {
      leading = _buildBrandIcon(context);
    }

    final padCartao = encerrada ? AppSpacing.md : AppSpacing.lg;
    final principalSemFoto = Semantics(
      button: true,
      label: encerrada && meta != null ? '$titulo, ${linha.text}, $meta' : '$titulo, ${linha.text}',
      onTap: abrirDetalhes,
      excludeSemantics: true,
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: hasPhoto ? 64 : 52),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            if (leading != null) ...[
              leading,
              const SizedBox(width: AppSpacing.md),
            ] else
              // Texto a partir de 92dp da borda do cartão.
              SizedBox(width: _inicioTexto - padCartao),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (unidade != null) ...[
                    _UnitBadge(unidade),
                    const SizedBox(height: 6),
                  ],
                  Text(
                    titulo,
                    style: AppTypography.strong(context).copyWith(
                      color: encerrada ? AppColors.textSecondary(context) : AppColors.textPrimary(context),
                    ),
                    maxLines: encerrada ? 1 : 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 2),
                  Text(
                    linha.text,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.tiny(context).copyWith(color: linhaColor),
                  ),
                  if (meta != null) ...[
                    const SizedBox(height: 2),
                    Text(meta, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.tiny(context)),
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

    // Mesma abordagem do CabecalhoPessoa: foto de ponta a ponta à esquerda,
    // dissolvida só na imagem; altura mínima (não fixa) p/ fonte aumentada.
    final principal = !hasPhoto
        ? principalSemFoto
        : Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned(
                left: -padCartao,
                top: -padCartao,
                bottom: -padCartao,
                width: _largFoto,
                child: IgnorePointer(child: _fotoDegrade(context)),
              ),
              principalSemFoto,
            ],
          );

    return Padding(
      padding: EdgeInsets.zero,
      child: _PressScale(
        child: Container(
          decoration: BoxDecoration(
            color: AppColors.surface(context),
            border: Border(
              left: BorderSide(color: AppColors.border(context)),
              right: BorderSide(color: AppColors.border(context)),
              bottom: BorderSide(color: AppColors.border(context)),
            ),
          ),
          child: Material(
            color: Colors.transparent,
            borderRadius: AppRadius.rlg,
            child: InkWell(
              borderRadius: AppRadius.rlg,
              onTap: abrirDetalhes,
              child: Padding(
                padding: EdgeInsets.all(encerrada ? AppSpacing.md : AppSpacing.lg),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    principal,
                    // Ações da equipe (inalteradas).
                    if (isStaff) ...[
                      const SizedBox(height: AppSpacing.sm),
                      const Divider(height: 1),
                      const SizedBox(height: AppSpacing.sm),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          InkWell(
                            onTap: () => onDelete?.call(encomenda),
                            borderRadius: BorderRadius.zero,
                            child: Container(
                              constraints: const BoxConstraints(minHeight: 44),
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                              decoration: BoxDecoration(
                                border: Border.all(color: AppColors.borderStrong(context)),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(PhosphorIcons.trash, size: 15, color: AppColors.error),
                                  const SizedBox(width: 6),
                                  Text(
                                    'Excluir'.toUpperCase(),
                                    style: AppTypography.label(context).copyWith(color: AppColors.error),
                                  ),
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          // Wrap: em telas estreitas Editar/Dar Baixa quebram
                          // linha em vez de estourar.
                          Expanded(
                            child: Wrap(
                              alignment: WrapAlignment.end,
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                          OutlinedButton.icon(
                            onPressed: () => onEdit?.call(encomenda),
                            icon: const Icon(PhosphorIcons.pencilSimple, size: 14),
                            label: Text('Editar'.toUpperCase()),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 48),
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                              side: BorderSide(color: AppColors.borderStrong(context)),
                            ),
                          ),
                          if (!isRetirado) ...[
                            ElevatedButton.icon(
                              onPressed: () => _abrirRetirada(context),
                              icon: const Icon(PhosphorIcons.checkCircle, size: 16),
                              label: Text('Dar Baixa'.toUpperCase()),
                              style: ElevatedButton.styleFrom(
                                minimumSize: const Size(0, 48),
                                backgroundColor: AppColors.brand,
                                foregroundColor: AppColors.onBrand,
                                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                                elevation: 0,
                              ),
                            ),
                          ],
                              ],
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showEncomendaDetails(BuildContext context, String dataFormatada, Color statusColor) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) {
        final hasFoto = encomenda.fotoVolume != null && encomenda.fotoVolume!.isNotEmpty;
        return Container(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(context).size.height * 0.85,
          ),
          decoration: BoxDecoration(
            color: AppColors.surface(context),
            border: Border(top: BorderSide(color: AppColors.borderStrong(context))),
          ),
          padding: EdgeInsets.fromLTRB(
            AppSpacing.xl,
            AppSpacing.md,
            AppSpacing.xl,
            MediaQuery.of(context).padding.bottom + AppSpacing.xl,
          ),
          child: SingleChildScrollView(
            physics: const BouncingScrollPhysics(),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 3,
                    decoration: BoxDecoration(
                          color: AppColors.borderStrong(context),
                    ),
                  ),
                ),
                const SizedBox(height: AppSpacing.xl),
                Text(
                  'Detalhes da Encomenda',
                  style: AppTypography.title(context).copyWith(fontWeight: FontWeight.bold),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: AppSpacing.lg),
                if (hasFoto) ...[
                  ClipRRect(
                    borderRadius: BorderRadius.zero,
                    child: Container(
                      height: 220,
                      width: double.infinity,
                      color: AppColors.surface(context),
                      child: Image.network(
                        encomenda.fotoVolume!,
                        fit: BoxFit.cover,
                        loadingBuilder: (context, child, loadingProgress) {
                          if (loadingProgress == null) return child;
                          return Center(
                            child: CircularProgressIndicator(color: AppColors.primary),
                          );
                        },
                        errorBuilder: (_, __, ___) {
                          return Center(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(PhosphorIcons.warningCircle, color: AppColors.error, size: 36),
                                const SizedBox(height: 8),
                                Text(
                                  'Erro ao carregar imagem',
                                  style: AppTypography.caption(context),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                ],
                Container(
                  padding: const EdgeInsets.all(AppSpacing.lg),
                  decoration: BoxDecoration(
                    color: AppColors.surface(context),
                    borderRadius: BorderRadius.zero,
                    border: Border.all(color: AppColors.border(context)),
                  ),
                  child: Column(
                    children: [
                      _buildDetailRow(
                        context,
                        icon: PhosphorIcons.package,
                        label: 'Descrição',
                        value: encomenda.descricao ?? 'Sem descrição',
                      ),
                      const Divider(height: 24),
                      _buildDetailRow(
                        context,
                        icon: PhosphorIcons.house,
                        label: 'Destinatário',
                        value: 'Apto ${encomenda.destinatarioApto}${encomenda.destinatarioBloco != null && encomenda.destinatarioBloco!.isNotEmpty ? " — ${rotuloBloco(encomenda.destinatarioBloco)}" : ""}',
                      ),
                      const Divider(height: 24),
                      _buildDetailRow(
                        context,
                        icon: PhosphorIcons.truck,
                        label: 'Transportadora / Entregador',
                        value: encomenda.recebidoDe ?? 'Não informado',
                      ),
                      const Divider(height: 24),
                      _buildDetailRow(
                        context,
                        icon: PhosphorIcons.calendar,
                        label: 'Data de Recebimento',
                        value: dataFormatada,
                      ),
                      if (encomenda.codigoRastreio != null && encomenda.codigoRastreio!.isNotEmpty) ...[
                        const Divider(height: 24),
                        _buildDetailRow(
                          context,
                          icon: PhosphorIcons.barcode,
                          label: 'Código de Rastreio',
                          value: encomenda.codigoRastreio!,
                        ),
                      ],
                      if (encomenda.codigoValidacao != null && encomenda.codigoValidacao!.isNotEmpty) ...[
                        const Divider(height: 24),
                        _buildDetailRow(
                          context,
                          icon: PhosphorIcons.key,
                          label: 'Código de validação',
                          value: encomenda.codigoValidacao!,
                        ),
                      ],
                      if (encomenda.retiradoPor != null) ...[
                        const Divider(height: 24),
                        _buildDetailRow(
                          context,
                          icon: PhosphorIcons.checkCircle,
                          label: 'Retirado por',
                          value: encomenda.retiradoPor!,
                        ),
                      ],
                      if (encomenda.retiradoEm != null) ...[
                        const Divider(height: 24),
                        _buildDetailRow(
                          context,
                          icon: PhosphorIcons.calendar,
                          label: 'Data de Retirada',
                          value: () {
                            try {
                              DateTime dt = DateTime.parse(encomenda.retiradoEm!).toLocal();
                              return DateFormat('dd/MM/yyyy HH:mm').format(dt);
                            } catch (_) {
                              return encomenda.retiradoEm!;
                            }
                          }(),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.xl),
                if (!_jaRetirada) ...[
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.brand,
                      foregroundColor: AppColors.onBrand,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                    ),
                    onPressed: () => _abrirRetirada(context),
                    icon: const Icon(PhosphorIcons.checkCircle, size: 20),
                    label: Text(
                      isStaff ? 'Dar Baixa / Entregar' : 'Marcar como retirada',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                ],
                if (isStaff) ...[
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Navigator.pop(context);
                            onEdit?.call(encomenda);
                          },
                          icon: const Icon(PhosphorIcons.pencilSimple, size: 16),
                          label: const Text('Editar'),
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                          ),
                        ),
                      ),
                      const SizedBox(width: AppSpacing.md),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Navigator.pop(context);
                            onDelete?.call(encomenda);
                          },
                          icon: Icon(PhosphorIcons.trash, size: 16, color: AppColors.error),
                          label: Text('Excluir', style: TextStyle(color: AppColors.error)),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: AppColors.error,
                            side: BorderSide(color: AppColors.error.withValues(alpha: 0.5)),
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: AppSpacing.md),
                ],
                ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.brand,
                    foregroundColor: AppColors.onBrand,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.zero),
                  ),
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Voltar', style: TextStyle(fontWeight: FontWeight.bold)),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildDetailRow(
    BuildContext context, {
    required IconData icon,
    required String label,
    String? value,
    Widget? widgetValue,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: AppColors.primary, size: 20),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: AppTypography.tiny(context).copyWith(color: AppColors.textTertiary(context)),
              ),
              const SizedBox(height: 2),
              widgetValue ??
                  Text(
                    value ?? '',
                    style: AppTypography.bodyMedium(context).copyWith(fontWeight: FontWeight.w500),
                  ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Cabeçalho de seção: principal ('Aguardando retirada (n)', 'A caminho (n)',
/// 'Entregues (n)') ou de dia ('Hoje', 'Ontem'), menor e mais discreto.
class _SectionHeader extends StatelessWidget {
  final String text;
  final bool major;
  const _SectionHeader(this.text, {this.major = true});

  @override
  Widget build(BuildContext context) {
    // 'Aguardando retirada (3)' vira título + contador .
    final m = RegExp(r'^(.*) \((\d+)\)$').firstMatch(text);
    final titulo = (m != null ? m.group(1)! : text).toUpperCase();
    final contador = m != null ? (int.tryParse(m.group(2)!) ?? 0).toString() : null;
    return Padding(
      padding: major
          ? const EdgeInsets.only(top: AppSpacing.xl, bottom: AppSpacing.md)
          : const EdgeInsets.only(top: AppSpacing.md, bottom: AppSpacing.sm),
      child: Semantics(
        header: true,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Text(
                titulo,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: major ? AppTypography.section(context) : AppTypography.label(context),
              ),
            ),
            if (contador != null) Text(contador, style: AppTypography.label(context)),
          ],
        ),
      ),
    );
  }
}

class _UnitBadge extends StatelessWidget {
  final String label;
  const _UnitBadge(this.label);

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          border: Border.all(color: AppColors.borderStrong(context)),
          borderRadius: BorderRadius.circular(AppRadius.tag),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(PhosphorIcons.buildings, size: 12, color: AppColors.textSecondary(context)),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                label.toUpperCase(),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.label(context).copyWith(fontSize: 10, color: AppColors.textSecondary(context)),
              ),
            ),
          ],
        ),
      );
}

/// Encolhe levemente (0.98) enquanto o dedo está sobre o card.
class _PressScale extends StatefulWidget {
  final Widget child;
  const _PressScale({required this.child});

  @override
  State<_PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<_PressScale> {
  bool _pressed = false;

  void _set(bool value) {
    if (_pressed != value) setState(() => _pressed = value);
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return Listener(
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _pressed ? 0.98 : 1,
        duration: reduce ? Duration.zero : const Duration(milliseconds: 120),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}
