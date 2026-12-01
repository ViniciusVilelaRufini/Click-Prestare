import 'dart:async';

import 'package:click/pages/settings/notification_settings.dart';
import 'package:click/pages/shared/interfone/detalhe_chamada_interfone.dart';
import 'package:click/pages/shared/interfone/pedido_portao.dart';
import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/hora_brasilia.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_filtro_chip.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:click/widgets/app/linha_faixa.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Rótulo do tipo de chamada (título quando a API não manda `titulo`).
String rotuloTipoChamada(String tipo) {
  switch (tipo) {
    case 'facial_unidade':
    case 'facial_portaria':
      return 'Interfone do portão';
    case 'portaria_unidade':
      return 'A portaria ligou';
    case 'unidade_portaria':
      return 'Ligação para a portaria';
    case 'unidade_facial':
      return 'Portão (você ligou)';
    default:
      return 'Chamada';
  }
}

/// Rótulo do resultado de uma chamada, com quem atendeu quando houver
/// (estado quando a API não manda `estado_rotulo`).
String rotuloResultadoChamada(String? resultado, String? atendidaPor) {
  switch (resultado) {
    case 'atendida_morador':
      return atendidaPor == null ? 'Atendida' : 'Atendida por $atendidaPor';
    case 'atendida_portaria':
      return atendidaPor == null ? 'Atendida pela portaria' : 'Atendida pela portaria ($atendidaPor)';
    case 'atendida_ia':
      return 'Atendida pela portaria virtual';
    case 'atendida_central':
      return 'Atendida pela central';
    case 'nao_atendida':
      return 'Não atendida';
    case 'recusada':
      return 'Recusada';
    case 'cancelada':
      return 'Desligou antes de atender';
    case 'falha':
      return 'Falhou';
    case null:
      return 'Em andamento';
    default:
      return resultado;
  }
}

/// Origem da chamada: a da API ou, sem ela, deduzida do tipo.
String origemDoItem(ItemHistoricoInterfone i) {
  final o = i.origem;
  if (o != null) return o;
  switch (i.tipo) {
    case 'portaria_unidade':
      return 'portaria';
    case 'unidade_portaria':
      return 'voce_portaria';
    case 'unidade_facial':
      return 'voce_portao';
    default:
      return 'facial';
  }
}

String tituloDoItem(ItemHistoricoInterfone i) => i.titulo ?? rotuloTipoChamada(i.tipo);

String estadoDoItem(ItemHistoricoInterfone i) => i.estadoRotulo ?? rotuloResultadoChamada(i.resultado, i.atendidaPorNome);

/// `ok`, `alerta` ou `neutro` (da API ou deduzido do resultado).
String tomDoItem(ItemHistoricoInterfone i) {
  final t = i.estadoTom;
  if (t != null) return t;
  switch (i.resultado) {
    case 'atendida_morador':
    case 'atendida_portaria':
    case 'atendida_ia':
    case 'atendida_central':
      return 'ok';
    case 'nao_atendida':
    case 'recusada':
    case 'falha':
      return 'alerta';
    default:
      return 'neutro';
  }
}

Color corDoTom(BuildContext context, String tom) {
  switch (tom) {
    case 'ok':
      return AppColors.signalOk(context);
    case 'alerta':
      return AppColors.signalDanger(context);
    default:
      return AppColors.textTertiary(context);
  }
}

IconData iconeDaOrigem(String origem) {
  switch (origem) {
    case 'portaria_virtual':
      return PhosphorIcons.robot;
    case 'portaria':
      return PhosphorIcons.headset;
    case 'voce_portaria':
      return PhosphorIcons.phoneOutgoing;
    case 'voce_portao':
      return PhosphorIcons.videoCamera;
    case 'entrega':
      return PhosphorIcons.package;
    default:
      return PhosphorIcons.door;
  }
}

String rotuloDaOrigem(String origem) {
  switch (origem) {
    case 'portaria_virtual':
      return 'Portaria virtual';
    case 'portaria':
      return 'Portaria';
    case 'voce_portaria':
      return 'Você ligou para a portaria';
    case 'voce_portao':
      return 'Você ligou para o portão';
    case 'entrega':
      return 'Entrega';
    default:
      return 'Portão';
  }
}

