import 'dart:convert';
import 'dart:io';
import 'dart:typed_data' show BytesBuilder;

import 'package:click/controllers/controller_generic.dart';
import 'package:click/pages/shared/comunicados/comunicado_helpers.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/utils.dart';
import 'package:click/utils/validacao_formularios.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_input.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/app_segmented_control.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class NewComunicado extends StatefulWidget {
  const NewComunicado({super.key, required this.isEdit, this.myId});
  final bool isEdit;
  final int? myId;

  static const chaveExigirCiencia = Key('comunicado-exigir-ciencia');
  static const chaveAdicionarAnexo = Key('comunicado-adicionar-anexo');

  @override
  _NewComunicadoPageState createState() => _NewComunicadoPageState();
}

/// Anexo no formulário: já gravado (url assinada que a API devolveu) ou novo (arquivo escolhido).
class _AnexoForm {
  final String? url;
  final PlatformFile? arquivo;
  final String nome;
  const _AnexoForm.gravado(String this.url, this.nome) : arquivo = null;
  _AnexoForm.novo(PlatformFile this.arquivo)
      : url = null,
        nome = arquivo.name;
  int get bytesNovos => arquivo?.size ?? 0;
}

class _NewComunicadoPageState extends State<NewComunicado> {
  bool _isLoading = false;
  final txtTitulo = TextEditingController();
  final txtDescricao = TextEditingController();

  AlvoComunicado _alvo = AlvoComunicado.todos;
  final Set<String> _blocos = {};
  final Set<int> _unidades = {};
  bool _exigeCiencia = false;
  final List<_AnexoForm> _anexos = [];

  /// Bytes já lidos: na web o fluxo do seletor só se lê uma vez; um segundo Salvar reaproveita.
  final Map<PlatformFile, List<int>> _bytesLidos = {};

  // Na edição, recorte e anexos só vão no corpo quando mexidos.
  bool _recorteMexido = false;
  bool _anexosMexidos = false;

  bool _carregandoDestinos = true;
  String? _erroDestinos;
  List<String> _blocosDisp = const [];
  List<UnidadeDestino> _unidadesDisp = const [];

  @override
  void initState() {
    super.initState();
    _carregarDestinos();
    if (widget.isEdit) load();
  }

  @override
  void dispose() {
    txtTitulo.dispose();
    txtDescricao.dispose();
    super.dispose();
  }

  Future<void> _carregarDestinos() async {
    if (mounted) setState(() => _carregandoDestinos = true);
    final r = await apiDestinosComunicado();
    if (!mounted) return;
    setState(() {
      _carregandoDestinos = false;
      _erroDestinos = r.erro;
      _blocosDisp = r.blocos;
      _unidadesDisp = r.unidades;
    });
  }

  Future<void> load() async {
    _setLoading(true);
    final obj = await apiGetDetails("comunicados", widget.myId!);
    if (!mounted) return;
    if (obj != null) {
      txtTitulo.text = obj["titulo"] ?? '';
      txtDescricao.text = obj["descricao"] ?? '';
      _alvo = alvoDaApi(obj['alvo']);
      _blocos
        ..clear()
        ..addAll(blocosOferecidos(obj['blocos']));
      _unidades
        ..clear()
        ..addAll((obj['unidades'] is List ? obj['unidades'] as List : const [])
            .map((u) => u is int ? u : int.tryParse('$u') ?? 0)
            .where((u) => u > 0));
      _exigeCiencia = exigeCiencia(obj);
      final urls = anexosDaString(obj['anexos']);
      _anexos
        ..clear()
        ..addAll([for (var i = 0; i < urls.length; i++) _AnexoForm.gravado(urls[i], nomeDoAnexo(urls[i], i))]);
    }
    _setLoading(false);
  }

