import 'package:flutter/material.dart';

import '../theme/look.dart';
import '../theme/tokens.dart';
import 'expressive.dart';

/// A card: white, with no outline and a soft shadow drawn in under it, as
/// every card has been since the December 2026 redesign (theme/look.dart). It
/// keeps its old name while the screens that use it are rebuilt one by one
/// from ui/care.dart. Pressed, it draws its corners in and springs back.
class Glass extends StatelessWidget {
  const Glass({
    super.key,
    required this.child,
    this.radius = 24,
    this.padding = EdgeInsets.zero,
    this.onTap,
    this.height,
    this.semanticLabel,
  });
  final Widget child;
  final double radius;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final double? height;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget surface(double r) => Container(
      height: height,
      padding: padding,
      decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(r), boxShadow: look.lift),
      child: child,
    );
    if (onTap == null) return surface(radius);
    return Pressable(
      onTap: onTap,
      radius: radius,
      semanticLabel: semanticLabel,
      builder: (context, pressed) => AnimatedRadius(radius: pressed ? radius * .66 : radius, builder: surface),
    );
  }
}

/// Animates a corner radius on the fast spatial spring for a builder.
class AnimatedRadius extends StatelessWidget {
  const AnimatedRadius({super.key, required this.radius, required this.builder});
  final double radius;
  final Widget Function(double radius) builder;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(end: radius),
    duration: AtriaMotion.spatialFastDuration,
    curve: AtriaMotion.spatialFast,
    builder: (context, r, _) => builder(r),
  );
}

/// Glass on the blue accent (28:40): white from 30% to 12%, white hairline.
BoxDecoration glassOnAccent(double radius) => BoxDecoration(
  gradient: cssGradient(169, [Colors.white.withValues(alpha: .3), Colors.white.withValues(alpha: .12)], [.145, .855]),
  borderRadius: BorderRadius.circular(radius),
  border: Border.all(color: Colors.white.withValues(alpha: .7)),
);

/// The accent gradient on a chip or indicator (28:62).
LinearGradient accentGradient([double degrees = 145]) =>
    cssGradient(degrees, const [AtriaColors.blue500, Color(0xFF2565DE)], [.145, .855]);
