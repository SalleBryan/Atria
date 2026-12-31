import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'audit_rules.dart' show capital;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';
import 'density_rules.dart';
import 'range_menu.dart';
import 'week.dart' show HowFull;

/// The month and the year of a schedule (web: MonthYear.tsx, FR-VIS-09): a
/// calendar whose days are shaded by how full they are, and twelve small ones.
/// A day opens the day and a month the month, for the same clinician.
///
/// The desk and a manager read their unit's, a clinician their own. What comes
/// back is counts: nobody is named here.
class StaffLongScreen extends StatefulWidget {
  const StaffLongScreen(this.range, {super.key, required this.store, this.date, this.clinician});
  final Range range;
  final StaffStore store;
  final String? date;
  final String? clinician;

  @override
  State<StaffLongScreen> createState() => _StaffLongScreenState();
}

class _StaffLongScreenState extends State<StaffLongScreen> {
  /// A unit's year is a small query for each of its days, so it is not read
  /// again every minute as a day is: only when pulled, or back in the app.
  static const _again = Duration(hours: 1);

  /// How fast a swipe across the page turns it.
  static const _flick = 300.0;

  StaffStore get store => widget.store;
  Range get range => widget.range;
  bool get year => range == Range.year;
  bool get own => store.ownCalendar;
  late String date = widget.date ?? todayIso();
  late String? clinician = own ? null : widget.clinician;
  late int revision = store.revision;
  late final live = LiveRead<List<DayCount>>(
    store.api,
    () => store.days(span.from, span.to, clinician: clinician),
    every: _again,
  );

  ({String from, String to}) get span => spanOf(range, date);
  bool get current => span == spanOf(range, todayIso());

  @override
  void initState() {
    super.initState();
    live.addListener(_drawn);
    store.addListener(_changed);
  }

  void _drawn() => setState(() {});

  void _changed() {
    if (store.revision != revision) {
      revision = store.revision;
      unawaited(live.read());
    }
    _drawn();
  }

  @override
  void dispose() {
    store.removeListener(_changed);
    live.dispose();
    super.dispose();
  }

  /// This month and this year open on today, any other on its first day.
  void _go(String to) {
    final same = spanOf(range, to) == span;
    setState(() => date = spanOf(range, to) == spanOf(range, todayIso()) ? todayIso() : to);
    if (!same) live.again();
  }

  void _turn(int by) => _go(moved(range, date, by));

  void _pickOne(String? id) {
    if (id == clinician) return;
    setState(() => clinician = id);
    live.again();
  }

  Future<void> _pickDate() async {
    final picked = await pickCareDate(
      context,
      value: date,
      first: ClinicClock.shiftDate(todayIso(), -730),
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: year ? tr('Pick a year') : tr('Pick a month'),
      years: year,
    );
    if (picked != null) _go(picked);
  }

  Future<void> _pickClinician() async {
    final picked = await pickCare<String?>(
      context,
      title: tr('Clinician'),
      icon: 'user',
      value: clinician,
      options: [
        (value: null, label: tr('All clinicians'), hint: tr('Everyone who works in the unit')),
        for (final c in store.clinicians) (value: c.id, label: c.name, hint: c.specialty),
      ],
    );
    if (picked != null) _pickOne(picked.value);
  }

  static String _month(String date) => capital(ClinicClock.monthYear(ClinicClock.onDate(date)).split(' ').first);

