import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'expressive.dart';
import 'icons.dart';
import 'layout.dart';

/// Filters: the few most popular options inline, the rest in a menu
/// (web/src/components/FilterMenu.tsx). A row shows "All", as many of the
/// most popular options as fit on one line (four at most), then "More".
/// Never a second line. "More" and the filter button open the same menu,
/// which holds every option of every filter: a sheet from the bottom on a
/// phone, a menu dropped from its button on a tablet.
class FilterOption {
  const FilterOption({required this.id, required this.label, this.count, this.dot});
  final String id;
  final String label;

  /// How many results the option leaves, shown beside it in the menu.
  final int? count;

  /// A colour dot before the label, as the week's clinicians have.
  final Color? dot;

  FilterOption relabel(String label) => FilterOption(id: id, label: label, count: count, dot: dot);
}

class FilterSection {
  const FilterSection({
    required this.id,
    required this.label,
    required this.options,
    required this.value,
    required this.onChange,
    this.allLabel = 'All',
  });
  final String id;
  final String label;
  final List<FilterOption> options;
  final String? value;
  final ValueChanged<String?> onChange;
  final String allLabel;
}

/// Options ordered by how many results each has, then by name.
List<FilterOption> byPopularity<T>(Iterable<T> items, String? Function(T) keyOf) {
  final counts = <String, int>{};
  for (final item in items) {
    final key = keyOf(item);
    if (key != null && key.isNotEmpty) counts.update(key, (n) => n + 1, ifAbsent: () => 1);
  }
  final sorted = counts.entries.toList()
    ..sort((a, b) {
      final by = b.value.compareTo(a.value);
      return by != 0 ? by : a.key.compareTo(b.key);
    });
  return [for (final e in sorted) FilterOption(id: e.key, label: e.key, count: e.value)];
}

const _maxInline = 4;
final _chipText = Words.detail(const Color(0xFF000000), weight: 600);

double _chipWidth(BuildContext context, String label, {bool dot = false, int? badge}) {
  final text = TextPainter(
    text: TextSpan(text: label, style: _chipText),
    maxLines: 1,
    textDirection: TextDirection.ltr,
    textScaler: MediaQuery.textScalerOf(context),
  )..layout();
  return text.width + 36 + (dot ? 16 : 0) + (badge != null ? 26 : 0);
}

