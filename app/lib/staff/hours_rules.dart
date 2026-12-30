import '../l10n/words.dart';
import '../patient/data.dart';
import 'day_rules.dart';

/// What a unit's roster and a doctor's hours say, worked out from the server's
/// answers and nothing else, as web/src/staff/rosterView.ts and
/// availabilityView.ts: who works, how a day is drawn, what was changed and
/// may be saved, and what today is.

int toMinutes(String clock) => int.parse(clock.substring(0, 2)) * 60 + int.parse(clock.substring(3, 5));

/// "7 h 30", "8 h" or "45 min".
String spell(int minutes) {
  final (h, m) = (minutes ~/ 60, minutes % 60);
  if (h == 0) return tr('{0} min', [m]);
  return m == 0 ? '$h h' : '$h h ${ClinicClock.two(m)}';
}

/// Whole hours that days are drawn to, so that all of them share one scale.
typedef Span = ({int from, int to});

/// What the days are drawn to when nobody works at all.
const Span plainDay = (from: 7 * 60, to: 17 * 60);

Span? spanOver(Iterable<({String start, String end})> days) {
  final worked = days.where((d) => d.end.compareTo(d.start) > 0).toList();
  if (worked.isEmpty) return null;
  final starts = worked.map((d) => toMinutes(d.start)), ends = worked.map((d) => toMinutes(d.end));
  return (
    from: starts.reduce((a, b) => a < b ? a : b) ~/ 60 * 60,
    to: (ends.reduce((a, b) => a > b ? a : b) / 60).ceil() * 60,
  );
}

/// Where a stretch of time falls on that scale, as shares of it; null where it falls outside.
({double left, double width})? placeOf(Span span, int start, int end) {
  final from = start > span.from ? start : span.from, to = end < span.to ? end : span.to;
  if (to <= from) return null;
  final whole = span.to - span.from;
  return (left: (from - span.from) / whole, width: (to - from) / whole);
}

/// The hours written over the days: every hour, or fewer where the day is long.
List<int> hoursOn(Span span, {int most = 6}) {
  final count = (span.to - span.from) ~/ 60;
  final step = (count / most).ceil();
  return [for (var at = span.from; at < span.to; at += step * 60) at];
}

// ------------------------------------------------------------- the roster

enum Attendance { all, working, away }

/// Who works at some time of the day, and who does not. A doctor who has
/// finished, or whose time is blocked just now, still works that day.
List<RosterRow> attending(List<RosterRow> rows, Attendance show) => switch (show) {
  Attendance.all => rows,
  Attendance.working => rows.where((r) => !r.allDayOff).toList(),
  Attendance.away => rows.where((r) => r.allDayOff).toList(),
};

Span? spanOf(List<RosterRow> rows) => spanOver([
  for (final r in rows)
    if (!r.allDayOff && r.startsAt != null && r.endsAt != null) (start: r.startsAt!, end: r.endsAt!),
]);

/// The roster in one line, or null where nobody works. On another day than
/// today only the number who work is known.
String? rosterLine(List<RosterRow> rows, {required bool today, bool past = false}) {
  final working = attending(rows, Attendance.working);
  if (working.isEmpty) return null;
  final of = rows.length == 1 ? tr('doctor') : tr('doctors');
  if (!today) {
    final work = past ? tr('worked') : (working.length == 1 ? tr('works') : tr('work'));
    return tr('{0} of {1} {2} {3} this day', [working.length, rows.length, of, work]);
  }
  final now = working.where((r) => r.status == 'ON_SHIFT').length;
  if (now > 0) return tr('{0} of {1} {2} {3} working now', [now, rows.length, of, now == 1 ? tr('is') : tr('are')]);
  // Between two stretches of work, such as a lunch hour everyone blocks.
  if (working.any((r) => r.status == 'UNAVAILABLE')) return tr('Nobody is working just now');
  final later = working.where((r) => r.status == 'LATER').toList()
    ..sort((a, b) => (a.startsAt ?? '').compareTo(b.startsAt ?? ''));
  if (later.isEmpty) return tr('Everyone has finished for today');
  return tr('Nobody has started yet. {0} is first, at {1}.', [later.first.name, later.first.startsAt]);
}

Map<String, String> get offKinds => {'BLOCK': tr('Blocked'), 'LEAVE': tr('Leave'), 'UNAVAILABLE': tr('Unavailable')};

String offName(String kind) => offKinds[kind] ?? offKinds['UNAVAILABLE']!;

/// The time taken out of a doctor's day, a line for each.
List<String> offLines(RosterRow row) => [
  for (final t in row.timeOff)
    t.from == null || t.to == null
        ? tr('{0} all day', [offName(t.kind)])
        : tr('{0} {1} to {2}', [offName(t.kind), t.from, t.to]),
];

String hoursOf(RosterRow row) =>
    row.allDayOff || row.startsAt == null ? tr('Not working') : tr('{0} to {1}', [row.startsAt, row.endsAt]);

// ------------------------------------------------------ hours and time off

typedef DayHours = ({bool on, String start, String end});

/// Weekday 0 is Monday, as the API counts.
typedef WeekHours = Map<String, DayHours>;

List<String> get weekdayNames => [
  tr('Monday'),
  tr('Tuesday'),
  tr('Wednesday'),
  tr('Thursday'),
  tr('Friday'),
  tr('Saturday'),
  tr('Sunday'),
];

WeekHours weekFrom(Map<String, dynamic>? hours) => {
  for (var d = 0; d < 7; d++)
    '$d': (
      on: hours?['$d'] != null,
      start: (hours?['$d'] as Map?)?['start'] as String? ?? '08:00',
      end: (hours?['$d'] as Map?)?['end'] as String? ?? '16:00',
    ),
};

