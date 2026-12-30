import 'package:atria/api/api.dart';
import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/patient/week_times.dart';
import 'package:atria/screens/join_queue.dart' show SessionOption;
import 'package:atria/staff/book_for_patient.dart';
import 'package:atria/staff/patients.dart';
import 'package:atria/staff/register.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'n.fotso@example.com';
const specialist = 'j.nkoulou@example.com';
const queueDesk = 'k.ngassa@example.com';
const queueManager = 'm.tabe@example.com';
const generalist = 'w.mbua@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder inSheet(Finder what) => find.descendant(of: find.byType(CareSheet), matching: what);
Finder button(String label) => find.byWidgetPredicate((w) => w is CareIconButton && w.label == label);
Finder field(int n) => inSheet(find.byType(TextField)).at(n);

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await tester.ensureVisible(what.first);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> type(WidgetTester tester, Shown app, Finder where, String text) async {
  await tester.enterText(where, text);
  await app.settle();
}

Future<void> show(Shown app, String place, {String email = desk, void Function(DemoApi api)? before}) =>
    app.open(place, audience: Audience.staff, email: email, before: before);

List<Map<String, dynamic>> register(DemoApi api) => api.hospital.register;
Map<String, dynamic> someone(DemoApi api, bool Function(Map<String, dynamic> p) which) =>
    register(api).firstWhere(which);

/// A child nobody is linked to yet, registered at the desk.
void aChild(DemoApi api) {
  register(api).first['hasAccount'] = true;
  register(api).last
    ..['dateOfBirth'] = '${DateTime.now().year - 9}-01-15'
    ..['hasAccount'] = false;
}

