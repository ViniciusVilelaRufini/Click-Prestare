import 'package:click/controllers/controller_condominio.dart';
import 'package:click/pages/shared/notificacoes/detalhes_evento.dart';
import 'package:click/pages/shared/visitantes/list_visitantes.dart';
import 'package:click/pages/shared/visitantes/new_visitante.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/datas.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/eventos_agrupamento.dart';
import 'package:click/widgets/app/app_filtro_chip.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_skeleton.dart';
import 'package:click/widgets/app/evento_linha.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Evento de ENTRADA mais recente do pedido do card ao vivo, ou null. A
/// origem diz o campo: `visita` → `id_visita` (Visitas.id); `visitante` →
/// `id_visitante` (Visitantes, legado). Sem origem, aceita qualquer dos dois.
Map? entradaDoPedido(List<dynamic> eventos, int idPedido, {String? origem}) {
  bool doPedido(Map e) {
    final visita = int.tryParse('${e['id_visita']}');
    final visitante = int.tryParse('${e['id_visitante']}');
    if (origem == 'visita') return visita == idPedido;
    if (origem == 'visitante') return visitante == idPedido;
    return visita == idPedido || visitante == idPedido;
  }

  Map? melhor;
  DateTime? quando;
  for (final e in eventos) {
    if (e is! Map || '${e['evento']}' != 'entrada' || !doPedido(e)) continue;
    final t = DateTime.tryParse('${e['timestamp']}');
    if (melhor == null || (t != null && (quando == null || t.isAfter(quando)))) {
      melhor = e;
      quando = t;
    }
  }
  return melhor;
}

/// Área dedicada aos eventos de entrada e saída de visitantes, prestadores e morador.
/// Permite filtrar por tipo (Todos, Visitantes, Prestadores, Entradas, Saídas),
/// pesquisar por nome e visualizar os detalhes completos de cada acesso em modal dedicado.
class HistoricoAcessosPage extends StatefulWidget {
  final int? destacarId;
  final String? filtroInicial;

  /// Toque no card ao vivo em ENTROU: abre o detalhe da entrada deste pedido
  /// (ver [entradaDoPedido]). Sem o evento na lista, dá lugar ao detalhe do
  /// visitante em Visitantes.
  final int? entradaDoPedido;
  final String? origemPedido;

  const HistoricoAcessosPage({
    super.key,
    this.destacarId,
    this.filtroInicial,
    this.entradaDoPedido,
    this.origemPedido,
  });

  @override
  State<HistoricoAcessosPage> createState() => _HistoricoAcessosPageState();
}

class _HistoricoAcessosPageState extends State<HistoricoAcessosPage> {
  List<dynamic> _eventos = [];
  bool _isLoading = true;
  final Map<int, GlobalKey> _keys = {};
  final TextEditingController _searchController = TextEditingController();
  String _filtroSelecionado = 'todos'; // 'todos', 'visitantes', 'prestadores', 'entradas', 'saidas'

  /// Evento destacado: o do push ou a entrada do pedido do card.
  int? _idDestacado;
  bool _conferiuPedido = false;

  @override
  void initState() {
    super.initState();
    _idDestacado = widget.destacarId;
    if (widget.filtroInicial != null) {
      _filtroSelecionado = widget.filtroInicial!;
    }
    _carregar();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _carregar() async {
    setState(() => _isLoading = true);
    final lista = await getMeusEventos(limit: 50);
    if (!mounted) return;
    setState(() {
      _eventos = lista is List ? lista : [];
      _isLoading = false;
    });
    if (_abrirEntradaDoPedido()) return;
    if (_idDestacado != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _rolarAteDestacado());
    }
  }

