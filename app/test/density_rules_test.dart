import 'package:atria/staff/density_rules.dart';
import 'package:flutter_test/flutter_test.dart';

DayCount day(String date, {int booked = 0, int minutes = 0, int open = 480, int cancelled = 0}) =>
    DayCount(date, booked: booked, minutes: minutes, openMinutes: open, cancelled: cancelled);

void main() {
  test('fr_vis_09: a day takes the first shade up to a quarter full, and the last beyond three quarters', () {
    int level(int minutes) => day('2026-03-02', booked: 1, minutes: minutes).level;
    expect(
      [
        for (final m in const [30, 120, 121, 240, 241, 360, 361, 480, 600]) level(m),
      ],
      [1, 1, 2, 2, 3, 3, 4, 4, 4],
    );
    expect(day('2026-03-02').level, 0);
  });

  test('somebody booked while the unit is closed still shows, and has no share', () {
    final odd = day('2026-03-01', booked: 1, minutes: 30, open: 0);
    expect((odd.closed, odd.level, odd.share), (true, 1, null));
  });

  test('a month and a year span their first day to their last', () {
    expect(spanOf(Range.month, '2028-02-10'), (from: '2028-02-01', to: '2028-02-29'));
    expect(spanOf(Range.month, '2026-12-31'), (from: '2026-12-01', to: '2026-12-31'));
    expect(spanOf(Range.year, '2026-03-10'), (from: '2026-01-01', to: '2026-12-31'));
    expect(moved(Range.month, '2026-12-31', 1), '2027-01-01');
    expect(moved(Range.month, '2026-01-31', -1), '2025-12-01');
    expect(moved(Range.year, '2026-05-05', -1), '2025-01-01');
  });

  test('a week starts on Monday', () {
    expect(blanksBefore('2026-03-02'), 0);
    expect(blanksBefore('2026-03-01'), 6);
  });

  test('a run of days comes to its sums, and the first of the busiest', () {
    final totals = DayTotals([
      day('2026-03-02', booked: 2, minutes: 60, cancelled: 1),
      day('2026-03-03', booked: 5, minutes: 180),
      day('2026-03-04', booked: 5, minutes: 0),
      day('2026-03-08', open: 0),
    ]);
    expect((totals.booked, totals.cancelled, totals.busiest?.date), (12, 1, '2026-03-03'));
    expect(totals.share, closeTo(240 / 1440, .0001));
    final none = DayTotals([day('2026-03-08', open: 0)]);
    expect((none.booked, none.share, none.busiest), (0, null, null));
  });

  test('a year is its months, in order', () {
    final months = monthsOf([day('2026-01-30'), day('2026-01-31'), day('2026-02-01')]);
    expect([for (final m in months) m.length], [2, 1]);
  });

  test('a way to another range keeps the date and the clinician', () {
    expect(Range.month.at('2026-03-10', clinician: 's-1'), '/console/month?date=2026-03-10&clinician=s-1');
    expect(Range.day.at('2026-03-10'), '/console?date=2026-03-10');
  });
}
