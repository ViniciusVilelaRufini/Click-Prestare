import 'package:click/pages/shared/visitantes/avisar_por_voz.dart';
import 'package:click/pages/shared/visitantes/compartilhar_passe.dart';
import 'dart:convert';
import 'dart:io' as io;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:click/controllers/controller_autorizacao_voz.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/controllers/controller_visitantes.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/visitantes_presenca.dart';
import 'package:click/utils/foto_rosto.dart';
import 'package:click/utils/utils.dart';
import 'package:click/widgets/alerts/bottom_sheet_aptos.dart';
import 'package:click/widgets/alerts/modal_cupertino.dart';
import 'package:click/widgets/animations/validation_alert_wrapper.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_input.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';
import '../../singleton.dart';
import 'package:click/utils/hora_brasilia.dart';

String tipoCadastroVisitante({
  String? defaultType,
  bool? isVisitanteExistente,
}) {
  if (defaultType == 'visitante' || defaultType == 'prestador') {
    return defaultType!;
  }
  return isVisitanteExistente == false ? 'prestador' : 'visitante';
}

class NewVisitante extends StatefulWidget {
  final bool isEdit;
  final int? myId;
  final Map<String, dynamic>? reUseData;
  final String? defaultType;

  /// "Preencher falando": devolve o rascunho do aviso do morador, ou null se ele desistiu.
  final Future<RascunhoAutorizacao?> Function(BuildContext) avisarPorVoz;

  const NewVisitante(
      {super.key,
      required this.isEdit,
      this.myId,
      this.reUseData,
      this.defaultType,
      this.avisarPorVoz = abrirAvisarPorVoz});

  @override
  _NewVisitantePageState createState() => _NewVisitantePageState();
}

class _NewVisitantePageState extends State<NewVisitante> {
  final txtNome = TextEditingController();
  final txtDocumento = TextEditingController();
  final txtDataInicio = TextEditingController();
  final txtDataTermino = TextEditingController();
  final txtBloco = TextEditingController();
  final txtApto = TextEditingController();
  final txtObs = TextEditingController();

  // Chaves de scroll para auto-foco nos campos obrigatórios
  final _keyNome = GlobalKey();
  final _keyDataInicio = GlobalKey();
  final _keyDataTermino = GlobalKey();

  // Mensagens de erro com animação de alerta
  String? _erroNome;
  String? _erroDataInicio;
  String? _erroDataTermino;

  var idMyApartment;
  var currentTipo = '';
  // Dias da semana em que o prestador pode entrar (só para prestador).
  List<String> diasSemana = [];
  static const _diasOrdem = [
    {'key': 'seg', 'label': 'Seg'},
    {'key': 'ter', 'label': 'Ter'},
    {'key': 'qua', 'label': 'Qua'},
    {'key': 'qui', 'label': 'Qui'},
    {'key': 'sex', 'label': 'Sex'},
    {'key': 'sab', 'label': 'Sáb'},
    {'key': 'dom', 'label': 'Dom'},
  ];
  dynamic imageFile;
  var imageChanged = false;
  var _isLoading = false;
  var _isSaving = false;
  // Visita que já passou pela portaria é histórico do condomínio: a API
  // recusa a exclusão pelo app, então o botão nem aparece.
  var _jaRegistrada = false;
  var list = [];
  var listBlocos = [];

  @override
  void dispose() {
    txtNome.dispose();
    txtDocumento.dispose();
    txtDataInicio.dispose();
    txtDataTermino.dispose();
    txtBloco.dispose();
    txtApto.dispose();
    txtObs.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    if (widget.isEdit) {
      load();
    } else {
      currentTipo = tipoCadastroVisitante(defaultType: widget.defaultType);
      // Prestador novo já vem com os dias úteis pré-selecionados.
      if (currentTipo == 'prestador')
        diasSemana = ['seg', 'ter', 'qua', 'qui', 'sex'];
      if (widget.reUseData != null) {
        txtNome.text = widget.reUseData!["nome"] ?? "";
        txtDocumento.text =
            widget.reUseData!["doc_identificacao"]?.toString() ?? "";
        txtApto.text = widget.reUseData!["apto"] ?? "";
        txtBloco.text = widget.reUseData!["apto_bloco"] ?? "";
        txtObs.text = widget.reUseData!["observacoes"] ?? "";
        currentTipo = tipoCadastroVisitante(
          defaultType: widget.defaultType,
          isVisitanteExistente: widget.reUseData!["is_visitante"] == 1 ||
              widget.reUseData!["is_visitante"] == true,
        );
        diasSemana = _parseDias(widget.reUseData!["dias_semana"]);
        idMyApartment = widget.reUseData!["apto_id"];
        final rawPhoto =
            widget.reUseData!["foto_pessoa"] ?? widget.reUseData!["photo"];
        imageFile = rawPhoto != null &&
                rawPhoto.toString().isNotEmpty &&
                rawPhoto.toString() != 'null'
            ? rawPhoto.toString()
            : null;
      }
    }
    if (getUserType() == 'morador') {
      txtBloco.text = Singleton.instance.bloco;
      txtApto.text = Singleton.instance.apartamento;
      idMyApartment = Singleton.instance.id_apartamento;
    } else {
      loadListAptos();
    }
  }

