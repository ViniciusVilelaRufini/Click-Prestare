import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Motivo do "Tirar foto agora" (código da API) em português.
String mensagemDaFotoDoRosto(String? motivo) {
  switch (motivo) {
    case 'sem_rosto':
      return 'Nenhum rosto na foto — peça para olhar para a câmera.';
    case 'mais_de_um':
      return 'Mais de uma pessoa na foto — só o visitante na frente da câmera.';
    case 'rosto_pequeno':
      return 'Rosto longe da câmera — peça para chegar mais perto.';
    case 'fora_do_centro':
      return 'Rosto fora do centro — peça para ficar bem na frente da câmera.';
    case 'de_lado':
      return 'Rosto de lado — peça para olhar de frente para a câmera.';
    case 'escuro':
      return 'Foto muito escura — peça para chegar mais perto da câmera.';
    case 'borrado':
      return 'Foto borrada — peça para ficar parado na frente da câmera.';
    case 'sem_camera':
      return 'Este portão não tem câmera para tirar a foto.';
    case 'aguarde':
      return 'Aguarde um instante e tente de novo.';
    case 'limite':
      return 'Limite de fotos desta chamada atingido.';
    case 'chamada_nao_atendida':
      return 'A chamada já terminou.';
    case 'atendida_por_outro':
      return 'Outra pessoa atendeu esta chamada.';
    case 'indisponivel':
      return 'A foto do rosto não está disponível nesta chamada.';
    case 'sem conexão':
      return 'Sem conexão. Tente de novo.';
    default:
      return 'Não foi possível tirar a foto. Tente de novo.';
  }
}

/// Rosto do visitante no bloco do cadastro (foto centrada no rosto, 30/11):
/// a miniatura só com o rosto aprovado (ou a foto do cadastro); enquanto a API
/// procura, "Aguardando o rosto do visitante…"; depois de desistir, pede para
/// o visitante olhar para a câmera. A caixa "Visitante autorizou o rosto" só
/// liga com o rosto em mãos ([SugestaoVisitante.podeConsentirRosto]).
/// "Tirar foto agora" ([aoTirarFoto]) pede a foto já e mostra o resultado; com
/// o rosto achado, [aoAcharRosto] relê o estado (a miniatura vem nele).
class LinhaRostoVisitante extends StatefulWidget {
  final SugestaoVisitante sugestao;
  final bool consentimentoRosto;
  final ValueChanged<bool> aoMudarConsentimento;
  final bool habilitado;
  final Future<ResultadoTirarFoto> Function()? aoTirarFoto;
  final VoidCallback? aoAcharRosto;

  const LinhaRostoVisitante({
    super.key,
    required this.sugestao,
    required this.consentimentoRosto,
    required this.aoMudarConsentimento,
    this.habilitado = true,
    this.aoTirarFoto,
    this.aoAcharRosto,
  });

  @override
  State<LinhaRostoVisitante> createState() => _LinhaRostoVisitanteState();
}

class _LinhaRostoVisitanteState extends State<LinhaRostoVisitante> {
  bool _tirando = false;
  String? _resultado;
  bool _achou = false;

  Future<void> _tirarFoto() async {
    final tirar = widget.aoTirarFoto;
    if (tirar == null || _tirando) return;
    setState(() {
      _tirando = true;
      _resultado = null;
    });
    final r = await tirar();
    if (!mounted) return;
    setState(() {
      _tirando = false;
      _achou = r.ok;
      _resultado = r.ok ? 'Rosto encontrado' : mensagemDaFotoDoRosto(r.motivo);
    });
    if (r.ok) widget.aoAcharRosto?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.sugestao;
    final fotoRosto = s.fotoRostoUrl;
    final status = s.rostoStatus;
    final pode = s.podeConsentirRosto;
    final procurando = fotoRosto == null && status == 'procurando';
    final semRosto = fotoRosto == null && status == 'sem_rosto';
    final botao = widget.aoTirarFoto != null && widget.habilitado && (procurando || semRosto);
    final secundario = AppTypography.bodySecondary(context);
    final resultado = _resultado;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (procurando)
          Row(
            key: const Key('visitante-rosto-aguardando'),
            children: [
              // Ícone parado (sem animação infinita): a tela segue "assentando" nos testes e no leitor de tela.
              Icon(PhosphorIcons.scan, size: 18, color: AppColors.textSecondary(context)),
              AppSpacing.gapSm,
              Expanded(child: Text('Aguardando o rosto do visitante…', style: secundario)),
            ],
          ),
        if (semRosto)
          Row(
            key: const Key('visitante-sem-rosto'),
            children: [
              Icon(PhosphorIcons.warning, size: 18, color: AppColors.signalWarn(context)),
              AppSpacing.gapSm,
              Expanded(child: Text('Não foi possível pegar o rosto — peça para olhar para a câmera', style: secundario)),
            ],
          ),
        if (botao || resultado != null)
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: AppSpacing.sm,
            children: [
              if (botao)
                TextButton.icon(
                  key: const Key('visitante-tirar-foto'),
                  onPressed: _tirando ? null : _tirarFoto,
                  style: TextButton.styleFrom(padding: EdgeInsets.zero),
                  icon: Icon(PhosphorIcons.camera, size: 18),
                  label: Text(_tirando ? 'Tirando foto…' : 'Tirar foto agora'),
                ),
              if (resultado != null && !_tirando)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    resultado,
                    key: const Key('visitante-tirar-foto-resultado'),
                    style: AppTypography.captionMedium(context).copyWith(
                      color: _achou ? AppColors.signalOk(context) : AppColors.textSecondary(context),
                    ),
                  ),
                ),
            ],
          ),
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            if (fotoRosto != null) ...[
              SizedBox(
                key: const Key('visitante-foto-rosto'),
                width: 48,
                height: 48,
                child: Image.network(
                  fotoRosto,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) => ColoredBox(
                    color: AppColors.surfaceElevated(context),
                    child: Icon(PhosphorIcons.user, color: AppColors.textTertiary(context)),
                  ),
                ),
              ),
              AppSpacing.gapSm,
            ],
            Expanded(
              child: CheckboxListTile(
                key: const Key('visitante-consentimento'),
                // Sem o rosto em mãos a caixa fica desmarcada e desligada.
                value: widget.consentimentoRosto && pode,
                onChanged: widget.habilitado && pode ? (v) => widget.aoMudarConsentimento(v ?? false) : null,
                controlAffinity: ListTileControlAffinity.leading,
                contentPadding: EdgeInsets.zero,
                title: Text('Visitante autorizou o rosto', style: AppTypography.strong(context)),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Só marque se a pessoa tem 18 anos ou mais.', style: secundario),
                    // API antiga: a foto do rosto é tirada no cadastro.
                    if (fotoRosto == null && status == null) Text('A foto será tirada ao cadastrar.', style: secundario),
                  ],
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}
