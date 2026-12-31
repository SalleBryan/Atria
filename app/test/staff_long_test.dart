import 'package:atria/auth/auth.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/day.dart' show StaffTop;
import 'package:atria/staff/density_rules.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:atria/ui/care_select.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';
import 'support/staff_day.dart';

const desk = 'n.fotso@example.com';
const doctor = 'j.nkoulou@example.com';

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await tester.ensureVisible(what.first);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Finder says(String words) => find.bySemanticsLabel(RegExp(words));
String title(WidgetTester tester) => tester.widget<StaffTop>(find.byType(StaffTop)).title;
Finder choice(String label) => find.widgetWithText(CareChoice, label);

void main() {
  setUpAll(loadFonts);
  setUp(() => addTearDown(ClinicClock.midMorning()));

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('fr_vis_09: the month and the year on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/console/month', audience: Audience.staff, email: desk, before: aDay);
      expect(find.text('How full the month is'), findsOneWidget);
      expect(find.text('Fuller than that'), findsOneWidget);
      await app.shoot('month-$name');
      await app.go('/console/year');
      expect(says('Open the month'), findsNWidgets(12));
      await app.shoot('year-$name');
    });
  }

  testWidgets('large words hold on the narrowest phone', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!, words: 1.6);
    await app.open('/console/month', audience: Audience.staff, email: desk, before: aDay);
    await app.shoot('month-large');
    await app.go('/console/year');
    await app.shoot('year-large');
  });

  testWidgets('day, week, month and year lead to each other, and a day opens the day', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
    await tap(tester, app, find.text('Day'));
    await app.shoot('range-menu');
    await tap(tester, app, choice('Year'));
    expect(title(tester), todayYear);
    await tap(tester, app, says('^${month(0)}: '));
    expect(title(tester), month(0));
    await tap(tester, app, says('^${ClinicClock.long(DateTime.now())}: '));
    expect(title(tester), 'Today');
    await tap(tester, app, find.text('Day'));
    await tap(tester, app, choice('Month'));
    expect(title(tester), month(0));
  });

  testWidgets('the months around are an arrow or a swipe away', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/month', audience: Audience.staff, email: desk, before: aDay);
    await tap(tester, app, says('^Previous month'));
    await tap(tester, app, says('^Previous month'));
    expect(title(tester), startsWith(month(-2)));
    await tester.fling(find.text('Mon'), const Offset(-300, 0), 1200);
    await app.settle();
    expect(title(tester), startsWith(month(-1)));
    await tap(tester, app, find.text('This month'));
    expect(title(tester), month(0));
    expect(find.text('This month'), findsNothing);
  });

  testWidgets('the calendar to pick from starts its weeks on Monday, as the month does', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/month', audience: Audience.staff, email: desk, before: aDay);
    await tap(tester, app, says('^Pick a month'));
    final words = MaterialLocalizations.of(tester.element(find.byType(DatePickerDialog)));
    expect(words.firstDayOfWeekIndex, DateTime.monday);
  });

  testWidgets('a long list of choices is searched', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => pickCare<int>(
              context,
              title: 'Clinician',
              options: [
                for (final (i, name) in 'Abena Bih Che Dora Eko Fru Grace Hans Ivo'.split(' ').indexed)
                  (value: i, label: name, hint: 'Ward'),
              ],
            ),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump(const Duration(seconds: 1));
    await tester.enterText(find.byType(TextField), 'grace');
    await tester.pump(const Duration(seconds: 1));
    expect(find.byType(CareRow), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'zzz');
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Nothing here matches "zzz"'), findsOneWidget);
  });

  testWidgets('one clinician of the unit is found and shown alone, kept on the way to the day', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/month', audience: Audience.staff, email: desk, before: aDay);
    await tap(tester, app, find.text('All clinicians'));
    await app.shoot('month-clinicians');
    await tap(tester, app, find.widgetWithText(CareRow, 'Dr Jean-Paul Nkoulou'));
    expect(find.text('Dr Jean-Paul Nkoulou'), findsOneWidget);
    await tap(tester, app, find.text('Busiest day'));
    expect(find.textContaining('Dr Jean-Paul Nkoulou'), findsWidgets);
  });

  testWidgets('fr_stf_01: a doctor reads their own, with nobody to choose', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console/month?clinician=s-other', audience: Audience.staff, email: doctor, before: aDay);
    expect(find.text('All clinicians'), findsNothing);
    expect(find.text('How full the month is'), findsOneWidget);
    await app.shoot('month-doctor');
  });

  for (final range in [Range.month, Range.year]) {
    testWidgets('with nobody booked the ${range.name} says so, and offers what comes next', (tester) async {
      for (final (email, said, next) in [
        (desk, 'Nobody is booked this ${range.name}', 'Book a visit'),
        (doctor, 'Nobody is booked with you this ${range.name}', 'See your hours'),
      ]) {
        final app = Shown(tester, sizes['phone']!);
        await app.open(range.path, audience: Audience.staff, email: email, before: nobodyEver);
        expect(find.text(said), findsOneWidget);
        expect(find.widgetWithText(CarePill, next), findsOneWidget);
        await app.shoot('${range.name}-empty-${email.split('.').first}');
        await tester.pumpWidget(const SizedBox());
      }
    });
  }

  testWidgets('a lost connection says so and is tried again', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console', audience: Audience.staff, email: desk, before: aDay);
    app.line.down = true;
    await app.go('/console/month');
    expect(find.text('The month could not be loaded'), findsOneWidget);
    app.line.down = false;
    await tap(tester, app, find.widgetWithText(CarePill, 'Try again'));
    expect(find.text('How full the month is'), findsOneWidget);
  });
}

/// The name of the month so many from this one.
String month(int by) =>
    ClinicClock.monthYear(ClinicClock.onDate(moved(Range.month, ClinicClock.isoDate(DateTime.now()), by)))
        .split(' ')
        .first;

String get todayYear => ClinicClock.isoDate(DateTime.now()).substring(0, 4);
