import 'package:click/pages/shared/interfone/historico_interfone.dart';
import 'package:click/pages/shared/visitantes/new_visitante.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/hora_brasilia.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/visitantes_presenca.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// "65" -> "1 min 05 s"; "42" -> "42 s".
String duracaoLegivel(int segundos) {
  if (segundos < 60) return '$segundos s';
  final m = segundos ~/ 60;
  final s = (segundos % 60).toString().padLeft(2, '0');
  return '$m min $s s';
}

/// Rótulos genéricos que a API manda no `titulo` quando não sabe o nome
/// (não viram nome no cadastro).
const Set<String> _titulosGenericos = {
  'portão', 'portaria', 'portão (você ligou)', 'entrega', 'entregador', 'visitante',
  'interfone do portão', 'a portaria ligou', 'ligação para a portaria', 'chamada',
};

/// Nome para pré-preencher o "Cadastrar visitante": o título, menos quando é
/// só um rótulo ("Entrega", "Visitante"...).
String? nomeParaCadastro(String? titulo) {
  final t = titulo?.trim();
  if (t == null || t.isEmpty || _titulosGenericos.contains(t.toLowerCase())) return null;
  return t;
}

/// O facial para "Ligar para o portão" do detalhe: o da chamada (pelo nome)
/// se estiver conectado; senão o primeiro conectado. Null: nenhum.
FacialPainel? facialParaLigar(List<FacialPainel> faciais, String? facialNome) {
  final conectados = faciais.where((f) => f.conectado).toList();
  if (conectados.isEmpty) return null;
  for (final f in conectados) {
    if (facialNome != null && f.nome == facialNome) return f;
  }
  return conectados.first;
}

/// Detalhe de uma chamada do interfone: foto grande, nome, motivo/empresa,
/// quem atendeu, duração, portão aberto por/hora e os atalhos "Ver
/// cadastro", "Cadastrar visitante" e "Ligar para o portão". Sem a rota nova
/// (API antiga), mostra o que veio na lista.
class DetalheChamadaInterfonePage extends StatefulWidget {
  final int idApartamento;
  final ItemHistoricoInterfone inicial;

  /// Faciais do painel (para "Ligar para o portão"). Vazio: sem o botão.
  final List<FacialPainel> faciais;
  final LigarPortao aoLigarPortao;

  const DetalheChamadaInterfonePage({
    super.key,
    required this.idApartamento,
    required this.inicial,
    required this.aoLigarPortao,
    this.faciais = const [],
  });

  @override
  State<DetalheChamadaInterfonePage> createState() => _DetalheChamadaInterfonePageState();
}

class _DetalheChamadaInterfonePageState extends State<DetalheChamadaInterfonePage> {
  late ItemHistoricoInterfone _item = widget.inicial;
  bool _ligando = false;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  Future<void> _carregar() async {
    final d = await InterfoneApi.detalhe(widget.inicial.id, widget.idApartamento);
    if (!mounted || d == null) return;
    setState(() => _item = d);
  }

  bool get _podeVerCadastro =>
      _item.idVisita != null && podeEditarVisitante(userType: getUserType(), canManage: true);

