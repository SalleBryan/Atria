import 'package:atria/auth/auth.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';
import 'support/staff_day.dart';

const desk = 'n.fotso@example.com';
const doctor = 'j.nkoulou@example.com';
const manager = 'r.owona@example.com';
const general = 'w.mbua@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await tester.ensureVisible(what.first);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

void main() {
  setUpAll(loadFonts);
  setUp(() => addTearDown(ClinicClock.midMorning()));

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    for (final (role, email) in const [('desk', desk), ('doctor', doctor), ('manager', manager)]) {
      testWidgets('the $role day on $name', (tester) async {
        final app = Shown(tester, size);
        await app.open('/console', audience: Audience.staff, email: email, before: aDay);
        await app.shoot('day-$role-$name');
        expect(find.text('Today'), findsWidgets);
      });
    }
    testWidgets('the week and the account on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/console/week', audience: Audience.staff, email: desk, before: aDay);
      expect(find.text('This week'), findsWidgets);
      await app.shoot('week-desk-$name');
      await app.go('/console/account?section=role');
      expect(find.text('An administrator sets your role and unit.'), findsOneWidget);
      await app.shoot('staff-account-$name');
    });
  }

  testWidgets('large words hold on the narrowest phone', (tester) async {
    for (final email in [desk, manager]) {
      final app = Shown(tester, sizes['fold-closed']!, words: 1.6);
      await app.open('/console', audience: Audience.staff, email: email, before: aDay);
      await app.shoot('day-large-${email.split('@').first}');
      await tester.pumpWidget(const SizedBox());
    }
  });

  group('at the front desk', () {
    testWidgets('an arrival is recorded and moves to Here', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
      expect(find.textContaining('NEXT TO ARRIVE'), findsOneWidget);
      expect(find.text('To arrive 3'), findsOneWidget);
      expect(find.text('Here 1'), findsOneWidget);
      await tap(tester, app, pill('Arrived'));
      expect(find.text('To arrive 2'), findsOneWidget);
      expect(find.text('Here 2'), findsOneWidget);
      expect(app.api.hospital.appointments.firstWhere((a) => a['appointmentId'] == 'next')['state'], 'ARRIVED');
    });

    testWidgets('an arrival never recorded is settled from its own list', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
      // A payment waits as well, so the line asks which of the two.
      await tap(tester, app, find.textContaining(' and 1 arrival to settle'));
      expect(find.text('What to settle'), findsOneWidget);
      await tap(tester, app, find.text('1 arrival to settle'));
      await app.shoot('day-desk-settle');
      await tap(tester, app, pill('Did not come'));
      expect(app.api.hospital.appointments.firstWhere((a) => a['appointmentId'] == 'asked')['state'], 'NO_SHOW');
      expect(find.text('Nothing left to check'), findsOneWidget);
    });

    testWidgets('one that did not go through says so and changes nothing', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
      app.line.down = true;
      await tap(tester, app, pill('Arrived'));
      expect(find.text('That did not go through. Try again.'), findsOneWidget);
      expect(find.text('To arrive 3'), findsOneWidget);
    });

    testWidgets('a search finds a patient, and says where to look when it does not', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
      await tap(tester, app, find.bySemanticsLabel('Search'));
      await tester.enterText(find.byType(TextField), 'APT-later');
      await app.settle();
      expect(find.textContaining('NEXT TO ARRIVE'), findsNothing);
      await tester.enterText(find.byType(TextField), 'zzqx');
      await app.settle();
      expect(find.text('Look in the register'), findsOneWidget);
      await app.shoot('day-desk-no-match');
    });

    testWidgets('a day with nobody says what will be there', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: desk, before: nobodyToday);
      expect(find.text("Today's visits will be listed here"), findsOneWidget);
      await app.shoot('day-desk-empty');
    });

    testWidgets('a day that cannot be read is asked for again', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      app.line.down = true;
      await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
      expect(find.text('The day could not be loaded'), findsOneWidget);
      app.line.down = false;
      await tap(tester, app, find.text('Try again'));
      expect(find.textContaining('NEXT TO ARRIVE'), findsOneWidget);
    });
  });

  group('for a doctor', () {
    testWidgets('a consultation is started and completed from the one card', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: doctor, before: aDay);
      expect(find.textContaining('READY FOR YOU'), findsOneWidget);
      await tap(tester, app, pill('Start consultation'));
      expect(find.textContaining('WITH YOU NOW'), findsOneWidget);
      await tap(tester, app, pill('Complete visit'));
      expect(find.textContaining('NEXT, '), findsOneWidget);
      expect(
        app.api.hospital.appointments.firstWhere((a) => a['appointmentId'] == 'waiting')['state'],
        isNot('ARRIVED'),
      );
    });

    testWidgets('changed hours are told once', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open(
        '/console',
        audience: Audience.staff,
        email: doctor,
        before: (api) {
          aDay(api);
          api.hospital.hoursChanges.add({
            'what': 'TIME_OFF',
            'kind': 'LEAVE',
            'from': '2027-01-04',
            'to': '2027-01-08',
            'by': 'Rose Owona',
            'at': '2026-12-28T09:00:00Z',
          });
        },
      );
      expect(find.text('Your schedule changed'), findsOneWidget);
      await app.shoot('day-doctor-news');
      await tap(tester, app, find.text('Got it'));
      expect(find.text('Your schedule changed'), findsNothing);
      expect(app.api.hospital.hoursChanges, isEmpty);
    });

    testWidgets('a general practitioner lands on the queue, and is led there between patients', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: general, before: nobodyToday);
      await app.shoot('day-general');
    });

    testWidgets('a day with nobody leads to their hours', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: doctor, before: nobodyToday);
      expect(find.text('Your patients for today will be here'), findsOneWidget);
      await app.shoot('day-doctor-empty');
    });
  });

  group('for a unit manager', () {
    testWidgets('what needs them opens the visits it is about', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console', audience: Audience.staff, email: manager, before: aDay);
      await tap(tester, app, find.text('1 patient needs a new time'));
      expect(find.text('New time needed'), findsWidgets);
      await app.shoot('day-manager-moves');
      await tap(tester, app, find.textContaining('Doctors '));
      await app.shoot('day-manager-doctors');
      await tap(tester, app, find.text('Dr Jean-Paul Nkoulou'));
      expect(find.byType(CarePill), findsWidgets);
    });
  });

  group('the week', () {
    testWidgets('leads to the day, and says when nobody is booked', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/console/week', audience: Audience.staff, email: desk, before: aDay);
      await tap(tester, app, find.textContaining('Today, '));
      expect(find.textContaining('NEXT TO ARRIVE'), findsOneWidget);
      await tap(tester, app, find.text('Day'));
      await tap(tester, app, find.widgetWithText(CareChoice, 'Week'));
      await tap(tester, app, find.text('Clinicians'));
      expect(find.text("Time booked, out of the unit's opening hours"), findsOneWidget);
      await app.shoot('week-clinicians');
    });

    for (final (role, email, said) in const [
      ('desk', desk, 'Nobody is booked this week'),
      ('doctor', doctor, 'Nobody is booked with you this week'),
    ]) {
      testWidgets('with nobody booked, for the $role', (tester) async {
        final app = Shown(tester, sizes['phone']!);
        await app.open('/console/week', audience: Audience.staff, email: email, before: nobodyEver);
        expect(find.text(said), findsOneWidget);
        await app.shoot('week-empty-$role');
      });
    }
  });

  testWidgets('the menu keeps its places, and More holds the rest', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console', audience: Audience.staff, email: manager, before: aDay);
    await tap(tester, app, find.bySemanticsLabel('More'));
    expect(find.text('Audit log'), findsOneWidget);
    await app.shoot('staff-more');
    await tap(tester, app, find.text('Close'));
    await app.go('/console/account');
    expect(find.text('Unit manager'), findsWidgets);
    await app.shoot('staff-account');
  });
}
