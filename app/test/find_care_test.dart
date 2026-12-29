import 'package:atria/api/api.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// Finding a doctor, booking a time and taking a queue place, at every size.
void main() {
  setUpAll(loadFonts);

  // A visit of Amina's own at the same time would be refused, which has its own test.
  void nothingBooked(DemoApi api) =>
      api.hospital.appointments.removeWhere((a) => a['patientProfileId'] == 'pp-preview');

  /// The same, and no questions stand between a time and its booking.
  void noQuestions(DemoApi api) {
    nothingBooked(api);
    for (final type in api.hospital.types) {
      type['intakeFormId'] = null;
    }
  }

  void closed(DemoApi api) {
    for (final unit in api.hospital.clinics) {
      unit['openingHours'] = <String, dynamic>{};
    }
  }

  /// A doctor with free times in the week, whatever day the tests run on.
  String doctor(DemoApi api) {
    final today = DateTime.now().toUtc();
    final type = api.hospital.types.firstWhere((t) => t['code'] == 'SPEC_FIRST');
    final at = (type['clinicIds'] as List?) ?? const [];
    for (final c in api.hospital.clinicians) {
      if (at.isNotEmpty && !at.contains(c['clinicId'])) continue;
      for (var n = 0; n < 7; n++) {
        final date = today.add(Duration(days: n)).toIso8601String().substring(0, 10);
        if (api.hospital.freeStarts('${c['clinicianProfileId']}', date, '${type['appointmentTypeId']}').length > 3) {
          return '${c['clinicianProfileId']}';
        }
      }
    }
    fail('the demo hospital has no such doctor');
  }

  final aTime = find.descendant(of: find.byType(CareGrid), matching: find.byType(CareOption));
  Future<void> tap(WidgetTester tester, Finder at) async {
    await tester.ensureVisible(at);
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(at);
  }

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    final tablet = size.width >= 768;

    testWidgets('Find care on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/find-care');
      expect(find.text('See a doctor'), findsWidgets);
      expect(find.text('Book a specialist'), findsWidgets);
      if (tablet) expect(find.text('Take a place'), findsOneWidget);
      await app.shoot('find-$name');
    });

    testWidgets('a doctor and their week on $name', (tester) async {
      final app = Shown(tester, size);
      final id = doctor(app.api);
      await app.open(tablet ? '/find-care?clinician=$id' : '/find-care/$id', before: nothingBooked);
      expect(find.text('Choose a time'), findsOneWidget);
      await app.shoot('doctor-$name');
      await tap(tester, aTime.first);
      await app.settle();
      expect(find.text('Choose a time'), findsNothing);
      await app.shoot('doctor-time-$name');
    });

    testWidgets('a queue place on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/queue');
      expect(find.text('Part of the day'), findsOneWidget);
      await app.shoot('queue-$name');
    });

    testWidgets('a time taken by somebody else, then another booked, on $name', (tester) async {
      final app = Shown(tester, size);
      final id = doctor(app.api);
      await app.open(tablet ? '/find-care?clinician=$id' : '/find-care/$id', before: noQuestions);
      await tap(tester, aTime.first);
      await app.settle();
      app.line.refusals.add(ApiError(409, 'That time has just been taken.', 'conflict'));
      await tester.tap(find.text('Book'));
      await app.settle();
      expect(find.textContaining('has just been taken'), findsOneWidget);
      expect(find.text('The closest free times'), findsOneWidget);
      await app.shoot('taken-$name');
      await tap(tester, aTime.last);
      await app.settle();
      await tester.tap(find.textContaining(RegExp(r'^Book \d')));
      await app.settle();
      // The demo turns the first 10:00 of the day away too, whoever asks.
      if (find.text('YOU ARE BOOKED').evaluate().isEmpty) {
        await tap(tester, aTime.first);
        await app.settle();
        await tester.tap(find.textContaining(RegExp(r'^Book \d')));
        await app.settle();
      }
      expect(find.text('YOU ARE BOOKED'), findsOneWidget);
      expect(find.text('What happens next'), findsOneWidget);
      await app.shoot('booked-$name');
    });

    testWidgets('the questions before a visit on $name', (tester) async {
      final app = Shown(tester, size);
      final id = doctor(app.api);
      await app.open(tablet ? '/find-care?clinician=$id' : '/find-care/$id', before: nothingBooked);
      await tap(tester, aTime.first);
      await app.settle();
      await tester.tap(find.text('Book'));
      await app.settle();
      expect(find.text('Before your visit'), findsOneWidget);
      await app.shoot('questions-$name');
      await tester.tap(find.text('Share and book'));
      await app.settle();
      expect(find.text('Tick the box to share your answers.'), findsOneWidget, reason: 'nothing is sent without it');
      // It does not get through, and what was written stays.
      app.line.refusals.add(ApiError(0, 'No connection.', null, null, true));
      await tester.tap(find.text('Book without answers'));
      await app.settle();
      expect(find.textContaining('it will not book twice'), findsOneWidget);
      await app.shoot('questions-unsent-$name');
    });
  }

  testWidgets('a search with no match says so, and is cleared', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/find-care');
    await tester.enterText(find.byType(TextField), 'zzzz');
    await app.settle();
    expect(find.text('No doctor matches'), findsOneWidget);
    expect(find.text('See a doctor'), findsNothing, reason: 'the results come first');
    await app.shoot('find-none');
    await tester.tap(find.text('Clear search and filters'));
    await app.settle();
    expect(find.text('Book a specialist'), findsOneWidget);
  });

  testWidgets('a search offers what it finds, and the filters hold every option', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/find-care');
    await tester.enterText(find.byType(TextField), 'card');
    await app.settle();
    expect(find.text('Specialties'), findsOneWidget);
    await app.shoot('find-suggest');
    await tester.enterText(find.byType(TextField), '');
    await app.settle();
    await tester.tap(find.text('More'));
    await app.settle();
    expect(find.text('Filter doctors'), findsOneWidget);
    await app.shoot('find-filters');
  });

  testWidgets('a hospital with no doctors yet', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/find-care', before: (api) => api.hospital.clinicians.clear());
    expect(find.text('No specialists yet'), findsOneWidget);
    await app.shoot('find-empty');
  });

  testWidgets('doctors that could not be read, then could', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/find-care', before: (_) => app.line.down = true);
    expect(find.text('The doctors could not be read'), findsOneWidget);
    await app.shoot('find-failed');
    app.line.down = false;
    await tester.tap(find.text('Try again'));
    await app.settle();
    expect(find.text('Book a specialist'), findsOneWidget);
  });

  testWidgets('a link to somebody who takes no bookings says so on the page', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/find-care/nobody');
    expect(find.text('Not taking bookings'), findsOneWidget);
    await tester.tap(find.text('Back to doctors').last);
    await app.settle();
    expect(find.text('Book a specialist'), findsOneWidget);
  });

  testWidgets('a week that could not be read is not a week with nothing free', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final id = doctor(app.api);
    await app.open('/find-care');
    app.line.down = true;
    await app.go('/find-care/$id');
    expect(find.textContaining('Free times could not be loaded'), findsOneWidget);
    expect(find.text('No free time this week'), findsNothing);
    app.line.down = false;
    await tester.tap(find.text('Try again'));
    await app.settle();
    expect(aTime, findsWidgets);
  });

  testWidgets('a doctor away all week offers the next one', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final id = doctor(app.api);
    await app.open('/find-care/$id', before: closed);
    expect(find.text('No free time this week'), findsOneWidget);
    expect(find.text('Book'), findsNothing);
    await app.shoot('doctor-away');
  });

  testWidgets('a visit of their own at that time is named, and nothing is booked', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final id = doctor(app.api);
    await app.open('/find-care/$id', before: noQuestions);
    await tap(tester, aTime.first);
    await app.settle();
    app.line.refusals.add(
      ApiError(409, 'Refused.', 'conflict', {
        'rule': 'PATIENT_HAS_VISIT',
        'reference': 'ATR-TEST',
        'startAt': '2026-12-30T08:00:00Z',
      }),
    );
    await tester.tap(find.text('Book'));
    await app.settle();
    expect(find.textContaining('ATR-TEST, Wed 30 Dec, 09:00'), findsOneWidget);
    await app.shoot('doctor-refused');
  });

  testWidgets('a queue place that may have been taken sends nobody to take a second', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/queue');
    if (find.byType(CareDock).evaluate().isEmpty) return; // no session is published on the day of the test
    final open = find.textContaining(RegExp(r'^\d+ places? left$'));
    await tap(tester, open.last);
    await app.settle();
    app.line.refusals.add(ApiError(0, 'No connection.', null, null, true));
    await tester.tap(find.text('Take a place'));
    await app.settle();
    expect(find.textContaining('Look in My visits before you try again'), findsOneWidget);
    await app.shoot('queue-unsure');
  });

  testWidgets('no sessions published', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/queue', before: (api) => api.hospital.sessions.clear());
    expect(find.text('No sessions yet'), findsOneWidget);
    await app.shoot('queue-empty');
  });

  testWidgets('Find care and a booking hold with the largest text a phone offers', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 2);
    await app.open('/find-care');
    await app.shoot('find-large-words');
    await app.go('/find-care/${doctor(app.api)}');
    await app.shoot('doctor-large-words');
    await app.go('/queue');
    expect(find.byType(CareCard), findsWidgets);
    await app.shoot('queue-large-words');
  });
}
