/// Regra das dicas da foto de rosto no app — a mesma do console
/// (`portaria-web/src/app/shared/rosto-guia/dica-rosto.ts`), com os limites
/// ajustados para a selfie do celular.
///
/// Dart puro: recebe o que o detector achou no quadro e devolve UMA dica,
/// na ordem: sem rosto → mais de um → chegue mais perto → centralize →
/// olhe para a câmera → falta luz → imagem tremida → foto boa.
library;

enum DicaRosto {
  semRosto,
  maisDeUm,
  chegueMaisPerto,
  centralize,
  olheParaCamera,
  faltaLuz,
  tremida,
  boa,
}

/// Mesmos textos do console.
const Map<DicaRosto, String> textoDica = {
  DicaRosto.semRosto: 'Não achei um rosto',
  DicaRosto.maisDeUm: 'Só uma pessoa na foto',
  DicaRosto.chegueMaisPerto: 'Chegue mais perto',
  DicaRosto.centralize: 'Centralize o rosto',
  DicaRosto.olheParaCamera: 'Olhe para a câmera',
  DicaRosto.faltaLuz: 'Falta luz',
  DicaRosto.tremida: 'Fique parado: imagem tremida',
  DicaRosto.boa: 'Foto boa',
};

/// Pergunta feita quando a pessoa usa uma foto que não ficou boa.
const textoConfirmarFoto =
    'A foto pode não funcionar no facial. Usar mesmo assim?';

/// Um rosto achado no quadro. Posição e tamanho são frações do quadro
/// (0 a 1, já endireitado); `yaw`/`pitch` em graus; `olhoEsq`/`olhoDir` são
/// a probabilidade de o olho estar aberto (null quando o detector não sabe).
class RostoNoQuadro {
  final double esq, topo, larg, alt;
  final double? yaw, pitch, olhoEsq, olhoDir;

  const RostoNoQuadro({
    required this.esq,
    required this.topo,
    required this.larg,
    required this.alt,
    this.yaw,
    this.pitch,
    this.olhoEsq,
    this.olhoDir,
  });

  double get area => larg * alt;
}

/// O que se sabe de um quadro: os rostos e, quando medidos no recorte do
/// rosto principal, o brilho (0–255) e a nitidez (variância do Laplaciano).
class QuadroRosto {
  final List<RostoNoQuadro> rostos;
  final double? brilho;
  final double? nitidez;

  const QuadroRosto({required this.rostos, this.brilho, this.nitidez});
}

class LimitesGuiaApp {
  LimitesGuiaApp._();

  /// Outro rosto com área (fração do quadro) a partir disso conta como
  /// "mais de um"; menor que isso é gente ao fundo e não atrapalha.
  static const areaOutroRosto = 0.02;

  /// 0,30 (o console usa 0,15): na selfie o rosto ocupa mais o quadro que
  /// na câmera do terminal.
  static const larguraMin = 0.30;
  static const centroXMin = 0.3, centroXMax = 0.7;
  static const centroYMin = 0.2, centroYMax = 0.75;
  static const poseMaxGraus = 20.0;
  static const brilhoMin = 70.0;
  static const nitidezMin = 40.0;
}

/// O rosto principal: o de maior área.
RostoNoQuadro? rostoPrincipal(List<RostoNoQuadro> rostos) {
  RostoNoQuadro? maior;
  for (final r in rostos) {
    if (maior == null || r.area > maior.area) maior = r;
  }
  return maior;
}

DicaRosto dicaDoQuadro(QuadroRosto q) {
  final principal = rostoPrincipal(q.rostos);
  if (principal == null) return DicaRosto.semRosto;

  final outro = q.rostos.any((r) =>
      !identical(r, principal) && r.area >= LimitesGuiaApp.areaOutroRosto);
  if (outro) return DicaRosto.maisDeUm;

  if (principal.larg < LimitesGuiaApp.larguraMin) {
    return DicaRosto.chegueMaisPerto;
  }

  final cx = principal.esq + principal.larg / 2;
  final cy = principal.topo + principal.alt / 2;
  if (cx < LimitesGuiaApp.centroXMin ||
      cx > LimitesGuiaApp.centroXMax ||
      cy < LimitesGuiaApp.centroYMin ||
      cy > LimitesGuiaApp.centroYMax) {
    return DicaRosto.centralize;
  }

  final yaw = principal.yaw;
  final pitch = principal.pitch;
  if ((yaw != null && yaw.abs() > LimitesGuiaApp.poseMaxGraus) ||
      (pitch != null && pitch.abs() > LimitesGuiaApp.poseMaxGraus)) {
    return DicaRosto.olheParaCamera;
  }

  // Brilho ou nitidez desconhecidos não geram dica.
  final brilho = q.brilho;
  if (brilho != null && brilho < LimitesGuiaApp.brilhoMin) {
    return DicaRosto.faltaLuz;
  }
  final nitidez = q.nitidez;
  if (nitidez != null && nitidez < LimitesGuiaApp.nitidezMin) {
    return DicaRosto.tremida;
  }
  return DicaRosto.boa;
}
