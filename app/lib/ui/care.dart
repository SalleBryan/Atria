import 'dart:math';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../patient/data.dart' show Tone;
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'expressive.dart';
import 'icons.dart';
import 'layout.dart' show TierContext;
import 'loading.dart';
import 'motion.dart';

/// The pieces of the December 2026 look, as web/src/styles/care.css has them:
/// cards with room around each, pills that change shape under a finger, and
/// one accent. A redesigned screen is made of these.

/// A card of its own: no outline, a soft shadow under it. Pressed, it draws
/// its corners in and springs back.
class CareCard extends StatelessWidget {
  const CareCard({
    super.key,
    required this.child,
    this.onTap,
    this.padding = const EdgeInsets.all(20),
    this.radius = 28,
    this.color,
    this.gradient,
    this.lifted = true,
    this.semanticLabel,
    this.on,
  });
  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry padding;
  final double radius;
  final Color? color;
  final Gradient? gradient;
  final bool lifted;
  final String? semanticLabel;

  /// The line around the one of several that is open beside them.
  final Color? on;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final line = on;
    Widget surface(double r) => DecoratedBox(
      decoration: BoxDecoration(
        color: gradient == null ? color ?? look.card : null,
        gradient: gradient,
        borderRadius: BorderRadius.circular(r),
        boxShadow: lifted ? look.lift : null,
      ),
      child: DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(r),
          border: line == null ? null : Border.all(color: line, width: 2.5),
        ),
        child: Padding(padding: padding, child: child),
      ),
    );
    if (onTap == null) return surface(radius);
    return Pressable(
      onTap: onTap,
      radius: radius,
      scale: .98,
      ink: look.next,
      semanticLabel: semanticLabel,
      builder: (context, pressed) => AnimatedRadius(radius: pressed ? radius * .64 : radius, builder: surface),
    );
  }
}

/// How loudly a [CarePill] asks: the one thing to do, or something beside it.
/// [danger] takes something away, [quiet] stands beside what waits for an
/// answer, and [quietOnStatement] beside the one thing to do on the blue.
enum PillKind { main, soft, onStatement, quietOnStatement, danger, quiet }

/// A pill to press, 48 high. Full width unless [expand] is off.
class CarePill extends StatelessWidget {
  const CarePill(
    this.label, {
    super.key,
    required this.onTap,
    this.icon,
    this.kind = PillKind.main,
    this.expand = true,
    this.busy = false,
  });
  final String label;
  final VoidCallback? onTap;
  final String? icon;

  /// At work: it keeps its colour, and the shape that turns stands before the words.
  final bool busy;
  final PillKind kind;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final (fill, ink) = switch (kind) {
      PillKind.main => (look.next, look.onNext),
      PillKind.soft => (look.soft, look.onSoft),
      PillKind.onStatement => (const Color(0xFFFFFFFF), Look.day.onSoft),
      PillKind.quietOnStatement => (const Color(0x2EFFFFFF), const Color(0xFFFFFFFF)),
      PillKind.danger => (look.badMark, look.onNext),
      PillKind.quiet => (look.waitFill, look.wait),
    };
    return Opacity(
      opacity: onTap == null && !busy ? .45 : 1,
      child: Pressable(
        onTap: onTap,
        radius: 24,
        scale: .96,
        ink: ink,
        semanticLabel: label,
        builder: (context, pressed) => AnimatedContainer(
          duration: AtriaMotion.spatialFastDuration,
          curve: AtriaMotion.spatialFast,
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(pressed ? 12 : 24)),
          child: Row(
            mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (busy) ...[
                ExcludeSemantics(child: LoadingIndicator(size: 18, color: ink)),
                const SizedBox(width: 9),
              ] else if (icon != null) ...[
                AtriaIcon(icon!, size: 18, color: ink),
                const SizedBox(width: 9),
              ],
              Flexible(
                child: Text(label, textAlign: TextAlign.center, style: Words.body(ink, weight: 700)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Pills beside each other in equal parts, or one under the other where a
/// label would not fit whole. On a tablet they keep their own width.
class CarePills extends StatelessWidget {
  const CarePills({super.key, required this.pills, this.least = 180});
  final List<CarePill> pills;

  /// How narrow one may be on a tablet.
  final double least;

  static const _gap = 8.0;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      double needed(CarePill pill) {
        final painter = TextPainter(
          text: TextSpan(text: pill.label, style: Words.body(const Color(0xFF000000), weight: 700)),
          textDirection: Directionality.of(context),
          textScaler: MediaQuery.textScalerOf(context),
        )..layout();
        final width = painter.width + 34 + (pill.icon == null && !pill.busy ? 0 : 27);
        painter.dispose();
        return width;
      }

      if (context.isTablet) {
        return Wrap(
          spacing: _gap,
          runSpacing: _gap,
          children: [
            for (final pill in pills)
              SizedBox(width: needed(pill).clamp(min(least, box.maxWidth), box.maxWidth), child: pill),
          ],
        );
      }
      final each = (box.maxWidth - _gap * (pills.length - 1)) / pills.length;
      if (pills.any((pill) => needed(pill) > each)) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, pill) in pills.indexed) ...[if (i > 0) const SizedBox(height: _gap), pill],
          ],
        );
      }
      return Row(
        children: [
          for (final (i, pill) in pills.indexed) ...[if (i > 0) const SizedBox(width: _gap), Expanded(child: pill)],
        ],
      );
    },
  );
}

