import 'dart:math' as math;

import '../patient/data.dart';

/// The rules behind the month and the year, kept apart so they are tested
/// without a screen (web: densityRules.ts): which dates each spans, how full a
/// day is, and which of the four shades says so (FR-VIS-09, ADR 0038).

/// How much of the schedule a page shows, and where that page is.
enum Range {
  day('/console'),
  week('/console/week'),
  month('/console/month'),
  year('/console/year');

  const Range(this.path);
  final String path;

  /// The schedule over this range around a date, for the clinician chosen.
  String at(String date, {String? clinician}) =>
      Uri(path: path, queryParameters: {'date': date, 'clinician': ?clinician}).toString();
}

/// One date's counts, as GET /clinics/{id}/days and /clinicians/{id}/days give
/// them: the time the booked visits take, and the time there is to book.
class DayCount {
  const DayCount(this.date, {this.booked = 0, this.cancelled = 0, this.minutes = 0, this.openMinutes = 0});
  DayCount.of(Map<String, dynamic> raw)
    : this(
        raw['date'] as String,
        booked: raw['booked'] as int? ?? 0,
        cancelled: raw['cancelled'] as int? ?? 0,
        minutes: raw['minutes'] as int? ?? 0,
        openMinutes: raw['openMinutes'] as int? ?? 0,
      );
  final String date;
  final int booked;
  final int cancelled;
  final int minutes;
  final int openMinutes;

  int get number => int.parse(date.substring(8));
  bool get closed => openMinutes == 0;
  double? get share => shareOf(minutes, openMinutes);

  /// The day's shade, from nobody to the fullest. Somebody booked while the
  /// unit is closed still shows, in the first.
  int get level => booked == 0 ? 0 : 1 + bands.where((band) => (share ?? 0) > band).length;
}

/// The first shade goes up to a quarter full, the second to a half, the third
/// to three quarters and the last beyond that.
const bands = [.25, .5, .75];

/// The time booked out of the time there was; null where there was none to book.
double? shareOf(int minutes, int openMinutes) => openMinutes == 0 ? null : minutes / openMinutes;

/// The first day of the month, or the year, so many before or after.
String moved(Range range, String date, int by) {
  final [year, month] = [for (final part in date.split('-').take(2)) int.parse(part)];
  final to = range == Range.year ? DateTime.utc(year + by) : DateTime.utc(year, month + by);
  return '${to.year}-${ClinicClock.two(to.month)}-01';
}

/// The first and the last date of the month, or the year, that holds a date.
({String from, String to}) spanOf(Range range, String date) =>
    (from: moved(range, date, 0), to: ClinicClock.shiftDate(moved(range, date, 1), -1));

/// The places before a date in a week that starts on Monday.
int blanksBefore(String date) => DateTime.parse(date).weekday - 1;

/// What a run of days comes to. Days still ahead count too: they are booked
/// already. The busiest is the first of them where several have as many.
class DayTotals {
  DayTotals(this.days);
  final List<DayCount> days;

  int _sum(int Function(DayCount day) of) => days.fold(0, (sum, day) => sum + of(day));
  late final booked = _sum((d) => d.booked);
  late final cancelled = _sum((d) => d.cancelled);
  late final share = shareOf(_sum((d) => d.minutes), _sum((d) => d.openMinutes));
  late final DayCount? busiest = booked == 0
      ? null
      : days.firstWhere((day) => day.booked == days.map((d) => d.booked).reduce(math.max));
}

/// A year's days, month by month.
List<List<DayCount>> monthsOf(List<DayCount> days) {
  final months = <String, List<DayCount>>{};
  for (final day in days) {
    months.putIfAbsent(day.date.substring(0, 7), () => []).add(day);
  }
  return [...months.values];
}
