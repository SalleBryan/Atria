import 'package:atria/demo/demo.dart';
import 'package:atria/patient/answers.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/screens/visits.dart';
import 'package:atria/ui/care.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// My visits at every size: what waits for an answer, what is coming up, what
/// is over, and each of its empty states.
void main() {
  setUpAll(loadFonts);

  /// Amina's own visits, one for each thing a card can say.
  void visits(DemoApi api, List<(String, int)> each) {
    final hospital = api.hospital;
    final first = Map<String, dynamic>.of(
      hospital.appointments.firstWhere((a) => a['patientProfileId'] == 'pp-preview' && a['sessionId'] == null),
    );
    final type = hospital.types.firstWhere((t) => t['code'] == 'SPEC_FIRST');
    hospital.appointments.removeWhere((a) => a['patientProfileId'] == 'pp-preview');
    final now = DateTime.now().toUtc();
    for (final (i, (state, days)) in each.indexed) {
      final start = DateTime.utc(now.year, now.month, now.day, 9).add(Duration(days: days));
      final doctor = hospital.clinicians[i % hospital.clinicians.length];
      hospital.appointments.add({
        ...first,
        'appointmentId': 'ap-mine-$i',
        'reference': 'ATR-MINE$i',
        'appointmentTypeId': type['appointmentTypeId'],
        'clinicianProfileId': doctor['clinicianProfileId'],
        'clinicId': doctor['clinicId'],
        'state': state,
        'startAt': start.toIso8601String(),
        'endAt': start.add(const Duration(minutes: 30)).toIso8601String(),
        'createdAt': start.subtract(const Duration(days: 20)).toIso8601String(),
      });
    }
  }

  const some = [
    ('DISRUPTED', 4),
    ('BOOKED', 2),
    ('RESCHEDULED', 9),
    ('CLINIC_CANCELLED', 6),
    ('COMPLETED', -12),
    ('NO_SHOW', -30),
  ];
  final many = [...some, for (var n = 0; n < 4; n++) ('COMPLETED', -40 - n * 10)];

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('coming up and past on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits', before: (api) => visits(api, some));
      expect(find.text('Needs your answer'), findsOneWidget);
      // On a tablet the first of them is read beside the list as well.
      expect(find.text('Choose a new time'), findsNWidgets(size.shortestSide >= 600 ? 2 : 1));
      expect(find.byType(VisitItem), findsNWidgets(3));
      expect(find.text('Moved'), findsOneWidget);
      expect(find.byType(TextField), findsNothing, reason: 'few visits are read at a glance');
      await app.shoot('visits-$name');
      await tester.tap(find.text('Past'));
      await app.settle();
      expect(find.text('Cancelled by the hospital'), findsWidgets, reason: 'over, though its day is ahead');
      expect(find.text('Missed'), findsOneWidget);
      expect(find.byType(VisitItem), findsNWidgets(3));
      await app.shoot('visits-past-$name');
    });

    testWidgets('nobody has booked yet on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits', before: (api) => visits(api, const []));
      expect(find.text('No visits yet'), findsOneWidget);
      await app.shoot('visits-none-$name');
      await tester.tap(find.text('Past'));
      await app.settle();
      expect(find.text('No past visits'), findsOneWidget);
      await app.shoot('visits-none-past-$name');
    });
  }

  testWidgets('larger words still fit', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!, words: 1.5);
    await app.open('/visits', before: (api) => visits(api, many));
    await app.shoot('visits-large');
    await tester.tap(find.text('Past'));
    await app.settle();
    await app.shoot('visits-large-past');
  });

  testWidgets('a search looks through the visits, and is cleared', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/visits', before: (api) => visits(api, many));
    await tester.enterText(find.byType(TextField), 'ATR-MINE1');
    await app.settle();
    expect(find.byType(VisitItem), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'zzzz');
    await app.settle();
    expect(find.text('No visit matches'), findsOneWidget);
    await app.shoot('visits-no-match');
    await tester.tap(find.text('Clear search and filters'));
    await app.settle();
    expect(find.byType(VisitItem), findsNWidgets(3));
    await app.shoot('visits-search');
  });

  testWidgets('the filters hold what the visits have in them', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/visits', before: (api) => visits(api, many));
    await tester.tap(find.bySemanticsLabel('Filters'));
    await app.settle();
    expect(find.text('Filter my visits'), findsOneWidget);
    expect(find.text('Show 3 visits'), findsOneWidget);
    await app.shoot('visits-filters');
  });

  testWidgets('no connection says so, and tries again', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    app.line.down = true;
    await app.open('/visits');
    expect(find.text('Your visits could not be read'), findsOneWidget);
    await app.shoot('visits-failed');
    app.line.down = false;
    await tester.tap(find.text('Try again'));
    await app.settle();
    expect(find.byType(CareEmpty), findsNothing);
    expect(find.byType(VisitItem), findsWidgets);
  });

  group('what a visit asks', () {
    final now = DateTime.utc(2026, 9, 24, 8);
    Appointment visit(String state, {String? sessionId, String start = '2026-09-26T09:00:00Z'}) => Appointment({
      'appointmentId': 'a',
      'startAt': start,
      'endAt': start,
      'createdAt': '2026-09-20T09:00:00Z',
      'state': state,
      'sessionId': ?sessionId,
    });
    final own = AppointmentType({'appointmentTypeId': 't', 'bookableBy': 'PATIENT'});
    final unit = AppointmentType({'appointmentTypeId': 't', 'bookableBy': 'STAFF', 'serviceLine': 'PROCEDURE'});

    test('a new time, a call to the unit, or a yes', () {
      expect(askOf(visit('DISRUPTED'), own, now), Ask.newTime);
      expect(askOf(visit('DISRUPTED'), unit, now), Ask.callUnit);
      expect(askOf(visit('BOOKED'), unit, now), Ask.confirmTime);
      expect(askOf(visit('CONFIRMED'), unit, now), isNull);
      expect(askOf(visit('BOOKED'), own, now), isNull);
      expect(askOf(visit('DISRUPTED', sessionId: 's'), own, now), isNull);
    });

    test('when it is, in as few words as it takes', () {
      expect(visitWhen(visit('BOOKED', start: '2026-09-25T09:00:00Z'), now), 'Tomorrow, 10:00');
      expect(visitWhen(visit('BOOKED', sessionId: 's', start: '2026-09-24T09:00:00Z'), now), 'Today, arrive 10:00');
      expect(visitWhen(visit('PATIENT_CANCELLED', start: '2026-09-25T09:00:00Z'), now), 'Was Fri 25 Sep, 10:00');
      expect(visitWhen(visit('COMPLETED', start: '2025-09-25T09:00:00Z'), now), 'Thu 25 Sep 2025, 10:00');
    });

    test('one cancelled before its day is already past', () {
      expect(past([visit('PATIENT_CANCELLED')], now), hasLength(1));
      expect(upcoming([visit('PATIENT_CANCELLED')], now), isEmpty);
    });
  });
}
