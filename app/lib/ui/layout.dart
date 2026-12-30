import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import 'care.dart';

/// Which frame set a screen gets, as the web decides it (web/src/layout/fit.ts):
/// a phone below 768 wide, a tablet from there up. The app is installed on
/// both, so every screen has both layouts: the phone frames (Patient · Mobile,
/// Staff · Mobile) and, on a tablet, the tablet frames (Patient · Tablet) or,
/// for staff, the desktop frames' panes (Staff · Desktop).
enum Tier { phone, tablet }

const tabletFrom = 768.0;

Tier tierOf(BuildContext context) => MediaQuery.sizeOf(context).width >= tabletFrom ? Tier.tablet : Tier.phone;

extension TierContext on BuildContext {
  bool get isTablet => tierOf(this) == Tier.tablet;
}

/// A page's length on a phone, where the page itself scrolls.
const phonePage = 10;

/// One page of a list held in full on the client (the web's usePages).
class Pages<T> {
  Pages(this.items, this.size, int page) : pages = items.isEmpty ? 1 : (items.length / size).ceil() {
    this.page = page.clamp(0, pages - 1);
  }
  final List<T> items;
  final int size;
  final int pages;
  late final int page;

  List<T> get shown => items.skip(page * size).take(size).toList();
  int get first => items.isEmpty ? 0 : page * size + 1;
  int get last => page * size + shown.length;
  int get total => items.length;

  /// The page holding the item at [index], such as the one selected.
  int pageOf(int index) => index < 0 ? page : index ~/ size;
}

/// "1 to 10 of 23", and the page turners (the web's Pager).
class Pager extends StatelessWidget {
  const Pager({
    super.key,
    required this.first,
    required this.last,
    required this.total,
    required this.page,
    required this.pages,
    required this.onPrevious,
    required this.onNext,
    this.busy = false,
    this.hasNext,
    this.note,
    this.noun = 'visits',
  });

  factory Pager.of(
    Pages<Object?> p, {
    required VoidCallback onPrevious,
    required VoidCallback onNext,
    String noun = 'visits',
    String? note,
  }) => Pager(
    first: p.first,
    last: p.last,
    total: p.total,
    page: p.page,
    pages: p.pages,
    onPrevious: onPrevious,
    onNext: onNext,
    noun: noun,
    note: note,
  );

  final int first;
  final int last;
  final int total;
  final int page;
  final int pages;
  final VoidCallback onPrevious;
  final VoidCallback onNext;
  final bool busy;

  /// For a list paged by the server, which knows whether more follow.
  final bool? hasNext;
  final String? note;
  final String noun;

  Widget _turn(String icon, String label, VoidCallback? onTap) => Opacity(
    opacity: onTap == null ? .35 : 1,
    child: CareIconButton(icon, label: label, size: 44, iconSize: 18, onTap: onTap),
  );

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final more = hasNext ?? page < pages - 1;
    final count = busy && total == 0
        ? ''
        : (total > 0 ? tr('{0} to {1} of {2}', [first, last, total]) : tr('No {0} to show', [tr(noun)]));
    return Container(
      constraints: const BoxConstraints(minHeight: 52),
      padding: const EdgeInsets.fromLTRB(2, 10, 2, 4),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        runSpacing: 8,
        spacing: 16,
        children: [
          Semantics(
            liveRegion: true,
            child: Text.rich(
              TextSpan(
                text: count,
                children: [if (note != null) TextSpan(text: ' · $note', style: Words.detail(look.detail))],
              ),
              style: Words.detail(look.title, weight: 600),
            ),
          ),
          if (pages > 1 || (hasNext ?? false))
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(tr('Page {0} of {1}', [page + 1, pages]), style: Words.detail(look.detail, weight: 600)),
                const SizedBox(width: 14),
                _turn('chevronLeft', tr('Previous page'), page == 0 || busy ? null : onPrevious),
                const SizedBox(width: 8),
                _turn('chevronRight', tr('Next page'), !more || busy ? null : onNext),
              ],
            ),
        ],
      ),
    );
  }
}
