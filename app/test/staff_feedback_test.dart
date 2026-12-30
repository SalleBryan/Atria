import 'package:atria/auth/auth.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

const desk = 'n.fotso@example.com';
const manager = 'r.owona@example.com';
const doctor = 'j.nkoulou@example.com';

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder tab(String label) => find.descendant(of: find.byType(CareTabs), matching: find.textContaining(label));
Finder inSheet(Finder what) => find.descendant(of: find.byType(CareSheet), matching: what);

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.ensureVisible(tester.element(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> show(Shown app, {String email = manager, void Function(DemoApi api)? before}) =>
    app.open('/console/feedback', audience: Audience.staff, email: email, before: before);

void main() {
  setUpAll(loadFonts);

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('what patients say of a unit, on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app);
      expect(find.text('88%'), findsOneWidget);
      expect(find.text('Average scores'), findsOneWidget);
      await app.shoot('feedback-$name');
      await tap(tester, app, tab('Doctors'));
      expect(find.textContaining('would come back'), findsWidgets);
      await app.shoot('feedback-doctors-$name');
    });

    testWidgets('what patients say of a doctor, on $name', (tester) async {
      final app = Shown(tester, size);
      await show(app, email: doctor);
      expect(find.text('Everybody was kind to my mother.'), findsOneWidget);
      expect(find.text('I looked into it'), findsNothing);
      expect(find.text('Doctors'), findsNothing);
      await app.shoot('feedback-own-$name');
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 1.6);
    await show(app);
    await app.shoot('feedback-large');
    await tap(tester, app, tab('Doctors'));
    await app.shoot('feedback-doctors-large');
  });

  testWidgets('a concern names its visit, and is looked into once', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app);
    expect(tab('Concerns 2'), findsOneWidget);
    await tap(tester, app, pill('I looked into it'));
    expect(tab('Concerns 1'), findsOneWidget);
    expect(find.text('Looked into'), findsOneWidget);
    expect(pill('I looked into it'), findsOneWidget);
    await tap(tester, app, pill('Open the visit'));
    expect(find.textContaining('APT-'), findsWidgets);
  });

  testWidgets('while few have answered there is no average, for anybody', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, before: (api) => api.hospital.said.answers = 3);
    expect(find.text('3'), findsOneWidget);
    expect(find.textContaining('Averages appear from 5 answers.'), findsOneWidget);
    expect(find.text('Average scores'), findsNothing);
    expect(find.text('No concerns'), findsOneWidget);
    await app.shoot('feedback-few');
    await tap(tester, app, tab('Doctors'));
    expect(find.textContaining('1 answer so far.'), findsWidgets);
    expect(find.textContaining('%'), findsNothing);
  });

  testWidgets('a doctor whose answers are few is told why there is no comment', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, email: doctor, before: (api) => api.hospital.said.answers = 3);
    expect(find.textContaining('nobody can tell who wrote one'), findsOneWidget);
  });

  testWidgets('nobody has answered yet, and a longer time can be looked at', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, before: (api) => api.hospital.said.answers = 0);
    expect(find.text('Nobody has answered yet'), findsOneWidget);
    await app.shoot('feedback-none');
    await tap(tester, app, pill('Look at the last 12 months'));
    expect(find.text('Last 12 months'), findsOneWidget);
    expect(pill('Look at the last 12 months'), findsNothing);
  });

  testWidgets('the period is chosen in one place', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app);
    await tap(tester, app, find.bySemanticsLabel(RegExp('Change what is shown')));
    await app.shoot('feedback-ask');
    await tap(tester, app, inSheet(find.text('Last 30 days')));
    expect(find.text('Last 30 days'), findsOneWidget);
  });

  testWidgets('the front desk has no such page', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await show(app, email: desk);
    expect(find.text('What patients say'), findsNothing);
  });
}
