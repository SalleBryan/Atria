import 'dart:io';

import 'package:atria/api/api.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/files/document.dart';
import 'package:atria/files/download.dart';
import 'package:atria/patient/my_data.dart';
import 'package:atria/ui/care.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const copy = <String, dynamic>{
  'madeAt': '2026-12-27T09:05:00Z',
  'hospital': 'Demonstration Hospital',
  'person': {'givenName': 'Junior', 'familyName': 'Ngo', 'dateOfBirth': '2015-05-03', 'preferredLanguage': 'fr'},
  'patient': {
    'patientNumber': 'DEM-1',
    'source': 'GUARDIAN',
    'createdAt': '2026-10-02T09:00:00Z',
    'guardian': {'givenName': 'Amina', 'familyName': 'Ngo', 'relation': 'PARENT'},
    'privacyNotice': {'answer': 'REFUSED', 'at': '2026-12-27T09:00:00Z'},
  },
  'visits': [
    {
      'appointmentId': 'a-1',
      'reference': 'APT-1',
      'startAt': '2026-12-29T09:00:00Z',
      'state': 'PATIENT_CANCELLED',
      'type': 'First consultation',
      'unit': 'Paediatrics Unit',
      'clinician': 'Esther Mbarga',
      'feeRecord': {'amountMinor': 10000, 'currency': 'XAF', 'outcome': 'CANCELLED_IN_WINDOW'},
      'answersBefore': {
        'answers': [
          {'question': 'Any allergy?', 'answer': false},
        ],
      },
      'feedback': {'waitingScore': 4, 'clarityScore': 5, 'respectScore': 5, 'wouldReturn': true, 'comment': 'Kind'},
      'history': [
        {'kind': 'BOOKED', 'occurredAt': '2026-12-21T08:00:00Z', 'byYou': true, 'reason': null},
      ],
    },
  ],
  'messages': [
    {
      'appointmentId': 'a-1',
      'kind': 'A_NEW_KIND',
      'channel': 'SMS',
      'sentTo': '+237600000001',
      'deliveryState': 'DELIVERED',
      'at': '2026-12-21T08:01:00Z',
    },
  ],
  'consents': [
    {'purpose': 'TERMS', 'version': '0.2', 'grantedAt': '2026-10-02T09:00:00Z', 'byGuardian': true},
    {'purpose': 'BOOKING', 'method': 'DESK_SPOKEN', 'grantedAt': '2026-12-27T09:00:00Z'},
  ],
  'leftOut': ['REFERRAL_NOTES'],
};

Finder pill(String label) => find.widgetWithText(CarePill, label);

final lost = ApiError(500, 'no');