  String get _title {
    final of = date.substring(0, 4);
    if (year) return of;
    return of == todayIso().substring(0, 4) ? _month(date) : '${_month(date)} $of';
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final totals = live.value == null ? null : DayTotals(live.value!);
    final line = [
      if (totals != null && totals.booked > 0) tr('{0} booked', [count(totals.booked, 'visit')]),
      if (totals != null && totals.cancelled > 0) tr('{0} cancelled', [totals.cancelled]),
    ].join(', ');

    return GestureDetector(
      onHorizontalDragEnd: (swipe) {
        final speed = swipe.primaryVelocity ?? 0;
        if (speed.abs() > _flick) _turn(speed < 0 ? 1 : -1);
      },
      child: RefreshIndicator(
        color: look.next,
        onRefresh: live.read,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
          children: [
            StaffTop(
              _title,
              line: line,
              tools: [
                CareIconButton(
                  'chevronLeft',
                  label: year ? tr('Previous year') : tr('Previous month'),
                  fill: look.card,
                  onTap: () => _turn(-1),
                ),
                CareIconButton(
                  'chevronRight',
                  label: year ? tr('Next year') : tr('Next month'),
                  fill: look.card,
                  onTap: () => _turn(1),
                ),
                CareIconButton(
                  'calendar',
                  label: year ? tr('Pick a year') : tr('Pick a month'),
                  fill: look.card,
                  onTap: () => unawaited(_pickDate()),
                ),
              ],
              links: [
                if (!current) CareLink(year ? tr('This year') : tr('This month'), onTap: () => _go(todayIso())),
                RangeMenu(range, date: date, clinician: clinician),
              ],
            ),
            if (!own && store.clinicians.isNotEmpty)
              Align(
                alignment: Alignment.centerLeft,
                child: CarePicked(
                  words: store.directory?.clinician(clinician)?.name ?? tr('All clinicians'),
                  hint: tr('Choose a clinician'),
                  onTap: () => unawaited(_pickClinician()),
                ),
              ),
            const SizedBox(height: 12),
            if (totals == null)
              live.failure == null
                  ? CareLoading(year ? tr('Loading the year') : tr('Loading the month'), height: 300)
                  : CareEmpty(
                      icon: 'calendar',
                      title: year ? tr('The year could not be loaded') : tr('The month could not be loaded'),
                      line: tr('Check your connection and try again.'),
                      action: tr('Try again'),
                      onAction: live.again,
                    )
            else if (totals.booked == 0 && totals.cancelled == 0)
              _empty()
            else
              LayoutBuilder(
                builder: (context, box) {
                  final main = _days(totals.days, across: box.maxWidth, small: box.maxWidth < 600);
                  final glance = _glance(totals);
                  if (box.maxWidth < besideFrom) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [main, const SizedBox(height: 20), glance],
                    );
                  }
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: main),
                      const SizedBox(width: 20),
                      SizedBox(width: 300, child: glance),
                    ],
                  );
                },
              ),
          ],
        ),
      ),
    );
  }

  Widget _days(List<DayCount> days, {required double across, required bool small}) => Column(
    key: ValueKey(span.from),
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (year)
        CareGrid(
          // Three across on a phone, so the whole year is on the screen at once, and four on a wider one.
          least: across < 480 ? 94 : (small ? 112 : 160),
          gap: small ? 8 : 12,
          children: [
            for (final (i, month) in monthsOf(days).indexed)
              Rise(
                index: i ~/ 3,
                child: _Twelfth(
                  _month(month.first.date),
                  month,
                  small: small,
                  onTap: () => context.go(
                    Range.month.at(
                      spanOf(Range.month, todayIso()).from == month.first.date ? todayIso() : month.first.date,
                      clinician: clinician,
                    ),
                  ),
                ),
              ),
          ],
        )
      else
        Rise(
          child: _Calendar(days, onDay: (day) => context.go(Range.day.at(day, clinician: clinician))),
        ),
      const SizedBox(height: 14),
      const _Legend(),
    ],
  );

  Widget _glance(DayTotals totals) {
    final busiest = totals.busiest;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (totals.share case final double share)
          HowFull(
            title: year ? tr('How full the year is') : tr('How full the month is'),
            words: '${(share * 100).round()}%',
            basis: tr('Time booked, out of the opening hours'),
            share: share,
          ),
        if (busiest != null) ...[
          const SizedBox(height: 12),
          Rise(
            index: 1,
            child: OpenRow(
              icon: 'calendar',
              plain: true,
              title: tr('Busiest day'),
              line: '${ClinicClock.day(ClinicClock.onDate(busiest.date))}, ${count(busiest.booked, 'visit')}',
              onTap: () => context.go(Range.day.at(busiest.date, clinician: clinician)),
            ),
          ),
        ],
      ],
    );
  }

  Widget _empty() {
    final name = store.directory?.clinician(clinician)?.name;
    if (own) {
      return CareEmpty(
        icon: 'calendar',
        title: year ? tr('Nobody is booked with you this year') : tr('Nobody is booked with you this month'),
        line: tr(
          'Visits booked with you appear here on their day. '
          'Patients can book only in the hours you are available.',
        ),
        action: tr('See your hours'),
        onAction: () => context.go('/console/availability'),
      );
    }
    final line = tr('Each day is shaded here by how full it is, once somebody is booked.');
    if (name != null) {
      return CareEmpty(
        icon: 'user',
        title: year
            ? tr('Nobody is booked with {0} this year', [name])
            : tr('Nobody is booked with {0} this month', [name]),
        line: line,
        action: tr('Show every clinician'),
        onAction: () => _pickOne(null),
      );
    }
    return CareEmpty(
      icon: 'calendar',
      title: year ? tr('Nobody is booked this year') : tr('Nobody is booked this month'),
      line: line,
      action: tr('Book a visit'),
      onAction: () => context.push('/console/book'),
    );
  }
}