/// An icon to press in a 46 circle, for a page's bar and beside a pill.
class CareIconButton extends StatelessWidget {
  const CareIconButton(
    this.icon, {
    super.key,
    required this.label,
    required this.onTap,
    this.size = 46,
    this.iconSize = 21,
    this.color,
    this.fill,
    this.edge,
  });
  final String icon;
  final String label;
  final VoidCallback? onTap;
  final double size;
  final double iconSize;
  final Color? color;
  final Color? fill;
  final Color? edge;

  @override
  Widget build(BuildContext context) {
    final ink = color ?? context.look.navy;
    return Pressable(
      onTap: onTap,
      radius: size / 2,
      scale: .92,
      ink: ink,
      semanticLabel: label,
      builder: (context, pressed) => AnimatedContainer(
        duration: AtriaMotion.spatialFastDuration,
        curve: AtriaMotion.spatialFast,
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: fill,
          border: edge == null ? null : Border.all(color: edge!, width: 1.5),
          borderRadius: BorderRadius.circular(pressed ? size * .26 : size / 2),
        ),
        child: AtriaIcon(icon, size: iconSize, color: ink),
      ),
    );
  }
}

/// Words that open something ("See all"), with room for a finger.
class CareLink extends StatelessWidget {
  const CareLink(this.text, {super.key, required this.onTap, this.semanticLabel});
  final String text;
  final VoidCallback? onTap;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) => Pressable(
    onTap: onTap,
    radius: 14,
    ink: context.look.next,
    semanticLabel: semanticLabel ?? text,
    builder: (context, _) => Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 13),
      child: Text(text, style: Words.detail(context.look.nextInk, weight: 700)),
    ),
  );
}

/// The name of a part of the page, and a way to all of it.
class CarePart extends StatelessWidget {
  const CarePart(this.title, {super.key, this.link, this.onLink});
  final String title;
  final String? link;
  final VoidCallback? onLink;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: BoxConstraints(minHeight: link == null ? 22 : 45),
    child: Padding(
      padding: EdgeInsets.only(left: 4, right: link == null ? 4 : 0),
      child: Row(
        children: [
          Expanded(
            child: Semantics(header: true, child: Text(title, style: Words.name(context.look.title))),
          ),
          if (link != null) CareLink(link!, onTap: onLink, semanticLabel: '$link, $title'),
        ],
      ),
    ),
  );
}

/// An icon in a soft circle, at the head of a card.
class CareDot extends StatelessWidget {
  const CareDot(this.icon, {super.key, this.size = 46});
  final String icon;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    alignment: Alignment.center,
    decoration: BoxDecoration(color: context.look.soft, shape: BoxShape.circle),
    child: AtriaIcon(icon, size: size * .46, color: context.look.nextInk),
  );
}

/// One thing to choose: an icon or a [leading] block, a name, a line about it
/// and an arrow. Each is a card of its own. [tall], it stands beside others
/// on a tablet: the icon above the words, and no arrow.
class CareRow extends StatelessWidget {
  const CareRow({
    super.key,
    this.icon,
    this.leading,
    required this.title,
    this.detail,
    this.detailColor,
    required this.onTap,
    this.semanticLabel,
    this.tall = false,
    this.fill,
    this.on,
  });
  final String? icon;
  final bool tall;
  final Widget? leading;
  final String title;
  final String? detail;
  final Color? detailColor;
  final VoidCallback? onTap;
  final String? semanticLabel;

  /// Another ground than the card's own, inside a pop-up. It has no shadow.
  final Color? fill;