/// Hora de Brasília ("14:05") de um instante UTC.
String horaBrasilia(DateTime instante) => DateFormat('HH:mm').format(agoraBrasilia(instante));

/// Filtros da lista.
enum FiltroInterfone { todas, visitantes, entregas, portaria }

bool passaNoFiltro(ItemHistoricoInterfone i, FiltroInterfone f) {
  final o = origemDoItem(i);
  switch (f) {
    case FiltroInterfone.todas:
      return true;
    case FiltroInterfone.visitantes:
      return o == 'facial' || o == 'portaria_virtual';
    case FiltroInterfone.entregas:
      return o == 'entrega';
    case FiltroInterfone.portaria:
      return o == 'portaria' || o == 'voce_portaria';
  }
}

/// Liga para o facial (trocado no teste).
typedef LigarPortao = Future<void> Function(BuildContext context, FacialPainel facial);

/// Interfone da unidade: topo ao vivo (pedido pendente com Autorizar/Negar
/// ou o facial com "Ver portão"), "Ligar para a portaria" e as chamadas dos
/// últimos 30 dias agrupadas por dia, com filtros. Sem a API nova (painel),
/// o topo some e a lista usa os rótulos antigos.
class HistoricoInterfonePage extends StatefulWidget {
  final int idApartamento;

  /// "Bloco A · Apto 106", mostrado na ligação.
  final String? unidade;

  // Trocados no teste.
  final DateTime Function() agora;
  final LigarPortao? aoLigarPortao;
  final Future<void> Function(BuildContext context)? aoLigarPortaria;

  const HistoricoInterfonePage({
    super.key,
    required this.idApartamento,
    this.unidade,
    this.agora = DateTime.now,
    this.aoLigarPortao,
    this.aoLigarPortaria,
  });

  @override
  State<HistoricoInterfonePage> createState() => _HistoricoInterfonePageState();
}

class _HistoricoInterfonePageState extends State<HistoricoInterfonePage> {
  List<ItemHistoricoInterfone>? _itens;
  PainelInterfone? _painel;
  bool _carregando = true;
  bool _ligando = false;
  FiltroInterfone _filtro = FiltroInterfone.todas;

  /// Pedidos sendo respondidos (trava o toque duplo).
  final Set<int> _respondendo = {};

  @override
  void initState() {
    super.initState();
    // Abriu a tela: as não atendidas foram vistas.
    unawaited(InterfoneApi.marcarVisto(widget.idApartamento));
    _carregar();
  }

  Future<void> _carregar() async {
    setState(() => _carregando = true);
    final r = await Future.wait<Object?>([
      InterfoneApi.historico(widget.idApartamento),
      InterfoneApi.painel(widget.idApartamento),
    ]);
    if (!mounted) return;
    setState(() {
      _itens = r[0] as List<ItemHistoricoInterfone>?;
      _painel = r[1] as PainelInterfone?;
      _carregando = false;
    });
  }

  Future<void> _ligarPortaria() async {
    if (_ligando) return;
    setState(() => _ligando = true);
    final f = widget.aoLigarPortaria;
    if (f != null) {
      await f(context);
    } else {
      await ligarParaPortaria(context, widget.idApartamento, unidade: widget.unidade);
    }
    if (mounted) setState(() => _ligando = false);
  }

  Future<void> _ligarPortao(FacialPainel facial) async {
    if (_ligando) return;
    setState(() => _ligando = true);
    await _ligarPortaoCom(context, facial);
    if (mounted) setState(() => _ligando = false);
  }

  Future<void> _ligarPortaoCom(BuildContext ctx, FacialPainel facial) async {
    final f = widget.aoLigarPortao;
    if (f != null) return f(ctx, facial);
    await ligarParaPortao(ctx, widget.idApartamento,
        idFacial: facial.id, nomeFacial: facial.nome, unidade: widget.unidade);
  }

  Future<void> _responder(PendentePainel p, String decisao) async {
    if (_respondendo.contains(p.idPedido)) return;
    setState(() => _respondendo.add(p.idPedido));
    final messenger = ScaffoldMessenger.maybeOf(context);
    String texto;
    try {
      final r = await InterfoneApi.responderPedido(p.idPedido, decisao);
      texto = decisao == 'negar'
          ? 'Entrada negada'
          : (avisoDoCadastroRecusado(r) ?? (r.portaoAberto ? 'Portão aberto' : 'Entrada autorizada'));
    } on PedidoPortaoErro catch (e) {
      texto = e.motivo == 'pedido_respondido'
          ? 'Este pedido já foi respondido.'
          : e.motivo == 'pedido_expirado'
              ? 'Este pedido expirou.'
              : 'Não foi possível responder. Tente de novo.';
    }
    if (!mounted) return;
    setState(() => _respondendo.remove(p.idPedido));
    messenger?.showSnackBar(SnackBar(content: Text(texto)));
    unawaited(_carregar());
  }

