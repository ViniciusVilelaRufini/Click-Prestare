import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/visitantes_presenca.dart';
import 'package:flutter/material.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Id do cadastro (Visitas.id) que o evento permite abrir na tela de edição,
/// ou null quando não há o que abrir: evento do próprio morador, pessoa sem
/// vínculo seguro com a unidade, ou usuário sem permissão de editar
/// (porteiro não edita cadastro feito pelo morador).
int? cadastroDoEvento(Map evento, {required String userType}) {
  if ((evento['categoria'] ?? '').toString() == 'voce') return null;
  final tipo = (evento['tipo_pessoa'] ?? '').toString();
  if (tipo != 'visitante' && tipo != 'prestador') return null;
  final id = int.tryParse(evento['id_visita']?.toString() ?? '');
  if (id == null || id <= 0) return null;
  if (!podeEditarVisitante(userType: userType, canManage: true)) return null;
  return id;
}

/// Conteúdo da gaveta de detalhes de um evento de acesso: foto da pessoa (a
/// mesma da linha do feed: a da chamada quando houver, senão a do cadastro),
/// dados do acesso e, quando dá, o atalho para o cadastro.
class DetalhesEvento extends StatelessWidget {
  final Map evento;
  final String dataHora;
  final IconData metodoIcone;
  final String metodoRotulo;

  /// Quando não nulo, mostra "Ver cadastro" e chama com o id da visita.
  final int? idCadastro;
  final void Function(int idCadastro)? onVerCadastro;
  final VoidCallback onFechar;

  const DetalhesEvento({
    super.key,
    required this.evento,
    required this.dataHora,
    required this.metodoIcone,
    required this.metodoRotulo,
    required this.onFechar,
    this.idCadastro,
    this.onVerCadastro,
  });

  @override
  Widget build(BuildContext context) {
    final e = evento;
    final isEntrada = (e['evento'] ?? '').toString() == 'entrada';
    final isVoce = (e['categoria'] ?? '').toString() == 'voce';
    final tipoPessoa = (e['tipo_pessoa'] ?? '').toString();
    final nome = (e['nome'] ?? '').toString();
    final condominio = (e['condominio'] ?? '').toString();
    final confianca = e['confianca'];
    final foto = (e['foto'] ?? '').toString().trim();

    final Color cor = isEntrada ? AppColors.success : AppColors.primary;
    final IconData icon = isEntrada ? PhosphorIcons.signIn : PhosphorIcons.signOut;
    final String tag = isVoce
        ? 'Morador (Você)'
        : (tipoPessoa == 'prestador' ? 'Prestador de Serviço' : 'Visitante');
    final Color tagColor = isVoce ? AppColors.primary : AppColors.warning;
    final nomeExibido = nome.isNotEmpty ? nome : (isVoce ? 'Você' : 'Visitante');
    final mostrarCadastro = idCadastro != null && onVerCadastro != null;

    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border(top: BorderSide(color: AppColors.border(context))),
      ),
      padding: const EdgeInsets.fromLTRB(
          AppSpacing.xl, AppSpacing.md, AppSpacing.xl, AppSpacing.xxl),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Indicador de arrasto
              Center(
                child: Container(
                  width: 40,
                  height: 3,
                  margin: const EdgeInsets.only(bottom: AppSpacing.lg),
                  color: AppColors.textTertiary(context).withValues(alpha: 0.4),
                ),
              ),

              if (foto.isNotEmpty) ...[
                _FotoDoEvento(url: foto, nome: nomeExibido),
                const SizedBox(height: AppSpacing.lg),
              ],

