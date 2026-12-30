import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'expressive.dart';

/// One part of a whole: its name, its colour, and how many.
typedef ChartPart = ({String label, Color color, int value});

/// A thousand and over reads in threes.
String figure(int n) {
  final said = n.abs().toString();
  final out = StringBuffer(n < 0 ? '-' : '');
  for (var i = 0; i < said.length; i++) {
    if (i > 0 && (said.length - i) % 3 == 0) out.write(',');
    out.write(said[i]);
  }
  return out.toString();
}

/// Every part in words, for who hears the page.
String partsInWords(Iterable<ChartPart> parts) => [
  for (final p in parts)
    if (p.value > 0) '${p.label} ${figure(p.value)}',
].join(', ');

Duration _still(BuildContext context, Duration length) =>
    MediaQuery.disableAnimationsOf(context) ? Duration.zero : length;

/// A card with a chart on it: its name, a line about it, and the chart.
class ChartCard extends StatelessWidget {
  const ChartCard({super.key, required this.title, this.line, required this.child});
  final String title;
  final String? line;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(title, style: Words.name(look.title))),
          if (line != null) ...[const SizedBox(height: 3), Text(line!, style: Words.detail(look.detail))],
          const SizedBox(height: 16),
          child,
        ],
      ),
    );
  }
}

/// How a whole divides, as a ring of rounded blocks with every part named and
/// counted beside it. Pressing a part's name brings it forward (web: DonutChart).
class CareRing extends StatefulWidget {
  const CareRing({super.key, required this.title, this.line, required this.parts, required this.whole});
  final String title;
  final String? line;
  final List<ChartPart> parts;

  /// What the parts add up to, under the figure in the middle: "visits".
  final String whole;

  @override
  State<CareRing> createState() => _CareRingState();
}

class _CareRingState extends State<CareRing> {
  String? _at;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final parts = widget.parts.where((p) => p.value > 0).toList();
    final total = parts.fold(0, (sum, p) => sum + p.value);
    final at = parts.where((p) => p.label == _at).firstOrNull;
    return ChartCard(
      title: widget.title,
      line: widget.line,
      child: LayoutBuilder(
        builder: (context, box) {
          final scale = MediaQuery.textScalerOf(context).scale(1);
          final beside = box.maxWidth >= 136 + 20 + 170 * scale;
          final size = beside ? 136.0 : 164.0;
          final ring = Center(
            child: TweenAnimationBuilder(
              tween: Tween(begin: 0.0, end: 1.0),
              duration: _still(context, AtriaMotion.spatialSlowDuration),
              curve: Curves.easeOutCubic,
              builder: (context, drawn, child) => CustomPaint(
                painter: _Ring(parts: parts, total: total, drawn: drawn, at: at?.label, track: look.ground),
                child: SizedBox.square(dimension: size, child: child),
              ),
              // The figure is read in the names beside it as well.
              child: ExcludeSemantics(
                child: Center(
                  child: MediaQuery.withNoTextScaling(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(figure(at?.value ?? total), style: Words.heading(look.title).copyWith(height: 1.1)),
                        Text(
                          at == null ? tr(widget.whole) : '${(at.value / total * 100).round()}%',
                          style: Words.small(look.detail),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
          final names = Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final p in parts)
                _PartName(
                  p,
                  share: total == 0 ? 0 : (p.value / total * 100).round(),
                  on: at?.label == p.label,
                  onTap: () {
                    HapticFeedback.selectionClick();
                    setState(() => _at = _at == p.label ? null : p.label);
                  },
                ),
            ],
          );
          return beside
              ? Row(
                  children: [
                    ring,
                    const SizedBox(width: 20),
                    Expanded(child: names),
                  ],
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [ring, const SizedBox(height: 14), names],
                );
        },
      ),
    );
  }
}

class _PartName extends StatelessWidget {
  const _PartName(this.part, {required this.share, required this.on, required this.onTap});
  final ChartPart part;
  final int share;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Pressable(
      onTap: onTap,
      radius: 12,
      scale: .98,
      ink: look.next,
      semanticLabel: '${part.label}, ${figure(part.value)}, $share%',
      builder: (context, _) => Container(
        constraints: const BoxConstraints(minHeight: 40),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(color: on ? look.ground : null, borderRadius: BorderRadius.circular(12)),
        child: Row(
          children: [
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(color: part.color, borderRadius: BorderRadius.circular(4)),
            ),
            const SizedBox(width: 9),
            Expanded(child: Text(part.label, style: Words.detail(look.detail, weight: 600))),
            const SizedBox(width: 8),
            Text(figure(part.value), style: Words.detail(look.title, weight: 700)),
          ],
        ),
      ),
    );
  }
}

