import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show OverflowBoxFit;

import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'expressive.dart';
import 'icons.dart';
import 'layout.dart' show TierContext;
import 'loading.dart';
import 'widgets.dart' show PageBackground;

/// What a page of the December 2026 look is made of, beside the cards of
/// care.dart: its bar, the one strong statement, choices, the closing line
/// with its button, and the pop-up.

/// The bar of a page opened from another: the way back, and its name.
class CareTop extends StatelessWidget {
  const CareTop(this.title, {super.key, required this.back, required this.onBack});
  final String title;

  /// Where the arrow leads, for a screen reader.
  final String back;
  final VoidCallback onBack;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: const BoxConstraints(minHeight: 60),
    child: Row(
      children: [
        Transform.translate(
          offset: const Offset(-10, 0),
          child: CareIconButton('chevronLeft', label: back, size: 48, iconSize: 22, onTap: onBack),
        ),
        Expanded(
          child: Semantics(header: true, child: Text(title, style: Words.title(context.look.title))),
        ),
      ],
    ),
  );
}

/// A page of its own over the menu: a bar, what it holds, and a [dock] that
/// stays in view under it.
class CarePage extends StatelessWidget {
  const CarePage({super.key, required this.top, required this.child});
  final CareTop top;
  final Widget child;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: PageBackground(
      child: SafeArea(
        bottom: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: Column(
              children: [
                Padding(
                  padding: EdgeInsets.symmetric(horizontal: context.isTablet ? 28 : 16),
                  child: top,
                ),
                Expanded(child: child),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// Initials or an icon in the soft shape.
class CareFace extends StatelessWidget {
  const CareFace({super.key, this.words, this.icon, this.size = 56, this.fill, this.ink});
  final String? words;
  final String? icon;
  final double size;
  final Color? fill;
  final Color? ink;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final color = ink ?? look.onSoft;
    return ExcludeSemantics(
      child: DecoratedBox(
        decoration: BoxDecoration(color: fill ?? look.soft, borderRadius: careShape(size)),
        child: SizedBox.square(
          dimension: size,
          child: Center(
            child: icon != null
                ? AtriaIcon(icon!, size: size * .43, color: color)
                : MediaQuery.withNoTextScaling(
                    child: Text(words ?? '', style: Words.name(color, weight: 700).copyWith(fontSize: size * .32)),
                  ),
          ),
        ),
      ),
    );
  }
}

/// What reads on the statement's blue, in light and dark alike.
const onStatement = Color(0xFFFFFFFF);
const quietOnStatement = Color(0xFFDCE8FD);

/// The one strong card on a screen: the landing's blue and its display type.
/// [off], it is pale: nothing here is a time to come at.
class CareStatement extends StatelessWidget {
  const CareStatement({
    super.key,
    required this.eyebrow,
    required this.title,
    this.facts = const [],
    this.actions = const [],
    this.face,
    this.off = false,
    this.compact = false,
  });
  final String eyebrow;
  final String title;
  final List<Widget> facts;

  /// Beside each other along the bottom.
  final List<Widget> actions;

  /// In the shape at the corner, where there is room for it.
  final Widget? face;
  final bool off;

  /// Over a page with something to do under it, so it leaves that in view.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final wide = MediaQuery.sizeOf(context).width;
    final short = compact && MediaQuery.sizeOf(context).height < 700;
    final size = compact ? (short ? 26.0 : (wide * .078).clamp(27.0, 36.0)) : (wide * .091).clamp(30.0, 40.0);
    final (ink, quiet) = off ? (look.title, look.detail) : (onStatement, quietOnStatement);
    final words = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 26,
              height: 2,
              decoration: BoxDecoration(color: quiet, borderRadius: BorderRadius.circular(2)),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                eyebrow.toUpperCase(),
                style: Words.small(quiet, weight: 700).copyWith(fontSize: 11, letterSpacing: 1.5),
              ),
            ),
          ],
        ),
        SizedBox(height: short ? 6 : (compact ? 10 : 14)),
        Semantics(
          header: true,
          child: Text(
            title,
            style: Words.title(ink).copyWith(fontSize: size, height: 1.06, letterSpacing: -.04 * size),
          ),
        ),
        if (facts.isNotEmpty) SizedBox(height: compact ? 6 : 10),
        ...facts,
        if (actions.isNotEmpty) ...[const SizedBox(height: 16), Row(children: actions)],
      ],
    );
    return CareCard(
      radius: 32,
      color: off ? look.hair : null,
      gradient: off ? null : look.statement,
      lifted: !off,
      padding: short ? const EdgeInsets.fromLTRB(20, 14, 20, 16) : const EdgeInsets.fromLTRB(22, 20, 22, 20),
      child: SizedBox(
        width: double.infinity,
        child: face == null
            ? words
            : Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: words),
                  const SizedBox(width: 14),
                  face!,
                ],
              ),
      ),
    );
  }
}

