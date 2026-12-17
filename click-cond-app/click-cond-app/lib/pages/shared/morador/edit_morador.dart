import 'dart:io' as io;

import 'package:click/controllers/controller_condominio.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/controllers/controller_moradores.dart';
import 'package:click/pages/shared/configuracoes/reconhecimento_facial_page.dart';
import 'package:click/pages/shared/morador/new_morador.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/foto_rosto.dart';
import 'package:click/utils/utils.dart';
import 'package:click/utils/contato_edicao.dart';
import 'package:click/utils/foto_cadastro_morador.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/troca_email.dart';
import 'package:click/widgets/alerts/modal_cupertino.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_dialog.dart';
import 'package:click/widgets/app/app_input.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/dialog_senha_atual.dart';
import 'package:easy_mask/easy_mask.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class EditMorador extends StatefulWidget {
  const EditMorador({super.key, this.escolherFoto});

  /// Troca o [getFotoRosto] nos testes.
  final Future<FotoRosto?> Function(BuildContext)? escolherFoto;

  @override
  _EditMoradorPageState createState() => _EditMoradorPageState();
}

class _EditMoradorPageState extends State<EditMorador> {
  var _isLoading = false;
  var _isSaving = false;
  final txtNome = TextEditingController();
  final txtDocumento = TextEditingController();
  final txtDN = TextEditingController();
  final txtEmail = TextEditingController();
  final txtTelefone = TextEditingController();
  /// Documento e telefone como vieram do servidor: a máscara mostrada na tela
  /// não muda o formato enviado à API (ver [contatoParaEnvio]).
  String _documentoCarregado = '';
  String _telefoneCarregado = '';
  final txtExtra1 = TextEditingController();
  final txtExtra2 = TextEditingController();
  final txtExtra3 = TextEditingController();
  final txtExtra4 = TextEditingController();

  dynamic imageFile;
  var changed = false;

  /// Resultado da prova de vida da última foto escolhida nesta tela.
  bool _provaDeVidaFeita = false;
  var myId = -1;

  /// E-mail como veio do servidor: trocar por outro exige a senha atual.
  String _emailCarregado = '';

