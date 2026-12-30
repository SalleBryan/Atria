import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_chart.dart';
import 'package:atria/ui/care_page.dart';
import 'package:atria/ui/care_switch.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'n.fotso@example.com';
const manager = 'r.owona@example.com';
const queueManager = 'm.tabe@example.com';
const doctor = 'j.nkoulou@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder inSheet(Finder what) => find.descendant(of: find.byType(CareSheet), matching: what);
Finder button(String label) => find.byWidgetPredicate((w) => w is CareIconButton && w.label == label);
Finder tab(String label) => find.descendant(of: find.byType(CareTabs), matching: find.textContaining(label));
final what = find.bySemanticsLabel(RegExp('Change what is shown'));

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.ensureVisible(tester.element(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> show(Shown app, String place, {String email = manager, void Function(DemoApi api)? before}) =>
    app.open(place, audience: Audience.staff, email: email, before: before);

String get today => ClinicClock.isoDate(DateTime.now());

/// What the page asks the phone to call or to share.
List<MethodCall> phone(WidgetTester tester) {
  final calls = <MethodCall>[];
  for (final name in ['plugins.flutter.io/url_launcher', 'cm.atria/files']) {
    final channel = MethodChannel(name);
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return call.method == 'save' ? 'content://downloads/1' : true;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
  }
  return calls;
}

void main() {
  setUpAll(loadFonts);

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('messages on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/messages', email: desk);
      expect(find.textContaining('did not arrive'), findsOneWidget);
      await app.shoot('messages-$name');
      if (find.text('Charts').evaluate().isNotEmpty) {
        await tap(tester, app, find.text('Charts'));
        await app.shoot('messages-charts-$name');
      }
      expect(find.byType(CareRing), findsOneWidget);
    });

    testWidgets('the report on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/reports', email: queueManager);
      expect(find.textContaining('patients came'), findsOneWidget);
      expect(find.byType(CareRing), findsNWidgets(2));
      await app.shoot('report-$name');
      await tap(tester, app, tab('Queue'));
      expect(find.text('Seen within their arrival window'), findsOneWidget);
      await app.shoot('report-queue-$name');
      await tap(tester, app, tab('Fees'));
      expect(find.text('Refunds'), findsOneWidget);
      await app.shoot('report-fees-$name');
    });

    testWidgets('the audit log on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/audit');
      expect(find.textContaining('changed by staff'), findsOneWidget);
      await app.shoot('audit-week-$name');
      await tap(tester, app, tab('Every action'));
      expect(find.text('How the log is kept'), findsOneWidget);
      await app.shoot('audit-$name');
      await tap(tester, app, what);
      await app.shoot('audit-ask-$name');
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone']!, words: 1.6);
    await show(app, '/console/messages', email: queueManager);
    await app.shoot('messages-large');
    await tap(tester, app, tab('Charts'));
    await app.shoot('messages-charts-large');
    await app.go('/console/reports');
    await app.shoot('report-large');
    for (final part in ['Attendance', 'Queue', 'Fees']) {
      await tap(tester, app, tab(part));
      await app.shoot('report-$part-large');
    }
    await app.go('/console/audit');
    await app.shoot('audit-week-large');
    await tap(tester, app, tab('Every action'));
    await app.shoot('audit-large');
  });

  group('messages', () {
    testWidgets('one that failed is answered with a call, and opens for the rest', (tester) async {
      final calls = phone(tester);
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/messages', email: desk);
      await tap(tester, app, find.textContaining('Call +237'));
      expect(calls.map((c) => '${c.arguments}'), contains(contains('tel:+237')));
      await tap(tester, app, find.text('Failed'));
      expect(inSheet(find.text('What the service said')), findsOneWidget);
      await app.shoot('messages-one');
      await tap(tester, app, inSheet(pill('See the visit')));
      expect(find.byType(CareSheet), findsNothing);
      expect(find.textContaining('APT-'), findsWidgets);
    });

    testWidgets('a day, and texts or emails alone, are chosen in one place', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/messages', email: desk);
      final all = find.textContaining(RegExp(r'^All \d+$'));
      final before = tester.widget<Text>(all).data;
      await tap(tester, app, what);
      await tap(tester, app, inSheet(find.text('Email')));
      await app.shoot('messages-ask');
      await tap(tester, app, pill('Show them'));
      expect(find.text('Today, emails'), findsOneWidget);
      expect(tester.widget<Text>(all).data, isNot(before));
      await tap(tester, app, button('Previous day'));
      expect(find.text('Today, emails'), findsNothing);
      await tap(tester, app, button('Next day'));
      expect(find.text('Today, emails'), findsOneWidget);
    });

    testWidgets('the manager is led to the failed ones alone', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/messages?show=FAILED');
      expect(tester.widget<CareTabs>(find.byType(CareTabs)).at, 1);
    });

    testWidgets('a day with none, and no connection, each say so', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/messages', email: desk, before: (api) => api.hospital.appointments.clear());
      expect(find.text('Nothing has gone out yet today'), findsOneWidget);
      await app.shoot('messages-none');
      app.line.down = true;
      await tap(tester, app, pill('See yesterday'));
      expect(find.text('The messages could not be loaded'), findsOneWidget);
      app.line.down = false;
      await tap(tester, app, pill('Try again'));
      expect(find.textContaining('Nothing went out on'), findsOneWidget);
    });
  });

  group('the report', () {
    testWidgets('a month beside the month before', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/reports');
      expect(find.text('This week'), findsOneWidget);
      await tap(tester, app, what);
      await tap(tester, app, inSheet(find.text('Month')));
      await tap(tester, app, inSheet(find.byType(CareSwitch)));
      await app.shoot('report-ask');
      await tap(tester, app, pill('Show the report'));
      expect(find.text('This month'), findsOneWidget);
      expect(find.text('Beside the month before'), findsOneWidget);
      await app.shoot('report-compared');
      await tap(tester, app, button('Previous period'));
      expect(find.text('Last month'), findsOneWidget);
    });

    testWidgets('goes back to the first day and no further, and forward to today', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/reports');
      CareIconButton at(String label) => tester.widget<CareIconButton>(button(label));
      expect(at('Next period').onTap, isNull);
      await tap(tester, app, what);
      await tap(tester, app, inSheet(find.text('Year')));
      await tap(tester, app, pill('Show the report'));
      if (today.startsWith('2026')) expect(at('Previous period').onTap, isNull);
    });

    testWidgets('is saved in the downloads as Excel or a PDF, and opens from there', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/reports');
      final asked = phone(tester);
      await tap(tester, app, button('Download the report'));
      await app.shoot('report-download');
      await tester.runAsync(() async {
        await tester.tap(find.text('Excel'));
        for (var i = 0; i < 80 && asked.isEmpty; i++) {
          await tester.pump(const Duration(milliseconds: 50));
          await Future<void>.delayed(const Duration(milliseconds: 100));
        }
      });
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      final saved = asked.single.arguments as Map;
      expect(saved['name'], allOf(startsWith('Atria Weekly report'), endsWith('.xlsx')));
      expect((saved['bytes'] as Uint8List).length, greaterThan(2000));
      expect(find.text('Saved in your downloads.'), findsOneWidget);
      await app.shoot('report-saved');
      await tester.tap(find.text('Open'));
      await tester.pump();
      expect(asked.last.method, 'open');
      expect(find.textContaining('CSV'), findsNothing);
    });

    testWidgets('a unit nobody has booked with, and no connection, each say so', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/reports', before: (api) => api.hospital.appointments.clear());
      expect(find.textContaining('No visits, '), findsOneWidget);
      expect(button('Download the report'), findsNothing);
      await app.shoot('report-none');
      app.line.down = true;
      await tap(tester, app, button('Previous period'));
      expect(find.text('The report could not be loaded'), findsOneWidget);
    });
  });

  group('the audit log', () {
    testWidgets('a visit somebody moved opens from it', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/audit', before: (api) => _moved(api));
      await tap(tester, app, find.text('Moved a visit'));
      expect(find.textContaining('APT-'), findsWidgets);
    });

    testWidgets('is narrowed to one kind, turned page by page, and cleared', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/audit');
      await tap(tester, app, tab('Every action'));
      await tap(tester, app, button('Next page'));
      expect(find.textContaining('11 to 20 of'), findsOneWidget);
      await tap(tester, app, what);
      await tap(tester, app, inSheet(find.text('Only sign-ins')));
      await tap(tester, app, pill('Show the log'));
      expect(find.text('No action matches'), findsOneWidget);
      await app.shoot('audit-no-match');
      await tap(tester, app, pill('Clear the filters'));
      expect(find.textContaining('1 to 10 of'), findsOneWidget);
    });

    testWidgets('a quiet week, and no connection, each say so', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await show(app, '/console/audit');
      for (var i = 0; i < 4; i++) {
        await tap(tester, app, button('Previous week'));
      }
      expect(find.text('Staff moved or cancelled no visit that week'), findsOneWidget);
      await app.shoot('audit-week-none');
      app.line.down = true;
      await tap(tester, app, pill('Back to this week'));
      expect(find.text('The week could not be loaded'), findsOneWidget);
    });
  });
}

/// A visit of the unit's own behind every change in the log.
void _moved(DemoApi api) {
  final visit = api.hospital.appointments.firstWhere((a) => a['clinicId'] == 'u-rhb-medicine');
  visit['appointmentId'] = 'a-4958';
}