/// The ring itself: a block for each part with a gap between, corners drawn in.
class _Ring extends CustomPainter {
  _Ring({required this.parts, required this.total, required this.drawn, required this.at, required this.track});
  final List<ChartPart> parts;
  final int total;
  final double drawn;
  final String? at;
  final Color track;

  @override
  void paint(Canvas canvas, Size size) {
    final wide = size.shortestSide * .145;
    final centre = size.center(Offset.zero);
    final radius = (size.shortestSide - wide) / 2 - 2;
    final ring = Rect.fromCircle(center: centre, radius: radius);
    Paint stroke(Color color, double width) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..color = color;
    canvas.drawArc(ring, 0, math.pi * 2, false, stroke(track, wide));
    if (total == 0) return;
    if (parts.length == 1) {
      canvas.drawArc(ring, -math.pi / 2, math.pi * 2 * drawn, false, stroke(parts.single.color, wide));
      return;
    }
    // Two units of the page's own colour stand between the blocks.
    final gap = 3 / radius;
    var from = -math.pi / 2;
    for (final part in parts) {
      final sweep = part.value / total * math.pi * 2 * drawn;
      final shown = math.max(sweep - gap, .012);
      final faded = at != null && at != part.label;
      final path = _block(centre, radius - wide / 2, radius + wide / 2, from + gap / 2, shown);
      canvas.drawPath(path, Paint()..color = part.color.withValues(alpha: faded ? .35 : 1));
      from += sweep;
    }
  }

  /// A piece of the ring with its four corners rounded.
  Path _block(Offset centre, double inner, double outer, double from, double sweep) {
    final corner = math.min(5.0, math.min((outer - inner) / 2, inner * sweep / 2.2));
    Offset on(double r, double a) => centre + Offset(math.cos(a), math.sin(a)) * r;
    final (outerTurn, innerTurn) = (corner / outer, corner / inner);
    final to = from + sweep;
    return Path()
      ..moveTo(on(outer, from + outerTurn).dx, on(outer, from + outerTurn).dy)
      ..arcTo(Rect.fromCircle(center: centre, radius: outer), from + outerTurn, sweep - outerTurn * 2, false)
      ..quadraticBezierTo(on(outer, to).dx, on(outer, to).dy, on(outer - corner, to).dx, on(outer - corner, to).dy)
      ..lineTo(on(inner + corner, to).dx, on(inner + corner, to).dy)
      ..quadraticBezierTo(
        on(inner, to).dx,
        on(inner, to).dy,
        on(inner, to - innerTurn).dx,
        on(inner, to - innerTurn).dy,
      )
      ..arcTo(Rect.fromCircle(center: centre, radius: inner), to - innerTurn, -(sweep - innerTurn * 2), false)
      ..quadraticBezierTo(
        on(inner, from).dx,
        on(inner, from).dy,
        on(inner + corner, from).dx,
        on(inner + corner, from).dy,
      )
      ..lineTo(on(outer - corner, from).dx, on(outer - corner, from).dy)
      ..quadraticBezierTo(
        on(outer, from).dx,
        on(outer, from).dy,
        on(outer, from + outerTurn).dx,
        on(outer, from + outerTurn).dy,
      )
      ..close();
  }

  @override
  bool shouldRepaint(_Ring old) =>
      old.drawn != drawn || old.at != at || old.total != total || old.parts.length != parts.length;
}

/// Several totals on one scale, each bar divided into the same parts. Pressing
/// a bar says its parts in words (web: Bars).
class CareBars extends StatefulWidget {
  const CareBars({super.key, required this.title, required this.rows});
  final String title;
  final List<({String id, String label, List<ChartPart> parts})> rows;

  @override
  State<CareBars> createState() => _CareBarsState();
}