  void _verCadastro() {
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => NewVisitante(isEdit: true, myId: _item.idVisita),
    ));
  }

  void _cadastrar() {
    // Só o nome: o rosto do facial não vai sem o visitante autorizar.
    final nome = nomeParaCadastro(_item.titulo);
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => NewVisitante(isEdit: false, reUseData: {if (nome != null) 'nome': nome}),
    ));
  }

  Future<void> _ligar(FacialPainel f) async {
    if (_ligando) return;
    setState(() => _ligando = true);
    await widget.aoLigarPortao(context, f);
    if (mounted) setState(() => _ligando = false);
  }

  @override
  Widget build(BuildContext context) {
    final i = _item;
    final origem = origemDoItem(i);
    final tom = tomDoItem(i);
    final inicio = i.inicio;
    final aberta = i.portaAbertaEm;
    final facial = facialParaLigar(widget.faciais, i.facialNome);
    final quando = inicio == null ? null : DateFormat("dd/MM 'às' HH:mm").format(agoraBrasilia(inicio));
    final portaoAberto = aberta != null
        ? [if (i.portaAbertaPorNome != null) i.portaAbertaPorNome!, horaBrasilia(aberta)].join(' · ')
        : (i.portaAberta ? (i.portaAbertaPorNome ?? 'Sim') : null);

    return AppScaffold(
      title: 'Chamada',
      body: LayoutBuilder(
        builder: (context, c) => ListView(
          children: [
            SizedBox(
              height: (c.maxWidth * 0.75).clamp(160.0, 420.0),
              child: _foto(context, i.fotoUrl, origem),
            ),
            Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      AppDot(signal: tom == 'ok' ? AppSignal.ok : (tom == 'alerta' ? AppSignal.danger : AppSignal.neutral)),
                      AppSpacing.gapSm,
                      Flexible(
                        child: Text(
                          estadoDoItem(i).toUpperCase(),
                          style: AppTypography.label(context).copyWith(color: corDoTom(context, tom)),
                        ),
                      ),
                    ],
                  ),
                  AppSpacing.gapSm,
                  Text(tituloDoItem(i), style: AppTypography.title(context)),
                  AppSpacing.gapXs,
                  Text(
                    [rotuloDaOrigem(origem), if (quando != null) quando].join(' · '),
                    style: AppTypography.bodySecondary(context),
                  ),
                  AppSpacing.gapLg,
                  if (i.motivo != null) _Info(rotulo: 'Motivo', valor: i.motivo!),
                  if (i.empresa != null) _Info(rotulo: 'Empresa', valor: i.empresa!),
                  if (i.facialNome != null) _Info(rotulo: 'Portão', valor: i.facialNome!),
                  if (i.atendidaPorNome != null) _Info(rotulo: 'Quem atendeu', valor: i.atendidaPorNome!),
                  if (i.duracaoS != null && i.duracaoS! > 0) _Info(rotulo: 'Duração', valor: duracaoLegivel(i.duracaoS!)),
                  if (portaoAberto != null) _Info(rotulo: 'Portão aberto', valor: portaoAberto),
                  AppSpacing.gapLg,
                  if (_podeVerCadastro) ...[
                    AppButton(
                      label: 'Ver cadastro',
                      icon: PhosphorIcons.identificationCard,
                      variant: AppButtonVariant.secondary,
                      fullWidth: true,
                      onPressed: _verCadastro,
                    ),
                    AppSpacing.gapSm,
                  ],
                  if (i.podeCadastrar && i.idVisita == null) ...[
                    AppButton(
                      label: 'Cadastrar visitante',
                      icon: PhosphorIcons.userPlus,
                      variant: AppButtonVariant.secondary,
                      fullWidth: true,
                      onPressed: _cadastrar,
                    ),
                    AppSpacing.gapSm,
                  ],
                  if (facial != null)
                    AppButton(
                      label: 'Ligar para o portão',
                      icon: PhosphorIcons.videoCamera,
                      fullWidth: true,
                      loading: _ligando,
                      onPressed: () => _ligar(facial),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _foto(BuildContext context, String? url, String origem) {
    final icone = ColoredBox(
      color: AppColors.surfaceElevated(context),
      child: Center(child: Icon(iconeDaOrigem(origem), size: 56, color: AppColors.textTertiary(context))),
    );
    if (url == null) return icone;
    return Image.network(url, fit: BoxFit.cover, errorBuilder: (_, __, ___) => icone);
  }
}

class _Info extends StatelessWidget {
  final String rotulo;
  final String valor;
  const _Info({required this.rotulo, required this.valor});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
      decoration: BoxDecoration(border: Border(bottom: BorderSide(color: AppColors.border(context)))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(rotulo.toUpperCase(), style: AppTypography.label(context).copyWith(color: AppColors.textTertiary(context))),
          AppSpacing.gapXs,
          Text(valor, style: AppTypography.body(context)),
        ],
      ),
    );
  }
}