/// "38% full", or nothing where there were no hours to fill.
String? _full(double? share) => share == null ? null : tr('{0}% full', [(share * 100).round()]);

/// A month, its weeks from Monday. The number of visits is written on each
/// day, so the shade is never the only sign.
class _Calendar extends StatelessWidget {
  const _Calendar(this.days, {required this.onDay});
  final List<DayCount> days;
  final ValueChanged<String> onDay;

  /// A day this wide says "14 visits, 88% full", one less wide "14, 88% full",
  /// and the narrowest the number alone.
  static const _roomy = 96.0;
  static const _shares = 66.0;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final scale = MediaQuery.textScalerOf(context);
    return LayoutBuilder(
      builder: (context, box) {
        final gap = box.maxWidth < 600 ? 4.0 : 6.0;
        final (wide, letters) = ((box.maxWidth - 6 * gap) / 7, scale.scale(10) / 10);
        final (roomy, shares) = (wide >= _roomy * letters, wide >= _shares * letters);
        final height = shares ? 22 + 60 * letters : 14 + 44 * letters;
        final places = <DayCount?>[...List.filled(blanksBefore(days.first.date), null), ...days];
        while (places.length % 7 > 0) {
          places.add(null);
        }
        Widget row(List<Widget> cells) => Row(
          children: [
            for (final (i, cell) in cells.indexed) ...[if (i > 0) SizedBox(width: gap), Expanded(child: cell)],
          ],
        );
        return Column(
          children: [
            ExcludeSemantics(
              child: row([
                for (var i = 0; i < 7; i++)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        ClinicClock.weekday(ClinicClock.onDate(ClinicClock.shiftDate(mondayOf(days.first.date), i))),
                        style: Words.small(look.detail),
                      ),
                    ),
                  ),
              ]),
            ),
            for (var i = 0; i < places.length; i += 7) ...[
              if (i > 0) SizedBox(height: gap),
              SizedBox(
                height: height,
                child: row([
                  for (final day in places.sublist(i, i + 7))
                    day == null
                        ? const SizedBox.shrink()
                        : _Day(day, roomy: roomy, shares: shares, onTap: () => onDay(day.date)),
                ]),
              ),
            ],
          ],
        );
      },
    );
  }
}

class _Day extends StatelessWidget {
  const _Day(this.day, {required this.roomy, required this.shares, required this.onTap});
  final DayCount day;

  /// Room for "14 visits", and for "88% full" under a number.
  final bool roomy;
  final bool shares;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final today = day.date == todayIso();
    final off = day.closed && day.booked == 0;
    final says = day.booked > 0 ? count(day.booked, 'visit') : (off ? tr('Closed') : tr('Nobody booked'));
    final full = day.booked > 0 ? _full(day.share) : null;
    Widget fit(String words, TextStyle style) => FittedBox(
      fit: BoxFit.scaleDown,
      child: Text(words, style: style),
    );
    final number = FittedBox(
      fit: BoxFit.scaleDown,
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: today ? 8 : 0, vertical: 2),
        decoration: today ? BoxDecoration(color: look.navy, borderRadius: BorderRadius.circular(14)) : null,
        child: Text(
          '${day.number}',
          style: Words.detail(today ? look.card : (off ? look.detail : look.title), weight: 600),
        ),
      ),
    );
    return Semantics(
      selected: today,
      child: Pressable(
        onTap: onTap,
        radius: 14,
        scale: .95,
        ink: look.next,
        semanticLabel: tr('{0}: {1}. Open the day', [
          ClinicClock.long(ClinicClock.onDate(day.date)),
          [says, ?full].join(', '),
        ]),
        builder: (context, pressed) => AnimatedContainer(
          duration: AtriaMotion.spatialFastDuration,
          curve: AtriaMotion.spatialFast,
          height: double.infinity,
          padding: EdgeInsets.symmetric(horizontal: roomy ? 10 : 2, vertical: roomy ? 8 : 5),
          decoration: BoxDecoration(
            color: off ? look.card.withValues(alpha: 0) : (day.level == 0 ? look.card : look.busy[day.level - 1]),
            borderRadius: BorderRadius.circular(pressed ? 9 : (roomy ? 18 : 14)),
          ),
          child: Column(
            crossAxisAlignment: roomy ? CrossAxisAlignment.start : CrossAxisAlignment.center,
            children: [
              number,
              const Spacer(),
              if (day.booked > 0) ...[
                fit(roomy ? says : '${day.booked}', Words.body(look.title, weight: 700)),
                if (shares && full != null) fit(full, Words.small(look.title, weight: 500)),
              ] else if (roomy && off)
                fit(says, Words.small(look.detail)),
            ],
          ),
        ),
      ),
    );
  }
}