  Future<void> _abrirPedido(PendentePainel p) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => PedidoPortaoPage(id: p.idPedido, inicial: p.comoPedido()),
    ));
    if (mounted) unawaited(_carregar());
  }

  Future<void> _abrirDetalhe(ItemHistoricoInterfone item) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => DetalheChamadaInterfonePage(
        idApartamento: widget.idApartamento,
        inicial: item,
        faciais: _painel?.faciais ?? const [],
        aoLigarPortao: _ligarPortaoCom,
      ),
    ));
  }

  void _abrirPreferencias() {
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const NotificationSettingsPage()));
  }

  @override
  Widget build(BuildContext context) {
    final painel = _painel;
    return AppScaffold(
      title: 'Interfone',
      actions: [
        IconButton(
          key: const Key('interfone-preferencias'),
          tooltip: 'Preferências do interfone',
          icon: Icon(PhosphorIcons.gearSix, color: AppColors.textPrimary(context)),
          onPressed: _abrirPreferencias,
        ),
      ],
      body: RefreshIndicator(
        onRefresh: _carregar,
        child: ListView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          children: [
            if (painel != null) ..._topoAoVivo(context, painel),
            _botaoPortaria(painel),
            AppSpacing.gapXxl,
            Text('Chamadas dos últimos 30 dias'.toUpperCase(), style: AppTypography.section(context)),
            AppSpacing.gapMd,
            _filtros(),
            AppSpacing.gapLg,
            ..._conteudo(context),
          ],
        ),
      ),
    );
  }

  List<Widget> _topoAoVivo(BuildContext context, PainelInterfone painel) {
    if (painel.pendentes.isNotEmpty) {
      return [
        for (final p in painel.pendentes) ...[
          CardPendenteInterfone(
            pendente: p,
            respondendo: _respondendo.contains(p.idPedido),
            aoAutorizar: () => _responder(p, 'autorizar'),
            aoNegar: () => _responder(p, 'negar'),
            aoTocar: () => _abrirPedido(p),
          ),
          AppSpacing.gapMd,
        ],
      ];
    }
    if (painel.faciais.isEmpty) return const [];
    return [
      for (final f in painel.faciais) ...[
        BlocoFacialInterfone(facial: f, ligando: _ligando, aoVerPortao: () => _ligarPortao(f)),
        AppSpacing.gapMd,
      ],
    ];
  }

  Widget _botaoPortaria(PainelInterfone? painel) {
    final offline = painel != null && !painel.portariaOnline;
    return AppButton(
      label: offline ? 'Portaria offline' : 'Ligar para a portaria',
      icon: offline ? PhosphorIcons.phoneSlash : PhosphorIcons.phoneOutgoing,
      variant: AppButtonVariant.secondary,
      fullWidth: true,
      loading: _ligando && !offline,
      onPressed: offline ? null : _ligarPortaria,
    );
  }

  Widget _filtros() {
    const rotulos = {
      FiltroInterfone.todas: 'Todas',
      FiltroInterfone.visitantes: 'Visitantes',
      FiltroInterfone.entregas: 'Entregas',
      FiltroInterfone.portaria: 'Portaria',
    };
    // Uma linha que rola na horizontal, como em Eventos de Acesso (no Wrap o chip esticava e os
    // quatro filtros ficavam empilhados, ocupando meia tela).
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final e in rotulos.entries) ...[
            if (e.key != FiltroInterfone.todas) const SizedBox(width: AppSpacing.sm),
            AppFiltroChip(
              label: e.value,
              selected: _filtro == e.key,
              onTap: () => setState(() => _filtro = e.key),
            ),
          ],
        ],
      ),
    );
  }

  String _rotuloDoDia(DateTime diaBrasilia) {
    final hoje = agoraBrasilia(widget.agora());
    final h = DateTime(hoje.year, hoje.month, hoje.day);
    final d = DateTime(diaBrasilia.year, diaBrasilia.month, diaBrasilia.day);
    final dias = h.difference(d).inDays;
    if (dias == 0) return 'Hoje';
    if (dias == 1) return 'Ontem';
    return DateFormat('dd/MM').format(d);
  }

  List<Widget> _conteudo(BuildContext context) {
    if (_carregando && _itens == null) {
      return [
        Padding(
          padding: const EdgeInsets.all(AppSpacing.xxl),
          child: Center(child: CircularProgressIndicator(color: AppColors.primary)),
        ),
      ];
    }
    final itens = _itens;
    if (itens == null) {
      return [
        Text('Não foi possível carregar as chamadas.', style: AppTypography.bodySecondary(context)),
        AppSpacing.gapMd,
        AppButton(label: 'Tentar de novo', variant: AppButtonVariant.secondary, onPressed: _carregar),
      ];
    }
    final visiveis = itens.where((i) => passaNoFiltro(i, _filtro)).toList();
    if (visiveis.isEmpty) {
      return [
        Text(
          itens.isEmpty ? 'Nenhuma chamada nos últimos 30 dias.' : 'Nenhuma chamada neste filtro.',
          style: AppTypography.bodySecondary(context),
        ),
      ];
    }
    final out = <Widget>[];
    String? diaAtual;
    for (final item in visiveis) {
      final inicio = item.inicio;
      final dia = inicio == null ? 'Sem data' : _rotuloDoDia(agoraBrasilia(inicio));
      if (dia != diaAtual) {
        if (diaAtual != null) out.add(AppSpacing.gapMd);
        out.add(Padding(
          padding: const EdgeInsets.only(bottom: AppSpacing.sm),
          child: Text(dia.toUpperCase(), style: AppTypography.label(context).copyWith(color: AppColors.textSecondary(context))),
        ));
        diaAtual = dia;
      }
      out.add(LinhaChamadaInterfone(item: item, onTap: () => _abrirDetalhe(item)));
      out.add(const SizedBox(height: 1));
    }
    return out;
  }
}

