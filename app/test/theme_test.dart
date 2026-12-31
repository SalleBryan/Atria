import 'package:atria/auth/auth.dart';
import 'package:atria/prefs.dart';
import 'package:atria/theme/look.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:atria/ui/expressive.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

Finder row(String label) => find.widgetWithText(CareRow, label);
Look lookOf(WidgetTester tester) => tester.element(find.byType(Scaffold).first).look;

const patient = [
  '/home',
  '/find-care',
  '/visits',
  '/queue',
  '/account',
  '/account/details',
  '/account/notifications',
  '/account/children',
  '/legal',
];
const staff = [
  '/console',
  '/console/month',
  '/console/year',
  '/console/queue',
  '/console/patients',
  '/console/roster',
  '/console/availability',
  '/console/messages',
  '/console/payments',
  '/console/feedback',
  '/console/reports',
  '/console/audit',
  '/console/account',
];

/// Every colour of words that would be lost on the ground it stands on.
List<String> unread(WidgetTester tester) {
  final look = lookOf(tester);
  return [
    for (final text in tester.widgetList<Text>(find.byType(Text)))
      if (text.style?.color case final Color ink when ink == Look.day.title || ink == Look.day.detail)
        if (look.title != ink && look.detail != ink) '${text.data}',
  ];
}

void main() {
  setUpAll(loadFonts);

  for (final (who, places, audience, email) in [
    ('patient', patient, Audience.patient, 'amina@example.com'),
    ('manager', staff, Audience.staff, 'm.tabe@example.com'),
  ]) {
    testWidgets('every page of a $who is dark in the dark', (tester) async {
      tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
      final app = Shown(tester, sizes['phone']!);
      await app.open(places.first, audience: audience, email: email);
      for (final place in places) {
        await app.go(place);
        expect(lookOf(tester).ground, Look.night.ground, reason: place);
        expect(unread(tester), isEmpty, reason: place);
        await app.shoot('dark-$who${place.replaceAll('/', '-')}');
      }
    });
  }

  testWidgets('light, dark or the device, chosen in Account and kept', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    expect(lookOf(tester).ground, Look.day.ground);
    final theme = row('Theme');
    expect(find.descendant(of: theme, matching: find.text('As the device')), findsOneWidget);
    await tester.ensureVisible(theme);
    await app.settle();
    await tester.tap(theme);
    await app.settle();
    await app.shoot('theme-ask');
    await tester.tap(row('Dark'));
    await app.settle();
    expect(lookOf(tester).ground, Look.night.ground);
    expect(find.descendant(of: row('Theme'), matching: find.text('Dark')), findsOneWidget);
    // The device's own change no longer matters.
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.light;
    await app.settle();
    expect(lookOf(tester).ground, Look.night.ground);
  });

  testWidgets('it can be chosen before signing in, and the tour keeps its own colours', (tester) async {
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    final app = Shown(tester, sizes['fold-closed']!);
    await app.firstLaunch();
    expect(find.byType(Theme).evaluate().map((e) => e.look.ground), isNotEmpty);
    await app.go('/sign-in');
    expect(lookOf(tester).ground, Look.night.ground);
    await app.shoot('dark-sign-in');
    await tester.tap(find.bySemanticsLabel('Language and theme'));
    await app.settle();
    await tester.tap(find.widgetWithText(CareChoice, 'Light').last);
    await app.settle();
    expect(lookOf(tester).ground, Look.day.ground);
  });

  testWidgets('a confirmation is read in the dark as well', (tester) async {
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    say(tester.element(find.byType(CareRow).first), 'Saved in your downloads.');
    await app.settle();
    final words = tester.renderObject<RenderParagraph>(
      find.descendant(of: find.text('Saved in your downloads.'), matching: find.byType(RichText)),
    );
    expect(words.text.style!.color!.computeLuminance(), greaterThan(.8));
  });

  test('a choice is told once, and only when it is another', () {
    final prefs = AppPrefs();
    var told = 0;
    prefs.addListener(() => told++);
    prefs.theme = ThemeMode.system;
    prefs.theme = ThemeMode.dark;
    expect((prefs.theme, told), (ThemeMode.dark, 1));
  });
}