/// One month of the year: its name, what it came to, and its days as shaded squares.
class _Twelfth extends StatelessWidget {
  const _Twelfth(this.name, this.days, {required this.small, required this.onTap});
  final String name;
  final List<DayCount> days;
  final bool small;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final words = small ? Words.small(look.detail, weight: 500) : Words.detail(look.detail);
    final totals = DayTotals(days);
    final says = totals.booked > 0 ? count(totals.booked, 'visit') : tr('Nobody booked');
    final full = totals.booked > 0 ? _full(totals.share) : null;
    final now = days.indexWhere((d) => d.date == todayIso());
    return Pressable(
      onTap: onTap,
      radius: 22,
      ink: look.next,
      semanticLabel: tr('{0}: {1}. Open the month', [
        name,
        [says, ?full].join(', '),
      ]),
      builder: (context, pressed) => AnimatedContainer(
        duration: AtriaMotion.spatialFastDuration,
        curve: AtriaMotion.spatialFast,
        padding: small ? const EdgeInsets.fromLTRB(10, 9, 10, 11) : const EdgeInsets.fromLTRB(14, 12, 14, 14),
        decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(pressed ? 14 : 22)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                name,
                style: small ? Words.body(look.title, weight: 700) : Words.name(look.title, weight: 700),
              ),
            ),
            const SizedBox(height: 2),
            Text(says, style: words),
            if (full != null) Text(full, style: words),
            const Spacer(),
            SizedBox(height: small ? 6 : 10),
            // Six weeks high whatever the month, so the cards of a row end alike.
            AspectRatio(
              aspectRatio: 7 / 4.6,
              child: CustomPaint(
                painter: _Squares(
                  blanks: blanksBefore(days.first.date),
                  shades: [for (final d in days) d.level == 0 ? look.ground : look.busy[d.level - 1]],
                  now: now,
                  ring: look.navy,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Squares extends CustomPainter {
  const _Squares({required this.blanks, required this.shades, required this.now, required this.ring});
  final int blanks;
  final List<Color> shades;

  /// Which of them is today, or -1.
  final int now;
  final Color ring;

  @override
  void paint(Canvas canvas, Size size) {
    final gap = size.width < 100 ? 2.0 : 3.0;
    final wide = (size.width - 6 * gap) / 7, high = (size.height - 5 * gap) / 6;
    for (final (i, shade) in shades.indexed) {
      final (across, down) = ((blanks + i) % 7, (blanks + i) ~/ 7);
      final at = RRect.fromRectAndRadius(
        Rect.fromLTWH(across * (wide + gap), down * (high + gap), wide, high),
        Radius.circular(size.width < 100 ? 3 : 4.5),
      );
      canvas.drawRRect(at, Paint()..color = shade);
      if (i == now) {
        canvas.drawRRect(
          at,
          Paint()
            ..color = ring
            ..style = PaintingStyle.stroke
            ..strokeWidth = 2,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_Squares old) => true;
}

/// What each shade stands for, in words.
class _Legend extends StatelessWidget {
  const _Legend();

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      container: true,
      label: tr('What the shades mean'),
      child: Wrap(
        spacing: 16,
        runSpacing: 6,
        children: [
          for (final (i, words) in [
            tr('Nobody booked'),
            tr('Up to a quarter full'),
            tr('Up to half full'),
            tr('Up to three quarters full'),
            tr('Fuller than that'),
          ].indexed)
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    color: i == 0 ? look.card : look.busy[i - 1],
                    borderRadius: BorderRadius.circular(5),
                    border: Border.all(color: look.shade.withValues(alpha: .14)),
                  ),
                ),
                const SizedBox(width: 7),
                Flexible(child: Text(words, style: Words.small(look.detail, weight: 500))),
              ],
            ),
        ],
      ),
    );
  }
}