/// Uma chamada na lista: foto ou ícone da origem sobre a faixa na cor do
/// estado, o estado no selo, o título (nome do visitante ou o tipo), a hora
/// e "Portão aberto hh:mm".
class LinhaChamadaInterfone extends StatelessWidget {
  final ItemHistoricoInterfone item;
  final VoidCallback? onTap;

  const LinhaChamadaInterfone({super.key, required this.item, this.onTap});

  @override
  Widget build(BuildContext context) {
    final origem = origemDoItem(item);
    final tom = corDoTom(context, tomDoItem(item));
    final inicio = item.inicio;
    final aberta = item.portaAbertaEm;
    final detalhe = <String>[
      [if (inicio != null) horaBrasilia(inicio), rotuloDaOrigem(origem), if (item.empresa != null) item.empresa!]
          .join(' · '),
      if (aberta != null)
        'Portão aberto ${horaBrasilia(aberta)}'
      else if (item.portaAberta)
        'Portão aberto',
    ];
    final icone = Padding(
      padding: const EdgeInsets.only(left: 22),
      child: Align(
        alignment: Alignment.centerLeft,
        child: Icon(iconeDaOrigem(origem), size: 26, color: tom),
      ),
    );
    final foto = item.fotoUrl;
    return LinhaFaixa(
      tom: tom,
      selo: estadoDoItem(item),
      titulo: tituloDoItem(item),
      linhas: detalhe,
      onTap: onTap,
      esquerda: foto == null
          ? icone
          : ShaderMask(
              blendMode: BlendMode.dstIn,
              shaderCallback: (r) => const LinearGradient(
                colors: [Colors.white, Colors.white, Colors.transparent],
                stops: [0, 0.3, 1],
              ).createShader(r),
              child: Image.network(foto, fit: BoxFit.cover, errorBuilder: (_, __, ___) => icone),
            ),
    );
  }
}

/// Pedido pendente no topo: foto, nome, tipo/empresa e Autorizar/Negar.
class CardPendenteInterfone extends StatelessWidget {
  final PendentePainel pendente;
  final bool respondendo;
  final VoidCallback aoAutorizar;
  final VoidCallback aoNegar;
  final VoidCallback? aoTocar;

