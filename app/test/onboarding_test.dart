import 'package:atria/prefs.dart';
import 'package:atria/screens/onboarding.dart';
import 'package:atria/screens/onboarding_scenes.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// The landing page as a tour, at every size and on its side.
void main() {
  setUpAll(loadFonts);

  const titles = [
    'Care that keeps time with you.',
    'Three ways to be seen.',
    'Find care.',
    'Book, or join the queue.',
    'Be reminded.',
    'Who sees what, in plain words.',
  ];

  for (final MapEntry(key: name, value: size) in {
    ...sizes,
    'phone-side': const Size(844, 390),
    'tablet-side': const Size(1280, 800),
  }.entries) {
    testWidgets('the whole tour on $name', (tester) async {
      final app = Shown(tester, size);
      await app.firstLaunch();
      for (final (i, title) in titles.indexed) {
        expect(find.bySemanticsLabel(title), findsOneWidget);
        expect(find.text('I already have an account'), findsOneWidget, reason: 'on every page');
        // Each picture has acted out its part by then.
        await app.settle();
        await app.shoot('tour-$i-$name');
        if (i < titles.length - 1) {
          await tester.tap(find.text('Next'));
          await app.settle();
        }
      }
      expect(find.text('Next'), findsNothing);
      await tester.tap(find.text('Create an account'));
      await app.settle();
      expect(find.byType(OnboardingScreen), findsNothing);
    });
  }

  testWidgets('it is swiped, and Back goes to the page before', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.firstLaunch();
    await tester.fling(find.byType(PageView), const Offset(-300, 0), 1200, warnIfMissed: false);
    await app.settle();
    expect(find.byType(WaysCard), findsOneWidget);
    await tester.tap(find.text('Procedure'));
    await app.settle();
    await tester.pump(const Duration(seconds: 10));
    await app.settle();
    await app.shoot('tour-way-chosen');
    expect(find.text('You said you will be there'), findsOneWidget, reason: 'a way that was chosen stays');
    await tester.binding.handlePopRoute();
    await app.settle();
    expect(find.bySemanticsLabel(titles.first), findsOneWidget);
  });

  testWidgets('between two of its pages the phone stays where it is', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.firstLaunch();
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('Next'));
      await app.settle();
    }
    final before = tester.getRect(find.byType(PhoneBody));
    final finger = await tester.startGesture(const Offset(300, 700));
    await finger.moveBy(const Offset(-30, 0));
    await finger.moveBy(const Offset(-170, 0));
    await tester.pump();
    final now = tester.getRect(find.byType(PhoneBody));
    expect(now.size, before.size);
    expect(now.left, before.left);
    expect(now.top, closeTo(before.top, 8), reason: 'it only floats');
    await app.shoot('tour-between');
    await finger.up();
    await app.settle();
  });

  testWidgets('one shape becomes the next under the finger', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.firstLaunch();
    for (final page in [0, 1, 4]) {
      while (tester.widget<PageView>(find.byType(PageView)).controller!.page!.round() < page) {
        await tester.tap(find.text('Next'));
        await app.settle();
      }
      final finger = await tester.startGesture(const Offset(300, 250));
      await finger.moveBy(const Offset(-30, 0));
      for (final (i, by) in [90.0, 90.0, 90.0].indexed) {
        await finger.moveBy(Offset(-by, 0));
        await tester.pump(const Duration(milliseconds: 40));
        await app.shoot('tour-turn-$page-$i');
      }
      expect(tester.takeException(), isNull);
      await finger.up();
      await app.settle();
    }
    expect(find.text('Create an account'), findsOneWidget, reason: 'the pictures can be swiped too');
  });

  testWidgets('Skip goes to the last page, and leaving is remembered', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    final prefs = AppPrefs(onboarded: false);
    await app.firstLaunch(prefs: prefs);
    await tester.tap(find.text('Skip'));
    await app.settle();
    expect(find.text('Create an account'), findsOneWidget);
    await tester.tap(find.text('I already have an account'));
    await app.settle();
    expect(prefs.onboarded, isTrue);
  });

  testWidgets('larger words still fit', (tester) async {
    for (final (name, size) in [('small', sizes['phone-small']!), ('fold', sizes['fold-closed']!)]) {
      final app = Shown(tester, size, words: 1.6);
      await app.firstLaunch();
      await app.shoot('tour-large-$name');
      await tester.tap(find.text('Skip'));
      await app.settle();
      await app.shoot('tour-large-last-$name');
      await tester.pumpWidget(const SizedBox.shrink());
    }
  });
}