  /// Uma vez só, na primeira carga: destaca e abre a entrada do pedido do
  /// card. true quando já tratou (abriu o detalhe ou trocou de tela).
  bool _abrirEntradaDoPedido() {
    final id = widget.entradaDoPedido;
    if (id == null || _conferiuPedido) return false;
    _conferiuPedido = true;
    final e = entradaDoPedido(_eventos, id, origem: widget.origemPedido);
    if (e == null) {
      Navigator.of(context).pushReplacement(MaterialPageRoute(
        builder: (_) => ListVisitantes(allCondos: true, abrirDetalhesId: id),
      ));
      return true;
    }
    setState(() => _idDestacado = int.tryParse('${e['id']}'));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _rolarAteDestacado();
      _showDetalhesEvento(e);
    });
    return true;
  }

  void _rolarAteDestacado() {
    final key = _keys[_idDestacado];
    final ctx = key?.currentContext;
    if (ctx == null) return;
    Scrollable.ensureVisible(
      ctx,
      duration: const Duration(milliseconds: 400),
      alignment: 0.3,
    );
  }

  String _formatDataHora(dynamic ts) => formatarDataHora(ts);

  ({IconData icon, String label}) _styleForMetodo(String? tipoDispositivo) {
    switch (tipoDispositivo) {
      case 'tag_reader':
        return (icon: PhosphorIcons.tag, label: 'Tag RFID');
      case 'qrcode_reader':
        return (icon: PhosphorIcons.qrCode, label: 'QR Code');
      case 'catraca':
        return (icon: PhosphorIcons.identificationCard, label: 'Catraca');
      case 'botoeira':
        return (icon: PhosphorIcons.bell, label: 'Botoeira');
      case 'facial':
        return (icon: PhosphorIcons.scan, label: 'Facial');
      case 'pin':
        return (icon: PhosphorIcons.key, label: 'PIN / Manual');
      default:
        return (icon: PhosphorIcons.shieldCheck, label: 'Portaria');
    }
  }

  /// A tela é do condomínio atual: o nome só aparece (e entra na busca) se a
  /// lista trouxer mais de um.
  bool get _variosCondominios => _eventos
      .map((e) => (e is Map ? e['condominio'] : null)?.toString().trim() ?? '')
      .where((c) => c.isNotEmpty)
      .toSet()
      .length > 1;

  List<dynamic> get _eventosFiltrados {
    final comCondominio = _variosCondominios;
    final busca = _searchController.text.trim().toLowerCase();
    return _eventos.where((e) {
      final nome = (e['nome'] ?? '').toString().toLowerCase();
      final tipoPessoa = (e['tipo_pessoa'] ?? '').toString().toLowerCase();
      final categoria = (e['categoria'] ?? '').toString().toLowerCase();
      final evento = (e['evento'] ?? '').toString().toLowerCase();
      final condominio = (e['condominio'] ?? '').toString().toLowerCase();

      // Filtro de texto
      if (busca.isNotEmpty) {
        final matchesBusca = nome.contains(busca) ||
            (comCondominio && condominio.contains(busca)) ||
            tipoPessoa.contains(busca);
        if (!matchesBusca) return false;
      }

      // Filtro por categoria
      switch (_filtroSelecionado) {
        case 'visitantes':
          return tipoPessoa == 'visitante' || (categoria == 'visitante' && tipoPessoa != 'prestador');
        case 'prestadores':
          return tipoPessoa == 'prestador';
        case 'entradas':
          return evento == 'entrada';
        case 'saidas':
          return evento == 'saida';
        case 'todos':
        default:
          return true;
      }
    }).toList();
  }

  void _showDetalhesEvento(dynamic e) {
    if (e is! Map) return;
    final metodo = _styleForMetodo(e['tipo_dispositivo']?.toString());
    final idCadastro = cadastroDoEvento(e, userType: getUserType());

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) => DetalhesEvento(
        evento: e,
        dataHora: _formatDataHora(e['timestamp']),
        metodoIcone: metodo.icon,
        metodoRotulo: metodo.label,
        idCadastro: idCadastro,
        onFechar: () => Navigator.pop(ctx),
        onVerCadastro: (id) {
          Navigator.pop(ctx);
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => NewVisitante(
                isEdit: true,
                myId: id,
                defaultType:
                    (e['tipo_pessoa'] ?? '').toString() == 'prestador' ? 'prestador' : null,
              ),
            ),
          ).then((_) {
            if (mounted) _carregar();
          });
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final filtrados = _eventosFiltrados;

    return AppScaffold(
      title: 'Eventos de Acesso',
      body: Column(
        children: [
          // Campo de busca
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xs,
            ),
            child: TextField(
              controller: _searchController,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: _variosCondominios
                    ? 'Buscar por nome ou condomínio...'
                    : 'Buscar por nome...',
                hintStyle: AppTypography.caption(context).copyWith(
                  color: AppColors.textTertiary(context),
                ),
                prefixIcon: Icon(
                  PhosphorIcons.magnifyingGlass,
                  color: AppColors.textTertiary(context),
                  size: 20,
                ),
                suffixIcon: _searchController.text.isNotEmpty
                    ? IconButton(
                        icon: Icon(
                          PhosphorIcons.xCircleFill,
                          color: AppColors.textTertiary(context),
                          size: 18,
                        ),
                        onPressed: () {
                          _searchController.clear();
                          setState(() {});
                        },
                      )
                    : null,
                filled: true,
                fillColor: AppColors.surface(context),
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: AppSpacing.md,
                  vertical: AppSpacing.sm,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.zero,
                  borderSide: BorderSide(color: AppColors.border(context)),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.zero,
                  borderSide: BorderSide(color: AppColors.border(context)),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.zero,
                  borderSide: BorderSide(color: AppColors.primary, width: 1.5),
                ),
              ),
            ),
          ),

          // Chips de filtro
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.lg,
              vertical: AppSpacing.sm,
            ),
            child: Row(
              children: [
                _buildFilterChip('todos', 'Todos'),
                const SizedBox(width: 8),
                _buildFilterChip('visitantes', 'Visitantes'),
                const SizedBox(width: 8),
                _buildFilterChip('prestadores', 'Prestadores'),
                const SizedBox(width: 8),
                _buildFilterChip('entradas', 'Entradas'),
                const SizedBox(width: 8),
                _buildFilterChip('saidas', 'Saídas'),
              ],
            ),
          ),

          // Lista de Eventos
          Expanded(
            child: _isLoading
                ? ListView.separated(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    itemCount: 6,
                    separatorBuilder: (_, __) =>
                        const SizedBox(height: AppSpacing.md),
                    itemBuilder: (_, __) => AppSkeleton.listTile(context),
                  )
                : RefreshIndicator(
                    color: AppColors.primary,
                    onRefresh: _carregar,
                    child: filtrados.isEmpty
                        ? _vazio()
                        : ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.fromLTRB(
                              AppSpacing.lg,
                              AppSpacing.xs,
                              AppSpacing.lg,
                              AppSpacing.xxl,
                            ),
                            children: _linhasAgrupadas(filtrados),
                          ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildFilterChip(String valor, String label) => AppFiltroChip(
        label: label,
        selected: _filtroSelecionado == valor,
        onTap: () => setState(() => _filtroSelecionado = valor),
      );

  /// Eventos (do mais novo ao mais antigo) com o cabeçalho do dia, na mesma
  /// regra do início: HOJE, ONTEM, dia da semana até 6 dias, depois a data.
  List<Widget> _linhasAgrupadas(List<dynamic> eventos) {
    final grupos = agruparEventosPorDia(eventos,
        agora: DateTime.now(), maxLinhas: eventos.length);
    final widgets = <Widget>[];
    for (final g in grupos) {
      if (g.rotuloEsquerdo.isNotEmpty) {
        widgets.add(Padding(
          padding: const EdgeInsets.only(top: AppSpacing.md, bottom: AppSpacing.sm),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(g.rotuloEsquerdo,
                  style: AppTypography.label(context)
                      .copyWith(color: AppColors.textTertiary(context))),
              Text(g.rotuloDireito,
                  style: AppTypography.caption(context)
                      .copyWith(color: AppColors.textTertiary(context))),
            ],
          ),
        ));
      } else {
        widgets.add(const SizedBox(height: AppSpacing.md));
      }
      for (var i = 0; i < g.eventos.length; i++) {
        if (i > 0) widgets.add(const SizedBox(height: AppSpacing.sm));
        widgets.add(_eventoCard(g.eventos[i]));
      }
    }
    return widgets;
  }

  Widget _vazio() {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      children: [
        SizedBox(height: MediaQuery.of(context).size.height * 0.18),
        Icon(
          PhosphorIcons.clockCounterClockwise,
          size: 56,
          color: AppColors.textTertiary(context),
        ),
        const SizedBox(height: AppSpacing.lg),
        Text(
          'Nenhum evento encontrado',
          textAlign: TextAlign.center,
          style: AppTypography.bodyMedium(context)
              .copyWith(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: AppSpacing.xs),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xxl),
          child: Text(
            _searchController.text.isNotEmpty || _filtroSelecionado != 'todos'
                ? 'Tente ajustar a busca ou os filtros para encontrar eventos de acesso.'
                : 'As entradas e saídas de visitantes e prestadores aparecerão aqui assim que forem registradas.',
            textAlign: TextAlign.center,
            style: AppTypography.caption(context),
          ),
        ),
      ],
    );
  }

  Widget _eventoCard(dynamic e) {
    final id = int.tryParse(e['id']?.toString() ?? '');
    final destacado = id != null && id == _idDestacado;
    final key = id != null ? (_keys[id] ??= GlobalKey()) : null;

    final isEntrada = (e['evento'] ?? '').toString() == 'entrada';
    final isVoce = (e['categoria'] ?? '').toString() == 'voce';
    final tipoPessoa = (e['tipo_pessoa'] ?? '').toString();
    final nome = (e['nome'] ?? '').toString();
    final condominio = (e['condominio'] ?? '').toString();
    final tipoDispositivo = e['tipo_dispositivo']?.toString();
    final foto = (e['foto'] ?? '').toString().trim();

    final String tag =
        isVoce ? 'Você' : (tipoPessoa == 'prestador' ? 'Prestador' : 'Visitante');
    final detalhe = [
      if (tipoDispositivo != null && tipoDispositivo.isNotEmpty) _styleForMetodo(tipoDispositivo).label,
      if (condominio.isNotEmpty && _variosCondominios) condominio,
    ].join(' · ');
    // O evento aberto por uma notificação ganha a borda na cor do evento.
    final tom = isEntrada ? AppColors.success : AppColors.textTertiary(context);

    // Mesmo desenho dos eventos do início e da portaria web.
    return Container(
      key: key,
      decoration: BoxDecoration(
        border: destacado
            ? Border.all(color: tom, width: 1.5)
            : Border.all(color: AppColors.border(context)),
      ),
      child: EventoLinha(
        nome: nome.isNotEmpty ? nome : (isVoce ? 'Você' : tag),
        entrada: isEntrada,
        tipo: tag,
        hora: _formatDataHora(e['timestamp']),
        foto: foto.isEmpty ? null : foto,
        detalhe: detalhe,
        onTap: () => _showDetalhesEvento(e),
      ),
    );
  }
}