/// One of several to choose from. At rest it is quiet; chosen, it is navy and
/// draws its corners in. [outlined] for a chip on the page itself.
class CareOption extends StatelessWidget {
  const CareOption({
    super.key,
    required this.on,
    required this.onTap,
    required this.label,
    required this.child,
    this.padding = const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
    this.radius = 24,
    this.onRadius = 14,
    this.outlined = false,
    this.minHeight = 48,
  });
  final bool on;

  /// Null where it cannot be chosen.
  final VoidCallback? onTap;

  /// All of it in words, for a screen reader.
  final String label;
  final Widget Function(Color ink, Color quiet) child;
  final EdgeInsets padding;
  final double radius;
  final double onRadius;
  final bool outlined;
  final double minHeight;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    // On navy in light, and on its pale twin in dark.
    final lit = look.navy.computeLuminance() < .5 ? look.onNext : look.card;
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: on,
      child: Opacity(
        opacity: onTap == null ? .6 : 1,
        child: Pressable(
          onTap: onTap,
          radius: on ? onRadius : radius,
          scale: .96,
          ink: on ? lit : look.next,
          semanticLabel: label,
          builder: (context, pressed) => AnimatedContainer(
            duration: AtriaMotion.spatialFastDuration,
            curve: AtriaMotion.spatialFast,
            constraints: BoxConstraints(minHeight: minHeight),
            padding: padding,
            decoration: BoxDecoration(
              color: on ? look.navy : (outlined ? look.card : look.ground),
              borderRadius: BorderRadius.circular(on || pressed ? onRadius : radius),
              border: outlined ? Border.all(color: on ? look.navy : look.off, width: 1.5) : null,
            ),
            child: child(on ? lit : look.title, on ? lit : look.detail),
          ),
        ),
      ),
    );
  }
}

/// A chip: [CareOption] with a few words in it.
class CareChoice extends StatelessWidget {
  const CareChoice(this.label, {super.key, required this.on, required this.onTap});
  final String label;
  final bool on;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => CareOption(
    on: on,
    onTap: onTap,
    label: label,
    outlined: true,
    radius: 22,
    minHeight: 44,
    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
    child: (ink, _) => Text(label, style: Words.detail(ink, weight: 600)),
  );
}

/// How a [CareNotice] reads.
enum CareTone { told, bad }

