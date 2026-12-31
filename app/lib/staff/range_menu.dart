import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../ui/care_select.dart';
import 'density_rules.dart';

/// Day, week, month or year: how much of the schedule a page shows (FR-VIS-09).
/// The date and the clinician chosen are kept on the way (web: RangeMenu.tsx).
class RangeMenu extends StatelessWidget {
  const RangeMenu(this.range, {super.key, required this.date, this.clinician});
  final Range range;
  final String date;
  final String? clinician;

  static String nameOf(Range range) => switch (range) {
    Range.day => tr('Day'),
    Range.week => tr('Week'),
    Range.month => tr('Month'),
    Range.year => tr('Year'),
  };

  Future<void> _choose(BuildContext context) async {
    final picked = await pickCare<Range>(
      context,
      title: tr('Show'),
      line: kept('How much of the schedule to see at once.'),
      icon: 'calendar',
      value: range,
      options: [for (final r in Range.values) (value: r, label: nameOf(r), hint: null)],
    );
    if (picked == null || picked.value == range || !context.mounted) return;
    context.go(picked.value.at(date, clinician: clinician));
  }

  @override
  Widget build(BuildContext context) => CarePicked(
    words: nameOf(range),
    hint: tr('Show a day, a week, a month or a year'),
    onTap: () => unawaited(_choose(context)),
  );
}
