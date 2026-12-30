import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/loading.dart';
import 'booking.dart';
import 'data.dart';

const _week = 7;

/// A week of days with one doctor, and the free times on the chosen one
/// (web/src/components/WeekSlots.tsx). What is offered is what the server
/// would accept.
class WeekTimes extends ChangeNotifier {
  WeekTimes(this.api, {required this.clinicianId, required this.typeId, this.until, this.onlyToday = false}) {
    unawaited(read());
  }
  final Api api;
  final String clinicianId;
  String typeId;

  /// The last date that can be booked, if there is one.
  String? until;

  /// Somebody who is here now: today, and no other day.
  final bool onlyToday;

  String from = _today;
  Map<String, List<DateTime>>? days;
  String? day;
  DateTime? time;

  /// The week could not be read, which is not the same as nothing being free.
  bool unread = false;

  /// The day somebody chose stays theirs through a second reading.
  String? _wanted;
  int _asked = 0;
  bool _gone = false;

  static String get _today => ClinicClock.isoDate(DateTime.now());

  List<String> get dates => [for (var n = 0; n < (onlyToday ? 1 : _week); n++) ClinicClock.shiftDate(from, n)];
  List<DateTime> freeOn(String date) => days?[date] ?? const [];
  bool get empty => days != null && dates.every((d) => freeOn(d).isEmpty);
  bool get hasBefore => from.compareTo(_today) > 0;
  bool get hasNext => !onlyToday && (until == null || dates.last.compareTo(until!) < 0);

  Future<void> read() async {
    final asked = ++_asked;
    days = null;
    day = null;
    unread = false;
    notifyListeners();
    final last = until != null && dates.last.compareTo(until!) > 0 ? until! : dates.last;
    Map<String, List<DateTime>>? found;
    try {
      found = from.compareTo(last) > 0 ? {} : await freeDays(api, clinicianId, typeId, from, last);
    } on ApiError {
      found = null;
    }
    if (_gone || asked != _asked) return;
    days = found;
    unread = found == null;
    final free = dates.where((d) => freeOn(d).isNotEmpty);
    day = free.contains(_wanted) ? _wanted : free.firstOrNull;
    if (time != null && !freeOn(day ?? '').contains(time)) time = null;
    notifyListeners();
  }

  /// Another kind of visit: its length decides what is free.
  void ofType(String id, String? last) {
    typeId = id;
    until = last;
    time = null;
    unawaited(read());
  }

  /// Another week. A time chosen in this one is let go with it.
  void turnTo(String date) {
    final today = _today;
    from = date.compareTo(today) < 0 ? today : date;
    time = null;
    unawaited(read());
  }

  void next() => turnTo(ClinicClock.shiftDate(from, _week));
  void before() => turnTo(ClinicClock.shiftDate(from, -_week));

  void pickDay(String date) {
    _wanted = day = date;
    time = null;
    notifyListeners();
  }

  void pickTime(DateTime at) {
    time = at;
    notifyListeners();
  }

  /// Let the time go, and read what is free now.
  void again() {
    time = null;
    unawaited(read());
  }

  @override
  void dispose() {
    _gone = true;
    super.dispose();
  }
}

/// A day to choose, in a row that slides: its name, its date, and what it has.
class CareDays extends StatefulWidget {
  const CareDays({super.key, required this.days, required this.chosen, required this.onPick, this.bleed = 0});
  final List<({String date, String says, bool open, bool checking})> days;
  final String? chosen;
  final ValueChanged<String> onPick;

  /// How far the row runs past its margins, edge to edge under a thumb.
  final double bleed;

  @override
  State<CareDays> createState() => _CareDaysState();
}

class _CareDaysState extends State<CareDays> {
  final chosen = GlobalKey();

  @override
  void didUpdateWidget(CareDays old) {
    super.didUpdateWidget(old);
    // The first day with a time may be past the edge.
    if (old.chosen == widget.chosen || widget.chosen == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = chosen.currentContext;
      if (at != null && at.mounted) {
        final row = Scrollable.maybeOf(at, axis: Axis.horizontal);
        final box = at.findRenderObject();
        if (row != null && box != null) {
          unawaited(row.position.ensureVisible(box, alignment: .4, duration: const Duration(milliseconds: 250)));
        }
      }
    });
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      const gap = 9.0;
      final least = 74 * (MediaQuery.textScalerOf(context).scale(14) / 14).clamp(1.0, 2.0);
      final share = (box.maxWidth - gap * (widget.days.length - 1)) / widget.days.length;
      // Days beside each other fill a wide pane; a few of them never stretch.
      final width = share >= least ? share.clamp(least, 132.0) : least;
      return CareBleed(
        by: widget.bleed,
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: EdgeInsets.symmetric(horizontal: widget.bleed, vertical: 2),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (i, day) in widget.days.indexed) ...[
                  if (i > 0) const SizedBox(width: gap),
                  SizedBox(key: day.date == widget.chosen ? chosen : null, width: width, child: _day(context, day)),
                ],
              ],
            ),
          ),
        ),
      );
    },
  );

  Widget _day(BuildContext context, ({String date, String says, bool open, bool checking}) day) {
    final at = ClinicClock.onDate(day.date);
    return CareOption(
      on: day.date == widget.chosen,
      onTap: day.open ? () => widget.onPick(day.date) : null,
      label: '${ClinicClock.long(at)}, ${day.says}',
      minHeight: 92,
      radius: 26,
      onRadius: 32,
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
      child: (ink, quiet) => Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(ClinicClock.weekday(at), style: Words.detail(ink, weight: 600)),
          const SizedBox(height: 2),
          Text('${int.parse(day.date.substring(8))}', style: Words.name(ink, weight: 700).copyWith(fontSize: 20)),
          const SizedBox(height: 3),
          if (day.checking)
            SizedBox(
              height: 16,
              child: Center(
                child: LoadingIndicator(size: 12, color: quiet, label: day.says),
              ),
            )
          else
            Text(day.says, textAlign: TextAlign.center, style: Words.small(quiet)),
        ],
      ),
    );
  }
}