/// One chip: white at rest, navy when chosen, its corners drawing in as it
/// turns on.
class FilterChipButton extends StatelessWidget {
  const FilterChipButton({
    super.key,
    required this.label,
    required this.on,
    required this.onTap,
    this.icon,
    this.dot,
    this.badge,
    this.height = 44,
  });
  final String label;
  final bool on;
  final VoidCallback onTap;
  final String? icon;
  final Color? dot;
  final int? badge;
  final double height;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      selected: on,
      child: Pressable(
        onTap: onTap,
        radius: on ? 14 : 22,
        ink: look.next,
        semanticLabel: badge == null ? label : tr('{0}, {1} set', [label, badge]),
        builder: (context, pressed) => AnimatedContainer(
          duration: AtriaMotion.spatialFastDuration,
          curve: AtriaMotion.spatialFast,
          height: height,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          decoration: BoxDecoration(
            color: on ? look.navy : look.card,
            borderRadius: BorderRadius.circular(on || pressed ? 14 : 22),
            border: Border.all(color: on ? look.navy : look.off, width: 1.5),
          ),
          child: ExcludeSemantics(
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (dot != null) ...[
                  Container(
                    width: 9,
                    height: 9,
                    decoration: BoxDecoration(
                      color: dot,
                      shape: BoxShape.circle,
                      boxShadow: [
                        BoxShadow(color: on ? const Color(0xD9FFFFFF) : const Color(0x00FFFFFF), spreadRadius: 2),
                      ],
                    ),
                  ),
                  const SizedBox(width: 7),
                ],
                if (icon != null) ...[
                  AtriaIcon(icon!, size: 15, color: on ? look.card : look.title),
                  const SizedBox(width: 7),
                ],
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: _chipText.copyWith(color: on ? look.card : look.title),
                  ),
                ),
                if (badge != null && badge! > 0) ...[
                  const SizedBox(width: 7),
                  Container(
                    constraints: const BoxConstraints(minWidth: 18),
                    height: 18,
                    padding: const EdgeInsets.symmetric(horizontal: 5),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: on ? look.card : look.next,
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text(
                      '$badge',
                      style: Words.small(on ? look.navy : look.onNext, weight: 700).copyWith(fontSize: 11, height: 1),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The inline row: All, what fits of the four most popular, then More.
class ChipRow extends StatelessWidget {
  const ChipRow({
    super.key,
    required this.options,
    required this.value,
    required this.onChange,
    this.allLabel = 'All',
    this.onMore,
    this.moreKey,
    this.moreActive = 0,
    this.moreAlways = false,
    this.allDot,
  });
  final List<FilterOption> options;
  final String? value;
  final ValueChanged<String?> onChange;
  final String allLabel;
  final Color? allDot;

  /// Opens the menu. Without it, "More" is not offered.
  final VoidCallback? onMore;

  /// Marks "More", for the menu to hang from on a tablet.
  final GlobalKey? moreKey;

  /// How many filters are set in the menu but not visible in the row.
  final int moreActive;

  /// Offer "More" even when every option fits, because the menu holds other filters too.
  final bool moreAlways;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      const gap = 8.0;
      final candidates = options.take(_maxInline).toList();
      final all = _chipWidth(context, tr(allLabel), dot: allDot != null);
      final chosenHidden = value != null && !candidates.take(_maxInline).any((o) => o.id == value);
      final more = _chipWidth(context, tr('More'), badge: moreActive + (chosenHidden ? 1 : 0));
      var fits = 0;
      var used = all;
      for (final o in candidates) {
        final w = _chipWidth(context, o.label, dot: o.dot != null);
        final rest = onMore != null && (moreAlways || fits + 1 < options.length) ? gap + more : 0;
        if (used + gap + w + rest > box.maxWidth) break;
        used += gap + w;
        fits++;
      }
      final shown = candidates.take(fits).toList();
      FilterOption? swapped;
      // The chosen option always shows, in place of the last that fits.
      if (value != null && !shown.any((o) => o.id == value) && shown.isNotEmpty) {
        final chosen = options.where((o) => o.id == value).firstOrNull;
        if (chosen != null) shown[shown.length - 1] = swapped = chosen;
      }
      final hidden = options.length - shown.length;
      final setInMenu = moreActive + (value != null && !shown.any((o) => o.id == value) ? 1 : 0);
      return SizedBox(
        height: 46,
        child: Row(
          children: [
            FilterChipButton(label: tr(allLabel), dot: allDot, on: value == null, onTap: () => onChange(null)),
            for (final o in shown) ...[
              const SizedBox(width: gap),
              // Measured to fit, all but a chosen one that took another's place.
              Flexible(
                flex: swapped == o ? 1 : 0,
                child: Pop(
                  value: o.id,
                  child: FilterChipButton(
                    label: o.label,
                    dot: o.dot,
                    on: o.id == value,
                    onTap: () => onChange(o.id == value ? null : o.id),
                  ),
                ),
              ),
            ],
            if (onMore != null && (moreAlways || hidden > 0)) ...[
              const SizedBox(width: gap),
              FilterChipButton(
                key: moreKey,
                label: tr('More'),
                icon: 'filter',
                on: false,
                badge: setInMenu == 0 ? null : setInMenu,
                onTap: onMore!,
              ),
            ],
          ],
        ),
      );
    },
  );
}

/// Opens the menu of every filter. [anchor] is the button it hangs from on a
/// tablet; a phone gets a sheet from the bottom edge.
Future<void> showFilterMenu(
  BuildContext context, {
  required String title,
  required List<FilterSection> Function() sections,
  required String Function() results,
  required VoidCallback onClear,
  GlobalKey? anchor,
}) {
  Widget menu(BuildContext menuContext, {required bool sheet}) => StatefulBuilder(
    builder: (context, setMenu) => _FilterMenuBody(
      title: title,
      sections: sections(),
      results: results(),
      onClear: () {
        onClear();
        setMenu(() {});
      },
      refresh: () => setMenu(() {}),
      sheet: sheet,
    ),
  );

  if (!context.isTablet) {
    return showModalBottomSheet<void>(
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
      builder: (sheetContext) => ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(sheetContext).height * .82),
        child: menu(sheetContext, sheet: true),
      ),
    );
  }
  final box = anchor?.currentContext?.findRenderObject() as RenderBox?;
  final screen = MediaQuery.sizeOf(context);
  final at = box == null
      ? Offset(screen.width - 24, 120)
      : box.localToGlobal(Offset(box.size.width, box.size.height + 8));
  const width = 380.0;
  return showGeneralDialog<void>(
    context: context,
    useRootNavigator: true,
    barrierDismissible: true,
    barrierLabel: tr('Close the filters'),
    barrierColor: const Color(0x14102A5E),
    transitionDuration: AtriaMotion.spatialFastDuration,
    pageBuilder: (dialogContext, _, _) => Stack(
      children: [
        Positioned(
          left: (at.dx - width).clamp(16.0, screen.width - width - 16),
          top: at.dy,
          width: width,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: math.max(260, screen.height - at.dy - 24)),
            child: menu(dialogContext, sheet: false),
          ),
        ),
      ],
    ),
    transitionBuilder: (context, animation, _, child) {
      final t = CurvedAnimation(parent: animation, curve: AtriaMotion.spatialFast, reverseCurve: AtriaMotion.effects);
      return FadeTransition(
        opacity: animation,
        child: AnimatedBuilder(
          animation: t,
          builder: (context, child) => Transform.translate(
            offset: Offset(0, -8 * (1 - t.value)),
            child: Transform.scale(scale: .92 + .08 * t.value, alignment: Alignment.topRight, child: child),
          ),
          child: child,
        ),
      );
    },
  );
}

