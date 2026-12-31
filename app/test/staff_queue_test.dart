import 'package:atria/api/api.dart';
import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/data.dart';
import 'package:atria/staff/queue_rules.dart';
import 'package:atria/staff/queue_sheets.dart' show CareCount;
import 'package:atria/staff/shell.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'k.ngassa@example.com';
const doctor = 'w.mbua@example.com';
const manager = 'm.tabe@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder inSheet(String label) => find.descendant(of: find.byType(CareSheet), matching: pill(label));
Finder button(String label) => find.byWidgetPredicate((w) => w is CareIconButton && w.label == label);
Finder row(String label) => find.widgetWithText(CareRow, label);

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.ensureVisible(tester.element(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> queue(Shown app, {String email = desk, void Function(DemoApi api)? before}) =>
    app.open('/console/queue', audience: Audience.staff, email: email, before: before);

List<Map<String, dynamic>> places(DemoApi api) => api.hospital.todayQueue;
Map<String, dynamic> place(DemoApi api, int n) => places(api).firstWhere((t) => t['position'] == n);

/// The first patient's name as the desk reads it.
String nameAt(DemoApi api, int n) {
  final p = api.hospital.patients[place(api, n)['patientProfileId']] as Map;
  return '${p['givenName']} ${p['familyName']}'.trim();
}

void noSessionToday(DemoApi api) {
  final today = ClinicClock.isoDate(DateTime.now());
  api.hospital.sessions.removeWhere((s) => s['sessionDate'] == today);
  places(api).clear();
}

/// Nobody is here, and nobody is with a doctor.
void nobodyHere(DemoApi api) {
  for (final t in places(api)) {
    if (t['state'] == 'ARRIVED') t['state'] = 'BOOKED';
    if (t['state'] == 'IN_CONSULTATION') t['state'] = 'COMPLETED';
  }
}

/// Place 4 has been passed over once already, so the next free doctor waits.
void held(DemoApi api) => place(api, 4)['bypassCount'] = 1;

Map<String, dynamic> _raw({
  List<(int, String)> tickets = const [],
  Map<String, dynamic>? preview,
  Map<String, dynamic> more = const {},
}) => {
  'sessionId': 'se-1',
  'appointments': [
    for (final (n, state) in tickets)
      {
        'appointmentId': 'a$n',
        'patientProfileId': 'p$n',
        'position': n,
        'state': state,
        'startAt': '2026-12-29T08:00:00Z',
        'endAt': '2026-12-29T08:30:00Z',
      },
  ],
  'patients': {
    'p1': {'givenName': 'Amina', 'familyName': 'Foka'},
  },
  'callPreview': preview,
  ...more,
};

void main() {
  setUpAll(loadFonts);

  group('what the queue says', () {
    test('the next step is the server\'s decision, never an order of its own', () {
      final called = LiveQueue(
        _raw(
          tickets: [(1, 'BOOKED'), (2, 'ARRIVED'), (3, 'ARRIVED')],
          preview: {
            'candidate': 'a3',
            'bypassed': [
              {'appointmentId': 'a1', 'position': 1, 'windowEnd': '2026-12-29T08:30:00Z'},
            ],
            'expectedConsultMinutes': 15,
            'wouldBreachWindow': true,
          },
        ),
      ).next;
      expect(
        called,
        isA<CallThem>().having((n) => n.ticket.id, 'called', 'a3').having((n) => n.breach, 'breach', true),
      );
      expect((called as CallThem).passes.single.place, 1);

      final waits = LiveQueue(
        _raw(
          tickets: [(1, 'BOOKED'), (2, 'ARRIVED')],
          preview: {
            'candidate': null,
            'hold': {'appointmentId': 'a1', 'position': 1, 'until': '2026-12-29T09:00:00Z', 'running': true},
          },
        ),
      );
      expect(waits.next, isA<HeldFor>().having((n) => n.canCall, 'somebody else is here', true));
      expect(waits.named('a1'), 'Amina Foka');
      expect(waits.named('gone'), 'A patient');
    });

    test('with nobody here it names who is expected, and tells an empty session from a finished one', () {
      expect(
        LiveQueue(_raw(tickets: [(2, 'BOOKED'), (1, 'BOOKED')])).next,
        isA<NobodyHere>().having((n) => n.ticket.id, 'first', 'a1'),
      );
      expect(LiveQueue(_raw(tickets: [(1, 'COMPLETED')])).next, isA<EveryoneCalled>());
      expect(LiveQueue(_raw()).next, isA<NoPlaces>());
    });

    test('the desk opens on the session that matters now', () {
      QueueSessionInfo of(String id, String status, bool over) =>
          QueueSessionInfo({'sessionId': id, 'status': status, 'over': over});
      String? opened(List<QueueSessionInfo> todays) => sessionNow(todays)?.id;
      final afternoon = of('afternoon', 'OPEN', false);
      expect(opened([of('morning', 'RUNNING', true), afternoon]), 'afternoon', reason: 'nobody closed the morning');
      expect(opened([of('morning', 'RUNNING', false), afternoon]), 'morning', reason: 'it runs late');
      expect(
        opened([of('morning', 'RUNNING', true), of('afternoon', 'RUNNING', true), of('evening', 'CLOSED', true)]),
        'afternoon',
      );
      expect(opened([of('morning', 'CLOSED', true), of('afternoon', 'CLOSED', true)]), 'morning');
      expect(opened([]), isNull);
    });

    test('only those a doctor saw count as seen', () {
      final live = LiveQueue(_raw(tickets: [(1, 'COMPLETED'), (2, 'NO_SHOW'), (3, 'AWAITING_FEEDBACK')]));
      expect(live.seen, 2);
      expect(live.of(Group.done), hasLength(3));
      expect(overText(live.all[1]), 'Did not come');
    });

    test('minutes left are whole and never below none', () {
      final now = DateTime.utc(2026, 12, 29, 9);
      expect(minutesLeft(now.add(const Duration(seconds: 61)), now), 2);
      expect(minutesLeft(now.subtract(const Duration(minutes: 1)), now), 0);
    });

    test('urgent is the desk\'s alone, sessions are the manager\'s', () {
      expect(
        [
          for (final r in StaffRole.values)
            if (QueueActs(r).marksUrgent) r,
        ],
        [StaffRole.receptionist],
      );
      expect(
        [
          for (final r in StaffRole.values)
            if (QueueActs(r).publishes) r,
        ],
        [StaffRole.manager],
      );
      expect(
        [
          for (final r in StaffRole.values)
            if (QueueActs(r).setsRules) r,
        ],
        [StaffRole.manager],
      );
      expect(const QueueActs(StaffRole.clinician).tunes, isFalse);
    });

    test('a rule reads in words, and who set it is named', () {
      expect(ruleText('holdMinutes', 0), 'Do not hold');
      expect(ruleText('holdMinutes', 5), '5 min');
      expect(ruleText('maxBypass', 1), 'Once');
      expect(setBy('unit', 'session'), "the unit's rules");
      expect(setBy('session', 'session'), 'the level above');
      expect(setBy('default', 'unit'), 'the built-in default');
    });
  });

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('the queue on $name', (tester) async {
      final app = Shown(tester, size);
      await queue(app);
      expect(find.text(nameAt(app.api, 5)), findsWidgets);
      expect(pill('Call'), findsOneWidget);
      await app.shoot('queue-desk-$name');
    });

    testWidgets('its pop-ups on $name', (tester) async {
      final app = Shown(tester, size);
      await queue(app, email: manager);
      await app.shoot('queue-manager-$name');
      await tap(tester, app, find.textContaining('This morning'));
      await app.shoot('queue-which-$name');
      await tap(tester, app, row('All sessions'));
      await app.shoot('queue-sessions-$name');
      await tap(tester, app, button('Publish a session'));
      await app.shoot('queue-publish-$name');
      await tap(tester, app, inSheet('Cancel'));
      await tap(tester, app, find.text('Queue rules'));
      await app.shoot('queue-rules-$name');
    });
  }

  testWidgets('with larger words', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 1.3);
    await queue(app);
    await app.shoot('queue-large');
    await tap(tester, app, find.text('Session'));
    await app.shoot('queue-large-session');
  });

  testWidgets('a call needs a doctor, and choosing one does not call', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app);
    final id = place(app.api, 5)['appointmentId'];
    await tap(tester, app, pill('Call'));
    expect(find.text('Which doctor?'), findsWidgets);
    expect(find.textContaining('With '), findsWidgets, reason: 'who is busy is said');
    await app.shoot('queue-doctor');
    await tap(tester, app, find.descendant(of: find.byType(CareSheet), matching: find.text('Free')));
    expect(place(app.api, 5)['state'], 'ARRIVED');
    await tap(tester, app, pill('Call'));
    if (inSheet('Call now').evaluate().isNotEmpty) await tap(tester, app, inSheet('Call now'));
    expect(place(app.api, 5)['state'], 'IN_CONSULTATION', reason: '$id is called');
    expect(find.text('The next patient is called in.'), findsOneWidget);
  });

  testWidgets('a call that costs somebody their time is asked about first', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(
      app,
      before: (api) =>
          place(api, 4)['arrivalWindowEnd'] = DateTime.now().toUtc().add(const Duration(minutes: 6)).toIso8601String(),
    );
    expect(find.textContaining('longer than their window has left'), findsOneWidget);
    await tap(tester, app, find.text('Which doctor?'));
    await tap(tester, app, find.descendant(of: find.byType(CareSheet), matching: find.text('Free')));
    await tap(tester, app, pill('Call'));
    expect(find.text('Call now, and risk making them wait?'), findsOneWidget);
    await app.shoot('queue-breach');
    await tap(tester, app, inSheet('Call now'));
    expect(place(app.api, 5)['state'], 'IN_CONSULTATION');
  });

  testWidgets('a held doctor is let go only with a reason', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, before: held);
    expect(find.textContaining('MIN LEFT'), findsOneWidget);
    expect(pill('+237691000004'), findsOneWidget);
    await app.shoot('queue-held');
    await tap(tester, app, find.text('Which doctor?'));
    await tap(tester, app, find.descendant(of: find.byType(CareSheet), matching: find.text('Free')));
    await tap(tester, app, pill('Call anyway'));
    await app.shoot('queue-anyway');
    await tester.enterText(
      find.descendant(of: find.byType(CareSheet), matching: find.byType(TextField)),
      'They phoned: not coming',
    );
    await app.settle();
    await tap(tester, app, inSheet('Call anyway'));
    expect(place(app.api, 5)['state'], 'IN_CONSULTATION');
  });

  testWidgets('with nobody here, those expected are asked to come sooner', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, before: nobodyHere);
    expect(find.textContaining('NEXT EXPECTED'), findsOneWidget);
    await app.shoot('queue-invite');
    await tap(tester, app, pill('Invite to come earlier'));
    expect(app.api.hospital.invites, hasLength(3));
    expect(find.text('Invited'), findsNWidgets(3));
    await tap(tester, app, button('More for ${nameAt(app.api, 4)}'));
    expect(row('Coming earlier'), findsOneWidget);
    await app.shoot('queue-more');
    await tap(tester, app, row('Coming earlier'));
    expect(find.textContaining('Coming by'), findsOneWidget);
  });

  testWidgets('a doctor finishes with one patient before the next, and opens only their own', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, email: doctor, before: (api) => place(api, 3)['clinicianProfileId'] = 's-mbua');
    expect(find.text('WITH YOU NOW, PLACE 3'), findsOneWidget);
    expect(find.textContaining('After this, '), findsOneWidget);
    expect(find.text('Mark as urgent'), findsNothing);
    await app.shoot('queue-doctor-with');
    await tap(tester, app, pill('Done'));
    expect(place(app.api, 3)['state'], 'COMPLETED');
    expect(pill('Call my next patient'), findsOneWidget);
    await app.shoot('queue-doctor-call');
  });

  testWidgets('an arrival is one press, and is put right from the three dots', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app);
    await tap(tester, app, pill('Arrived'));
    expect(place(app.api, 4)['state'], 'ARRIVED');
    await tap(tester, app, button('More for ${nameAt(app.api, 4)}'));
    expect(row('Mark as urgent'), findsOneWidget);
    await tap(tester, app, row('Mark as urgent'));
    await tester.enterText(find.descendant(of: find.byType(CareSheet), matching: find.byType(TextField)), 'Chest pain');
    await app.settle();
    await app.shoot('queue-urgent');
    await tap(tester, app, inSheet('Mark urgent'));
    expect(place(app.api, 4)['urgent'], isTrue);
    expect(find.textContaining('URGENT, CALL NOW'), findsOneWidget);
    await app.shoot('queue-urgent-next');
  });

  testWidgets('a walk-in is found, or registered, and given the next place', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    // The first patient gave up their place, so the desk can give them another.
    await queue(app, before: (api) => place(api, 10)['state'] = 'PATIENT_CANCELLED');
    final before = places(app.api).length;
    await tap(tester, app, button('Add a walk-in'));
    await app.shoot('queue-walkin');
    final field = find.descendant(of: find.byType(CareSheet), matching: find.byType(TextField));
    await tester.enterText(field, 'zzzz');
    await app.settle();
    expect(find.text('Nobody matches "zzzz"'), findsOneWidget);
    await app.shoot('queue-walkin-none');
    final someone = app.api.hospital.patients.values.first as Map;
    await tester.enterText(field, '${someone['familyName']}');
    await app.settle();
    await app.shoot('queue-walkin-found');
    await tap(tester, app, find.descendant(of: find.byType(CareSheet), matching: find.byType(CareRow)));
    await tap(tester, app, find.widgetWithText(CareChoice, 'By phone'));
    await app.shoot('queue-walkin-phone');
    await tap(tester, app, find.widgetWithText(CareChoice, 'At the desk'));
    await tap(tester, app, inSheet('Give a place'));
    final given = app.api.hospital.appointments.where((a) => a['position'] == before + 1);
    expect(given.single['state'], 'ARRIVED');
    expect(find.textContaining('has place ${before + 1} and can be called.'), findsOneWidget);
  });

  testWidgets('a walk-in whose answer was lost is not given twice by mistake', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, before: (api) => place(api, 10)['state'] = 'PATIENT_CANCELLED');
    await tap(tester, app, button('Add a walk-in'));
    final someone = app.api.hospital.patients.values.first as Map;
    await tester.enterText(
      find.descendant(of: find.byType(CareSheet), matching: find.byType(TextField)),
      '${someone['familyName']}',
    );
    await app.settle();
    await tap(tester, app, find.descendant(of: find.byType(CareSheet), matching: find.byType(CareRow)));
    app.line.refusals.add(ApiError(0, 'No answer.', null, null, true));
    await tap(tester, app, inSheet('Give a place'));
    expect(find.textContaining('look for them in the queue before you try again'), findsOneWidget);
  });

  testWidgets('a manager publishes, staffs and closes a session', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, email: manager);
    await tap(tester, app, find.text('Session'));
    await app.shoot('queue-session');
    await tap(tester, app, pill('3 doctors. Change'));
    expect(find.byType(CareCount), findsOneWidget);
    await tap(tester, app, button('One more'));
    await app.shoot('queue-doctors');
    await tap(tester, app, inSheet('Save'));
    expect(pill('4 doctors. Change'), findsOneWidget);

    await tester.drag(find.byType(ListView).first, const Offset(0, 1200));
    await app.settle();
    await tap(tester, app, find.textContaining('This morning'));
    await tap(tester, app, row('All sessions'));
    final had = app.api.hospital.sessions.length;
    await tap(tester, app, button('Publish a session'));
    await tap(tester, app, inSheet('Publish'));
    expect(app.api.hospital.sessions, hasLength(had + 1));
    expect(find.textContaining('The session is published with'), findsOneWidget);

    await tap(tester, app, pill('Close'));
    expect(find.textContaining('See them before closing.'), findsOneWidget);
    expect(tester.widget<CarePill>(inSheet('Close the session')).onTap, isNull);
    await app.shoot('queue-close-held');
    await tap(tester, app, inSheet('Keep it open'));
  });

  testWidgets('a session nobody is at closes, and those who wait are told', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, email: manager, before: nobodyHere);
    await tap(tester, app, find.textContaining('This morning'));
    await tap(tester, app, row('All sessions'));
    await tap(tester, app, pill('Close'));
    expect(find.textContaining('Closing cancels their places'), findsOneWidget);
    await app.shoot('queue-close');
    await tap(tester, app, inSheet('Close the session'));
    expect(app.api.hospital.sessions.any((s) => s['status'] == 'CLOSED'), isTrue);
    expect(find.textContaining('cancelled and told.'), findsOneWidget);
  });

  testWidgets('the rules are set for the session, and given back to the unit', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app);
    await tap(tester, app, find.text('Session'));
    await tap(tester, app, pill('Rules for today'));
    expect(find.textContaining('Now: 5 min, set by the built-in default.'), findsWidgets);
    await tap(tester, app, find.bySemanticsLabel(RegExp('^Hold the doctor for a booked patient')));
    await app.shoot('queue-rule-pick');
    await tap(tester, app, find.widgetWithText(CareChoice, '10 min'));
    await app.shoot('queue-rules-today');
    await tap(tester, app, inSheet('Save the rules'));
    expect(app.api.hospital.policies['session'], {'holdMinutes': 10});
    expect(find.text('10 min'), findsOneWidget);
  });

  testWidgets('nothing on it is ever blank', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, before: noSessionToday);
    expect(find.text('No session today'), findsOneWidget);
    await app.shoot('queue-none');
    await tap(tester, app, pill('See coming sessions'));
    await app.shoot('queue-coming');
  });

  testWidgets('a manager with nothing published is offered to publish', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(
      app,
      email: manager,
      before: (api) {
        api.hospital.sessions.clear();
        places(api).clear();
      },
    );
    expect(pill('Publish a session'), findsOneWidget);
    await tap(tester, app, find.text('Today'));
    await tap(tester, app, row('All sessions'));
    expect(find.text('No sessions in the next two weeks'), findsOneWidget);
    await app.shoot('queue-never');
  });

  testWidgets('a session with no places, one all called, and each empty tab', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app, before: (api) => places(api).clear());
    expect(find.text('Nobody has a place yet'), findsOneWidget);
    await app.shoot('queue-empty');
  });

  testWidgets('everyone called', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(
      app,
      before: (api) {
        for (final t in places(api)) {
          t['state'] = 'COMPLETED';
        }
      },
    );
    expect(find.text('Everyone has been called'), findsOneWidget);
    await app.shoot('queue-called');
    await tap(tester, app, find.text('Here 0'));
    expect(find.text('Nobody is waiting here'), findsOneWidget);
    await tap(tester, app, find.text('With a doctor 0'));
    expect(find.text('Nobody is with a doctor'), findsOneWidget);
  });

  testWidgets('somebody is found by name or place, and nobody is said plainly', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app);
    await tap(tester, app, button('Search'));
    await tester.enterText(find.byType(TextField), nameAt(app.api, 9));
    await app.settle();
    expect(pill('Call'), findsNothing, reason: 'on a phone the matches come first');
    await app.shoot('queue-search');
    await tester.enterText(find.byType(TextField), 'zzzz');
    await app.settle();
    expect(find.text('No one here matches "zzzz"'), findsOneWidget);
    await app.shoot('queue-search-none');
  });

  testWidgets('a page stays as it is while the menu gains the places of the unit', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await queue(app);
    final frame = find.byType(StaffShell);
    final look = Theme.of(tester.element(frame));
    // As the console opens: nothing of the unit is known yet, so neither is its queue.
    final store = StaffStore(app.api, tester.widget<StaffShell>(frame).store.me);
    expect(staffPlaces(store).any((p) => p.path == '/console/queue'), isFalse);
    await tester.pumpWidget(
      MaterialApp(
        theme: look,
        home: StaffShell(store: store, location: '/console/queue', child: const TextField()),
      ),
    );
    await tester.enterText(find.byType(TextField), 'half a name');
    final read = store.load();
    await app.settle();
    await read;
    await app.settle();
    expect(staffPlaces(store).any((p) => p.path == '/console/queue'), isTrue);
    expect(find.text('half a name'), findsOneWidget);
  });

  testWidgets('a lost connection says so and is tried again', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/console', audience: Audience.staff, email: desk);
    app.line.down = true;
    await app.go('/console/queue');
    expect(find.text('The sessions could not be loaded'), findsOneWidget);
    await app.shoot('queue-broken');
    app.line.down = false;
    await tap(tester, app, pill('Try again'));
    expect(pill('Call'), findsOneWidget);
  });
}
