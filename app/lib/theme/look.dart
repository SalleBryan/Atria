import 'package:flutter/material.dart';

import 'tokens.dart';

/// The colours of the December 2026 look, named for what they do, the same
/// names and values as web/src/styles/tokens.css. A redesigned screen reads
/// every colour from here (`context.look`), so it is right in light and dark.
@immutable
class Look extends ThemeExtension<Look> {
  const Look({
    required this.card,
    required this.ground,
    required this.soft,
    required this.wash,
    required this.onSoft,
    required this.next,
    required this.nextInk,
    required this.light,
    required this.navy,
    required this.title,
    required this.detail,
    required this.edge,
    required this.hair,
    required this.off,
    required this.good,
    required this.goodSoft,
    required this.goodMark,
    required this.wait,
    required this.waitSoft,
    required this.waitMark,
    required this.bad,
    required this.badSoft,
    required this.badMark,
    required this.shade,
    required this.busy,
  });

  final Color card;
  final Color ground;
  final Color soft;
  final Color wash;
  final Color onSoft;

  /// The one accent, as a fill (white is read on it) and as ink.
  final Color next;
  final Color nextInk;
  final Color light;
  final Color navy;
  final Color title;
  final Color detail;
  final Color edge;
  final Color hair;
  final Color off;
  final Color good;
  final Color goodSoft;
  final Color goodMark;
  final Color wait;
  final Color waitSoft;
  final Color waitMark;
  final Color bad;
  final Color badSoft;
  final Color badMark;
  final Color shade;

  /// How full a day is, from the palest to the strongest (web `--busy-1` to 4).
  final List<Color> busy;

  static const day = Look(
    card: Color(0xFFFFFFFF),
    ground: Color(0xFFEEF3FD),
    soft: Color(0xFFDCE8FD),
    wash: Color(0xFFDCE8FD),
    onSoft: Color(0xFF1B4FB8),
    next: Color(0xFF2461DB),
    nextInk: Color(0xFF235FD8),
    light: Color(0xFF4A83F0),
    navy: Color(0xFF0B2462),
    title: Color(0xFF0D1B34),
    detail: Color(0xFF4B5D80),
    edge: Color(0xFF8A94A8),
    hair: Color(0xFFE3EAF8),
    off: Color(0xFFC3CDE0),
    good: Color(0xFF0A6B45),
    goodSoft: Color(0xFFD8F3E5),
    goodMark: Color(0xFF0E9C6B),
    wait: Color(0xFF8A4B00),
    waitSoft: Color(0xFFFFEDCF),
    waitMark: Color(0xFFD98324),
    bad: Color(0xFF97201A),
    badSoft: Color(0xFFFDE4E2),
    badMark: Color(0xFFC0322A),
    shade: Color(0xFF102A5E),
    busy: [Color(0xFFDBE7FE), Color(0xFFB3CDFD), Color(0xFF86B1FD), Color(0xFF6098FF)],
  );

  static const night = Look(
    card: Color(0xFF182338),
    ground: Color(0xFF0D1424),
    soft: Color(0xFF24375F),
    wash: Color(0xFF121B31),
    onSoft: Color(0xFFBCD2FF),
    next: Color(0xFF2F69E2),
    nextInk: Color(0xFF8FB5FF),
    light: Color(0xFF4A83F0),
    navy: Color(0xFFCFDDFB),
    title: Color(0xFFE8EEFB),
    detail: Color(0xFFAAB8D6),
    edge: Color(0xFF76839F),
    hair: Color(0xFF2A3752),
    off: Color(0xFF55617C),
    good: Color(0xFF7FDFB3),
    goodSoft: Color(0xFF123A2C),
    goodMark: Color(0xFF2BB985),
    wait: Color(0xFFFFCB8A),
    waitSoft: Color(0xFF432F10),
    waitMark: Color(0xFFE39A44),
    bad: Color(0xFFFFB4AC),
    badSoft: Color(0xFF4A2020),
    badMark: Color(0xFFD0413A),
    shade: Color(0xFF00040E),
    busy: [Color(0xFF1F3157), Color(0xFF274180), Color(0xFF2F52A6), Color(0xFF3A64C8)],
  );