class _FilterMenuBody extends StatelessWidget {
  const _FilterMenuBody({
    required this.title,
    required this.sections,
    required this.results,
    required this.onClear,
    required this.refresh,
    required this.sheet,
  });
  final String title;
  final List<FilterSection> sections;
  final String results;
  final VoidCallback onClear;
  final VoidCallback refresh;
  final bool sheet;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final any = sections.any((s) => s.value != null);
    final radius = sheet ? const BorderRadius.vertical(top: Radius.circular(32)) : BorderRadius.circular(28);
    var index = 0;
    return DecoratedBox(
      decoration: BoxDecoration(borderRadius: radius, boxShadow: look.float),
      child: Material(
        type: MaterialType.transparency,
        child: ClipRRect(
          borderRadius: radius,
          child: ColoredBox(
            color: look.card,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (sheet)
                  Center(
                    child: Container(
                      width: 36,
                      height: 4,
                      margin: const EdgeInsets.only(top: 10),
                      decoration: BoxDecoration(color: look.off, borderRadius: BorderRadius.circular(99)),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 14, 12, 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: Semantics(header: true, child: Text(title, style: Words.heading(look.title))),
                      ),
                      CareIconButton(
                        'close',
                        label: tr('Close'),
                        size: 44,
                        iconSize: 18,
                        onTap: () => Navigator.of(context).pop(),
                      ),
                    ],
                  ),
                ),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    padding: const EdgeInsets.fromLTRB(22, 4, 22, 8),
                    children: [
                      for (var s = 0; s < sections.length; s++)
                        Padding(
                          padding: const EdgeInsets.only(top: 8, bottom: 14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(sections[s].label, style: Words.body(look.title, weight: 700)),
                              const SizedBox(height: 10),
                              Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                children: [
                                  _Option(
                                    label: tr(sections[s].allLabel),
                                    on: sections[s].value == null,
                                    index: index++,
                                    sheet: sheet,
                                    onTap: () {
                                      sections[s].onChange(null);
                                      refresh();
                                    },
                                  ),
                                  for (final o in sections[s].options)
                                    _Option(
                                      label: o.label,
                                      count: o.count,
                                      dot: o.dot,
                                      on: sections[s].value == o.id,
                                      index: index++,
                                      sheet: sheet,
                                      onTap: () {
                                        sections[s].onChange(sections[s].value == o.id ? null : o.id);
                                        refresh();
                                      },
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
                Padding(
                  padding: EdgeInsets.fromLTRB(18, 10, 18, 18 + (sheet ? MediaQuery.paddingOf(context).bottom : 0)),
                  child: Row(
                    children: [
                      Opacity(
                        opacity: any ? 1 : .45,
                        child: CareLink(tr('Clear all'), onTap: any ? onClear : null),
                      ),
                      const SizedBox(width: 12),
                      if (sheet)
                        Expanded(child: CarePill(results, onTap: () => Navigator.of(context).pop()))
                      else ...[
                        const Spacer(),
                        SizedBox(width: 190, child: CarePill(results, onTap: () => Navigator.of(context).pop())),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Option extends StatelessWidget {
  const _Option({
    required this.label,
    required this.on,
    required this.onTap,
    required this.index,
    required this.sheet,
    this.count,
    this.dot,
  });
  final String label;
  final bool on;
  final VoidCallback onTap;
  final int index;
  final bool sheet;
  final int? count;
  final Color? dot;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final ink = on ? look.card : look.title;
    return Semantics(
      selected: on,
      child: Pressable(
        onTap: onTap,
        radius: on ? 14 : 22,
        ink: look.next,
        semanticLabel: count == null ? label : '$label, $count',
        builder: (context, pressed) => AnimatedContainer(
          duration: AtriaMotion.spatialFastDuration,
          curve: AtriaMotion.spatialFast,
          constraints: BoxConstraints(minHeight: sheet ? 44 : 40),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          decoration: BoxDecoration(
            color: on ? look.navy : look.card,
            borderRadius: BorderRadius.circular(on || pressed ? 14 : 22),
            border: Border.all(color: on ? look.navy : look.off, width: 1.5),
          ),
          child: ExcludeSemantics(
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (dot != null) ...[
                  Container(
                    width: 9,
                    height: 9,
                    decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
                  ),
                  const SizedBox(width: 8),
                ],
                Flexible(child: Text(label, style: Words.detail(ink, weight: 600))),
                if (count != null) ...[
                  const SizedBox(width: 8),
                  Text('$count', style: Words.small(on ? look.card : look.detail)),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
