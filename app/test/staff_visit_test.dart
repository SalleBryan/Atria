import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/data.dart';
import 'package:atria/staff/visit.dart';
import 'package:atria/staff/visit_changes.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';
import 'support/staff_day.dart';

const desk = 'n.fotso@example.com';
const doctor = 'j.nkoulou@example.com';
const manager = 'r.owona@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder choice(String label) => find.widgetWithText(CareChoice, label);

/// A pop-up's own button, where the page behind has one of the same name.
Finder inSheet(String label) => find.descendant(of: find.byType(CareSheet), matching: pill(label));

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await tester.ensureVisible(what.first);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Map<String, dynamic> held(Shown app, String id) =>
    app.api.hospital.appointments.firstWhere((a) => a['appointmentId'] == id);

/// A visit three days on, whatever the hour now.
void ahead(DemoApi api) => api.hospital.appointments.add(
  aVisit('ahead', from: 3 * 24 * 60, more: const {'patientHasEmail': false, 'callbackPhone': '+237 699 11 22 33'}),
);

void main() {
  setUpAll(loadFonts);
  setUp(() => addTearDown(ClinicClock.midMorning()));

  group('what may be done', () {
    final now = DateTime.utc(2026, 12, 29, 10);
    VisitActs acts(String state, StaffRole role, {int from = 30, String? staff, bool queue = false}) => VisitActs.of(
      Appointment(
        aVisit('a', from: from, state: state, now: now, more: queue ? const {'sessionId': 'se-1'} : const {}),
      ),
      role: role,
      staffId: staff,
      now: now,
    );

    test('one thing is due, and only to whoever may do it', () {
      expect(acts('BOOKED', StaffRole.receptionist).due, VisitDue.arrive);
      expect(acts('BOOKED', StaffRole.receptionist, from: 3 * 24 * 60).due, isNull);
      expect(acts('BOOKED', StaffRole.receptionist, from: -120).due, VisitDue.came);
      expect(acts('DISRUPTED', StaffRole.manager).due, VisitDue.newTime);
      expect(acts('ARRIVED', StaffRole.receptionist).due, isNull);
      expect(acts('ARRIVED', StaffRole.clinician).due, VisitDue.start);
      expect(acts('ARRIVED', StaffRole.clinician, queue: true).due, isNull, reason: 'called from the queue');
      expect(acts('IN_CONSULTATION', StaffRole.manager).due, VisitDue.complete);
      expect(acts('COMPLETED', StaffRole.manager).due, isNull);
    });

    test('a visit is moved or cancelled only while it is ahead, and a queue place is never moved', () {
      expect(acts('BOOKED', StaffRole.receptionist).canMove, isTrue);
      expect(acts('BOOKED', StaffRole.receptionist, queue: true).canMove, isFalse);
      expect(acts('BOOKED', StaffRole.receptionist, from: -5).canMove, isFalse);
      expect(acts('BOOKED', StaffRole.receptionist, from: -5).canCancel, isFalse);
      expect(acts('DISRUPTED', StaffRole.receptionist, from: -5).canCancel, isTrue);
      expect(acts('COMPLETED', StaffRole.receptionist).canCancel, isFalse);
    });

    test('a record is put right on its own day, and leaving is for who knows it', () {
      expect(acts('ARRIVED', StaffRole.receptionist).undo, Fix.arrival);
      expect(acts('NO_SHOW', StaffRole.receptionist, from: -120).undo, Fix.missed);
      expect(acts('NO_SHOW', StaffRole.receptionist, from: -3 * 24 * 60).undo, isNull);
      expect(acts('ARRIVED', StaffRole.receptionist).canLeave, isTrue);
      expect(acts('IN_CONSULTATION', StaffRole.receptionist).canLeave, isFalse);
      expect(acts('IN_CONSULTATION', StaffRole.clinician, staff: 's-nkoulou').canLeave, isTrue);
      expect(acts('IN_CONSULTATION', StaffRole.clinician, staff: 's-bello').canLeave, isFalse);
    });

    test('an administrator changes nothing', () {
      for (final state in ['BOOKED', 'ARRIVED', 'IN_CONSULTATION', 'NO_SHOW', 'DISRUPTED']) {
        final a = acts(state, StaffRole.admin);
        expect([a.due, a.undo, a.canCancel, a.canMove, a.canLeave], [null, null, false, false, false], reason: state);
      }
    });

    test('only the desk takes cash, and only from somebody who is here', () {
      expect(acts('ARRIVED', StaffRole.receptionist).collects, isTrue);
      expect(acts('BOOKED', StaffRole.receptionist).collects, isFalse);
      expect(acts('ARRIVED', StaffRole.manager).collects, isFalse);
    });

    test('the patient is told the way the sender does it', () {
      Appointment visit(Map<String, dynamic> more) => Appointment(aVisit('a', from: 30, now: now, more: more));
      expect(toldText(visit(const {}), Side.patient, 'Amina'), 'Amina is told by email.');
      expect(toldText(visit(const {'patientHasEmail': false}), Side.patient, 'Amina'), contains('no notice goes out'));
      expect(
        toldText(visit(const {'patientHasEmail': false, 'patientPhone': '+237'}), Side.hospital, 'Amina'),
        contains('told by text'),
      );
      expect(toldText(visit(const {'patientHasEmail': false}), Side.hospital, 'Amina'), contains('find another way'));
    });
  });

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('a visit on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/console/visits/next', audience: Audience.staff, email: desk, before: aDay);
      expect(pill('Record arrival'), findsOneWidget);
      await app.shoot('svisit-arrive-$name');
      await app.go('/console/visits/waiting');
      expect(pill('Paid in cash'), findsOneWidget);
      await app.shoot('svisit-pay-$name');
    });

    testWidgets('its pop-ups on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/console/visits/ahead', audience: Audience.staff, email: desk, before: ahead);
      await app.shoot('svisit-ahead-$name');
      await tap(tester, app, pill('Move visit'));
      await app.shoot('svisit-move-$name');
      await tap(tester, app, inSheet('Keep this time'));
      await tap(tester, app, pill('Cancel visit'));
      await tap(tester, app, choice('Patient called to cancel'));
      await app.shoot('svisit-cancel-$name');
    });
  }

  testWidgets('large words hold on the narrowest phone', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!, words: 1.6);
    await app.open('/console/visits/waiting', audience: Audience.staff, email: desk, before: aDay);
    await app.shoot('svisit-large');
    await tap(tester, app, pill('Paid in cash'));
    await app.shoot('svisit-large-cash');
  });

  testWidgets('the desk records an arrival, takes the cash, and takes both back', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/next', audience: Audience.staff, email: desk, before: aDay);
    await tap(tester, app, pill('Record arrival'));
    expect(held(app, 'next')['state'], 'ARRIVED');

    await tap(tester, app, pill('Paid in cash'));
    await app.shoot('svisit-cash');
    await tap(tester, app, inSheet('Paid in cash'));
    expect(app.api.hospital.payments['next']?['paid'], isTrue);
    expect(find.textContaining('paid in cash, taken by Nadine Fotso'), findsOneWidget);
    expect(pill('Paid in cash'), findsNothing);
    await app.shoot('svisit-paid');

    await tap(tester, app, pill('Undo cash payment'));
    await tap(tester, app, inSheet('Undo cash payment'));
    expect(find.text('Say why, in a few words.'), findsOneWidget);
    await app.shoot('svisit-undo-cash');
    await tester.enterText(find.byType(TextField), 'Wrong patient');
    await tap(tester, app, inSheet('Undo cash payment'));
    expect(app.api.hospital.payments['next']?['paid'], isFalse);

    await tap(tester, app, pill('Undo arrival'));
    await tester.enterText(find.byType(TextField), 'Another Estelle');
    await tap(tester, app, inSheet('Undo arrival'));
    expect(held(app, 'next')['state'], 'BOOKED');
    expect(pill('Record arrival'), findsOneWidget);
    await tap(tester, app, find.text('Activity'));
    expect(find.textContaining('Arrival taken back'), findsOneWidget);
    await app.shoot('svisit-activity');
  });

  testWidgets('a visit nobody recorded is asked about, and a missed one is taken back', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/asked', audience: Audience.staff, email: desk, before: aDay);
    expect(find.text('Did they come?'), findsWidgets);
    await app.shoot('svisit-came');
    await tap(tester, app, pill('Did not come'));
    expect(held(app, 'asked')['state'], 'NO_SHOW');
    await tap(tester, app, pill('Undo missed visit'));
    await tester.enterText(find.byType(TextField), 'They were in the waiting room');
    await tap(tester, app, inSheet('Undo missed visit'));
    expect(held(app, 'asked')['state'], 'BOOKED');
  });

  testWidgets('a visit is moved, with the reason kept', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/ahead', audience: Audience.staff, email: desk, before: ahead);
    final was = held(app, 'ahead')['startAt'];
    expect(find.text('+237 699 11 22 33'), findsOneWidget);
    await tap(tester, app, pill('Move visit'));
    final times = find.descendant(of: find.byType(CareSheet), matching: find.textContaining(RegExp(r'^\d\d:\d\d$')));
    expect(times, findsWidgets);
    await tap(tester, app, times);
    final go = find.descendant(of: find.byType(CareSheet), matching: find.textContaining('Move to '));
    await tap(tester, app, go);
    expect(find.text('Choose a reason first.'), findsOneWidget);
    await tap(tester, app, choice('Clinician unavailable'));
    await app.shoot('svisit-move-ready');
    await tap(tester, app, go);
    expect(held(app, 'ahead')['state'], 'RESCHEDULED');
    expect(held(app, 'ahead')['startAt'], isNot(was));
  });

  testWidgets('a visit is cancelled with who called it off', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/ahead', audience: Audience.staff, email: desk, before: ahead);
    await tap(tester, app, pill('Cancel visit'));
    await tap(tester, app, inSheet('Cancel visit'));
    expect(find.text('Choose a reason first.'), findsOneWidget);
    await tap(tester, app, choice('Other'));
    await tap(tester, app, choice('The institution'));
    expect(find.text('Cancelled by the hospital'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'The room is flooded');
    await app.shoot('svisit-cancel-other');
    await tap(tester, app, inSheet('Cancel visit'));
    expect(held(app, 'ahead')['state'], 'CLINIC_CANCELLED');
    expect(find.byType(CareStatement), findsNothing);
    await app.shoot('svisit-cancelled');
  });

  testWidgets('a doctor starts and completes, and records who left', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/waiting', audience: Audience.staff, email: doctor, before: aDay);
    await app.shoot('svisit-doctor');
    expect(pill('Paid in cash'), findsNothing);
    await tap(tester, app, pill('Start consultation'));
    await tap(tester, app, pill('Left unseen'));
    await app.shoot('svisit-left');
    await tap(tester, app, inSheet('Record that they left'));
    expect(held(app, 'waiting')['outcome'], 'LEFT_UNSEEN');
    expect(find.text('Left unseen'), findsOneWidget);
  });

  testWidgets('a visit without a time asks for one', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/moved', audience: Audience.staff, email: manager, before: aDay);
    expect(find.text('Choose a new time'), findsOneWidget);
    await app.shoot('svisit-new-time');
  });

  testWidgets('a visit that cannot be read says so', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/visits/nowhere', audience: Audience.staff, email: desk);
    expect(find.text('This visit is not on a list you can see'), findsOneWidget);
    await app.shoot('svisit-hidden');
    app.line.down = true;
    await app.go('/console/visits/next');
    expect(find.text('The visit could not be loaded'), findsOneWidget);
    await app.shoot('svisit-broken');
  });
}