  /// What stands on the accent, in light and dark alike.
  Color get onNext => const Color(0xFFFFFFFF);

  /// The page: a wash of blue shading into the ground.
  Gradient get page => LinearGradient(
    begin: Alignment.topCenter,
    end: Alignment.bottomCenter,
    colors: [wash, ground],
    stops: const [0, .34],
  );

  /// The one strong card on a screen (web `--next-ground`).
  Gradient get statement =>
      cssGradient(150, [const Color(0xFF123A8C), next, Color.lerp(light, next, .55)!], const [0, .58, 1]);

  /// The ground of what waits for an answer, and a deeper tone to stand on it.
  Color get waitGround => Color.alphaBlend(waitSoft.withValues(alpha: .62), card);
  Color get waitFill => Color.alphaBlend(waitMark.withValues(alpha: .16), waitSoft);

  /// The mark's own blue.
  Gradient get mark => cssGradient(140, [light, next]);

  /// Under a card: soft, and drawn in below it.
  List<BoxShadow> get lift => [
    BoxShadow(offset: const Offset(0, 10), blurRadius: 30, spreadRadius: -14, color: shade.withValues(alpha: .16)),
  ];

  /// Under what floats over the page.
  List<BoxShadow> get float => [
    BoxShadow(offset: const Offset(0, 10), blurRadius: 28, color: shade.withValues(alpha: .16)),
  ];

  @override
  Look copyWith() => this;

  @override
  Look lerp(Look? other, double t) {
    if (other == null) return this;
    Color mix(Color a, Color b) => Color.lerp(a, b, t)!;
    return Look(
      card: mix(card, other.card),
      ground: mix(ground, other.ground),
      soft: mix(soft, other.soft),
      wash: mix(wash, other.wash),
      onSoft: mix(onSoft, other.onSoft),
      next: mix(next, other.next),
      nextInk: mix(nextInk, other.nextInk),
      light: mix(light, other.light),
      navy: mix(navy, other.navy),
      title: mix(title, other.title),
      detail: mix(detail, other.detail),
      edge: mix(edge, other.edge),
      hair: mix(hair, other.hair),
      off: mix(off, other.off),
      good: mix(good, other.good),
      goodSoft: mix(goodSoft, other.goodSoft),
      goodMark: mix(goodMark, other.goodMark),
      wait: mix(wait, other.wait),
      waitSoft: mix(waitSoft, other.waitSoft),
      waitMark: mix(waitMark, other.waitMark),
      bad: mix(bad, other.bad),
      badSoft: mix(badSoft, other.badSoft),
      badMark: mix(badMark, other.badMark),
      shade: mix(shade, other.shade),
      busy: [for (final (i, at) in busy.indexed) mix(at, other.busy[i])],
    );
  }
}

extension LookContext on BuildContext {
  Look get look => Theme.of(this).extension<Look>() ?? Look.day;
}

/// The six sizes a page uses (web/src/styles/page.css). A page's name and the
/// one thing that matters are set in the display face; the rest is read.
abstract final class Words {
  static TextStyle _style(String family, double size, double line, int weight, double spacing, Color color) =>
      TextStyle(
        fontFamily: family,
        fontSize: size,
        height: line / size,
        fontWeight: FontWeight.values[weight ~/ 100 - 1],
        fontVariations: [FontVariation.weight(weight.toDouble())],
        letterSpacing: spacing * size,
        color: color,
      );

  static TextStyle title(Color color) => _style('Outfit', 28, 34, 700, -.03, color);
  static TextStyle heading(Color color) => _style('Outfit', 22, 28, 600, -.02, color);
  static TextStyle name(Color color, {int weight = 600}) => _style('Outfit', 17, 22, weight, -.015, color);
  static TextStyle body(Color color, {int weight = 500}) => _style('PlusJakartaSans', 15, 21, weight, 0, color);
  static TextStyle detail(Color color, {int weight = 500}) => _style('PlusJakartaSans', 14, 19, weight, 0, color);
  static TextStyle small(Color color, {int weight = 600}) => _style('PlusJakartaSans', 12, 16, weight, 0, color);
}