              // Cabeçalho com ícone do acesso
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(AppSpacing.md),
                    color: AppColors.accentGhost(context),
                    child: Icon(icon, color: cor, size: 28),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          (isEntrada ? 'Entrada Registrada' : 'Saída Registrada')
                              .toUpperCase(),
                          style: AppTypography.headline(context).copyWith(
                            fontWeight: FontWeight.bold,
                            color: cor,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          dataHora,
                          style: AppTypography.caption(context).copyWith(
                            color: AppColors.textSecondary(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),

              const SizedBox(height: AppSpacing.xl),
              Divider(height: 1, color: AppColors.border(context)),
              const SizedBox(height: AppSpacing.lg),

              _LinhaInfo(
                icon: PhosphorIcons.user,
                titulo: 'Pessoa',
                valor: nomeExibido,
                badge: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  color: tagColor.withValues(alpha: 0.12),
                  child: Text(
                    tag,
                    style: AppTypography.tiny(context).copyWith(
                      color: tagColor,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.md),

              if (condominio.isNotEmpty) ...[
                _LinhaInfo(
                  icon: PhosphorIcons.buildings,
                  titulo: 'Condomínio',
                  valor: condominio,
                ),
                const SizedBox(height: AppSpacing.md),
              ],

              _LinhaInfo(
                icon: metodoIcone,
                titulo: 'Método de Acesso',
                valor: metodoRotulo,
                extra: confianca is num
                    ? Text(
                        'Precisão: ${(confianca * 100).toStringAsFixed(0)}%',
                        style: AppTypography.tiny(context).copyWith(
                          color: AppColors.textTertiary(context),
                        ),
                      )
                    : null,
              ),

              const SizedBox(height: AppSpacing.xxl),

              Row(
                children: [
                  Expanded(
                    child: mostrarCadastro
                        ? OutlinedButton(
                            onPressed: onFechar,
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                              side: BorderSide(
                                  color: AppColors.textTertiary(context)
                                      .withValues(alpha: 0.3)),
                              shape: const RoundedRectangleBorder(
                                  borderRadius: BorderRadius.zero),
                            ),
                            child: Text('Fechar'.toUpperCase(),
                                style: AppTypography.body(context)),
                          )
                        : ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AppColors.brand,
                              foregroundColor: AppColors.onBrand,
                              minimumSize: const Size.fromHeight(48),
                              shape: const RoundedRectangleBorder(
                                  borderRadius: BorderRadius.zero),
                            ),
                            onPressed: onFechar,
                            child: Text('Fechar'.toUpperCase(),
                                style: const TextStyle(
                                    fontSize: 15, fontWeight: FontWeight.bold)),
                          ),
                  ),
                  if (mostrarCadastro) ...[
                    const SizedBox(width: 12),
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: () => onVerCadastro!(idCadastro!),
                        icon: Icon(PhosphorIcons.pencilSimple,
                            color: AppColors.onBrand, size: 18),
                        label: Text(
                          'Ver cadastro'.toUpperCase(),
                          style: TextStyle(
                            color: AppColors.onBrand,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.brand,
                          minimumSize: const Size.fromHeight(48),
                          shape: const RoundedRectangleBorder(
                              borderRadius: BorderRadius.zero),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Foto grande do evento; toque abre em tela cheia com zoom. Se o link falhar,
/// some sem deixar buraco.
class _FotoDoEvento extends StatelessWidget {
  final String url;
  final String nome;

  const _FotoDoEvento({required this.url, required this.nome});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Foto de $nome',
      button: true,
      child: GestureDetector(
        key: const Key('detalhes-evento-foto'),
        onTap: () => _abrirTelaCheia(context),
        child: Container(
          height: 240,
          width: double.infinity,
          decoration: BoxDecoration(
            color: AppColors.surface(context),
            border: Border.all(color: AppColors.border(context)),
          ),
          child: Image.network(
            url,
            fit: BoxFit.cover,
            alignment: const Alignment(0, -0.3),
            errorBuilder: (_, __, ___) => const SizedBox.shrink(),
          ),
        ),
      ),
    );
  }

  void _abrirTelaCheia(BuildContext context) {
    showDialog<void>(
      context: context,
      barrierColor: Colors.black.withValues(alpha: 0.92),
      builder: (ctx) => GestureDetector(
        onTap: () => Navigator.pop(ctx),
        child: Center(
          child: InteractiveViewer(
            maxScale: 4,
            child: Image.network(url, fit: BoxFit.contain,
                errorBuilder: (_, __, ___) => const SizedBox.shrink()),
          ),
        ),
      ),
    );
  }
}

class _LinhaInfo extends StatelessWidget {
  final IconData icon;
  final String titulo;
  final String valor;
  final Widget? badge;
  final Widget? extra;

  const _LinhaInfo({
    required this.icon,
    required this.titulo,
    required this.valor,
    this.badge,
    this.extra,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Row(
        children: [
          Icon(icon, size: 20, color: AppColors.primary),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  titulo,
                  style: AppTypography.tiny(context).copyWith(
                    color: AppColors.textTertiary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  valor,
                  style: AppTypography.body(context).copyWith(
                    fontWeight: FontWeight.w600,
                    color: AppColors.textPrimary(context),
                  ),
                ),
                if (extra != null) ...[
                  const SizedBox(height: 2),
                  extra!,
                ],
              ],
            ),
          ),
          if (badge != null) badge!,
        ],
      ),
    );
  }
}