/// Something the page has to say, with a way on where there is one.
class CareNotice extends StatelessWidget {
  const CareNotice(this.text, {super.key, this.tone = CareTone.told, this.action, this.onAction});
  final String text;
  final CareTone tone;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final (fill, ink, icon) = switch (tone) {
      CareTone.told => (look.soft, look.onSoft, 'info'),
      CareTone.bad => (look.badSoft, look.bad, 'alert'),
    };
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: EdgeInsets.fromLTRB(16, 13, 16, action == null ? 13 : 4),
        decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(20)),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: AtriaIcon(icon, size: 18, color: ink),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(text, style: Words.detail(ink, weight: 600)),
                  if (action != null)
                    Transform.translate(
                      offset: const Offset(-6, 0),
                      child: CareLink(action!, onTap: onAction),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// What was chosen, and the button that takes it, in view under whatever is
/// scrolled above it.
class CareDock extends StatelessWidget {
  const CareDock({
    super.key,
    required this.ask,
    required this.action,
    required this.busyAction,
    required this.onAction,
    this.line,
    this.sub,
    this.failure,
    this.busy = false,
  });

  /// The choice made, or nothing yet; [ask] is said until it is.
  final String? line;
  final String ask;
  final String? sub;
  final String action;
  final String busyAction;
  final VoidCallback onAction;
  final String? failure;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final tablet = context.isTablet;
    final chosen = line;
    return Container(
      margin: EdgeInsets.fromLTRB(tablet ? 28 : 0, 0, tablet ? 28 : 0, tablet ? 20 : 0),
      padding: EdgeInsets.fromLTRB(20, 14, 16, 14 + (tablet ? 0 : MediaQuery.paddingOf(context).bottom)),
      decoration: BoxDecoration(
        color: look.card,
        borderRadius: tablet ? BorderRadius.circular(32) : const BorderRadius.vertical(top: Radius.circular(28)),
        boxShadow: look.float,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 12)],
          Row(
            children: [
              Expanded(
                child: Semantics(
                  liveRegion: true,
                  child: AnimatedSwitcher(
                    duration: AtriaMotion.effectsDefaultDuration,
                    layoutBuilder: (current, previous) =>
                        Stack(alignment: Alignment.centerLeft, children: [...previous, ?current]),
                    child: Column(
                      key: ValueKey(chosen),
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (chosen == null)
                          Text(ask, style: Words.detail(look.detail))
                        else ...[
                          Text(chosen, style: Words.name(look.title, weight: 700)),
                          if (sub != null) Text(sub!, style: Words.detail(look.detail)),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 14),
              ConstrainedBox(
                constraints: BoxConstraints(minWidth: 116, maxWidth: MediaQuery.sizeOf(context).width * .5),
                child: CarePill(
                  busy ? busyAction : action,
                  expand: false,
                  busy: busy,
                  onTap: chosen == null || busy ? null : onAction,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Points to know, each with a sign or its number in a soft circle.
class CarePoints extends StatelessWidget {
  const CarePoints({super.key, required this.title, required this.points});
  final String title;
  final List<({String? icon, String title, String? line})> points;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(title, style: Words.name(look.title))),
          for (final (i, point) in points.indexed) ...[
            const SizedBox(height: 16),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(color: look.soft, shape: BoxShape.circle),
                  child: SizedBox.square(
                    dimension: 40,
                    child: Center(
                      child: point.icon == null
                          ? MediaQuery.withNoTextScaling(
                              child: Text('${i + 1}', style: Words.body(look.onSoft, weight: 700)),
                            )
                          : AtriaIcon(point.icon!, size: 19, color: look.onSoft),
                    ),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 40),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(point.title, style: Words.body(look.title, weight: 600)),
                        if (point.line != null) Text(point.line!, style: Words.detail(look.detail)),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Facts under a name: what each is, then what it says. An empty one is left out.
class CareFacts extends StatelessWidget {
  const CareFacts({super.key, required this.title, required this.facts});
  final String title;
  final List<(String, String)> facts;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(title, style: Words.name(look.title))),
          for (final (name, says) in facts)
            if (says.isNotEmpty) ...[
              const SizedBox(height: 14),
              Text(name, style: Words.detail(look.detail)),
              const SizedBox(height: 2),
              Text(says, style: Words.body(look.title, weight: 600)),
            ],
        ],
      ),
    );
  }
}

/// Two cards beside each other where there is room, or one under the other.
class CareCards extends StatelessWidget {
  const CareCards({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => box.maxWidth < 600
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (i, child) in children.indexed) ...[if (i > 0) const SizedBox(height: 14), child],
            ],
          )
        : Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final (i, child) in children.indexed) ...[
                if (i > 0) const SizedBox(width: 16),
                Expanded(child: child),
              ],
            ],
          ),
  );
}

/// A pop-up of the new look: a sheet from the bottom edge, whose buttons stay
/// in view under what scrolls. While [held] it cannot be dismissed.
Future<T?> showCareSheet<T>(BuildContext context, {required WidgetBuilder builder}) => showModalBottomSheet<T>(
  context: context,
  useRootNavigator: true,
  isScrollControlled: true,
  backgroundColor: Colors.transparent,
  barrierColor: context.look.shade.withValues(alpha: .42),
  sheetAnimationStyle: const AnimationStyle(
    duration: AtriaMotion.spatialDefaultDuration,
    curve: AtriaMotion.spatialDefault,
    reverseDuration: AtriaMotion.effectsDefaultDuration,
  ),
  // On a tablet it keeps a readable width, centred on the bottom edge.
  constraints: context.isTablet ? const BoxConstraints(maxWidth: 600) : null,
  builder: builder,
);

class CareSheet extends StatelessWidget {
  const CareSheet({
    super.key,
    required this.icon,
    required this.title,
    required this.line,
    required this.children,
    required this.pills,
    this.held = false,
  });
  final String icon;
  final String title;
  final String line;
  final List<Widget> children;
  final List<CarePill> pills;
  final bool held;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final media = MediaQuery.of(context);
    return PopScope(
      canPop: !held,
      child: Padding(
        padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
        child: Container(
          constraints: BoxConstraints(maxHeight: math.max(320, (media.size.height - media.viewInsets.bottom) * .92)),
          decoration: BoxDecoration(
            color: look.card,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(32)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  margin: const EdgeInsets.only(top: 10, bottom: 6),
                  width: 36,
                  height: 4,
                  decoration: BoxDecoration(color: look.off, borderRadius: BorderRadius.circular(2)),
                ),
              ),
              Flexible(
                // All of it is built, so what needs a look can be scrolled to.
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 10, 20, 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          CareDot(icon),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Semantics(
                                  header: true,
                                  namesRoute: true,
                                  child: Text(title, style: Words.heading(look.title)),
                                ),
                                const SizedBox(height: 4),
                                Text(line, style: Words.body(look.detail)),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 18),
                      ...children,
                    ],
                  ),
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(20, 8, 20, 16 + media.padding.bottom),
                child: CarePills(pills: pills),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A place waiting for its answer, with the shape that turns.
class CareLoading extends StatelessWidget {
  const CareLoading(this.label, {super.key, this.height = 160});
  final String label;
  final double height;

  @override
  Widget build(BuildContext context) => SizedBox(
    height: height,
    child: Center(
      child: LoadingIndicator(label: label, color: context.look.next),
    ),
  );
}

/// The calendar, in the app's own colours. [open] says which days can be chosen.
Future<String?> pickCareDate(
  BuildContext context, {
  required String value,
  required String first,
  required String last,
  required String title,
  bool Function(String date)? open,
}) async {
  final look = context.look;
  String iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  final picked = await showDatePicker(
    context: context,
    initialDate: DateTime.parse(value),
    firstDate: DateTime.parse(first),
    lastDate: DateTime.parse(last),
    helpText: title,
    initialEntryMode: DatePickerEntryMode.calendarOnly,
    selectableDayPredicate: open == null ? null : (day) => iso(day) == value || open(iso(day)),
    builder: (context, child) => Theme(
      data: Theme.of(context).copyWith(
        colorScheme: Theme.of(context).colorScheme.copyWith(
          primary: look.next,
          onPrimary: look.onNext,
          surface: look.card,
          onSurface: look.title,
          onSurfaceVariant: look.detail,
        ),
        datePickerTheme: DatePickerThemeData(
          backgroundColor: look.card,
          surfaceTintColor: Colors.transparent,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(32)),
          headerHeadlineStyle: Words.title(look.title),
          headerHelpStyle: Words.detail(look.detail, weight: 600),
          weekdayStyle: Words.small(look.detail),
          dayStyle: Words.body(look.title, weight: 600),
        ),
      ),
      child: child!,
    ),
  );
  return picked == null ? null : iso(picked);
}

/// Equal parts in rows, as many across as keep each at least [least] wide.
class CareGrid extends StatelessWidget {
  const CareGrid({super.key, required this.children, required this.least, this.gap = 9});
  final List<Widget> children;
  final double least;
  final double gap;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final each = least * (MediaQuery.textScalerOf(context).scale(15) / 15);
      final across = math.max(1, ((box.maxWidth + gap) / (each + gap)).floor());
      return Column(
        children: [
          for (var i = 0; i < children.length; i += across) ...[
            if (i > 0) SizedBox(height: gap),
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var n = i; n < i + across; n++) ...[
                    if (n > i) SizedBox(width: gap),
                    Expanded(child: n < children.length ? children[n] : const SizedBox.shrink()),
                  ],
                ],
              ),
            ),
          ],
        ],
      );
    },
  );
}

