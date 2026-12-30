import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/payment_rules.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart' hide Standing;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'n.fotso@example.com';
const manager = 'r.owona@example.com';
const doctor = 'j.nkoulou@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder inSheet(Finder what) => find.descendant(of: find.byType(CareSheet), matching: what);
Finder button(Pattern label) => find.byWidgetPredicate((w) => w is CareIconButton && w.label.contains(label));
Finder tab(String label) => find.descendant(of: find.byType(CareTabs), matching: find.textContaining(label));

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.ensureVisible(tester.element(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> show(Shown app, String place, {String email = desk, void Function(DemoApi api)? before}) =>
    app.open(place, audience: Audience.staff, email: email, before: before);

void settled(DemoApi api) => api.hospital.takings.waiting.clear();

void main() {
  setUpAll(loadFonts);

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('payments on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, '/console/payments');
      expect(find.text('What you can do'), findsOneWidget);
      await app.shoot('payments-open-$name');
      await tap(tester, app, tab('Taken'));
      expect(find.text('Money taken'), findsOneWidget);
      await app.shoot('payments-taken-$name');
      await tap(tester, app, find.bySemanticsLabel(RegExp('Change what is shown')));
      await app.shoot('payments-ask-$name');
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone']!, words: 1.6);
    await show(app, '/console/payments');
    await app.shoot('payments-open-large');
    await tap(tester, app, tab('Taken'));
    await app.shoot('payments-taken-large');
  });

  testWidgets('checking again settles one the service answers for, and says when it stays', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments');
    expect(tab('To look into 3'), findsOneWidget);
    await tap(tester, app, pill('Check again'));
    expect(find.textContaining('The visit is marked paid.'), findsOneWidget);
    expect(tab('To look into 2'), findsOneWidget);
    await tester.pump(const Duration(seconds: 6));
    await app.settle();
    await tap(tester, app, pill('Check again'));
    expect(find.textContaining('Still no answer'), findsOneWidget);
    expect(tab('To look into 2'), findsOneWidget);
  });

  testWidgets('a payment service that does not answer is said on the page', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments');
    app.line.down = true;
    await tap(tester, app, pill('Check again'));
    expect(find.textContaining('The payment service did not answer'), findsOneWidget);
    expect(tab('To look into 3'), findsOneWidget);
  });

  testWidgets('closing one asks what was found, and never says the visit is paid', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments');
    await tap(tester, app, button('More for'));
    await tap(tester, app, inSheet(find.text('No money taken')));
    await tap(tester, app, pill('Close it'));
    expect(find.text('Say what you found, in a few words.'), findsOneWidget);
    await tester.enterText(inSheet(find.byType(EditableText)), 'The operator has no record of it');
    await tap(tester, app, pill('Close it'));
    expect(find.textContaining('can pay again.'), findsOneWidget);
    expect(tab('To look into 2'), findsOneWidget);
  });

  testWidgets('one paid twice is closed once the money is given back', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments');
    await tap(tester, app, pill('Money given back'));
    await tester.enterText(inSheet(find.byType(EditableText)), 'Cash, signed for');
    await tap(tester, app, pill('Close it'));
    expect(find.textContaining('back.'), findsWidgets);
    expect(find.text('Paid twice'), findsNothing);
  });

  testWidgets('settled, the page opens on what was taken, and says so in the other', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments', before: settled);
    expect(find.text('Money taken'), findsOneWidget);
    await tap(tester, app, tab('To look into'));
    expect(find.text('Every payment is settled'), findsOneWidget);
    await app.shoot('payments-none');
    await tap(tester, app, pill('See what was taken'));
    expect(find.text('Money taken'), findsOneWidget);
  });

  testWidgets('a day with nothing taken offers the way back', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(
      app,
      '/console/payments',
      before: (api) {
        settled(api);
        api.hospital.takings.earlier.clear();
      },
    );
    expect(find.text('No payments taken'), findsOneWidget);
    expect(pill('Back to today'), findsNothing);
    await tap(tester, app, button('The day before'));
    expect(find.text('Yesterday'), findsOneWidget);
    await app.shoot('payments-nothing');
    await tap(tester, app, pill('Back to today'));
    expect(find.text('Today'), findsWidgets);
  });

  testWidgets('what was taken is downloaded, as a PDF or an Excel file', (tester) async {
    final calls = <MethodCall>[];
    const channel = MethodChannel('cm.atria/files');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return call.method == 'save' ? 'content://downloads/1' : true;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments', before: settled);
    await tap(tester, app, button('Download the payments'));
    await app.shoot('payments-download');
    expect(inSheet(find.text('PDF')), findsOneWidget);
    expect(find.textContaining('CSV'), findsNothing);
    await tester.runAsync(() async {
      await tester.tap(inSheet(find.text('Excel')));
      for (var i = 0; i < 40 && calls.isEmpty; i++) {
        await tester.pump(const Duration(milliseconds: 100));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
    });
    await app.settle();
    expect(calls.single.method, 'save');
    expect('${(calls.single.arguments as Map)['name']}', allOf(startsWith('Atria Payments taken'), endsWith('.xlsx')));
  });

  testWidgets("a manager's Needs you has them, and opens the page", (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console', email: manager);
    await tap(tester, app, find.text('3 payments to look into'));
    expect(find.text('What you can do'), findsOneWidget);
  });

  testWidgets('the front desk has them to settle', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console');
    await tap(tester, app, find.textContaining(RegExp(r'^3 payments.* to settle$')));
    if (find.byType(CareSheet).evaluate().isNotEmpty) {
      await app.shoot('payments-settle');
      await tap(tester, app, inSheet(find.text('3 payments to look into')));
    }
    expect(find.text('What you can do'), findsOneWidget);
  });

  testWidgets('a doctor has no payments page', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, '/console/payments', email: doctor);
    expect(find.text('What you can do'), findsNothing);
    expect(find.text('Money taken'), findsNothing);
  });

  test('the sums are the server\'s, by way and together', () {
    final today = ClinicClock.isoDate(DateTime.now());
    Map<String, dynamic> one(String way, String standing) => {
      'paymentId': '$way$standing',
      'method': way,
      'standing': standing,
      'amountMinor': 1500,
      'currency': 'XAF',
      'takenAt': '${today}T08:00:00Z',
    };
    final read = Takings({
      'from': today,
      'to': today,
      'payments': [one('CASH', 'TAKEN'), one('CASH', 'UNDONE'), one('MOBILE_MONEY', 'TAKEN')],
      'totals': [
        {'method': 'CASH', 'currency': 'XAF', 'count': 1, 'amountMinor': 1500},
        {'method': 'MOBILE_MONEY', 'currency': 'XAF', 'count': 1, 'amountMinor': 1500},
      ],
    });
    expect(
      [for (final t in read.totals) (t.label, t.sum.count, t.sum.minor)],
      [('Cash', 1, 1500), ('Mobile money', 1, 1500), ('Together', 2, 3000)],
    );
    expect(read.payments[1].standing, Standing.undone);
    expect(read.payments[1].standing.counted, isFalse);
  });
}
