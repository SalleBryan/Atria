import 'package:atria/patient/data.dart';
import 'package:atria/staff/day_rules.dart';
import 'package:atria/staff/week_rules.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/staff_day.dart';

void main() {
  // Ten in the morning in Douala, a Tuesday.
  final now = DateTime.utc(2026, 12, 29, 9);
  Appointment visit(
    String id,
    int from, {
    String state = 'BOOKED',
    String? clinician = 's-a',
    String clinic = 'u-1',
    Map<String, dynamic> more = const {},
  }) => Appointment(aVisit(id, from: from, state: state, clinician: clinician, clinic: clinic, now: now, more: more));
  RosterRow doctor(String id, {String status = 'ON_SHIFT', List<Map<String, dynamic>> timeOff = const []}) =>
      RosterRow({
        'clinicianProfileId': id,
        'givenName': 'Awa',
        'familyName': id,
        'status': status,
        'startsAt': '07:30',
        'endsAt': '15:30',
        'visits': 3,
        'load': .5,
        'timeOff': timeOff,
      });
  List<String> ids(Iterable<Appointment> visits) => [for (final v in visits) v.id];

  group('the desk', () {
    test('a place in the queue is late only after its arrival window', () {
      Appointment place(int from) =>
          visit('a', from, more: {'arrivalWindowEnd': now.add(Duration(minutes: from + 30)).toIso8601String()});
      expect(minutesLate(place(-13), now), 0);
      expect(minutesLate(place(-42), now), 12);
      expect(minutesLate(visit('a', -13), now), 13, reason: 'a visit with a time is due at that time');
    });

    test('asks about a visit only once its no-show grace has passed', () {
      // It ends at 09:30, and thirty minutes later it is asked about.
      expect(groupOf(visit('a', -59), now), DeskGroup.due);
      expect(groupOf(visit('a', -60), now), DeskGroup.check);
      expect(groupOf(visit('a', -60, state: 'ARRIVED'), now), DeskGroup.here);
      expect(groupOf(visit('a', -60, state: 'NO_SHOW'), now), DeskGroup.done);
    });

    test('sorts the day by time and leaves out a request that never had one', () {
      final day = DeskDay([
        visit('late', 60),
        visit('soon', 10),
        visit('moved', 5, state: 'DISRUPTED'),
        visit('old', 0, state: 'REQUESTED'),
      ], now);
      expect(ids(day.all), ['moved', 'soon', 'late']);
      expect(day.next?.id, 'soon');
      expect(ids(day.moves), ['moved']);
    });

    test('counts who is booked, came, waits and never did', () {
      final n = countDay([
        visit('a', 0),
        visit('b', 0, state: 'ARRIVED'),
        visit('c', 0, state: 'COMPLETED'),
        visit('d', 0, state: 'NO_SHOW'),
        visit('e', 0, state: 'CLINIC_CANCELLED'),
      ]);
      expect(n, (booked: 4, arrived: 2, waiting: 1, missed: 1));
    });

    test('says how a visit stands only where there is something to say', () {
      expect(standingOf(visit('a', 10), today: true, now: now), isNull);
      expect(standingOf(visit('a', -12), today: true, now: now)?.text, '12 min late');
      expect(standingOf(visit('a', -12), today: false, now: now), isNull);
      expect(standingOf(visit('a', -90), today: true, now: now)?.text, 'Did they come?');
      expect(standingOf(visit('a', 0, state: 'ARRIVED'), today: true, now: now)?.text, 'Waiting');
      expect(standingOf(visit('a', 0, state: 'ARRIVED'), today: true, own: true, now: now)?.text, 'Here');
      final left = visit('a', 0, state: 'PATIENT_CANCELLED', more: {'outcome': 'LEFT_UNSEEN'});
      expect(standingOf(left, today: true, now: now)?.text, 'Left unseen');
    });
  });

  group('a doctor', () {
    test('has the patient in the room first, then who waits, then who is next', () {
      final next = visit('next', 20), waits = visit('waits', -10, state: 'ARRIVED');
      final inside = visit('inside', -30, state: 'IN_CONSULTATION');
      expect(DoctorDayView([next, waits, inside], now).now, (visit: inside, stage: Stage.seeing));
      expect(DoctorDayView([next, waits], now).now, (visit: waits, stage: Stage.ready));
      expect(DoctorDayView([next], now).now, (visit: next, stage: Stage.next));
      expect(DoctorDayView([visit('moved', 20, state: 'DISRUPTED')], now).now, isNull);
    });
  });

  group('a unit', () {
    test('needs its manager for patients whose doctor is not there, before what is only unrecorded', () {
      final visits = [
        visit('a', 30, clinician: 's-leave'),
        visit('b', 60, clinician: 's-leave'),
        visit('c', 150, clinician: 's-block'),
        visit('d', 30, clinician: 's-block'),
        visit('e', -120),
        visit('f', 20, state: 'DISRUPTED'),
      ];
      final needs = needsOf(
        visits,
        [
          doctor(
            's-block',
            timeOff: [
              {'kind': 'BLOCK', 'startTime': '12:00', 'endTime': '13:00'},
            ],
          ),
          doctor('s-leave', status: 'LEAVE'),
          doctor('s-a'),
        ],
        failedMessages: 2,
        payments: 3,
        now: now,
      );
      expect(
        [for (final n in needs) (n.kind, n.count)],
        [
          (NeedKind.away, 2),
          (NeedKind.away, 1),
          (NeedKind.moves, 1),
          (NeedKind.check, 1),
          (NeedKind.messages, 2),
          (NeedKind.payments, 3),
        ],
      );
      expect(needs.first.allDay, isTrue);
      expect(needs[1].allDay, isFalse);
      expect(needsOf([visit('a', 30)], [doctor('s-a')], now: now), isEmpty);
    });

    test('says its day in one state', () {
      expect(sumOf([], today: true, now: now), 'Nobody booked');
      expect(sumOf([visit('a', 30)], today: false, now: now), '1 booked');
      expect(sumOf([visit('a', 30), visit('b', 0, state: 'ARRIVED')], today: true, now: now), '2 to see');
      expect(sumOf([visit('a', 0, state: 'COMPLETED')], today: true, now: now), 'Everyone seen');
      expect(sumOf([visit('a', -120)], today: true, now: now), 'No one else expected');
    });

    test('says what comes next for a doctor: time blocked, else the next patient', () {
      final blocked = doctor(
        's-a',
        timeOff: [
          {'kind': 'BLOCK', 'startTime': '12:00', 'endTime': '13:00'},
        ],
      );
      expect(aheadOf(blocked, [visit('a', 30)], today: true, now: now), 'blocked 12:00 to 13:00');
      expect(aheadOf(doctor('s-a'), [visit('a', 30)], today: true, now: now), 'next at 10:30');
      expect(aheadOf(doctor('s-a'), [], today: true, now: now), isNull);
    });

    test('lists what is open before what is over', () {
      expect(ids(openFirst([visit('done', -60, state: 'COMPLETED'), visit('open', 10)], now)), ['open', 'done']);
    });
  });

  group('the week', () {
    Clinic unit(String id, Map<String, dynamic> hours) => Clinic({'clinicId': id, 'name': id, 'openingHours': hours});
    const day = {'start': '08:00', 'end': '18:00'};
    final weekdays = {for (var i = 0; i < 5; i++) '$i': day};

    test('has a Sunday only where there is a reason for one', () {
      expect(daysOf('2026-12-28', [], [unit('u-1', weekdays)], '2026-12-29'), hasLength(6));
      expect(daysOf('2026-12-28', [], [unit('u-1', weekdays)], '2027-01-03'), hasLength(7));
      expect(
        daysOf('2026-12-28', [], [
          unit('u-1', {'6': day}),
        ], '2026-12-29'),
        hasLength(7),
      );
      expect(daysOf('2026-12-28', [visit('a', 5 * 24 * 60)], [unit('u-1', weekdays)], '2026-12-29'), hasLength(7));
    });

    test("measures booked time against the unit's opening hours, the fullest first", () {
      Clinician c(String id) =>
          Clinician({'clinicianProfileId': id, 'clinicId': 'u-1', 'givenName': 'Awa', 'familyName': id});
      final loads = loadsOf(
        [c('s-idle'), c('s-a')],
        [visit('a', 0), visit('b', 60), visit('c', 90, state: 'PATIENT_CANCELLED')],
        [unit('u-1', weekdays)],
        '2026-12-28',
      );
      expect([for (final l in loads) l.clinician.id], ['s-a', 's-idle']);
      expect(loads.first.visits, 2);
      expect(loads.first.share, 60 / (5 * 600));
      expect(loadsOf([c('s-a')], [], [unit('u-1', {})], '2026-12-28').first.share, isNull);
      expect([hoursText(150), hoursText(120), hoursText(870)], ['2.5 h', '2 h', '15 h']);
    });
  });

  test('the clock the day is read on is the hospital\'s', () {
    expect(ClinicClock.time(DateTime.utc(2026, 12, 29, 9)), '10:00');
  });
}