  const CardPendenteInterfone({
    super.key,
    required this.pendente,
    required this.aoAutorizar,
    required this.aoNegar,
    this.respondendo = false,
    this.aoTocar,
  });

  static const double _foto = 72;

  @override
  Widget build(BuildContext context) {
    final p = pendente;
    final tipo = rotuloDoTipoDoPedido(p.tipo);
    final sub = [if (tipo.isNotEmpty) tipo, if (p.empresa != null) p.empresa!].join(' · ');
    final icone = Icon(p.tipo == 'entrega' ? PhosphorIcons.package : PhosphorIcons.user,
        size: 28, color: AppColors.textTertiary(context));
    return Material(
      color: AppColors.surface(context),
      shape: Border.all(color: AppColors.signalWarn(context)),
      child: InkWell(
        onTap: aoTocar,
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: _foto,
                    height: _foto,
                    alignment: Alignment.center,
                    color: AppColors.surfaceElevated(context),
                    child: p.fotoUrl == null
                        ? icone
                        : Image.network(p.fotoUrl!,
                            width: _foto, height: _foto, fit: BoxFit.cover, errorBuilder: (_, __, ___) => icone),
                  ),
                  AppSpacing.gapMd,
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const AppDot(signal: AppSignal.warn),
                            AppSpacing.gapSm,
                            Flexible(
                              child: Text(
                                'AGUARDANDO VOCÊ',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppTypography.label(context).copyWith(color: AppColors.signalWarn(context)),
                              ),
                            ),
                          ],
                        ),
                        AppSpacing.gapXs,
                        Text(
                          p.nome ?? 'Visitante no portão',
                          style: AppTypography.strong(context),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        if (sub.isNotEmpty)
                          Text(sub,
                              style: AppTypography.bodySecondary(context), maxLines: 2, overflow: TextOverflow.ellipsis),
                        if (p.criadoEm != null)
                          Text(horaBrasilia(p.criadoEm!), style: AppTypography.tiny(context)),
                      ],
                    ),
                  ),
                ],
              ),
              AppSpacing.gapMd,
              Row(
                children: [
                  Expanded(
                    child: AppButton(
                      label: 'Negar',
                      variant: AppButtonVariant.secondary,
                      fullWidth: true,
                      onPressed: respondendo ? null : aoNegar,
                    ),
                  ),
                  AppSpacing.gapSm,
                  Expanded(
                    child: AppButton(
                      label: 'Autorizar',
                      fullWidth: true,
                      loading: respondendo,
                      onPressed: respondendo ? null : aoAutorizar,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Facial do condomínio no topo: nome, Conectado/Desconectado e "Ver portão".
class BlocoFacialInterfone extends StatelessWidget {
  final FacialPainel facial;
  final bool ligando;
  final VoidCallback aoVerPortao;

  const BlocoFacialInterfone({super.key, required this.facial, required this.aoVerPortao, this.ligando = false});

  @override
  Widget build(BuildContext context) {
    final sinal = facial.conectado ? AppSignal.ok : AppSignal.danger;
    final status = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        AppDot(signal: sinal),
        AppSpacing.gapSm,
        Text(facial.conectado ? 'Conectado' : 'Desconectado',
            style: AppTypography.tiny(context).copyWith(color: AppDot.colorOf(context, sinal))),
      ],
    );
    final botao = AppButton(
      label: 'Ver portão',
      icon: PhosphorIcons.videoCamera,
      fullWidth: true,
      onPressed: facial.conectado && !ligando ? aoVerPortao : null,
    );
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: AppColors.border(context)),
      ),
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Builder(builder: (context) {
        final info = Row(
          children: [
            Container(
              width: 40,
              height: 40,
              alignment: Alignment.center,
              decoration: BoxDecoration(border: Border.all(color: AppColors.brand, width: 1.5)),
              child: Icon(PhosphorIcons.door, size: 20, color: AppColors.textPrimary(context)),
            ),
            AppSpacing.gapMd,
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(facial.nome, style: AppTypography.strong(context), maxLines: 2, overflow: TextOverflow.ellipsis),
                  status,
                ],
              ),
            ),
          ],
        );
        // O botão embaixo, na largura toda: cabe em qualquer tela.
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [info, AppSpacing.gapMd, botao],
        );
      }),
    );
  }
}
