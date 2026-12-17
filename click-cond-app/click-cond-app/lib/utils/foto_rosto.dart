import 'package:click/pages/shared/camera_rosto/camera_rosto_page.dart';
import 'package:click/utils/utils.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

/// Foto de rosto escolhida para um cadastro.
class FotoRosto {
  const FotoRosto(this.arquivo, {required this.provaDeVidaFeita});

  final XFile arquivo;

  /// A selfie passou pelo desafio da câmera própria. Galeria e o
  /// `image_picker` (câmera indisponível) nunca passam.
  final bool provaDeVidaFeita;
}

/// Foto de rosto: mesma janela "Adicionar foto" de sempre; "Câmera" abre a
/// câmera própria com dicas ([CameraRostoPage]) e, para o [titular], a prova
/// de vida. Sem câmera, sem permissão ou sem ML Kit, cai no picker de hoje.
/// Fechar ou cancelar devolve null.
///
/// [escolher] e [picker] existem para os testes.
Future<FotoRosto?> getFotoRosto(
  BuildContext context, {
  bool titular = false,
  Future<String?> Function(BuildContext)? escolher,
  Future<XFile?> Function(ImageSource)? picker,
}) async {
  final escolherOrigem = escolher ?? escolherOrigemFoto;
  final pegar = picker ?? _pickerPadrao;

  final origem = await escolherOrigem(context);
  if (origem == 'galeria') {
    final x = await pegar(ImageSource.gallery);
    return x == null ? null : FotoRosto(x, provaDeVidaFeita: false);
  }
  if (origem != 'camera' || !context.mounted) return null;

  final saida = await Navigator.of(context).push<SaidaCameraRosto?>(
    MaterialPageRoute(
      builder: (_) => CameraRostoPage(provaDeVida: titular),
    ),
  );
  switch (saida) {
    case FotoCapturada(:final arquivo, :final provaDeVidaFeita):
      return FotoRosto(arquivo, provaDeVidaFeita: provaDeVidaFeita);
    case CameraIndisponivel():
      final x = await pegar(ImageSource.camera);
      return x == null ? null : FotoRosto(x, provaDeVidaFeita: false);
    case null:
      return null;
  }
}

/// O `pickImage` de sempre (mesmo tamanho e qualidade), devolvendo XFile.
Future<XFile?> _pickerPadrao(ImageSource origem) async {
  final p = await pickImage(origem);
  return p == null ? null : XFile(p.path);
}