  @override
  void dispose() {
    txtNome.dispose(); txtDocumento.dispose(); txtDN.dispose();
    txtEmail.dispose(); txtTelefone.dispose();
    txtExtra1.dispose(); txtExtra2.dispose(); txtExtra3.dispose(); txtExtra4.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      setState(() => _isLoading = true);
      var obj = await apiGetDetails("moradores", 0);
      myId = obj["id"] ?? -1;
      txtNome.text = obj["nome"] ?? "";
      _documentoCarregado = (obj["documento"] ?? "").toString();
      txtDocumento.text = formatarDocumentoEdicao(_documentoCarregado);
      txtEmail.text = obj["email"] ?? "";
      _emailCarregado = txtEmail.text;
      txtDN.text = obj["data_nascimento"] ?? "";
      _telefoneCarregado = (obj["telefone"] ?? "").toString();
      txtTelefone.text = formatarTelefoneEdicao(_telefoneCarregado);
      txtExtra1.text = obj["extra1"] ?? '';
      txtExtra2.text = obj["extra2"] ?? '';
      txtExtra3.text = obj["extra3"] ?? '';
      txtExtra4.text = obj["extra4"] ?? '';
      final photoVal = (obj['foto_pessoa'] ?? obj['photo'] ?? obj['profile_image'])?.toString().trim();
      imageFile = photoVal != null && photoVal.isNotEmpty && photoVal != 'null' && photoVal != 'undefined' ? photoVal : null;
      if (imageFile != null) {
        setUserPhoto(imageFile.toString());
      }
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) await displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> save() async {
    String? senhaAtual;
    if (emailDeAcessoMudou(_emailCarregado, txtEmail.text)) {
      senhaAtual = await pedirSenhaAtualParaTrocaDeEmail(context);
      if (senhaAtual == null || !mounted) return;
    }
    try {
      setState(() => _isSaving = true);
      String? base64;
      if (imageFile != null && changed) {
        base64 = convertToBase64(imageFile, "image/jpeg");
      } else if (imageFile is String) {
        base64 = imageFile;
      }
      var morador = MoradorModel(
        id: myId, nome: txtNome.text,
        documento: contatoParaEnvio(
          exibido: txtDocumento.text,
          original: _documentoCarregado,
          formatar: formatarDocumentoEdicao,
        ),
        data_nascimento: txtDN.text, email: txtEmail.text,
        telefone: telefoneParaEnvio(
          exibido: txtTelefone.text,
          original: _telefoneCarregado,
        ),
        extra1: txtExtra1.text, extra2: txtExtra2.text,
        extra3: txtExtra3.text, extra4: txtExtra4.text, photo: base64,
        // Só quando a foto mudou: editar o telefone não mexe na marca.
        provaVida: imageFile != null && changed
            ? (_provaDeVidaFeita ? 'feita' : 'sem_prova')
            : null,
      );
      var res = await updateMoradorApi(morador, senhaAtual: senhaAtual);
      if (!mounted) return;
      if (res.toString().isEmpty) {
        await displayMessage(context, getText('alert_success'), getText('alert_dados_alterados'));
        if (mounted) Navigator.of(context).pop(true);
      } else {
        if (mounted) displayMessage(context, getText('alert_error'), res.toString());
      }
    } catch (e) {
      if (mounted) displayMessage(context, getText('alert_error'), e.toString());
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  Future<void> _selectPhoto() async {
    // Selfie do titular: câmera própria com prova de vida. Galeria ou câmera
    // indisponível vão marcadas "sem prova de vida" (só aparece na ficha).
    final escolher = widget.escolherFoto ??
        (BuildContext c) => getFotoRosto(c, titular: true);
    final res = await escolher(context);
    if (res == null) return; // cancelou: mantém a foto atual
    imageFile = res.arquivo;
    _provaDeVidaFeita = res.provaDeVidaFeita;
    changed = true;
    setState(() {});
  }

  /// Abre "Reconhecimento facial". Na volta, relê a foto do servidor: revogar
  /// apaga a foto do reconhecimento, e o "Salvar" desta tela mandaria de volta
  /// a URL antiga que ficou na memória. Foto escolhida agora e ainda não salva
  /// fica como está.
  Future<void> _abrirReconhecimentoFacial() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const ReconhecimentoFacialPage()),
    );
    if (!mounted || changed) return;
    try {
      Future<Map<dynamic, dynamic>> buscar() async {
        final obj = await apiGetDetails("moradores", 0);
        return obj as Map<dynamic, dynamic>;
      }
      final foto = await relerFotoAposReconhecimento(
        buscar: buscar,
        gravarAvatar: setUserPhoto,
        limparAvatar: clearUserPhoto,
      );
      if (!mounted || changed) return;
      setState(() => imageFile = foto);
    } catch (_) {
      // Sem rede: a foto mostrada fica como estava.
    }
  }

  Future<void> _deleteAccount() async {
    final ok = await showAppConfirmDialog(
      context,
      title: 'Excluir minha conta',
      message: 'Tem certeza que deseja excluir sua conta permanentemente? Esta ação é irreversível e todos os seus dados serão apagados.',
      confirmLabel: 'Excluir Conta',
      isDanger: true,
    );
    if (!ok) return;

    final success = await apiDeleteAccount();
    if (!mounted) return;

    if (success) {
      await showAppDialog(
        context,
        title: 'Conta Excluída',
        message: 'Sua conta foi excluída com sucesso.',
        icon: PhosphorIcons.checkCircle,
        iconColor: AppColors.success,
      );
      storageLogout();
      if (!mounted) return;
      Navigator.of(context).pushNamedAndRemoveUntil('/', (_) => false);
    } else {
      showAppDialog(
        context,
        title: 'Erro',
        message: 'Não foi possível excluir a conta agora. Tente novamente mais tarde.',
        icon: PhosphorIcons.warningCircle,
        iconColor: AppColors.error,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: getText('morador_nav_edit'),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: GestureDetector(
                      onTap: _selectPhoto,
                      child: Stack(
                        children: [
                          CircleAvatar(
                            radius: 52,
                            backgroundColor: AppColors.surfaceElevated(context),
                            backgroundImage: imageFile == null
                                ? const AssetImage('assets/images/defaultUser.png')
                                : (imageFile is String
                                    ? NetworkImage(imageFile)
                                    : (kIsWeb
                                        ? NetworkImage(imageFile.path)
                                        : FileImage(io.File(imageFile.path)))) as ImageProvider,
                          ),
                          Positioned(
                            bottom: 0, right: 0,
                            child: Container(
                              width: 30, height: 30,
                              decoration: BoxDecoration(
                                color: AppColors.primary,
                                shape: BoxShape.circle,
                                border: Border.all(color: AppColors.bg(context), width: 2),
                              ),
                              child: Icon(PhosphorIcons.camera, size: 16, color: AppColors.onPrimary),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  // O titular autoriza ou revoga a biometria a qualquer momento (16/12).
                  Material(
                    color: AppColors.surface(context),
                    child: InkWell(
                      onTap: _abrirReconhecimentoFacial,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg, vertical: AppSpacing.md),
                        child: Row(
                          children: [
                            Icon(PhosphorIcons.scan, color: AppColors.textPrimary(context), size: 20),
                            const SizedBox(width: AppSpacing.md),
                            Expanded(
                              child: Text('Reconhecimento facial', style: AppTypography.body(context)),
                            ),
                            Icon(PhosphorIcons.caretRight, color: AppColors.textTertiary(context), size: 18),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('funcionario_infos_pessoais')),
                  AppInput(label: getText('user_nome_completo'), controller: txtNome, prefixIcon: PhosphorIcons.user, textCapitalization: TextCapitalization.words),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    label: getText('user_documento'),
                    controller: txtDocumento,
                    prefixIcon: PhosphorIcons.identificationCard,
                    keyboard: TextInputType.number,
                    formatters: [
                      TextInputMask(mask: ['999.999.999-99', '99.999.999/9999-99'])
                    ],
                  ),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    label: '${getText('data_nascimento')} (Opcional)',
                    controller: txtDN,
                    prefixIcon: PhosphorIcons.calendarBlank,
                    readOnly: true,
                    onTap: () => showCupertinoModalPopup(
                      context: context,
                      builder: (_) => ModalCupertino(
                        onPressed: (text) => setState(() => txtDN.text = text),
                        initialDate: null,
                        type: 'date',
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('signup_infos_contato')),
                  AppInput(label: getText('email'), controller: txtEmail, prefixIcon: PhosphorIcons.envelope, keyboard: TextInputType.emailAddress),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    label: '${getText('telefone')} (Opcional)',
                    controller: txtTelefone,
                    prefixIcon: PhosphorIcons.phone,
                    keyboard: TextInputType.phone,
                    formatters: [
                      TextInputMask(mask: ['(99) 9999-9999', '(99) 99999-9999'])
                    ],
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  AppButton(
                    label: getText('btn_save'),
                    onPressed: _isSaving ? null : save,
                    loading: _isSaving,
                    icon: PhosphorIcons.floppyDisk,
                  ),
                  const SizedBox(height: AppSpacing.xxl),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(AppSpacing.md),
                    decoration: BoxDecoration(
                      color: AppColors.surface(context),
                      border: Border.all(color: AppColors.border(context)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(PhosphorIcons.warningCircle, color: AppColors.error, size: 18),
                            const SizedBox(width: AppSpacing.xs),
                            Text(
                              'Zona de Perigo'.toUpperCase(),
                              style: AppTypography.captionMedium(context).copyWith(
                                fontWeight: FontWeight.bold,
                                color: AppColors.error,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          'Ao excluir sua conta, todos os seus dados serão removidos permanentemente.',
                          style: AppTypography.caption(context).copyWith(
                            color: AppColors.textSecondary(context),
                          ),
                        ),
                        const SizedBox(height: AppSpacing.md),
                        SizedBox(
                          width: double.infinity,
                          child: OutlinedButton.icon(
                            onPressed: _deleteAccount,
                            icon: const Icon(PhosphorIcons.trash, size: 16),
                            label: const Text('Excluir minha conta'),
                            style: OutlinedButton.styleFrom(
                              foregroundColor: AppColors.error,
                              side: BorderSide(color: AppColors.borderStrong(context)),
                              padding: const EdgeInsets.symmetric(vertical: 12),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.md)),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xxxl),
                ],
              ),
            ),
    );
  }

  Widget _section(String title) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
        child: Text(title.toUpperCase(),
            style: AppTypography.label(context)),
      );
}
