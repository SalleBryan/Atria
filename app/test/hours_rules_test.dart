import 'package:atria/staff/day_rules.dart';
import 'package:atria/staff/hours_rules.dart';
import 'package:flutter_test/flutter_test.dart';

/// The rules of the web's rosterView.ts and availabilityView.ts, held here too.
void main() {
  RosterRow row(String status, {String? start = '08:00', String? end = '16:00', List<List<String?>> off = const []}) =>
      RosterRow({
        'clinicianProfileId': '$status $start',
        'givenName': 'Jean',
        'familyName': 'Nkoulou',
        'status': status,
        'startsAt': start,
        'endsAt': end,
        'timeOff': [
          for (final t in off) {'kind': t[0], 'startTime': t[1], 'endTime': t[2]},
        ],
      });

  group('the roster', () {
    test('who has finished still works that day; who is off all day does not', () {
      final rows = [
        row('FINISHED'),
        row('OFF', start: null, end: null),
        row('LEAVE'),
        row(
          'UNAVAILABLE',
          off: [
            ['BLOCK', '12:00', '13:00'],
          ],
        ),
        row(
          'UNAVAILABLE',
          off: [
            ['UNAVAILABLE', null, null],
          ],
        ),
      ];
      expect(attending(rows, Attendance.working), [rows[0], rows[3]]);
      expect(attending(rows, Attendance.away), [rows[1], rows[2], rows[4]]);
    });

    test('its line says what matters now', () {
      expect(rosterLine([row('ON_SHIFT'), row('LEAVE')], today: true), '1 of 2 doctors is working now');
      expect(rosterLine([row('ON_SHIFT'), row('ON_SHIFT')], today: true), '2 of 2 doctors are working now');
      expect(rosterLine([row('ON_SHIFT')], today: true), '1 of 1 doctor is working now');
      expect(
        rosterLine([row('LATER', start: '10:00'), row('LATER', start: '09:30')], today: true),
        'Nobody has started yet. Dr Jean Nkoulou is first, at 09:30.',
      );
      expect(
        rosterLine([
          row('LATER'),
          row(
            'UNAVAILABLE',
            off: [
              ['BLOCK', '12:00', '13:00'],
            ],
          ),
        ], today: true),
        'Nobody is working just now',
      );
      expect(rosterLine([row('FINISHED')], today: true), 'Everyone has finished for today');
      expect(rosterLine([row('SCHEDULED'), row('OFF')], today: false), '1 of 2 doctors works this day');
      expect(rosterLine([row('SCHEDULED'), row('OFF')], today: false, past: true), '1 of 2 doctors worked this day');
      expect(rosterLine([row('OFF')], today: true), isNull);
    });

    test('every day is drawn to the same whole hours', () {
      final span = spanOf([row('ON_SHIFT', start: '07:30', end: '12:00'), row('LATER', end: '16:10'), row('LEAVE')])!;
      expect(span, (from: 7 * 60, to: 17 * 60));
      expect(placeOf(span, 7 * 60, 12 * 60), (left: 0, width: .5));
      expect(placeOf(span, 6 * 60, 7 * 60), isNull);
      expect(hoursOn(span), [
        for (final h in [7, 9, 11, 13, 15]) h * 60,
      ]);
      expect(spanOf([row('OFF', start: null, end: null)]), isNull);
    });
  });

  group('hours', () {
    final week = plainWeek();
    WeekHours with_(String day, DayHours hours) => {...week, day: hours};

    test('a week adds up, and a day that ends before it starts counts for nothing', () {
      expect(totalOf(week), (days: 5, minutes: 5 * 480));
      expect(totalOf(with_('0', (on: true, start: '12:00', end: '08:00'))).days, 4);
      expect(spell(450), '7 h 30');
      expect(spell(480), '8 h');
      expect(spell(45), '45 min');
    });

    test('a day off is a day off, whatever times it keeps', () {
      expect(changedDays(week, with_('6', (on: false, start: '10:00', end: '11:00'))), isEmpty);
      expect(changedDays(week, with_('1', (on: true, start: '08:00', end: '15:30'))), ['1']);
      expect(changedDays(week, with_('6', (on: true, start: '08:00', end: '16:00'))), ['6']);
    });

    test('a week with no day, or a day that runs backwards, is not saved', () {
      expect(wrongWith(week), isNull);
      expect(wrongWith(with_('2', (on: true, start: '10:00', end: '10:00'))), 'Wednesday ends before it starts.');
      expect(wrongWith(weekFrom(null)), startsWith('Keep at least one working day.'));
      expect(daysOf(week)['6'], isNull);
      expect(daysOf(week)['0'], {'start': '08:00', 'end': '16:00'});
    });

    test('today is what they work, a day off, or being away', () {
      // A Wednesday, ten in the morning in Cameroon.
      final at = DateTime.utc(2026, 12, 30, 9);
      HoursFound found(Map<String, dynamic>? day, [List<Map<String, dynamic>> off = const []]) => HoursFound({
        'usesUnitHours': false,
        'hours': {'2': ?day},
        'timeOff': off,
      });
      const day = {'start': '08:00', 'end': '16:00'};
      Map<String, dynamic> off(String? start, String? end) => {
        'groupId': 'g',
        'kind': 'UNAVAILABLE',
        'from': '2026-12-30',
        'to': '2026-12-30',
        'startTime': start,
        'endTime': end,
      };
      expect(todayOf(found(day), at).said, '08:00 to 16:00');
      expect(todayOf(found(null), at).said, 'Not working today');
      expect(todayOf(found(day, [off(null, null)]), at), (said: 'Away today', away: true, works: true));
      expect(todayOf(found(day, [off('09:00', '11:00')]), at).said, 'Away until 11:00');
      expect(todayOf(found(day, [off('11:00', '12:00')]), at).away, isFalse);
      expect(todayOf(found(day, [off('16:00', '20:00')]), at.add(const Duration(hours: 7))).away, isFalse);
    });

    test('only the manager gives back more than an absence today', () {
      TimeOff off(String kind, String from, String to) => TimeOff({'kind': kind, 'from': from, 'to': to});
      const today = '2026-12-30';
      expect(mayGive(off('UNAVAILABLE', today, today), writes: false, today: today), isTrue);
      expect(mayGive(off('UNAVAILABLE', today, '2026-12-31'), writes: false, today: today), isFalse);
      expect(mayGive(off('LEAVE', today, today), writes: false, today: today), isFalse);
      expect(mayGive(off('LEAVE', today, today), writes: true, today: today), isTrue);
      expect(daysBetween('2026-12-30', '2027-01-02'), 4);
    });
  });
}