  /// Bytes do arquivo escolhido: na memória, no fluxo (web) ou do disco.
  Future<List<int>?> _lerBytes(PlatformFile f) async {
    if (f.bytes != null) return f.bytes;
    final fluxo = f.readStream;
    if (fluxo != null) {
      final todos = BytesBuilder(copy: false);
      await for (final parte in fluxo) {
        todos.add(parte);
      }
      return todos.takeBytes();
    }
    if (!kIsWeb && f.path != null) return File(f.path!).readAsBytes();
    return null;
  }

  String _dataUrl(PlatformFile f, List<int> bytes) {
    final mime = detectarMime(bytes, mimeDoAnexo(f.name) ?? 'application/pdf');
    return 'data:$mime;base64,${base64Encode(bytes)}';
  }

  Future<void> _adicionarAnexos() async {
    if (_anexos.length >= kMaxAnexosComunicado) {
      displayMessage(context, getText('alert_ops'), kMsgMaxAnexos);
      return;
    }
    FilePickerResult? result;
    try {
      result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: kExtensoesAnexoComunicado,
        allowMultiple: true,
        // Web: não carrega os bytes só para conferir o tamanho; lê pelo fluxo ao salvar.
        withData: false,
        withReadStream: kIsWeb,
      );
    } catch (_) {
      if (mounted) displayMessage(context, getText('alert_error'), 'Não foi possível abrir os arquivos.');
      return;
    }
    if (result == null || result.files.isEmpty || !mounted) return;
    final escolhidos = result.files;
    if (kIsWeb && escolhidos.any((f) => f.size <= 0)) {
      // O seletor da web não deu o tamanho antes de carregar: confere depois de ler (ao salvar).
      debugPrint('comunicado: tamanho do anexo desconhecido antes de ler; conferência adiada para o envio');
    }
    final bytesNovos = _anexos.fold<int>(0, (s, a) => s + a.bytesNovos);
    final erro = conferirAnexosEscolhidos(
      [for (final f in escolhidos) (nome: f.name, bytes: f.size)],
      _anexos.length,
      bytesNovos,
    );
    if (erro != null) {
      displayMessage(context, getText('alert_ops'), erro);
      return;
    }
    setState(() {
      _anexos.addAll(escolhidos.map(_AnexoForm.novo));
      _anexosMexidos = true;
    });
  }

  void _removerAnexo(int i) => setState(() {
        _anexos.removeAt(i);
        _anexosMexidos = true;
      });

  void _mudarAlvo(AlvoComunicado alvo) => setState(() {
        _alvo = alvo;
        _recorteMexido = true;
      });

  Future<void> save() async {
    final erro = validarComunicado(titulo: txtTitulo.text, descricao: txtDescricao.text);
    if (erro != null) {
      displayMessage(context, getText('alert_ops'), erro);
      return;
    }
    final incluirRecorte = !widget.isEdit || _recorteMexido;
    if (incluirRecorte) {
      final erroDest = conferirDestinatarios(_alvo, _blocos.toList(), _unidades.toList());
      if (erroDest != null) {
        displayMessage(context, getText('alert_ops'), erroDest);
        return;
      }
    }
    final incluirAnexos = !widget.isEdit || _anexosMexidos;
    try {
      _setLoading(true);
      final docs = <String>[];
      if (incluirAnexos) {
        var somaLida = 0;
        for (final a in _anexos) {
          if (a.url != null) {
            docs.add(a.url!);
            continue;
          }
          final bytes = _bytesLidos[a.arquivo!] ?? await _lerBytes(a.arquivo!);
          if (bytes != null) _bytesLidos[a.arquivo!] = bytes;
          if (bytes == null) {
            if (mounted) displayMessage(context, getText('alert_error'), 'Não foi possível ler o anexo ${a.nome}.');
            return;
          }
          // Cobre o arquivo cujo tamanho não veio do seletor (web): recusa com a mesma mensagem.
          final erroTam = erroTamanhoLido(bytes.length, somaLida);
          if (erroTam != null) {
            if (mounted) displayMessage(context, getText('alert_ops'), erroTam);
            return;
          }
          somaLida += bytes.length;
          docs.add(_dataUrl(a.arquivo!, bytes));
        }
      }
      final payload = montarPayloadComunicado(
        id: widget.myId,
        titulo: txtTitulo.text,
        descricao: txtDescricao.text,
        alvo: _alvo,
        blocos: _blocos.toList(),
        unidades: _unidades.toList(),
        exigeCiencia: _exigeCiencia,
        docs: docs,
        incluirRecorte: incluirRecorte,
        incluirAnexos: incluirAnexos,
      );
      final res = await apiSaveObjectResultado("comunicados", "comunicado", payload, isEdit: widget.isEdit);
      if (!mounted) return;
      if (res.ok) {
        Navigator.of(context).pop(true);
      } else {
        displayMessage(context, getText('alert_error'), res.mensagemOu(getText('alert_generic_error')));
      }
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      _setLoading(false);
    }
  }

  Future<void> delete() async {
    final choice = await showConfirmDialog(context);
    if (choice != true) return;
    _setLoading(true);
    final res = await apiDeleteObject('comunicados', widget.myId!);
    _setLoading(false);
    if (res) {
      if (mounted) { Navigator.of(context).pop(true); Navigator.of(context).pop(true); }
    } else {
      if (mounted) displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    }
  }

  void _setLoading(bool v) { if (mounted) setState(() => _isLoading = v); }

  Future<void> _escolherUnidades() async {
    final escolhidas = await showModalBottomSheet<Set<int>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.surface(context),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
      builder: (_) => _EscolherUnidadesSheet(unidades: _unidadesDisp, iniciais: _unidades),
    );
    if (escolhidas != null && mounted) {
      setState(() {
        _unidades
          ..clear()
          ..addAll(escolhidas);
        _recorteMexido = true;
      });
    }
  }

  Widget _secao(String texto) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
        child: Text(texto, style: AppTypography.captionMedium(context).copyWith(color: AppColors.primary)),
      );

  Widget _destinatarios() {
    const alvos = [AlvoComunicado.todos, AlvoComunicado.blocos, AlvoComunicado.unidades];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _secao('Para quem'),
        AppSegmentedControl(
          segments: const [
            AppSegment(label: 'Todo o condomínio'),
            AppSegment(label: 'Blocos'),
            AppSegment(label: 'Unidades'),
          ],
          selectedIndex: alvos.indexOf(_alvo),
          onChanged: (i) {
            if (!_isLoading) _mudarAlvo(alvos[i]);
          },
        ),
        const SizedBox(height: AppSpacing.md),
        if (_alvo != AlvoComunicado.todos && _carregandoDestinos)
          const Center(child: Padding(padding: EdgeInsets.all(AppSpacing.md), child: CircularProgressIndicator()))
        else if (_alvo != AlvoComunicado.todos && _erroDestinos != null)
          Row(
            children: [
              Expanded(child: Text(_erroDestinos!, style: AppTypography.caption(context))),
              TextButton(onPressed: _carregarDestinos, child: const Text('Tentar de novo')),
            ],
          )
        else if (_alvo == AlvoComunicado.blocos)
          _seletorBlocos()
        else if (_alvo == AlvoComunicado.unidades)
          _seletorUnidades(),
      ],
    );
  }

  Widget _seletorBlocos() {
    // Gravados que sumiram do cadastro continuam visíveis para poder tirar.
    final opcoes = [..._blocosDisp, ..._blocos.where((b) => !_blocosDisp.contains(b))];
    if (opcoes.isEmpty) {
      return Text('Este condomínio não tem blocos cadastrados.', style: AppTypography.caption(context));
    }
    return Wrap(
      spacing: AppSpacing.sm,
      runSpacing: AppSpacing.sm,
      children: [
        for (final b in opcoes)
          FilterChip(
            label: Text('Bloco $b'),
            selected: _blocos.contains(b),
            selectedColor: AppColors.brand,
            checkmarkColor: AppColors.onBrand,
            labelStyle: AppTypography.caption(context).copyWith(
              color: _blocos.contains(b) ? AppColors.onBrand : AppColors.textPrimary(context),
              fontWeight: FontWeight.w600,
            ),
            shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
            onSelected: _isLoading
                ? null
                : (v) => setState(() {
                      if (v) {
                        _blocos.add(b);
                      } else {
                        _blocos.remove(b);
                      }
                      _recorteMexido = true;
                    }),
          ),
      ],
    );
  }

  Widget _seletorUnidades() {
    final n = _unidades.length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          n == 0 ? 'Nenhuma unidade escolhida.' : (n == 1 ? '1 unidade escolhida' : '$n unidades escolhidas'),
          style: AppTypography.caption(context),
        ),
        const SizedBox(height: AppSpacing.sm),
        AppButton(
          label: 'Escolher unidades',
          icon: PhosphorIcons.listChecks,
          variant: AppButtonVariant.secondary,
          onPressed: _isLoading || _unidadesDisp.isEmpty ? null : _escolherUnidades,
        ),
      ],
    );
  }

  Widget _anexosForm() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _secao('${getText('lb_anexos')} (${_anexos.length}/$kMaxAnexosComunicado)'),
        Text('PDF ou imagem, até 10 MB cada.', style: AppTypography.caption(context)),
        const SizedBox(height: AppSpacing.sm),
        for (var i = 0; i < _anexos.length; i++)
          Container(
            margin: const EdgeInsets.only(bottom: 1),
            padding: const EdgeInsets.only(left: AppSpacing.md),
            color: AppColors.surface(context),
            child: Row(
              children: [
                Icon(
                  mimeDoAnexo(_anexos[i].nome) == 'application/pdf' ? PhosphorIcons.filePdf : PhosphorIcons.fileImage,
                  size: 18,
                  color: AppColors.textSecondary(context),
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(_anexos[i].nome,
                      style: AppTypography.body(context), maxLines: 1, overflow: TextOverflow.ellipsis),
                ),
                IconButton(
                  tooltip: 'Remover ${_anexos[i].nome}',
                  icon: Icon(PhosphorIcons.trash, size: 18, color: AppColors.textSecondary(context)),
                  onPressed: _isLoading ? null : () => _removerAnexo(i),
                ),
              ],
            ),
          ),
        const SizedBox(height: AppSpacing.sm),
        AppButton(
          key: NewComunicado.chaveAdicionarAnexo,
          label: 'Adicionar anexo',
          icon: PhosphorIcons.paperclip,
          variant: AppButtonVariant.secondary,
          onPressed: _isLoading || _anexos.length >= kMaxAnexosComunicado ? null : _adicionarAnexos,
        ),
      ],
    );
  }

  Widget _chaveCiencia() {
    return Container(
      padding: const EdgeInsets.all(AppSpacing.md),
      color: AppColors.surface(context),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Exigir ciência', style: AppTypography.bodyMedium(context)),
                const SizedBox(height: 2),
                Text('O morador confirma com "Li e estou ciente".', style: AppTypography.caption(context)),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Switch(
            key: NewComunicado.chaveExigirCiencia,
            value: _exigeCiencia,
            onChanged: _isLoading ? null : (v) => setState(() => _exigeCiencia = v),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: widget.isEdit ? getText('comunicado_nav_edit') : getText('comunicado_nav_new'),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(height: AppSpacing.sm),
            Text(getText('comunicados_infos'), style: AppTypography.captionMedium(context).copyWith(color: AppColors.primary)),
            const SizedBox(height: AppSpacing.lg),
            AppInput(label: getText('lb_titulo'), controller: txtTitulo, prefixIcon: PhosphorIcons.textT),
            const SizedBox(height: AppSpacing.md),
            AppInput(label: getText('lb_descricao'), controller: txtDescricao, maxLines: 6),
            const SizedBox(height: AppSpacing.xl),
            _destinatarios(),
            const SizedBox(height: AppSpacing.xl),
            _anexosForm(),
            const SizedBox(height: AppSpacing.xl),
            _chaveCiencia(),
            const SizedBox(height: AppSpacing.xl),
            AppButton(label: getText('btn_save'), onPressed: _isLoading ? null : save, loading: _isLoading),
            if (widget.isEdit) ...[
              const SizedBox(height: AppSpacing.md),
              AppButton(
                label: getText('btn_delete'),
                onPressed: _isLoading ? null : delete,
                variant: AppButtonVariant.danger,
              ),
            ],
            const SizedBox(height: AppSpacing.xl),
          ],
        ),
      ),
    );
  }
}