void main() {
  setUpAll(loadFonts);

  List<List<Object?>> part(String title, [Map<String, dynamic> of = copy]) =>
      myDataFile(of).parts.firstWhere((p) => p.title == title).rows;

  test('each part says what is held, in words, as the web does', () {
    final details = part('Your details');
    expect(details, contains(equals(['Guardian', 'Amina Ngo (parent)'])));
    expect(details, contains(equals(['Date of birth', '3 May 2015'])));
    expect(details, contains(equals(['Language of messages', 'French'])));
    expect(details, contains(equals(['Privacy notice at the desk', 'Did not agree, Sun 27 Dec 2026, 10:00'])));
    // What is not held has no empty line of its own.
    expect(details.map((r) => r.first), isNot(contains('Email')));
    expect(part('Your visits'), [
      ['APT-1', 'Tue 29 Dec 2026, 10:00', 'First consultation', 'Esther Mbarga, Paediatrics Unit', 'Cancelled'],
    ]);
    expect(part('Kept with your visits'), [
      ['APT-1', 'Fee', '10,000 XAF'],
      ['APT-1', 'How it ended', 'Cancelled in time'],
      ['APT-1', 'Any allergy?', 'No'],
      ['APT-1', 'The wait', '4 of 5'],
      ['APT-1', 'How clearly things were explained', '5 of 5'],
      ['APT-1', 'The respect you were shown', '5 of 5'],
      ['APT-1', 'Would you come back?', 'Yes'],
      ['APT-1', 'Your comment', 'Kind'],
    ]);
    expect(part('What happened to each visit'), [
      ['APT-1', 'Mon 21 Dec 2026, 09:00', 'Booked by you', null],
    ]);
    // A kind of message with no words yet is still told, by its name.
    expect(part('Messages about your visits'), [
      ['APT-1', 'Mon 21 Dec 2026, 09:01', 'A_NEW_KIND', 'Text, +237600000001', 'Delivered'],
    ]);
    expect(part('What you agreed to').map((r) => r.first), [
      'The terms and the privacy notice 0.2',
      'Keeping details to book visits',
    ]);
    expect(myDataFile(copy).notes!.$2, contains('Notes one doctor wrote to another when referring you.'));
  });

  testWidgets('it is made as a PDF and as a workbook', (tester) async {
    final folder = Platform.environment['ATRIA_SHOTS'];
    for (final format in FileFormat.values) {
      final bytes = await tester.runAsync(() => makeFile(format, myDataFile(copy)));
      expect(bytes!.length, greaterThan(4000));
      if (folder != null) File('$folder/my-data.${format.ending}').writeAsBytesSync(bytes);
    }
    expect(myDataFile(copy).name, fileName(['Copy of my data', 'Junior Ngo', '2026-12-27']));
  });

  Future<List<MethodCall>> asked(WidgetTester tester, Shown app, {void Function(DemoApi)? before}) async {
    final calls = <MethodCall>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(fileChannel, (call) async {
      calls.add(call);
      return 'content://downloads/1';
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(fileChannel, null));
    await app.open('/account/details', before: before);
    final row = find.text('A copy of your data');
    await tester.scrollUntilVisible(row, 200, scrollable: find.byType(Scrollable).last);
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(row);
    await app.settle();
    return calls;
  }

  Future<void> made(WidgetTester tester) async {
    for (var i = 0; i < 40; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pump(const Duration(milliseconds: 100));
      if (find.text('Saved in your downloads.').evaluate().isNotEmpty) return;
    }
  }

  testWidgets('a patient downloads theirs, and it is never sent anywhere', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final calls = await asked(tester, app);
    expect(find.text('Whose data'), findsNothing);
    await app.shoot('my-data-ask');
    await tester.tap(find.text('Excel'));
    await app.settle();
    await tester.tap(pill('Download'));
    await app.settle();
    await made(tester);
    expect(calls.single.method, 'save');
    expect((calls.single.arguments as Map)['name'], startsWith('Atria Copy of my data Amina Ngo '));
    expect((calls.single.arguments as Map)['name'], endsWith('.xlsx'));
    expect(find.text('Saved in your downloads.'), findsOneWidget);
  });

  testWidgets('a guardian may choose a child, but not one who has come of age', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 1.3);
    final calls = await asked(
      tester,
      app,
      before: (api) => api.family
        ..add('Junior', '2015-05-03')
        ..add('Estelle', '2008-03-14', ofAge: true),
    );
    await app.shoot('my-data-ask-child');
    await tester.tap(find.text('Whose data'));
    await app.settle();
    expect(find.text('Estelle Ngo'), findsNothing);
    await tester.tap(find.text('Junior Ngo'));
    await app.settle();
    await tester.tap(pill('Download'));
    await app.settle();
    await made(tester);
    expect((calls.single.arguments as Map)['name'], contains('Junior Ngo'));
  });

  testWidgets('when it cannot be had nothing is saved, and the sheet says so', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final calls = await asked(tester, app);
    app.line.refusals.add(lost);
    await tester.tap(pill('Download'));
    await app.settle();
    expect(find.text('A copy of your data'), findsWidgets);
    expect(pill('Download'), findsOneWidget);
    expect(calls, isEmpty);
  });
}
