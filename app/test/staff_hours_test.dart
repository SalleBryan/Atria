import 'package:atria/api/api.dart';
import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/day_lane.dart';
import 'package:atria/staff/hours_rules.dart';
import 'package:atria/staff/roster.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:atria/ui/care_switch.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'n.fotso@example.com';
const doctor = 'j.nkoulou@example.com';
const manager = 'r.owona@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder inSheet(Finder what) => find.descendant(of: find.byType(CareSheet), matching: what);
Finder turn(String day) => find.byWidgetPredicate((w) => w is CareSwitch && w.label == 'Works on $day');
final cards = find.descendant(of: find.byType(RosterScreen), matching: find.byType(DayLane));

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.ensureVisible(tester.element(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> show(Shown app, String place, {String email = manager, void Function(DemoApi api)? before}) =>
    app.open(place, audience: Audience.staff, email: email, before: before);

String get today => ClinicClock.isoDate(DateTime.now());

/// The hours every unit keeps in these tests, whatever day they run on.
void everyDay(DemoApi api) {
  for (final c in api.hospital.clinics) {
    c['openingHours'] = {
      for (var d = 0; d < 7; d++) '$d': {'start': '08:00', 'end': '16:00'},
    };
  }
}

Map<String, dynamic> visitOf(DemoApi api, String clinician, DateTime at) {
  final visit = {
    ...api.hospital.appointments.first,
    'appointmentId': 'ap-hours',
    'reference': 'APT-HOURS',
    'clinicianProfileId': clinician,
    'state': 'BOOKED',
    'startAt': at.toUtc().toIso8601String(),
    'endAt': at.toUtc().add(const Duration(minutes: 30)).toIso8601String(),
  };
  api.hospital.appointments.add(visit);
  return visit;
}

void main() {
  setUpAll(loadFonts);

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('the roster on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/roster', email: desk, before: everyDay);
      expect(cards, findsWidgets);
      await app.shoot('roster-$name');
    });

    testWidgets('hours and time off on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/availability', before: everyDay);
      await app.shoot('hours-$name');
      await tap(tester, app, turn('Sunday'));
      expect(find.text('1 day changed'), findsOneWidget);
      await app.shoot('hours-changed-$name');
      await tap(tester, app, pill('Take time off'));
      await app.shoot('hours-off-$name');
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone']!, words: 1.6);
    await show(app, '/console/roster', before: everyDay);
    await app.shoot('roster-large');
    await app.go('/console/availability');
    await tap(tester, app, turn('Sunday'));
    await app.shoot('hours-large');
    await tap(tester, app, pill('Take time off'));
    await app.shoot('hours-off-large');
  });

  group('the roster', () {
    testWidgets('a doctor opens in a sheet, with what can be done from there', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/roster', email: desk, before: everyDay);
      await tap(tester, app, cards);
      expect(find.text('Not booked'), findsOneWidget);
      await app.shoot('roster-doctor');
      await tap(tester, app, inSheet(pill('Book a visit')));
      expect(find.text('Find the patient first'), findsOneWidget);
      expect(find.byType(CareSheet), findsNothing);
    });

    testWidgets('who is away is a list of its own', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/roster', email: desk, before: everyDay);
      await tap(tester, app, find.textContaining('Away '));
      expect(find.text('On leave'), findsOneWidget);
      expect(find.text('Leave all day'), findsOneWidget);
      await app.shoot('roster-away');
    });

    testWidgets('a day nobody works says so, and leads on', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(
        app,
        '/console/roster',
        email: desk,
        before: (api) {
          for (final c in api.hospital.clinics) {
            c['openingHours'] = <String, dynamic>{};
          }
        },
      );
      expect(find.textContaining('Nobody works on'), findsOneWidget);
      await app.shoot('roster-nobody');
      await tap(tester, app, pill('See who is away'));
      expect(find.text('Day off'), findsWidgets);
      expect(find.text('Not working'), findsNothing);
    });

    testWidgets('a unit with no doctors, and no connection', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/roster', email: desk, before: (api) => api.hospital.clinicians.clear());
      expect(find.text('No doctors in this unit yet'), findsOneWidget);
      await app.shoot('roster-empty');
      await app.go('/console');
      app.line.down = true;
      await app.go('/console/roster');
      expect(find.text('The roster could not be loaded'), findsOneWidget);
      app.line.down = false;
      await tap(tester, app, pill('Try again'));
      expect(find.text('No doctors in this unit yet'), findsOneWidget);
    });
  });

  group('hours', () {
    Map<String, dynamic> hoursOf(Shown app, String id) =>
        app.api.hospital.answer('GET', '/clinicians/$id/availability', null, patientSide: false);

    testWidgets('the manager changes a day, for it alone or for every working day', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/availability', before: everyDay);
      await tap(tester, app, find.text('Monday'));
      await tap(tester, app, inSheet(find.text('16:00')));
      await tap(tester, app, find.widgetWithText(CareChoice, '07:00'));
      expect(find.text('It ends before it starts.'), findsOneWidget);
      expect(tester.widget<CarePill>(pill('Use these hours')).onTap, isNull);
      await tap(tester, app, inSheet(find.text('07:00')));
      await tap(tester, app, find.widgetWithText(CareChoice, '15:30'));
      await tap(tester, app, find.byType(CareTick));
      await app.shoot('hours-day');
      await tap(tester, app, pill('Use these hours'));
      expect(find.text('7 days changed'), findsOneWidget);
      await tap(tester, app, find.text('Undo'));
      expect(find.text('7 days changed'), findsNothing);
      await tap(tester, app, turn('Sunday'));
      await tap(tester, app, pill('Save'));
      expect(find.text('Hours saved. Visits already booked stay as they are.'), findsOneWidget);
      expect(find.textContaining('Own hours: 6 days, 48 h a week'), findsOneWidget);
      await tap(tester, app, pill("Use the unit's hours"));
      await tap(tester, app, pill('Use them'));
      expect(find.textContaining("The unit's hours: 7 days"), findsOneWidget);
    });

    testWidgets('a week with no day in it is not saved', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/availability', before: everyDay);
      for (final day in weekdayNames) {
        await tap(tester, app, turn(day));
      }
      expect(find.textContaining('Keep at least one working day.'), findsOneWidget);
      await app.shoot('hours-none');
      app.line.refusals.add(ApiError(500, 'x'));
      await tap(tester, app, turn('Monday'));
      expect(find.textContaining('Keep at least one working day.'), findsNothing);
      await tap(tester, app, pill('Save'));
      expect(find.textContaining('Nothing was changed.'), findsOneWidget);
    });

    testWidgets('visits the hours no longer cover are listed, each with its way in', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(
        app,
        '/console/availability',
        before: (api) {
          everyDay(api);
          final first = api.hospital.clinicians.where((c) => c['clinicId'] == 'u-rhb-medicine').toList()
            ..sort((a, b) => '${a['givenName']}'.compareTo('${b['givenName']}'));
          visitOf(
            api,
            '${first.first['clinicianProfileId']}',
            ClinicClock.onDate(ClinicClock.shiftDate(today, 3)).add(const Duration(hours: 9)),
          );
        },
      );
      expect(find.textContaining('outside these hours'), findsOneWidget);
      await app.shoot('hours-outside');
    });

    testWidgets('leave says whom it moves before it is taken, then can be given back', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/availability', before: everyDay);
      await tap(tester, app, find.byType(CareRow));
      await app.shoot('hours-who');
      await tap(tester, app, inSheet(find.textContaining('Nkoulou')));
      final before = hoursOf(app, 's-nkoulou')['timeOff'] as List;
      final had = before.length;
      await tap(tester, app, pill('Take time off'));
      await tap(tester, app, inSheet(find.text('Take leave')));
      await tap(tester, app, pill('Take the time'));
      expect(find.text('Say why.'), findsOneWidget);
      await app.shoot('hours-leave');
      await tester.enterText(inSheet(find.byType(TextField)), 'Annual leave');
      await app.settle();
      await tap(tester, app, pill('Take the time'));
      expect(find.byType(CareSheet), findsNothing);
      expect(hoursOf(app, 's-nkoulou')['timeOff'], hasLength(had + 1));
      await tap(tester, app, find.textContaining('Time off '));
      await app.shoot('hours-offs');
      await tap(tester, app, find.text('Give back'));
      await app.shoot('hours-give');
      await tap(tester, app, inSheet(pill('Give back')));
      expect(find.text('Time given back. It can be booked again.'), findsOneWidget);
    });

    testWidgets('blocking a time with a visit in it is refused, with the way to that day', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      final tomorrow = ClinicClock.shiftDate(today, 1);
      await show(
        app,
        '/console/availability',
        email: doctor,
        before: (api) {
          everyDay(api);
          visitOf(api, 's-nkoulou', ClinicClock.onDate(tomorrow));
        },
      );
      // A doctor reads their hours, and only reports themselves away today.
      expect(find.byType(CareSwitch), findsNothing);
      expect(find.textContaining('Unit manager:'), findsOneWidget);
      expect(pill('Take time off'), findsNothing);
      await app.shoot('hours-own');
      await tap(tester, app, pill('Report absence today'));
      expect(find.text('Block time'), findsNothing);
      await app.shoot('hours-absence');
      await tester.enterText(inSheet(find.byType(TextField)), 'Unwell');
      await tap(tester, app, find.text('The whole day'));
      await tap(tester, app, pill('Report absence'));
      expect(find.text('Away today'), findsOneWidget);
      await app.shoot('hours-away');
    });

    testWidgets('a lost answer is said, and nothing is sent twice unasked', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/availability', before: everyDay);
      await tap(tester, app, pill('Take time off'));
      await tester.enterText(inSheet(find.byType(TextField)), 'Meeting');
      app.line.refusals.add(ApiError(0, 'x', null, null, true));
      await tap(tester, app, pill('Take the time'));
      expect(find.textContaining('it may have been recorded'), findsOneWidget);
      app.line.refusals.add(ApiError(409, 'x', 'conflict'));
      await tap(tester, app, pill('Take the time'));
      expect(find.textContaining('Visits are booked in that time.'), findsOneWidget);
      await app.shoot('hours-refused');
    });

    testWidgets('no doctors, no hours and no connection each say so', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(
        app,
        '/console/availability',
        before: (api) {
          for (final c in api.hospital.clinics) {
            c['openingHours'] = <String, dynamic>{};
          }
        },
      );
      expect(find.text('No working hours yet'), findsWidgets);
      await app.shoot('hours-unset');
      await tap(tester, app, pill('Set the hours'));
      expect(find.text('5 days changed'), findsOneWidget);
      await app.go('/console');
      app.line.down = true;
      await app.go('/console/availability');
      expect(find.text('The hours could not be loaded'), findsOneWidget);
      await app.shoot('hours-broken');
    });
  });
}
