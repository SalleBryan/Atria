import 'package:atria/api/api.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/screens/ticket.dart';
import 'package:atria/screens/visit.dart';
import 'package:atria/screens/visit_changes.dart';
import 'package:atria/screens/visits.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// One visit at every size: what it asks, what can be done about it, and the
/// pop-ups that do it. A place in the queue is one of them.
void main() {
  setUpAll(loadFonts);

  /// One visit of Amina's, as the test needs it.
  Map<String, dynamic> visit(
    DemoApi api, {
    String state = 'BOOKED',
    Duration ahead = const Duration(days: 3),
    Map<String, dynamic> also = const {},
  }) {
    final hospital = api.hospital;
    final first = Map<String, dynamic>.of(
      hospital.appointments.firstWhere((a) => a['patientProfileId'] == 'pp-preview'),
    );
    hospital.appointments.removeWhere((a) => a['patientProfileId'] == 'pp-preview');
    final now = DateTime.now().toUtc();
    final start = DateTime.utc(now.year, now.month, now.day, 9).add(ahead);
    final made = {
      ...first,
      'appointmentId': 'mine',
      'reference': 'APT-4K7M2Q',
      'state': state,
      'startAt': start.toIso8601String(),
      'endAt': start.add(const Duration(minutes: 30)).toIso8601String(),
      'createdAt': now.subtract(const Duration(days: 5)).toIso8601String(),
      ...also,
    };
    hospital.appointments.add(made);
    return made;
  }

  /// Her place in the first session [days] from now.
  Map<String, dynamic> place(DemoApi api, {int days = 0, int position = 4, String state = 'BOOKED'}) {
    final session = api.hospital.sessions.where((s) => s['clinicId'] == 'u-rhb-opd').skip(days).first;
    final day = DateTime.parse('${session['sessionDate']}T12:00:00Z');
    final general = api.hospital.types.firstWhere((t) => t['appointmentTypeId'] == 'at-gen-consult');
    return visit(
      api,
      state: state,
      also: {
        'appointmentTypeId': general['appointmentTypeId'],
        'clinicId': 'u-rhb-opd',
        'clinicianProfileId': null,
        'sessionId': session['sessionId'],
        'position': position,
        'startAt': day.toIso8601String(),
        'endAt': day.add(const Duration(minutes: 30)).toIso8601String(),
        'arrivalWindowStart': day.toIso8601String(),
        'arrivalWindowEnd': day.add(const Duration(minutes: 30)).toIso8601String(),
      },
    );
  }

  Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
    await tester.ensureVisible(what.first);
    await app.settle();
    await tester.tap(what.first);
    await app.settle();
  }

  Future<void> bottom(WidgetTester tester, Shown app) async {
    final page = find.descendant(of: find.byType(VisitPane), matching: find.byType(Scrollable)).first;
    await tester.drag(page, const Offset(0, -3000));
    await app.settle();
  }

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    final tablet = size.shortestSide >= 600;

    testWidgets('a visit still to come on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits/mine', before: visit);
      expect(find.byType(VisitDetail), findsOneWidget);
      expect(find.byType(VisitItem), tablet ? findsOneWidget : findsNothing);
      expect(find.text("I'll be there"), findsOneWidget);
      expect(find.bySemanticsLabel('Move visit'), findsOneWidget);
      expect(find.bySemanticsLabel('Cancel visit'), findsOneWidget);
      await app.shoot('visit-$name');
      await bottom(tester, app);
      expect(find.text('Activity'), findsOneWidget);
      await app.shoot('visit-end-$name');
    });

    testWidgets('a visit that needs a new time on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits/mine', before: (api) => visit(api, state: 'DISRUPTED'));
      expect(find.byType(NewTimeOffer), findsOneWidget);
      expect(find.text('Book'), findsNWidgets(3));
      expect(find.bySemanticsLabel('Move visit'), findsNothing);
      await app.shoot('visit-ask-$name');
    });

    testWidgets('a place in the queue today on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits/mine', before: place);
      expect(find.byType(TicketDetail), findsOneWidget);
      expect(find.text('3 patients'), findsOneWidget);
      expect(find.text('Place 4 of 14'), findsOneWidget);
      await app.shoot('ticket-$name');
      await bottom(tester, app);
      await app.shoot('ticket-end-$name');
    });

    testWidgets('moving and cancelling on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.bySemanticsLabel('Move visit'));
      expect(find.text('Move this visit'), findsOneWidget);
      await app.shoot('visit-move-$name');
      await tap(tester, app, find.text('Keep this time'));
      await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
      expect(find.text('Cancel this visit?'), findsOneWidget);
      expect(find.text('Full refund'), findsOneWidget);
      await app.shoot('visit-cancel-$name');
      await tap(tester, app, find.text('Keep my visit'));
      expect(find.byType(CareSheet), findsNothing);
      expect(app.api.hospital.appointments.last['state'], 'BOOKED');
    });
  }

  testWidgets('larger words still fit', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!, words: 1.5);
    await app.open('/visits/mine', before: visit);
    await app.shoot('visit-large');
    await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
    await app.shoot('visit-large-cancel');
  });

  testWidgets('larger words still fit a place in the queue', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!, words: 1.5);
    await app.open('/visits/mine', before: place);
    await app.shoot('ticket-large');
  });

  group('on a phone', () {
    final phone = sizes['phone']!;

    testWidgets('saying that you are coming', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.text("I'll be there"));
      expect(find.text('The unit knows you are coming.'), findsOneWidget);
      expect(find.text("I'll be there"), findsNothing);
      await bottom(tester, app);
      expect(find.text('Confirmed by you'), findsOneWidget);
    });

    testWidgets('cancelling, with a reason of your own', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
      await tap(tester, app, find.text('Other'));
      await tester.enterText(find.byType(TextField).last, 'I am travelling');
      await app.settle();
      await app.shoot('visit-cancel-other');
      await tap(tester, app, find.text('Cancel visit').last);
      expect(find.byType(CareSheet), findsNothing);
      expect(app.api.hospital.appointments.last['state'], 'PATIENT_CANCELLED');
      expect(find.textContaining('Was '), findsOneWidget);
      expect(find.text('This visit is cancelled. You do not need to come for it.'), findsOneWidget);
      expect(find.byType(VisitKeys), findsOneWidget);
      expect(find.bySemanticsLabel('Cancel visit'), findsNothing);
      await app.shoot('visit-cancelled');
      await bottom(tester, app);
      expect(find.textContaining('Other: I am travelling'), findsOneWidget);
      await app.shoot('visit-cancelled-end');
    });

    testWidgets('cancelling late says so first', (tester) async {
      final app = Shown(tester, phone);
      final soon = DateTime.now().toUtc().add(const Duration(hours: 5));
      await app.open(
        '/visits/mine',
        before: (api) => visit(
          api,
          also: {'startAt': soon.toIso8601String(), 'endAt': soon.add(const Duration(minutes: 30)).toIso8601String()},
        ),
      );
      await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
      expect(find.text('This will be recorded as late'), findsOneWidget);
      expect(find.text('Partial refund'), findsOneWidget);
      await app.shoot('visit-cancel-late');
    });

    testWidgets('a cancel whose answer was lost is not sent twice', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
      // It was done, and the answer never came back.
      app.api.hospital.appointments.last['state'] = 'PATIENT_CANCELLED';
      app.line.refusals.add(ApiError(504, 'timeout', null, null, true));
      await tap(tester, app, find.text('Cancel visit').last);
      expect(find.byType(CareSheet), findsNothing);
      expect(find.text('This visit is cancelled. You do not need to come for it.'), findsOneWidget);
    });

    testWidgets('a refused cancel keeps the visit and says why', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.bySemanticsLabel('Cancel visit'));
      app.line.refusals.add(ApiError(500, 'oops'));
      await tap(tester, app, find.text('Cancel visit').last);
      expect(find.byType(CareNotice), findsWidgets);
      expect(find.byType(CareSheet), findsOneWidget);
      await app.shoot('visit-cancel-refused');
    });

    testWidgets('taking the first new time', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: (api) => visit(api, state: 'DISRUPTED'));
      app.line.refusals.add(ApiError(409, 'slot taken'));
      await tap(tester, app, find.text('Book'));
      expect(find.text('That time was just taken. Choose another.'), findsOneWidget);
      expect(find.text('Book'), findsNWidgets(2));
      await app.shoot('visit-ask-taken');
      await tap(tester, app, find.text('Book'));
      expect(find.byType(NewTimeOffer), findsNothing);
      expect(app.api.hospital.appointments.last['state'], isNot('DISRUPTED'));
      await app.shoot('visit-ask-done');
    });

    testWidgets('moving to another time', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      final was = app.api.hospital.appointments.last['startAt'];
      await tap(tester, app, find.bySemanticsLabel('Move visit'));
      final time = find.descendant(of: find.byType(CareSheet), matching: find.textContaining(RegExp(r'^\d\d:\d\d$')));
      await tap(tester, app, time);
      final move = find.textContaining('Move to ');
      expect(move, findsOneWidget);
      await app.shoot('visit-move-chosen');
      await tap(tester, app, move);
      expect(find.byType(CareSheet), findsNothing);
      expect(app.api.hospital.appointments.last['startAt'], isNot(was));
      await bottom(tester, app);
      expect(find.textContaining('Moved from '), findsOneWidget);
    });

    testWidgets('a visit that was seen asks how it went, once', (tester) async {
      final app = Shown(tester, phone);
      await app.open(
        '/visits/mine',
        before: (api) => visit(api, state: 'COMPLETED', ahead: const Duration(days: -2)),
      );
      await app.shoot('visit-seen');
      await tap(tester, app, find.text('Say how it went'));
      await tap(tester, app, find.text('Send'));
      expect(find.text('Choose from 1 to 5.'), findsNWidgets(3));
      expect(find.text('Choose yes or no.'), findsOneWidget);
      await app.shoot('visit-feedback');
      for (final (i, score) in const ['4', '5', '5'].indexed) {
        await tap(tester, app, find.text(score).at(i));
      }
      await tap(tester, app, find.text('Yes'));
      await app.shoot('visit-feedback-filled');
      await tap(tester, app, find.text('Send'));
      expect(find.text('Thank you. The hospital has your answers.'), findsOneWidget);
      expect(find.text('Say how it went'), findsNothing);
      await app.shoot('visit-feedback-said');
    });

    testWidgets('paying the fee with mobile money', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.byType(TextField));
      await tester.enterText(find.byType(TextField), '12');
      await app.settle();
      await tap(tester, app, find.textContaining(RegExp(r'^Pay .* with mobile money$')));
      expect(find.text('Enter a Cameroon mobile number, for example 6 70 00 00 00.'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '670000000');
      await app.settle();
      await app.shoot('visit-pay');
      await tap(tester, app, find.textContaining(RegExp(r'^Pay .* with mobile money$')));
      expect(find.textContaining('Approve the payment on your phone.'), findsOneWidget);
      await app.shoot('visit-paying');
    });

    testWidgets('a queue place before its day, one given up, and one with a doctor free sooner', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: (api) => place(api, days: 3));
      expect(find.textContaining('On the day, this page shows'), findsOneWidget);
      await app.shoot('ticket-before');

      place(app.api);
      app.api.hospital.invites['mine'] = {
        'status': 'open',
        'expiresAt': DateTime.now().toUtc().add(const Duration(minutes: 25)).toIso8601String(),
      };
      await app.go('/visits');
      await tester.pump(const Duration(seconds: 1));
      await app.go('/visits/mine');
      await tester.pump(const Duration(seconds: 31));
      await app.settle();
      expect(find.text('A doctor is free sooner'), findsOneWidget);
      await app.shoot('ticket-invite');
      await tap(tester, app, find.text('Yes, I am coming'));
      expect(find.textContaining('Thank you. We expect you by'), findsOneWidget);

      await tap(tester, app, find.bySemanticsLabel('Give up my place'));
      expect(find.text('Give up your place?'), findsOneWidget);
      await app.shoot('ticket-give-up');
      await tap(tester, app, find.text('Give up my place').last);
      expect(find.textContaining('You no longer have a place in this queue'), findsOneWidget);
      await app.shoot('ticket-gone');
    });

    testWidgets('a place that could not be read again says how old it is', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: place);
      app.line.down = true;
      await tester.pump(const Duration(seconds: 31));
      await app.settle();
      expect(find.textContaining('We could not refresh your place.'), findsOneWidget);
      expect(find.text('3 patients'), findsOneWidget);
      await app.shoot('ticket-stale');
    });

    testWidgets('adding to a calendar', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine', before: visit);
      await tap(tester, app, find.bySemanticsLabel('Add to calendar'));
      expect(find.byType(CareRow), findsNWidgets(3));
      await app.shoot('visit-calendar');
    });

    testWidgets('a visit that is not hers, and no connection', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/nobody', before: visit);
      expect(find.text('This visit is not on your list'), findsOneWidget);
      await app.shoot('visit-unknown');
    });

    testWidgets('an older link to a place in the queue still opens it', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/queue/mine', before: place);
      expect(find.byType(TicketDetail), findsOneWidget);
    });

    testWidgets('a link that asks to cancel opens the pop-up', (tester) async {
      final app = Shown(tester, phone);
      await app.open('/visits/mine?cancel=1', before: visit);
      expect(find.text('Cancel this visit?'), findsOneWidget);
    });
  });
}