/// Monday to Friday, to start from where nothing is set.
WeekHours plainWeek() => weekFrom({
  for (var d = 0; d < 5; d++) '$d': {'start': '08:00', 'end': '16:00'},
});

/// The week as the API takes it: each weekday its hours, or null for a day off.
Map<String, dynamic> daysOf(WeekHours week) => {
  for (final MapEntry(:key, :value) in week.entries) key: value.on ? {'start': value.start, 'end': value.end} : null,
};

({int days, int minutes}) totalOf(WeekHours week) {
  final worked = week.values.where((d) => d.on && d.end.compareTo(d.start) > 0);
  return (days: worked.length, minutes: worked.fold(0, (sum, d) => sum + toMinutes(d.end) - toMinutes(d.start)));
}

/// The weekdays that differ. A day off is a day off, whatever times it keeps for later.
List<String> changedDays(WeekHours was, WeekHours now) => [
  for (final day in now.keys)
    if (was[day]!.on != now[day]!.on || (now[day]!.on && was[day] != now[day])) day,
];

/// Why a week cannot be saved. One with no day at all is refused here, because
/// the server reads "no hours of their own" as the unit's opening hours:
/// saving it would open every day in place of closing them.
String? wrongWith(WeekHours week) {
  for (final MapEntry(:key, :value) in week.entries) {
    if (value.on && value.end.compareTo(value.start) <= 0) {
      return tr('{0} ends before it starts.', [weekdayNames[int.parse(key)]]);
    }
  }
  return week.values.any((d) => d.on) ? null : tr('Keep at least one working day. To be away, take time off instead.');
}

/// The longest leave one request covers (core/schedule.py, MAX_LEAVE_DAYS).
const maxLeaveDays = 62;

/// How many days leave covers, both ends counted.
int daysBetween(String from, String to) => ClinicClock.onDate(to).difference(ClinicClock.onDate(from)).inDays + 1;

/// A stretch of time off as the API gives it.
class TimeOff {
  TimeOff(this.raw);
  final Map<String, dynamic> raw;
  String get id => '${raw['groupId']}';
  String get kind => raw['kind'] as String? ?? '';
  String get from => raw['from'] as String;
  String get to => raw['to'] as String;
  String? get startTime => raw['startTime'] as String?;
  String? get endTime => raw['endTime'] as String?;
  String? get reason => switch (raw['reason']) {
    final String said when said.trim().isNotEmpty => said,
    _ => null,
  };

  /// Whether it is under way at this moment.
  bool under(String date, String time) =>
      from.compareTo(date) <= 0 &&
      date.compareTo(to) <= 0 &&
      (startTime == null || endTime == null || (startTime!.compareTo(time) <= 0 && time.compareTo(endTime!) < 0));

  String dates(String today) {
    String day(String date) => date == today ? tr('Today') : ClinicClock.day(ClinicClock.onDate(date));
    return from == to ? day(from) : tr('{0} to {1}', [day(from), day(to)]);
  }

  String get times => startTime == null ? tr('All day') : tr('{0} to {1}', [startTime, endTime]);
}

/// What a clinician's hours and time off are (GET /clinicians/{id}/availability).
class HoursFound {
  HoursFound(this.raw);
  final Map<String, dynamic> raw;
  bool get usesUnitHours => raw['usesUnitHours'] == true;
  Map<String, dynamic> get unitHours => (raw['unitHours'] as Map?)?.cast() ?? const {};

  /// The hours that apply: their own, or the unit's where they have none.
  Map<String, dynamic> get inForce => usesUnitHours ? unitHours : (raw['hours'] as Map?)?.cast() ?? const {};

  /// Soonest first, and within a day the earliest.
  late final List<TimeOff> timeOff = [for (final t in raw['timeOff'] as List? ?? const []) TimeOff((t as Map).cast())]
    ..sort((a, b) {
      final by = a.from.compareTo(b.from);
      return by != 0 ? by : (a.startTime ?? '').compareTo(b.startTime ?? '');
    });

  /// The unit's managers by name: the only people who may change any of this.
  List<String> get managers => (raw['managers'] as List? ?? const []).cast();
  DateTime? get changedAt => DateTime.tryParse('${raw['hoursChangedAt'] ?? ''}');

  /// Visits still booked at times the hours no longer cover.
  List<Map<String, dynamic>> get outside => (raw['visitsOutside'] as List? ?? const []).cast();
}

/// Whether time off is this reader's to give back: the manager's always, and
/// today's absence for whoever may report one (guard rule SAME_DAY_ABSENCE).
bool mayGive(TimeOff off, {required bool writes, required String today}) =>
    writes || (off.kind == 'UNAVAILABLE' && off.from == today && off.to == today);

/// Today in a few words, and whether they are away.
({String said, bool away, bool works}) todayOf(HoursFound found, DateTime at) {
  final date = ClinicClock.isoDate(at), time = ClinicClock.time(at);
  final day = found.inForce['${ClinicClock.local(at).weekday - 1}'] as Map?;
  if (day == null) return (said: tr('Not working today'), away: false, works: false);
  final (start, end) = ('${day['start']}', '${day['end']}');
  // Once the day is over, an hour off in the evening changes nothing.
  final off = found.timeOff
      .where((t) => t.under(date, time) && (t.startTime == null || time.compareTo(end) < 0))
      .firstOrNull;
  if (off == null) return (said: tr('{0} to {1}', [start, end]), away: false, works: true);
  return (said: off.endTime == null ? tr('Away today') : tr('Away until {0}', [off.endTime]), away: true, works: true);
}
