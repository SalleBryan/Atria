import 'package:flutter/material.dart';

import '../theme/look.dart';
import '../theme/tokens.dart';

/// Rises into place on a Material spring, 30 ms apart per row (ADR 0019).
/// Reduced motion skips it.
class Rise extends StatelessWidget {
  const Rise({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;

  // Each part of a screen rises 12 on the default spatial spring and fades
  // on the effects spring, 30ms after the one above it; past the sixth, all
  // arrive together, so a long screen is never still waiting to appear.
  static const _step = 30;
  static const _travel = 12.0;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) return child;
    final delay = _step * index.clamp(0, 6);
    final run = AtriaMotion.spatialDefaultDuration.inMilliseconds;
    final total = Duration(milliseconds: run + delay);
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: total,
      builder: (context, t, child) {
        final local = ((t * total.inMilliseconds - delay) / run).clamp(0.0, 1.0);
        final move = AtriaMotion.spatialDefault.transform(local);
        // The fade is done in the first half, while the spring does its travel.
        final fade = AtriaMotion.effects.transform((local * 2).clamp(0.0, 1.0));
        return Opacity(
          opacity: fade,
          child: Transform.translate(offset: Offset(0, _travel * (1 - move)), child: child),
        );
      },
      child: child,
    );
  }
}

/// The page every signed-in screen sits on: a wash of blue shading into the
/// pale ground, as the web's `.care-app`.
class PageBackground extends StatelessWidget {
  const PageBackground({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(gradient: context.look.page),
    child: SizedBox.expand(child: child),
  );
}

/// The Atria mark (32:8): the pulse on the blue gradient, 56 square.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 56});
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      gradient: cssGradient(145, const [AtriaColors.blue500, Color(0xFF2159D2)], [.141, .859]),
      borderRadius: BorderRadius.circular(size * 19 / 56),
      boxShadow: const [BoxShadow(offset: Offset(0, 10), blurRadius: 24, color: Color(0x572159D2))],
    ),
    child: CustomPaint(painter: _Pulse(), size: Size.square(size)),
  );
}

/// The pulse from 32:9, on its 27 unit grid inside the 56 square.
class _Pulse extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final unit = size.width / 56;
    final origin = Offset(14.5 * unit, 14.5 * unit);
    const points = [
      (3.375, 13.5),
      (7.875, 13.5),
      (10.125, 7.875),
      (13.5, 19.125),
      (16.3125, 12.375),
      (18.3375, 15.75),
      (23.625, 15.75),
    ];
    final path = Path();
    for (var i = 0; i < points.length; i++) {
      final p = origin + Offset(points[i].$1 * unit, points[i].$2 * unit);
      i == 0 ? path.moveTo(p.dx, p.dy) : path.lineTo(p.dx, p.dy);
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = Colors.white
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.475 * unit
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_Pulse old) => false;
}

enum NoticeTone { info, error, success }