/// Folha de escolha das unidades. Dona do controller da busca: descartá-lo logo
/// depois do `await` quebrava a animação de fechar (TextField ainda montado).
class _EscolherUnidadesSheet extends StatefulWidget {
  final List<UnidadeDestino> unidades;
  final Set<int> iniciais;
  const _EscolherUnidadesSheet({required this.unidades, required this.iniciais});

  @override
  State<_EscolherUnidadesSheet> createState() => _EscolherUnidadesSheetState();
}

class _EscolherUnidadesSheetState extends State<_EscolherUnidadesSheet> {
  final _busca = TextEditingController();
  late final Set<int> _escolhidas = Set<int>.from(widget.iniciais);

  @override
  void dispose() {
    _busca.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final visiveis = unidadesVisiveis(widget.unidades, _busca.text);
    final comBusca = _busca.text.trim().isNotEmpty;
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.8,
        child: Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.lg, AppSpacing.lg, AppSpacing.sm),
                child: AppInput(
                  label: 'Buscar unidade',
                  controller: _busca,
                  prefixIcon: PhosphorIcons.magnifyingGlass,
                  onChanged: (_) => setState(() {}),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.lg, 0, AppSpacing.lg, AppSpacing.sm),
                child: Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  children: [
                    AppButton(
                      label: rotuloMarcarTodas(visiveis.length, comBusca: comBusca),
                      size: AppButtonSize.sm,
                      variant: AppButtonVariant.secondary,
                      fullWidth: false,
                      onPressed: visiveis.isEmpty
                          ? null
                          : () => setState(() => _escolhidas.addAll(visiveis.map((u) => u.idApto))),
                    ),
                    AppButton(
                      label: 'Limpar',
                      size: AppButtonSize.sm,
                      variant: AppButtonVariant.secondary,
                      fullWidth: false,
                      onPressed: _escolhidas.isEmpty ? null : () => setState(_escolhidas.clear),
                    ),
                    for (final g in blocosDasUnidades(widget.unidades))
                      AppButton(
                        label: 'Marcar bloco ${g.bloco}',
                        size: AppButtonSize.sm,
                        variant: AppButtonVariant.secondary,
                        fullWidth: false,
                        onPressed: () => setState(() => _escolhidas.addAll(g.ids)),
                      ),
                  ],
                ),
              ),
              Expanded(
                child: visiveis.isEmpty
                    ? Center(child: Text('Nenhuma unidade encontrada.', style: AppTypography.caption(context)))
                    : ListView.builder(
                        itemCount: visiveis.length,
                        itemBuilder: (_, i) {
                          final u = visiveis[i];
                          return CheckboxListTile(
                            value: _escolhidas.contains(u.idApto),
                            title: Text(u.rotulo, style: AppTypography.body(context)),
                            activeColor: AppColors.brand,
                            checkColor: AppColors.onBrand,
                            onChanged: (v) => setState(() {
                              if (v == true) {
                                _escolhidas.add(u.idApto);
                              } else {
                                _escolhidas.remove(u.idApto);
                              }
                            }),
                          );
                        },
                      ),
              ),
              Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: AppButton(
                  label: _escolhidas.length == 1 ? 'Usar 1 unidade' : 'Usar ${_escolhidas.length} unidades',
                  onPressed: () => Navigator.of(context).pop(_escolhidas),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