  /// The line around the one of several that is open beside them.
  final Color? on;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final block = leading;
    final words = Column(
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: Words.name(look.title)),
        if (detail != null) ...[
          const SizedBox(height: 2),
          Text(detail!, style: Words.detail(detailColor ?? look.detail)),
        ],
      ],
    );
    if (tall) {
      return CareCard(
        onTap: onTap,
        semanticLabel: semanticLabel,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [block ?? CareDot(icon ?? 'calendar'), const SizedBox(height: 14), words],
        ),
      );
    }
    return CareCard(
      onTap: onTap,
      semanticLabel: semanticLabel,
      color: fill,
      on: on,
      lifted: fill == null,
      padding: EdgeInsets.fromLTRB(block == null ? 14 : 10, 10, 16, 10),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Row(
          children: [
            block ?? CareDot(icon ?? 'calendar'),
            const SizedBox(width: 14),
            Expanded(child: words),
            const SizedBox(width: 10),
            AtriaIcon('chevronRight', size: 18, color: look.detail),
          ],
        ),
      ),
    );
  }
}

/// How a visit stands, in words on its own soft colour.
class CareChip extends StatelessWidget {
  const CareChip(this.text, {super.key, required this.tone, this.onTone = false});
  final String text;
  final Tone tone;

  /// On a ground of its own colour, where the card's colour sets it apart.
  final bool onTone;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final (fill, ink) = switch (tone) {
      Tone.confirmed => (look.goodSoft, look.good),
      Tone.awaiting => (look.waitSoft, look.wait),
      Tone.cancelled => (look.badSoft, look.bad),
      Tone.neutral => (look.soft, look.detail),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
      decoration: BoxDecoration(color: onTone ? look.card : fill, borderRadius: BorderRadius.circular(13)),
      child: Text(text, style: Words.small(ink, weight: 700)),
    );
  }
}

/// A day on a soft tile: the month over the date.
class CareDate extends StatelessWidget {
  const CareDate({super.key, required this.month, required this.date, this.fill, this.ink});
  final String month;
  final String date;
  final Color? fill;
  final Color? ink;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final color = ink ?? look.onSoft;
    return Container(
      constraints: const BoxConstraints(minWidth: 54, minHeight: 54),
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(color: fill ?? look.soft, borderRadius: BorderRadius.circular(20)),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(month, style: Words.small(color).copyWith(fontFamily: 'Outfit', fontSize: 11, letterSpacing: .6)),
          Text(date, style: Words.name(color, weight: 700).copyWith(fontSize: 20, height: 1.1)),
        ],
      ),
    );
  }
}

/// The soft uneven shape behind initials and signs.
BorderRadius careShape(double size) => BorderRadius.only(
  topLeft: Radius.elliptical(size * .58, size * .48),
  topRight: Radius.elliptical(size * .42, size * .56),
  bottomRight: Radius.elliptical(size * .48, size * .44),
  bottomLeft: Radius.elliptical(size * .52, size * .52),
);

/// What an empty place will hold: a sign, a name, one line and the next step.
/// Never a bare "nothing yet".
class CareEmpty extends StatelessWidget {
  const CareEmpty({
    super.key,
    required this.icon,
    required this.title,
    required this.line,
    this.action,
    this.onAction,
    this.inCard = false,
  });
  final String icon;
  final String title;
  final String line;
  final String? action;
  final VoidCallback? onAction;

  /// Inside a card already, so it stands on the ground's colour with no shadow.
  final bool inCard;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      color: inCard ? look.ground : null,
      lifted: !inCard,
      padding: const EdgeInsets.fromLTRB(20, 28, 20, 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 72,
              height: 72,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: look.soft, borderRadius: careShape(72)),
              child: AtriaIcon(icon, size: 28, color: look.nextInk),
            ),
          ),
          const SizedBox(height: 16),
          Text(title, textAlign: TextAlign.center, style: Words.name(look.title)),
          const SizedBox(height: 6),
          Text(line, textAlign: TextAlign.center, style: Words.detail(look.detail)),
          if (action != null) ...[const SizedBox(height: 20), CarePill(action!, onTap: onAction)],
        ],
      ),
    );
  }
}

/// The head of a place on a phone: whose app this is, and what can be
/// reached from anywhere.
class CareBar extends StatelessWidget {
  const CareBar({super.key, this.actions = const []});
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return SizedBox(
      height: 60,
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            alignment: Alignment.center,
            decoration: BoxDecoration(gradient: look.mark, borderRadius: BorderRadius.circular(13)),
            child: AtriaIcon('pulse', size: 20, color: look.onNext),
          ),
          const SizedBox(width: 10),
          Expanded(
            // The name is part of the mark, so it keeps the mark's size.
            child: MediaQuery.withNoTextScaling(
              child: Text(
                'ATRIA',
                style: Words.name(look.navy).copyWith(fontSize: 19, letterSpacing: 1.2),
                semanticsLabel: tr('Atria'),
              ),
            ),
          ),
          ...actions,
        ],
      ),
    );
  }
}