class _CareBarsState extends State<CareBars> {
  String? _at;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final rows = widget.rows;
    int sum(List<ChartPart> parts) => parts.fold(0, (n, p) => n + p.value);
    final top = rows.fold(1, (most, r) => math.max(most, sum(r.parts)));
    final at = rows.where((r) => r.id == _at).firstOrNull;
    final names = <String, Color>{
      for (final row in rows)
        for (final p in row.parts)
          if (p.value > 0) p.label: p.color,
    };
    return ChartCard(
      title: widget.title,
      line: at == null ? tr('Press a bar for its figures.') : '${at.label}: ${partsInWords(at.parts).toLowerCase()}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, row) in rows.indexed) ...[
            if (i > 0) const SizedBox(height: 4),
            Pressable(
              onTap: () {
                HapticFeedback.selectionClick();
                setState(() => _at = _at == row.id ? null : row.id);
              },
              radius: 12,
              scale: .99,
              ink: look.next,
              semanticLabel: '${row.label}: ${partsInWords(row.parts)}',
              builder: (context, _) => AnimatedOpacity(
                duration: AtriaMotion.effectsDefaultDuration,
                opacity: at == null || at.id == row.id ? 1 : .45,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 7),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Expanded(child: Text(row.label, style: Words.detail(look.title, weight: 600))),
                          const SizedBox(width: 10),
                          Text(figure(sum(row.parts)), style: Words.detail(look.title, weight: 700)),
                        ],
                      ),
                      const SizedBox(height: 6),
                      _Bar(parts: row.parts, share: sum(row.parts) / top),
                    ],
                  ),
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          ChartKey([for (final MapEntry(:key, :value) in names.entries) (key, value)]),
        ],
      ),
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({required this.parts, required this.share});
  final List<ChartPart> parts;
  final double share;

  @override
  Widget build(BuildContext context) {
    final filled = parts.where((p) => p.value > 0).toList();
    return SizedBox(
      height: 14,
      width: double.infinity,
      child: TweenAnimationBuilder(
        tween: Tween(begin: 0.0, end: share),
        duration: _still(context, AtriaMotion.spatialSlowDuration),
        curve: Curves.easeOutCubic,
        builder: (context, at, child) =>
            FractionallySizedBox(alignment: Alignment.centerLeft, widthFactor: at, child: child),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(5),
          child: Row(
            children: [
              for (final (i, p) in filled.indexed) ...[
                if (i > 0) const SizedBox(width: 2),
                Expanded(
                  flex: p.value,
                  child: ColoredBox(color: p.color, child: const SizedBox.expand()),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// What each colour stands for.
class ChartKey extends StatelessWidget {
  const ChartKey(this.names, {super.key});
  final List<(String, Color)> names;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Wrap(
      spacing: 16,
      runSpacing: 6,
      children: [
        for (final (name, color) in names)
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 11,
                height: 11,
                decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4)),
              ),
              const SizedBox(width: 7),
              Flexible(child: Text(name, style: Words.small(context.look.detail))),
            ],
          ),
      ],
    ),
  );
}

/// A share as Material's wavy bar: the part done moves in waves, the rest is a
/// flat line after it (web: WavyShare).
class WavyShare extends StatelessWidget {
  const WavyShare(this.share, {super.key, required this.label});
  final double share;
  final String label;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      label: label,
      value: '${(share * 100).round()}%',
      child: TweenAnimationBuilder(
        tween: Tween(begin: 0.0, end: share.clamp(0.0, 1.0)),
        duration: _still(context, AtriaMotion.spatialSlowDuration),
        curve: Curves.easeOutCubic,
        builder: (context, at, _) => CustomPaint(
          painter: _Wave(at: at, done: look.next, rest: look.off),
          child: const SizedBox(height: 16, width: double.infinity),
        ),
      ),
    );
  }
}

class _Wave extends CustomPainter {
  _Wave({required this.at, required this.done, required this.rest});
  final double at;
  final Color done;
  final Color rest;

  @override
  void paint(Canvas canvas, Size size) {
    const thick = 5.0, wave = 24.0, high = 4.0;
    final middle = size.height / 2;
    final to = size.width * at;
    Paint line(Color color) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = thick
      ..color = color;
    if (to > thick) {
      final path = Path()..moveTo(thick / 2, middle);
      for (var x = thick / 2; x <= to - thick / 2; x += 1.5) {
        path.lineTo(x, middle - math.sin((x - thick / 2) / wave * math.pi * 2) * high);
      }
      canvas.drawPath(path, line(done));
    }
    if (to + thick * 2 < size.width) {
      canvas.drawLine(Offset(to + thick * 1.6, middle), Offset(size.width - thick / 2, middle), line(rest));
    }
  }

  @override
  bool shouldRepaint(_Wave old) => old.at != at || old.done != done;
}

/// A share as a plain bar, for one of several beside each other.
class ShareBar extends StatelessWidget {
  const ShareBar(this.share, {super.key, required this.label});
  final double share;
  final String label;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      label: label,
      value: '${(share * 100).round()}%',
      child: Container(
        height: 8,
        decoration: BoxDecoration(color: look.hair, borderRadius: BorderRadius.circular(4)),
        alignment: Alignment.centerLeft,
        child: TweenAnimationBuilder(
          tween: Tween(begin: 0.0, end: share.clamp(0.0, 1.0)),
          duration: _still(context, AtriaMotion.spatialSlowDuration),
          curve: Curves.easeOutCubic,
          builder: (context, at, _) => FractionallySizedBox(
            widthFactor: at,
            child: Container(
              height: 8,
              decoration: BoxDecoration(color: look.next, borderRadius: BorderRadius.circular(4)),
            ),
          ),
        ),
      ),
    );
  }
}