/// What a part of a card asks for, with small buttons at its end.
class CareAsk extends StatelessWidget {
  const CareAsk(this.name, {super.key, this.beside, this.buttons = const []});
  final String name;
  final String? beside;
  final List<Widget> buttons;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return ConstrainedBox(
      constraints: BoxConstraints(minHeight: buttons.isEmpty ? 24 : 44),
      child: Row(
        children: [
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Text.rich(
                TextSpan(
                  text: name,
                  style: Words.body(look.title, weight: 700),
                  children: [
                    if (beside != null) TextSpan(text: '   $beside', style: Words.body(look.detail, weight: 600)),
                  ],
                ),
              ),
            ),
          ),
          ...buttons,
        ],
      ),
    );
  }
}

/// The week and its times, to choose one from.
class WeekTimesView extends StatelessWidget {
  const WeekTimesView({super.key, required this.week, required this.doctor, this.bleed = 0, this.onOther});

  /// Another doctor, where today is all there is and it is full.
  final VoidCallback? onOther;
  final WeekTimes week;
  final String doctor;
  final double bleed;

  Widget _turn(String icon, String label, VoidCallback? onTap) => Opacity(
    opacity: onTap == null ? .35 : 1,
    child: CareIconButton(icon, label: label, size: 44, iconSize: 18, onTap: onTap),
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: week,
    builder: (context, _) {
      final dates = week.dates;
      final (first, last) = (ClinicClock.onDate(dates.first), ClinicClock.onDate(dates.last));
      final turns = dates.first.substring(0, 7) != dates.last.substring(0, 7);
      String short(DateTime at) => ClinicClock.day(at).split(' ').last;
      final reading = week.days == null && !week.unread;
      final times = week.day == null ? const <DateTime>[] : week.freeOn(week.day!);
      final today = ClinicClock.isoDate(DateTime.now());
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!week.onlyToday) ...[
            CareAsk(
              tr('Day'),
              beside: turns ? '${short(first)} / ${short(last)}' : ClinicClock.monthYear(first).split(' ').first,
              buttons: [
                _turn('chevronLeft', tr('Previous week'), week.hasBefore ? week.before : null),
                _turn('chevronRight', tr('Next week'), week.hasNext ? week.next : null),
                _turn('calendar', tr('Pick a date'), () async {
                  final date = await pickCareDate(
                    context,
                    title: tr('Pick a date'),
                    value: week.day ?? week.from,
                    first: today,
                    last: week.until ?? ClinicClock.shiftDate(today, 365),
                  );
                  if (date != null) week.turnTo(date);
                }),
              ],
            ),
            const SizedBox(height: 8),
            CareDays(
              bleed: bleed,
              chosen: week.day,
              onPick: week.pickDay,
              days: [
                for (final date in dates)
                  (
                    date: date,
                    open: week.freeOn(date).isNotEmpty,
                    checking: reading,
                    says: reading
                        ? tr('Checking')
                        : week.unread
                        ? tr('Not read')
                        : week.freeOn(date).isEmpty
                        ? tr('None')
                        : tr('{0} free', [week.freeOn(date).length]),
                  ),
              ],
            ),
            const SizedBox(height: 16),
          ],
          if (week.unread)
            CareNotice(
              tr('Free times could not be loaded. Check your connection.'),
              tone: CareTone.bad,
              action: tr('Try again'),
              onAction: () => unawaited(week.read()),
            )
          else if (week.empty)
            CareEmpty(
              inCard: true,
              icon: 'calendar',
              title: week.onlyToday ? tr('No free time left today') : tr('No free time this week'),
              line: week.onlyToday
                  ? tr('{0} is full or not working for the rest of today.', [doctor])
                  : week.hasNext
                  ? tr('{0} may have times in the weeks after.', [doctor])
                  : tr('{0} has no free time on the days that can be booked.', [doctor]),
              action: week.onlyToday
                  ? (onOther == null ? null : tr('Choose another doctor'))
                  : week.hasNext
                  ? tr('Look at the next week')
                  : null,
              onAction: week.onlyToday ? onOther : week.next,
            )
          else ...[
            CareAsk(tr('Time')),
            const SizedBox(height: 8),
            if (reading)
              CareLoading(tr('Finding free times'), height: 116)
            else
              CareGrid(
                least: 92,
                children: [
                  for (final at in times)
                    CareOption(
                      on: at == week.time,
                      onTap: () => week.pickTime(at),
                      label: ClinicClock.time(at),
                      child: (ink, _) => Center(child: Text(ClinicClock.time(at), style: Words.body(ink, weight: 600))),
                    ),
                ],
              ),
          ],
        ],
      );
    },
  );
}