/// Choices on one line that slides, edge to edge of the card they stand in.
class CareSlide extends StatelessWidget {
  const CareSlide({super.key, required this.children, this.bleed = 0});
  final List<Widget> children;
  final double bleed;

  @override
  Widget build(BuildContext context) => CareBleed(
    by: bleed,
    child: SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: EdgeInsets.symmetric(horizontal: bleed),
      child: Row(
        children: [
          for (final (i, child) in children.indexed) ...[if (i > 0) const SizedBox(width: 8), child],
        ],
      ),
    ),
  );
}

/// Lets a row run past the margins it stands in.
class CareBleed extends StatelessWidget {
  const CareBleed({super.key, required this.by, required this.child});
  final double by;
  final Widget child;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => OverflowBox(
      fit: OverflowBoxFit.deferToChild,
      minWidth: box.maxWidth + by * 2,
      maxWidth: box.maxWidth + by * 2,
      child: child,
    ),
  );
}

/// A few lists behind one title, by name: the one shown is underlined, and the
/// line slides to it.
class CareTabs extends StatelessWidget {
  const CareTabs({super.key, required this.labels, required this.at, required this.onPick});
  final List<String> labels;
  final int at;
  final ValueChanged<int> onPick;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final scale = MediaQuery.textScalerOf(context);
    double wide(String label) {
      final text = TextPainter(
        text: TextSpan(text: label, style: Words.body(look.title, weight: 700)),
        textDirection: TextDirection.ltr,
        textScaler: scale,
      )..layout();
      return text.width;
    }

    const gap = 26.0;
    final widths = [for (final label in labels) wide(label)];
    final before = widths.take(at).fold(0.0, (sum, w) => sum + w + gap);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Stack(
          children: [
            Row(
              children: [
                for (final (i, label) in labels.indexed) ...[
                  if (i > 0) const SizedBox(width: gap),
                  Semantics(
                    selected: i == at,
                    inMutuallyExclusiveGroup: true,
                    child: Pressable(
                      onTap: () => onPick(i),
                      radius: 12,
                      ink: look.next,
                      semanticLabel: label,
                      builder: (context, _) => Container(
                        constraints: BoxConstraints(minHeight: 48, minWidth: widths[i]),
                        alignment: Alignment.center,
                        child: Text(
                          label,
                          softWrap: false,
                          style: Words.body(i == at ? look.title : look.detail, weight: i == at ? 700 : 600),
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
            AnimatedPositioned(
              duration: AtriaMotion.spatialDefaultDuration,
              curve: AtriaMotion.spatialDefault,
              left: before,
              bottom: 3,
              width: widths[at],
              height: 3,
              child: DecoratedBox(
                decoration: BoxDecoration(color: look.nextInk, borderRadius: BorderRadius.circular(2)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