void main() {
  setUpAll(loadFonts);

  group('rules', () {
    test('an age is said in years', () {
      final on = DateTime(2026, 12, 30);
      expect(age('1990-12-31', on), '35 years');
      expect(age('1990-12-30', on), '36 years');
      expect(age('2025-06-01', on), '1 year');
      expect(age('2026-06-01', on), 'Under 1');
      expect(age(null, on), isNull);
    });

    test('a number is read in groups, and typed back without its own code', () {
      expect(phoneShown('+237691234567'), '+237 6 91 23 45 67');
      expect(phoneShown('+12025551100'), '+1 202 555 1100');
      expect(phoneShown(null), 'No phone');
      expect(phoneTyped('+237691234567'), '6 91 23 45 67');
      expect(phoneTyped('+12025551100'), '+12025551100');
    });

    test('a booking says what it still needs, in the order it is asked', () {
      List<Part> of({
        Channel channel = Channel.walkIn,
        String callback = '',
        String facility = '',
        bool queue = false,
      }) => missingOf(
        patient: false,
        channel: channel,
        callback: callback,
        facility: facility,
        doctor: false,
        type: false,
        time: false,
        queue: queue,
      );
      expect(of(), [Part.patient, Part.doctor, Part.time]);
      expect(of(channel: Channel.phone), [Part.patient, Part.callback, Part.doctor, Part.time]);
      expect(of(channel: Channel.phone, callback: '+237691234567', queue: true), [Part.patient, Part.place]);
      expect(of(channel: Channel.referral, facility: 'A'), contains(Part.facility));
      expect(of(channel: Channel.referral, facility: 'A clinic'), isNot(contains(Part.facility)));
    });

    test('coming visits come nearest first, and the rest latest first', () {
      final now = DateTime.utc(2026, 12, 30, 10);
      Appointment at(String id, String state, int hours) => Appointment({
        'appointmentId': id,
        'state': state,
        'startAt': now.add(Duration(hours: hours)).toIso8601String(),
        'endAt': now.add(Duration(hours: hours, minutes: 30)).toIso8601String(),
      });
      final (:coming, :history) = visitsOf([
        at('far', 'BOOKED', 50),
        at('here', 'IN_CONSULTATION', -2),
        at('near', 'CONFIRMED', 3),
        at('missed', 'BOOKED', -5),
        at('old', 'COMPLETED', -90),
        at('off', 'PATIENT_CANCELLED', 20),
      ], now);
      expect([for (final v in coming) v.id], ['here', 'near', 'far']);
      expect([for (final v in history) v.id], ['off', 'missed', 'old']);
    });
  });

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('the register and a record on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/patients');
      expect(find.byType(PersonRow), findsWidgets);
      await app.shoot('patients-$name');
      await app.go('/console/patients/pp-preview');
      await app.shoot('patient-$name');
      if (size.width < 768) await tap(tester, app, find.text('Details'));
      expect(find.text('Signs in to Atria'), findsOneWidget);
      await app.shoot('patient-details-$name');
    });

    testWidgets('a new patient on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/patients');
      await tap(tester, app, button('New patient'));
      await app.shoot('patient-new-$name');
      await type(tester, app, field(0), 'Solange');
      await type(tester, app, field(1), 'Mballa');
      await type(tester, app, field(2), '6 70 11 22 33');
      await tap(tester, app, inSheet(pill('Next')));
      expect(find.text('Read aloud to Solange'), findsOneWidget);
      await app.shoot('patient-notice-$name');
    });

    testWidgets('booking for a patient on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/book?patient=pp-preview');
      await app.shoot('desk-book-how-$name');
      if (size.width >= 768) return;
      await tap(tester, app, pill('Next'));
      await app.shoot('desk-book-with-$name');
      await tap(tester, app, find.textContaining('Nkoulou'));
      await tap(tester, app, pill('Next'));
      await app.shoot('desk-book-when-$name');
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone']!, words: 1.6);
    await show(app, '/console/patients');
    await app.shoot('patients-large');
    await app.go('/console/patients/pp-preview');
    await app.shoot('patient-large');
    await tap(tester, app, find.text('Details'));
    await app.shoot('patient-large-details');
    await app.go('/console/book?patient=pp-preview');
    await app.shoot('desk-book-large');
  });

  testWidgets('a search answers as it is typed, and says what to do with no match', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients');
    final words = find.byType(TextField);
    await type(tester, app, words, 'n');
    expect(find.text('Type one more letter'), findsOneWidget);
    await app.shoot('patients-short');
    await type(tester, app, words, 'ngo');
    expect(find.widgetWithText(PersonRow, 'Amina Ngo'), findsOneWidget);
    await app.shoot('patients-found');
    await type(tester, app, words, 'zzzz');
    expect(find.text('Nobody matches "zzzz"'), findsOneWidget);
    await app.shoot('patients-none');
    await tap(tester, app, pill('Clear the search'));
    expect(find.byType(PersonRow), findsWidgets);
    await tap(tester, app, find.text('Newest first'));
    await app.shoot('patients-sort');
    await tap(tester, app, find.text('Name, A to Z').last);
    expect(tester.widget<PersonRow>(find.byType(PersonRow).first).person.name, startsWith('Amina'));
  });

  testWidgets('a hospital with nobody on its register says what will be there', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients', before: (api) => register(api).clear());
    expect(find.text('Patients will be listed here'), findsOneWidget);
    await app.shoot('patients-empty');
  });

  testWidgets('with no connection each page offers another try', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console');
    app.line.down = true;
    await app.go('/console/patients');
    expect(find.text('The register could not be loaded'), findsOneWidget);
    await app.shoot('patients-broken');
    await app.go('/console/patients/pp-preview');
    expect(find.text('The record could not be loaded'), findsOneWidget);
    app.line.down = false;
    await tap(tester, app, pill('Try again'));
    expect(find.text('Amina Ngo'), findsOneWidget);
    await app.go('/console/patients/nobody');
    expect(find.text('This patient is not on the register'), findsOneWidget);
    await app.shoot('patient-gone');
  });

  testWidgets('somebody new is asked, kept with their answer, and booked', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients');
    final before = register(app.api).length;
    await type(tester, app, find.byType(TextField), 'Solange Mballa');
    await tap(tester, app, pill('Add as a new patient'));
    // What was searched for is their name already.
    expect(tester.widget<TextField>(field(1)).controller!.text, 'Mballa');
    await tap(tester, app, inSheet(pill('Next')));
    expect(find.text('Enter a mobile number, such as 6 70 00 00 00.'), findsOneWidget);
    await app.shoot('patient-new-wrong');
    await type(tester, app, field(2), '6 70 11 22 33');
    await tap(tester, app, inSheet(pill('Next')));
    expect(register(app.api), hasLength(before));
    await tap(tester, app, inSheet(find.text('Français')));
    await app.shoot('patient-notice-french');
    await tap(tester, app, inSheet(pill('Save and book')));
    expect(find.text('Choose what they said.'), findsOneWidget);
    await tap(tester, app, inSheet(find.widgetWithText(CareChoice, 'Yes')));
    await app.shoot('patient-notice-yes');
    await tap(tester, app, inSheet(pill('Save and book')));
    expect(register(app.api), hasLength(before + 1));
    expect(app.api.hospital.notices[register(app.api).last['patientProfileId']]!['language'], 'fr');
    expect(find.byType(BookForPatientScreen), findsOneWidget);
    expect(find.textContaining('How they reached you', findRichText: true), findsOneWidget);
  });

  testWidgets('who does not agree is not kept', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients');
    final before = register(app.api).length;
    await tap(tester, app, button('New patient'));
    await type(tester, app, field(0), 'Solange');
    await type(tester, app, field(1), 'Mballa');
    await type(tester, app, field(2), '670112233');
    await tap(tester, app, inSheet(pill('Next')));
    await tap(tester, app, inSheet(find.widgetWithText(CareChoice, 'No')));
    expect(inSheet(pill('Save and book')), findsNothing);
    await app.shoot('patient-notice-no');
    await tap(tester, app, inSheet(pill('Close without saving')));
    expect(register(app.api), hasLength(before));
  });

  testWidgets('a shared number is asked about before anybody is added twice', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients');
    final known = register(app.api).first;
    await tap(tester, app, button('New patient'));
    await type(tester, app, field(0), 'Solange');
    await type(tester, app, field(1), 'Mballa');
    await type(tester, app, field(2), '${known['phoneE164']}');
    await tap(tester, app, inSheet(pill('Next')));
    expect(find.textContaining('already has this number'), findsOneWidget);
    expect(tester.widget<CarePill>(inSheet(pill('Next'))).onTap, isNull);
    await tester.ensureVisible(find.text('This is someone else sharing the number'));
    await app.settle();
    await app.shoot('patient-new-shared');
    await tap(tester, app, inSheet(find.byType(PersonRow)));
    expect(find.byType(PatientRecordScreen), findsOneWidget);
  });

  testWidgets('the notice is read from the record, and the answer kept', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console');
    final asked = someone(app.api, (p) => p['hasAccount'] != true);
    await app.go('/console/patients/${asked['patientProfileId']}');
    expect(find.text('Privacy notice not read yet'), findsOneWidget);
    await app.shoot('patient-unread');
    await tap(tester, app, pill('Read it now'));
    await tap(tester, app, inSheet(find.widgetWithText(CareChoice, 'No')));
    await tap(tester, app, inSheet(pill('Save their answer')));
    expect(find.text('Did not agree to the privacy notice'), findsOneWidget);
    await app.shoot('patient-refused');
  });

  testWidgets('a child is linked to their guardian, and the link ended with a reason', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console', before: aChild);
    final child = register(app.api).last;
    await app.go('/console/patients/${child['patientProfileId']}');
    await tap(tester, app, find.text('Details'));
    await app.shoot('patient-child');
    await tap(tester, app, pill('Link a guardian'));
    await tap(tester, app, inSheet(pill('Link them')));
    expect(find.text('See their papers first.'), findsOneWidget);
    await app.shoot('patient-link-wrong');
    await type(tester, app, field(0), 'Ngo');
    await tap(tester, app, inSheet(find.byType(PersonRow)));
    await tap(tester, app, inSheet(find.widgetWithText(CareChoice, 'Parent')));
    await tap(tester, app, inSheet(find.byType(CareTick)));
    await app.shoot('patient-link');
    await tap(tester, app, inSheet(pill('Link them')));
    expect(app.api.hospital.guardians, hasLength(1));
    await app.shoot('patient-guardian');
    await tap(tester, app, find.text("End the guardian's link"));
    await type(tester, app, field(0), 'Now lives with an aunt');
    await tap(tester, app, inSheet(pill('End the link')));
    expect(app.api.hospital.guardians, isEmpty);
  });

  testWidgets('an account made later is joined to the record', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console');
    final record = someone(app.api, (p) => p['hasAccount'] != true);
    await app.go('/console/patients/${record['patientProfileId']}');
    await tap(tester, app, find.text('Details'));
    await tap(tester, app, pill('Join an account to this record'));
    await type(tester, app, field(0), 'Ngo');
    await app.shoot('patient-join');
    await tap(tester, app, inSheet(find.byType(PersonRow)));
    await tap(tester, app, inSheet(pill('Join them')));
    expect(record['hasAccount'], isTrue);
  });

  testWidgets('a clinician reads a record, and changes nothing on it', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console', email: specialist);
    final record = someone(app.api, (p) => p['hasAccount'] != true);
    await app.go('/console/patients/${record['patientProfileId']}');
    expect(find.text('The front desk reads it to them.'), findsOneWidget);
    expect(pill('Read it now'), findsNothing);
    await tap(tester, app, find.text('Details'));
    expect(pill('Join an account to this record'), findsNothing);
  });

  testWidgets('a phone booking goes through four questions, and is kept', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/book');
    expect(find.text('Find the patient first'), findsOneWidget);
    await app.shoot('desk-book-who');
    await type(tester, app, find.byType(TextField), 'ngo');
    await app.shoot('desk-book-found');
    await tap(tester, app, find.byType(PersonRow));
    // The number on the register is put forward.
    await type(tester, app, find.byType(TextField), '12');
    await tap(tester, app, pill('Next'));
    expect(find.textContaining('Enter a number to call back on'), findsOneWidget);
    await app.shoot('desk-book-how-wrong');
    await type(tester, app, find.byType(TextField), '6 91 23 45 67');
    await tap(tester, app, pill('Next'));
    await tap(tester, app, find.textContaining('Nkoulou'));
    await app.shoot('desk-book-type');
    await tap(tester, app, pill('Next'));
    expect(tester.widget<CarePill>(pill('Book visit')).onTap, isNull);
    final had = app.api.hospital.appointments.length;
    await tap(tester, app, find.descendant(of: find.byType(CareGrid), matching: find.byType(CareOption)));
    await app.shoot('desk-book-ready');
    await tap(tester, app, pill('Book visit'));
    expect(app.api.hospital.appointments, hasLength(had + 1));
    expect(find.byType(BookForPatientScreen), findsNothing);
    expect(find.textContaining('for Amina Ngo.'), findsOneWidget);
  });

  testWidgets('back goes a question back, then leaves', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/patients');
    await tap(tester, app, find.widgetWithText(PersonRow, 'Amina Ngo'));
    await tap(tester, app, pill('Book a visit'));
    await tap(tester, app, pill('Next'));
    expect(find.text('Step 3 of 4   Doctor and visit', findRichText: true), findsOneWidget);
    await tap(tester, app, button('Back to the step before'));
    expect(find.text('Number to call back on'), findsOneWidget);
    await tap(tester, app, button('Back'));
    expect(find.byType(PatientRecordScreen), findsOneWidget);
  });

  testWidgets('a time that cannot be had is said about the patient', (tester) async {
    final app = Shown(tester, sizes['tablet']!);
    await show(app, '/console/book?patient=pp-preview');
    await type(tester, app, find.byType(TextField).last, '6 91 23 45 67');
    await tap(tester, app, find.textContaining('Nkoulou'));
    await tap(tester, app, find.descendant(of: find.byType(CareGrid), matching: find.byType(CareOption)));
    await app.shoot('desk-book-tablet-ready');
    app.line.refusals.add(
      ApiError(409, 'x', 'conflict', {
        'rule': 'PATIENT_HAS_VISIT',
        'reference': 'APT-1',
        'startAt': '2026-12-31T09:00:00Z',
      }),
    );
    await tap(tester, app, pill('Book visit'));
    expect(find.textContaining('This patient already has a visit at that time: APT-1'), findsOneWidget);
    expect(find.textContaining('Nothing was booked.'), findsOneWidget);
    await app.shoot('desk-book-refused');
  });

  testWidgets('a referral names who sent them', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/book?patient=pp-preview');
    await tap(tester, app, find.text('Referral'));
    await tap(tester, app, pill('Next'));
    expect(find.text('Enter the facility that sent them.'), findsOneWidget);
    await app.shoot('desk-book-referral');
  });

  testWidgets('a unit with only a queue is never shown a doctor', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/book?patient=pp-preview', email: queueDesk);
    await tap(tester, app, find.text('Walk-in'));
    await app.shoot('desk-book-queue-how');
    await tap(tester, app, pill('Next'));
    if (find.byType(SessionOption).evaluate().isEmpty) {
      // After the last session of the day a walk-in has nowhere to go, and is told so.
      expect(find.text('Choose Phone to give them a place on another day.'), findsOneWidget);
    }
    await app.shoot('desk-book-queue-today');
    await tap(tester, app, button('Back to the step before'));
    await tap(tester, app, find.text('Phone'));
    await type(tester, app, find.byType(TextField), '6 91 23 45 67');
    await tap(tester, app, pill('Next'));
    expect(find.byType(CareDays), findsOneWidget);
    await tester.tap(find.descendant(of: find.byType(CareDays), matching: find.byType(CareOption)).at(1));
    await app.settle();
    await tap(tester, app, find.byType(SessionOption));
    await app.shoot('desk-book-queue');
    await tap(tester, app, pill('Give a place'));
    expect(find.textContaining('Amina Ngo has place'), findsOneWidget);
  });

  testWidgets('a unit with no session open says who opens one', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(
      app,
      '/console/book?patient=pp-preview',
      email: queueManager,
      before: (api) => api.hospital.sessions.clear(),
    );
    await type(tester, app, find.byType(TextField), '6 91 23 45 67');
    await tap(tester, app, pill('Next'));
    expect(find.text('No sessions are open yet'), findsOneWidget);
    await app.shoot('desk-book-queue-none');
  });

  testWidgets('a specialist books only themselves, and a generalist nobody', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/book?patient=pp-preview', email: specialist);
    await type(tester, app, find.byType(TextField), '6 91 23 45 67');
    await tap(tester, app, pill('Next'));
    expect(find.textContaining('(you)'), findsOneWidget);
    expect(find.text('Change'), findsNothing);
    await app.shoot('desk-book-self');
  });

  testWidgets('a generalist is sent to the queue', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/book', email: generalist);
    expect(find.text('Your patients come through the queue'), findsOneWidget);
    await app.shoot('desk-book-generalist');
  });
}