  Future<void> load() async {
    try {
      setState(() => _isLoading = true);
      var obj = await apiGetDetails("visitantes", widget.myId!);
      txtNome.text = obj["nome"] ?? "";
      txtDocumento.text = obj["doc_identificacao"]?.toString() ?? "";
      txtDataInicio.text = obj["data_inicio"] ?? "";
      txtDataTermino.text = obj["data_termino"] ?? "";
      txtApto.text = obj["apto"] ?? "";
      txtBloco.text = obj["apto_bloco"] ?? "";
      txtObs.text = obj["observacoes"] ?? "";
      currentTipo = tipoCadastroVisitante(
        defaultType: widget.defaultType,
        isVisitanteExistente:
            obj["is_visitante"] == 1 || obj["is_visitante"] == true,
      );
      diasSemana = _parseDias(obj["dias_semana"]);
      _jaRegistrada = obj['data_entrada'] != null;
      imageFile = obj['photo'] != null && obj['photo'].toString().isNotEmpty
          ? obj['photo']
          : null;
    } catch (e) {
      if (mounted)
        displayMessage(
            context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Só no cadastro novo do morador: no "liberar de novo" o rosto e o documento
  /// na tela são de outra pessoa, e na portaria a unidade é escolhida na lista.
  bool get _podeAvisarPorVoz =>
      !widget.isEdit &&
      widget.reUseData == null &&
      getUserType() == 'morador';

  /// Avisos do rascunho por voz; null = o formulário não veio de um.
  List<String>? _avisosVoz;

  /// O que a última fala escreveu no formulário (ver [_trocarFalado]).
  String? _nomeFalado, _obsFalada;

  /// Falar de novo sem repetir o nome não pode deixar o da pessoa anterior no
  /// formulário. O que o morador digitou à mão fica.
  void _trocarFalado(TextEditingController campo, String? novo, String? anterior) {
    if (novo != null) {
      campo.text = novo;
    } else if (anterior != null && campo.text == anterior) {
      campo.text = '';
    }
  }

  /// Só preenche os campos. Autorizar continua sendo o botão do formulário.
  Future<void> _preencherPorVoz() async {
    final r = await widget.avisarPorVoz(context);
    if (r == null || !mounted) return;
    setState(() {
      final obs = r.parentesco == null ? null : 'Parentesco: ${r.parentesco}';
      _trocarFalado(txtNome, r.nome, _nomeFalado);
      _trocarFalado(txtObs, obs, _obsFalada);
      _nomeFalado = r.nome;
      _obsFalada = obs;
      // Os dois juntos: um término antigo não vale para a chegada nova.
      txtDataInicio.text = r.inicio ?? '';
      txtDataTermino.text = r.termino ?? '';
      if (r.idApartamento != null) {
        idMyApartment = r.idApartamento;
        txtApto.text = r.apto ?? '';
        txtBloco.text = r.bloco ?? '';
      } else {
        idMyApartment = Singleton.instance.id_apartamento;
        txtApto.text = Singleton.instance.apartamento;
        txtBloco.text = Singleton.instance.bloco;
      }
      currentTipo = r.prestador ? 'prestador' : 'visitante';
      // Visita avulsa: quem limita é a data, sem dia da semana marcado.
      diasSemana = [];
      _erroNome = _erroDataInicio = _erroDataTermino = null;
      _avisosVoz = r.avisos;
    });
  }

  Widget _painelVoz() {
    final avisos = _avisosVoz;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        AppButton(
          key: const Key('btn-avisar-por-voz'),
          label: avisos == null ? 'Preencher falando' : 'Falar de novo',
          icon: PhosphorIcons.microphone,
          variant: AppButtonVariant.secondary,
          onPressed: _isSaving ? null : _preencherPorVoz,
        ),
        if (avisos != null)
          Container(
            key: const Key('resumo-voz'),
            width: double.infinity,
            margin: const EdgeInsets.only(top: AppSpacing.md),
            padding: const EdgeInsets.all(AppSpacing.md),
            decoration: BoxDecoration(
              color: AppColors.primary.withValues(alpha: 0.06),
              border: Border.all(
                  color: AppColors.primary.withValues(alpha: 0.2)),
            ),
            child: Text(
              [
                'Preenchi com o seu aviso. Nada foi autorizado ainda: confira e toque em Confirmar autorização.',
                ...avisos.map((a) => '• $a'),
              ].join('\n'),
              style: AppTypography.caption(context),
            ),
          ),
        const SizedBox(height: AppSpacing.xl),
      ],
    );
  }

  Future<void> _selectPhoto() async {
    final res = await getFotoRosto(context);
    if (res != null) {
      imageFile = res.arquivo;
      imageChanged = true;
      setState(() {});
    }
  }

  Future<void> loadListAptos() async {
    try {
      setState(() => _isLoading = true);
      var aptos = await apiGetAll("apartamentos");
      list = aptos;
      listBlocos.clear();
      for (var item in list) {
        if (!listBlocos.contains(item['bloco'])) listBlocos.add(item['bloco']);
      }
    } catch (e) {
      if (mounted)
        displayMessage(
            context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> save() async {
    try {
      // Sem janela de validade, o PIN/QR da portaria nunca expira: isExpired
      // na lista depende de data_termino, e nulo ali vira crachá permanente.
      final inicio = convertStringToDateTimeFormat(txtDataInicio.text.trim());
      final termino = convertStringToDateTimeFormat(txtDataTermino.text.trim());
      final validacao = validarCamposVisitanteDetalhado(
        prestador: currentTipo == 'prestador',
        nome: txtNome.text,
        inicio: inicio,
        termino: termino,
      );

      if (!validacao.isValid) {
        setState(() {
          _erroNome = validacao.erroNome != null
              ? getText(validacao.erroNome!)
              : null;
          _erroDataInicio = validacao.erroInicio != null
              ? getText(validacao.erroInicio!)
              : null;
          _erroDataTermino = validacao.erroTermino != null
              ? getText(validacao.erroTermino!)
              : null;
        });

        // Rola até o primeiro campo obrigatório em falta
        if (_erroNome != null) {
          ValidationAlertWrapper.scrollTo(_keyNome);
        } else if (_erroDataInicio != null) {
          ValidationAlertWrapper.scrollTo(_keyDataInicio);
        } else if (_erroDataTermino != null) {
          ValidationAlertWrapper.scrollTo(_keyDataTermino);
        }

        if (mounted) {
          ValidationAlertWrapper.showErrorSnackBar(
            context,
            'Preencha os campos obrigatórios destacados.',
          );
        }
        return;
      }

      setState(() {
        _erroNome = null;
        _erroDataInicio = null;
        _erroDataTermino = null;
      });

      var visitante = VisitanteModel(
        id: widget.myId ?? -1,
        id_anterior: widget.reUseData?['id'] is int
            ? widget.reUseData!['id']
            : int.tryParse(widget.reUseData?['id']?.toString() ?? ''),
        nome_anterior: widget.reUseData?['nome']?.toString(),
        nome: txtNome.text,
        doc_identificacao: txtDocumento.text,
        data_inicio: inicio?.toString(),
        data_termino: termino?.toString(),
        avisar: true,
        observacoes: txtObs.text,
        id_apartamento: idMyApartment ?? getIdApto(),
        is_visitante: currentTipo == 'visitante',
        is_prestador: currentTipo == 'prestador',
        dias_semana: diasAcessoSelecionados(diasSemana),
        photo: imageFile != null && imageChanged
            ? convertToBase64(imageFile, "image/jpeg")
            : (imageFile is String ? imageFile : null),
      );
      setState(() => _isSaving = true);
      final result = await apiSaveVisitante(visitante, widget.isEdit);
      if (result is Map) {
        final code = result['codigo_acesso']?.toString();
        if (!widget.isEdit && code != null) {
          if (mounted) _showSuccessDialog(code, result);
        } else {
          if (mounted) Navigator.pop(context);
        }
      } else {
        if (mounted)
          displayMessage(context, getText('alert_error'), result.toString());
      }
    } catch (e) {
      if (mounted)
        displayMessage(context, getText('alert_error'), e.toString());
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  void _showSuccessDialog(String code, Map resposta) {
    final formattedCode = code.length == 6
        ? "${code.substring(0, 3)}-${code.substring(3, 6)}"
        : code;

    // O convite leva o link do passe (QR que muda a cada 30 s), como o
    // "Compartilhar passe" do detalhe. Sem link (erro ou opção desligada),
    // sai só com o PIN.
    final itemConvite = CompartilharPasse.itemDoCadastro(
      resposta,
      bloco: txtBloco.text,
      apartamento: txtApto.text,
      morador: getUsername(),
      condominio: Singleton.instance.condominio_nome.toString(),
    );

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (BuildContext context) {
        return Dialog(
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.zero),
          backgroundColor: AppColors.surface(context),
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.xl),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  decoration: BoxDecoration(
                    color: AppColors.accentGhost(context),
                  ),
                  child: Icon(
                    PhosphorIcons.circleWavyCheck,
                    color: AppColors.success,
                    size: 54,
                  ),
                ),
                const SizedBox(height: AppSpacing.lg),
                Text(
                  "Liberação Gerada!",
                  style: AppTypography.title(context)
                      .copyWith(fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: AppSpacing.sm),
                Text(
                  "Compartilhe o código abaixo com o seu ${isPrestador ? 'prestador' : 'visitante'} para agilizar a entrada na portaria.",
                  textAlign: TextAlign.center,
                  style: AppTypography.body(context)
                      .copyWith(color: AppColors.textSecondary(context)),
                ),
                const SizedBox(height: AppSpacing.xl),

                // Container do PIN
                Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: AppSpacing.lg, vertical: AppSpacing.md),
                  decoration: BoxDecoration(
                    color: AppColors.surface(context),
                    borderRadius: BorderRadius.zero,
                    border: Border.all(
                        color: AppColors.primary.withValues(alpha: 0.2)),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(
                        formattedCode,
                        style: AppTypography.title(context).copyWith(
                          fontSize: 32,
                          letterSpacing: 2,
                          fontWeight: FontWeight.bold,
                          color: AppColors.primary,
                        ),
                      ),
                      const SizedBox(width: AppSpacing.md),
                      IconButton(
                        icon:
                            Icon(PhosphorIcons.copy, color: AppColors.primary),
                        onPressed: () {
                          Clipboard.setData(ClipboardData(text: code));
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                                content: Text(
                                    'Código copiado para a área de transferência!')),
                          );
                        },
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.xl),

                // Botão Compartilhar via WhatsApp
                AppButton(
                  label: "Enviar via WhatsApp",
                  icon: PhosphorIcons.whatsappLogo,
                  onPressed: () =>
                      CompartilharPasse.compartilhar(context, itemConvite),
                ),
                const SizedBox(height: AppSpacing.md),

                // Botão Fechar / Concluir
                TextButton(
                  onPressed: () {
                    Navigator.pop(context); // fecha o dialog
                    Navigator.pop(this.context); // fecha a tela de cadastro
                  },
                  child: Text(
                    "Concluir",
                    style: AppTypography.bodyMedium(context).copyWith(
                      color: AppColors.textSecondary(context),
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> delete() async {
    var choice = await showConfirmDialog(context);
    if (choice != null && choice) {
      setState(() => _isSaving = true);
      var res = await apiDeleteObject('visitantes', widget.myId!);
      if (mounted) setState(() => _isSaving = false);
      if (res) {
        if (mounted) Navigator.of(context).pop(true);
      } else {
        if (mounted)
          displayMessage(
              context, getText('alert_error'), getText('alert_generic_error'));
      }
    }
  }

  List getListAptos() {
    var listAptos = [];
    for (var item in list) {
      if (item['bloco'] == txtBloco.text && !listAptos.contains(item["apto"])) {
        listAptos.add(item["apto"]);
      }
    }
    return listAptos;
  }

  getIdApto() {
    for (var item in list) {
      if (item['bloco'] == txtBloco.text && item["apto"] == txtApto.text)
        return item["id"];
    }
    throw getText('mudanca_selecione_apto');
  }

  ImageProvider _getAvatarImageProvider() {
    if (imageFile == null) {
      return const AssetImage('assets/images/defaultUser.png');
    }
    if (imageFile is String) {
      final s = imageFile.toString().trim();
      if (s.isEmpty || s == 'null') {
        return const AssetImage('assets/images/defaultUser.png');
      }
      if (s.startsWith('http://') || s.startsWith('https://')) {
        return NetworkImage(s);
      }
      if (s.startsWith('data:')) {
        final commaIdx = s.indexOf(',');
        if (commaIdx > 0) {
          try {
            return MemoryImage(base64Decode(s.substring(commaIdx + 1)));
          } catch (_) {}
        }
      }
      // base64 puro
      try {
        return MemoryImage(base64Decode(s));
      } catch (_) {}
      return const AssetImage('assets/images/defaultUser.png');
    }

    // Se for File/XFile
    if (kIsWeb) {
      return NetworkImage(imageFile.path);
    } else {
      return FileImage(io.File(imageFile.path));
    }
  }

  // Permite alternar dinamicamente entre Visitante e Prestador de Serviço.
  bool get isPrestador => currentTipo == 'prestador';

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: isPrestador
          ? (widget.isEdit
              ? getText('prestador_nav_edit')
              : getText('prestador_nav_new'))
          : (widget.isEdit
              ? getText('visitantes_nav_edit')
              : getText('visitantes_nav_new')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (_podeAvisarPorVoz) _painelVoz(),
                  Center(
                    child: GestureDetector(
                      onTap: _selectPhoto,
                      child: Stack(
                        children: [
                          Container(
                            width: 104,
                            height: 104,
                            decoration: BoxDecoration(
                              color: AppColors.surface(context),
                              borderRadius: BorderRadius.zero,
                              border: Border.all(
                                  color: AppColors.border(context)),
                              image: _getAvatarImageProvider() is AssetImage
                                  ? null
                                  : DecorationImage(
                                      image: _getAvatarImageProvider(),
                                      fit: BoxFit.cover),
                            ),
                            child: _getAvatarImageProvider() is AssetImage
                                ? Icon(PhosphorIcons.user,
                                    size: 48,
                                    color: AppColors.textTertiary(context))
                                : null,
                          ),
                          Positioned(
                            bottom: 0,
                            right: 0,
                            child: Container(
                              width: 30,
                              height: 30,
                              decoration: BoxDecoration(
                                color: AppColors.primary,
                                borderRadius: BorderRadius.zero,
                                border: Border.all(
                                    color: AppColors.bg(context), width: 2),
                              ),
                              child: Icon(PhosphorIcons.camera,
                                  size: 16, color: AppColors.onPrimary),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  Center(
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: AppSpacing.md, vertical: AppSpacing.sm),
                      margin: const EdgeInsets.only(top: AppSpacing.sm),
                      decoration: BoxDecoration(
                        color: AppColors.primary.withValues(alpha: 0.06),
                        borderRadius: BorderRadius.zero,
                        border: Border.all(
                            color: AppColors.primary.withValues(alpha: 0.2)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(PhosphorIcons.scan,
                              color: AppColors.primary, size: 14),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              'Foto necessária para acesso facial automático na portaria',
                              style: AppTypography.tiny(context).copyWith(
                                color: AppColors.primary,
                                fontWeight: FontWeight.w500,
                              ),
                              textAlign: TextAlign.center,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('funcionario_infos_pessoais')),
                  AppInput(
                    fieldKey: _keyNome,
                    label: getText('user_nome_completo'),
                    controller: txtNome,
                    prefixIcon: PhosphorIcons.user,
                    textCapitalization: TextCapitalization.words,
                    errorText: _erroNome,
                    onChanged: (val) {
                      if (_erroNome != null) {
                        setState(() => _erroNome = null);
                      }
                    },
                  ),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    label: getText('user_documento'),
                    controller: txtDocumento,
                    prefixIcon: PhosphorIcons.identificationCard,
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('visitantes_infos')),
                  AppInput(
                    fieldKey: _keyDataInicio,
                    label: getText('visitantes_data_hora_inicio'),
                    controller: txtDataInicio,
                    prefixIcon: PhosphorIcons.calendarBlank,
                    readOnly: true,
                    errorText: _erroDataInicio,
                    onTap: () => showCupertinoModalPopup(
                      context: context,
                      builder: (_) => ModalCupertino(
                        onPressed: (text) => setState(() {
                          txtDataInicio.text = text;
                          _erroDataInicio = null;
                        }),
                        initialDate: agoraBrasilia(),
                        type: 'datetime',
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    fieldKey: _keyDataTermino,
                    label: getText('visitantes_data_hora_termino'),
                    controller: txtDataTermino,
                    prefixIcon: PhosphorIcons.calendarCheck,
                    readOnly: true,
                    errorText: _erroDataTermino,
                    onTap: () => showCupertinoModalPopup(
                      context: context,
                      builder: (_) => ModalCupertino(
                        onPressed: (text) => setState(() {
                          txtDataTermino.text = text;
                          _erroDataTermino = null;
                        }),
                        initialDate:
                            convertStringToDateTimeFormat(txtDataInicio.text) ??
                                agoraBrasilia(),
                        type: 'datetime',
                      ),
                    ),
                  ),
                  // Seletor de Tipo (Visitante vs Prestador de Serviços)
                  ...[
                    const SizedBox(height: AppSpacing.md),
                    _section(getText('lb_tipo')),
                    _TipoPicker(
                      currentTipo: currentTipo,
                      onChanged: (v) {
                        setState(() {
                          currentTipo = v;
                          if (currentTipo == 'prestador' &&
                              diasSemana.isEmpty) {
                            diasSemana = ['seg', 'ter', 'qua', 'qui', 'sex'];
                          }
                        });
                      },
                    ),
                  ],
                  // Dias recorrentes pertencem a uma visita, não ao tipo da
                  // pessoa. Assim, um visitante pode ter acesso em dias
                  // definidos sem ser classificado como prestador no web.
                  ...[
                    const SizedBox(height: AppSpacing.xl),
                    _section(
                        isPrestador ? 'Dias de Acesso' : 'Visita recorrente'),
                    Text(
                      isPrestador
                          ? 'Dias em que este prestador pode entrar no condomínio.'
                          : 'Selecione os dias em que este visitante pode entrar no condomínio.',
                      style: AppTypography.caption(context)
                          .copyWith(color: AppColors.textSecondary(context)),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    _buildDiasSemana(),
                  ],
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('lb_infos_apto')),
                  Row(
                    children: [
                      Expanded(
                        child: AppInput(
                          label: getText('lb_bloco'),
                          controller: txtBloco,
                          prefixIcon: PhosphorIcons.buildings,
                          readOnly: true,
                          onTap: getUserType() == 'morador'
                              ? null
                              : () {
                                  if (listBlocos.isEmpty) {
                                    displayMessage(
                                        context,
                                        getText('alert_ops'),
                                        getText('alert_nenhum_bloco'));
                                    return;
                                  }
                                  bottomSheetAptos(
                                      context, listBlocos, txtBloco.text, (s) {
                                    if (txtBloco.text != s) txtApto.text = '';
                                    txtBloco.text = s;
                                    Navigator.of(context).pop();
                                    FocusManager.instance.primaryFocus
                                        ?.unfocus();
                                    setState(() {});
                                  });
                                },
                        ),
                      ),
                      const SizedBox(width: AppSpacing.md),
                      Expanded(
                        child: AppInput(
                          label: getText('lb_apartamento'),
                          controller: txtApto,
                          prefixIcon: PhosphorIcons.door,
                          readOnly: true,
                          onTap: getUserType() == 'morador'
                              ? null
                              : () {
                                  if (getListAptos().isEmpty) {
                                    displayMessage(
                                        context,
                                        getText('alert_ops'),
                                        getText('visitante_erro_bloco'));
                                    return;
                                  }
                                  bottomSheetAptos(
                                      context, getListAptos(), txtApto.text,
                                      (s) {
                                    txtApto.text = s;
                                    Navigator.of(context).pop();
                                    FocusManager.instance.primaryFocus
                                        ?.unfocus();
                                    setState(() {});
                                  });
                                },
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('lb_observacoes_opcional')),
                  AppInput(
                    label: getText('lb_observacoes'),
                    controller: txtObs,
                    prefixIcon: PhosphorIcons.textAlignLeft,
                    keyboard: TextInputType.multiline,
                    maxLines: 3,
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  AppButton(
                    label: _avisosVoz == null
                        ? getText('btn_save')
                        : 'Confirmar autorização',
                    onPressed: _isSaving ? null : save,
                    loading: _isSaving,
                    icon: PhosphorIcons.floppyDisk,
                  ),
                  if (widget.isEdit && !_jaRegistrada) ...[
                    const SizedBox(height: AppSpacing.md),
                    AppButton(
                      label: getText('btn_delete'),
                      onPressed: _isSaving ? null : delete,
                      variant: AppButtonVariant.danger,
                      icon: PhosphorIcons.trash,
                    ),
                  ],
                  const SizedBox(height: AppSpacing.xxxl),
                ],
              ),
            ),
    );
  }

  List<String> _parseDias(dynamic raw) {
    final s = raw?.toString().trim() ?? '';
    if (s.isEmpty) return [];
    return s
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .where((e) => e.isNotEmpty)
        .toList();
  }

  Widget _buildDiasSemana() {
    return Row(
      children: _diasOrdem.map((d) {
        final key = d['key']!;
        final label = d['label']!;
        final sel = diasSemana.contains(key);
        return Expanded(
            child: Padding(
          padding: EdgeInsets.only(right: d == _diasOrdem.last ? 0 : 6),
          child: GestureDetector(
          onTap: () => setState(() {
            if (sel) {
              diasSemana.remove(key);
            } else {
              diasSemana.add(key);
            }
          }),
          child: Container(
            height: 44,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: sel ? AppColors.primary : AppColors.surface(context),
              borderRadius: BorderRadius.zero,
              border: Border.all(
                  color: sel ? AppColors.primary : AppColors.border(context)),
            ),
            child: Text(
              label,
              style: AppTypography.captionMedium(context).copyWith(
                color: sel ? AppColors.onPrimary : AppColors.textSecondary(context),
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        )));
      }).toList(),
    );
  }

  Widget _section(String title) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
        child: Text(title.toUpperCase(),
            style: AppTypography.section(context)),
      );
}

class _TipoPicker extends StatelessWidget {
  final String currentTipo;
  final void Function(String) onChanged;
  const _TipoPicker({required this.currentTipo, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpacing.md,
      runSpacing: AppSpacing.sm,
      children: [
        _Chip(
          label: getText('visitante'),
          selected: currentTipo == 'visitante',
          onTap: () => onChanged('visitante'),
        ),
        _Chip(
          label: getText('visitante_prestador_servico'),
          selected: currentTipo == 'prestador',
          onTap: () => onChanged('prestador'),
        ),
      ],
    );
  }
}

class _Chip extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;
  const _Chip(
      {required this.label, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final screenWidth = MediaQuery.of(context).size.width;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        constraints: BoxConstraints(maxWidth: screenWidth - 48),
        padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.md, vertical: AppSpacing.sm),
        decoration: BoxDecoration(
          color: selected ? AppColors.primary : AppColors.surface(context),
          borderRadius: BorderRadius.zero,
          border: Border.all(
              color: selected ? AppColors.primary : AppColors.border(context)),
        ),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            label,
            style: AppTypography.captionMedium(context).copyWith(
              color: selected ? AppColors.onPrimary : AppColors.textSecondary(context),
            ),
          ),
        ),
      ),
    );
  }
}

String? diasAcessoSelecionados(List<String> dias) {
  final selecionados = dias.where((dia) => dia.trim().isNotEmpty).toList();
  return selecionados.isEmpty ? null : selecionados.join(',');
}

class VisitanteModel {
  int? id;
  int? id_anterior;
  String? nome,
      nome_anterior,
      doc_identificacao,
      data_inicio,
      data_termino,
      observacoes,
      photo,
      dias_semana;
  int? id_apartamento;
  bool? avisar, is_visitante, is_prestador;

  VisitanteModel(
      {this.id,
      this.id_anterior,
      this.nome,
      this.nome_anterior,
      this.doc_identificacao,
      this.data_inicio,
      this.data_termino,
      this.avisar,
      this.id_apartamento,
      this.is_visitante,
      this.is_prestador,
      this.observacoes,
      this.photo,
      this.dias_semana});

  Map toJson() => {
        'id': id,
        'id_anterior': id_anterior,
        'nome': nome,
        'nome_anterior': nome_anterior,
        'doc_identificacao': doc_identificacao,
        'data_inicio': data_inicio,
        'data_termino': data_termino,
        'observacoes': observacoes,
        'id_apartamento': id_apartamento,
        'avisar': avisar,
        'is_visitante': is_visitante,
        'is_prestador': is_prestador,
        'dias_semana': dias_semana,
        'photo': photo,
      };
}
