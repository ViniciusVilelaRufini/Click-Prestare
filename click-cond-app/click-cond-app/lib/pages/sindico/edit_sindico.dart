import 'package:click/widgets/app/foto_perfil_voo.dart';
import 'dart:io' as io;
import 'package:flutter/foundation.dart' show kIsWeb;

import 'package:click/controllers/controller_condominio.dart';
import 'package:click/controllers/controller_generic.dart';
import 'package:click/controllers/controller_sindico.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:click/utils/foto_rosto.dart';
import 'package:click/utils/utils.dart';
import 'package:click/utils/contato_edicao.dart';
import 'package:easy_mask/easy_mask.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/troca_email.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/widgets/alerts/modal_cupertino.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_dialog.dart';
import 'package:click/widgets/app/app_input.dart';
import 'package:click/widgets/app/app_scaffold.dart';
import 'package:click/widgets/app/dialog_senha_atual.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class EditSindico extends StatefulWidget {
  const EditSindico({super.key});

  @override
  _EditSindicoPageState createState() => _EditSindicoPageState();
}

class _EditSindicoPageState extends State<EditSindico> {
  dynamic imageFile;
  final _chaveFoto = GlobalKey();
  var _isLoading = false;
  var _isSaving = false;
  var changed = false;

  final txtNome = TextEditingController();
  final txtDocumento = TextEditingController();
  final txtDN = TextEditingController();
  final txtEmail = TextEditingController();
  final txtTelefone = TextEditingController();
  /// Documento e telefone como vieram do servidor: a máscara mostrada na tela
  /// não muda o formato enviado à API (ver [contatoParaEnvio]).
  String _documentoCarregado = '';
  String _telefoneCarregado = '';

  /// E-mail como veio do servidor: trocar por outro exige a senha atual.
  String _emailCarregado = '';

  @override
  void dispose() {
    txtNome.dispose();
    txtDocumento.dispose();
    txtDN.dispose();
    txtEmail.dispose();
    txtTelefone.dispose();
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
      var obj = await apiGetDetails("sindico", 0); 
      txtNome.text = obj["name"] ?? "";
      txtEmail.text = obj["email"] ?? "";
      _emailCarregado = txtEmail.text;
      txtDN.text = obj["date_birth"] ?? "";
      _telefoneCarregado = (obj["phone"] ?? "").toString();
      _documentoCarregado = (obj["doc_identification"] ?? "").toString();
      txtTelefone.text = formatarTelefoneEdicao(_telefoneCarregado);
      txtDocumento.text = formatarDocumentoEdicao(_documentoCarregado);
      
      final photoVal = (obj['foto_pessoa'] ?? obj['photo'] ?? obj['profile_image'])?.toString().trim();
      final photoUrl = (photoVal != null && photoVal.isNotEmpty && photoVal != 'null' && photoVal != 'undefined')
          ? photoVal 
          : (getUserPhoto().isNotEmpty ? getUserPhoto() : null);
      imageFile = photoUrl;
      if (photoUrl != null && photoUrl.isNotEmpty && photoUrl != 'null' && photoUrl != 'undefined') {
        setUserPhoto(photoUrl.toString());
      }
      
      setState(() {});
    } catch (e) {
      if (mounted) {
        await displayMessage(context, getText('alert_error'), getText('alert_generic_error'));
      }
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  Future<void> _selectPhoto() async {
    // Selfie do síndico com a câmera própria e a prova de vida; a foto do
    // síndico não vai ao facial, então o resultado da prova não é enviado.
    final res = await getFotoRosto(context, titular: true);
    if (res != null) {
      imageFile = res.arquivo;
      changed = true;
      setState(() {});
    }
  }

  Future<void> save() async {
    try {
      if (txtDN.text.trim().isNotEmpty && !validateDate(txtDN.text)) {
        displayMessage(context, getText('alert_error'), getText('signup_erro_dt_nascimento'));
        return;
      }

      String? senhaAtual;
      if (emailDeAcessoMudou(_emailCarregado, txtEmail.text)) {
        senhaAtual = await pedirSenhaAtualParaTrocaDeEmail(context);
        if (senhaAtual == null || !mounted) return;
      }
      
      setState(() => _isSaving = true);
      
      String? base64;
      if (imageFile != null && changed) {
        base64 = convertToBase64(imageFile, "image/jpeg");
      } else if (imageFile is String) {
        base64 = imageFile;
      }
      
      await updateSindico(
        txtNome.text, 
        contatoParaEnvio(
          exibido: txtDocumento.text,
          original: _documentoCarregado,
          formatar: formatarDocumentoEdicao,
          soDigitos: true,
        ),
        txtDN.text, 
        txtEmail.text.trim(), 
        telefoneParaEnvio(
          exibido: txtTelefone.text,
          original: _telefoneCarregado,
          soDigitos: true,
        ),
        base64,
        senhaAtual: senhaAtual,
      );          
      
      if (mounted) {
        await displayMessage(context, getText('alert_success'), getText('alert_dados_alterados'));
        // O displayMessage tambem e await: o mounted acima nao cobre o pop.
        if (!mounted) return;
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        await displayMessage(context, getText('alert_error'), e.toString());
      }
    } finally {
      if (mounted) {
        setState(() => _isSaving = false);
      }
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
      title: getText('sindico_nav_edit'),
      body: _isLoading
          ? PerfilCarregando(chave: _chaveFoto, fundo: AppColors.surfaceElevated(context))
          : SingleChildScrollView(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: GestureDetector(
                      onTap: _selectPhoto,
                      child: FotoPerfilVoo(key: _chaveFoto, child: Stack(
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
                            bottom: 0,
                            right: 0,
                            child: Container(
                              width: 30,
                              height: 30,
                              decoration: BoxDecoration(
                                color: AppColors.primary,
                                shape: BoxShape.circle,
                                border: Border.all(color: AppColors.bg(context), width: 2),
                              ),
                              child: Icon(
                                PhosphorIcons.camera,
                                size: 16,
                                color: AppColors.onPrimary,
                              ),
                            ),
                          ),
                        ],
                      )),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _section(getText('funcionario_infos_pessoais')),
                  AppInput(
                    label: getText('user_nome_completo'),
                    controller: txtNome,
                    prefixIcon: PhosphorIcons.user,
                    textCapitalization: TextCapitalization.words,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  AppInput(
                    label: getText('user_documento'),
                    controller: txtDocumento,
                    prefixIcon: PhosphorIcons.identificationCard,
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
                  AppInput(
                    label: getText('email'),
                    controller: txtEmail,
                    prefixIcon: PhosphorIcons.envelope,
                    keyboard: TextInputType.emailAddress,
                  ),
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
        child: Text(
          title.toUpperCase(),
          style: AppTypography.label(context),
        ),
      );
}
