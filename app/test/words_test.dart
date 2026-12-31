import 'dart:convert';
import 'dart:io';

import 'package:atria/auth/auth.dart';
import 'package:atria/l10n/words.dart';
import 'package:atria/patient/data.dart';
import 'package:atria/staff/day_rules.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';
import 'support/staff_day.dart';

Map<String, String> table(String code) =>
    (jsonDecode(File('assets/l10n/$code.json').readAsStringSync()) as Map).cast<String, String>();

final _literal = RegExp(r"""\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")""");

/// Every sentence written inside tr(...), its pieces joined as Dart joins them.
Iterable<String> sentences() sync* {
  for (final file in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (!file.path.endsWith('.dart')) continue;
    final code = file.readAsStringSync();
    for (final call in RegExp(r'\b(?:tr|kept)\(').allMatches(code)) {
      final words = StringBuffer();
      var at = call.end;
      for (var m = _literal.matchAsPrefix(code, at); m != null; m = _literal.matchAsPrefix(code, at)) {
        words.write((m[1] ?? m[2]!).replaceAllMapped(RegExp(r'\\(.)'), (e) => e[1] == 'n' ? '\n' : e[1]!));
        at = m.end;
      }
      if (words.isNotEmpty) yield '$words';
    }
  }
}

/// Words that no French sentence holds: one on a page skipped the tables.
final _english = RegExp(
  r'(?<![a-zà-ÿ])(the|and|of|with|is|are|was|doctors?|to|at|from|you|your|days?|today|weeks?|months?|years?|hours?|children|child|people|other|more|late|early|now|all|none|by|not|yet|booked|full|free|working)(?![a-zà-ÿ])',
  caseSensitive: false,
);

/// What the hospital wrote itself: names of units and of kinds of visit, and patients' own words.
final _theirs = RegExp(r'Department|Clinic|Unit\b|consultation|From the main gate|Patient asked', caseSensitive: false);

Iterable<String> leftInEnglish(WidgetTester tester) => tester
    .widgetList<RichText>(find.byType(RichText))
    .map((w) => w.text.toPlainText())
    .where((s) => _english.hasMatch(s) && !_theirs.hasMatch(s));

Set<String> holes(String words) => {for (final m in RegExp(r'\{(\d+|\{\w+\})\}').allMatches(words)) m[0]!};

const patient = [
  '/home',
  '/find-care',
  '/visits',
  '/queue',
  '/account',
  '/account/details',
  '/account/notifications',
  '/account/children',
  '/account/units',
  '/legal',
];
const staff = [
  '/console',
  '/console/queue',
  '/console/book',
  '/console/patients',
  '/console/week',
  '/console/month',
  '/console/year',
  '/console/roster',
  '/console/availability',
  '/console/messages',
  '/console/payments',
  '/console/feedback',
  '/console/reports',
  '/console/audit',
  '/console/account',
  '/console/account/role',
];

Future<void> choose(WidgetTester tester, Shown app, String language) async {
  final row = find.ancestor(of: find.text(Reading.language.name), matching: find.byType(CareRow));
  await tester.ensureVisible(row.first);
  await app.settle();
  await tester.tap(row.first);
  await app.settle();
  await tester.tap(find.widgetWithText(CareRow, language).last);
  await app.settle();
}

void main() {
  setUpAll(loadFonts);

  for (final code in ['fr', 'pcm']) {
    test('every sentence of the app is in $code, with nothing left out of it', () {
      final words = table(code);
      final all = sentences().toSet();
      expect(all.length, greaterThan(2000));
      expect(all.where((s) => !words.containsKey(s)).toList(), isEmpty);
      for (final MapEntry(key: english, value: said) in words.entries) {
        expect(holes(english).containsAll(holes(said)), isTrue, reason: '$english: $said');
        expect(said, isNot(matches(RegExp('[\u2013\u2014\u2192]'))), reason: english);
        expect(said.trim(), isNotEmpty, reason: english);
      }
    });

    for (final (who, places, audience, email) in [
      ('patient', patient, Audience.patient, 'amina@example.com'),
      ('manager', staff, Audience.staff, 'm.tabe@example.com'),
      ('receptionist', staff.sublist(0, 9), Audience.staff, 'k.ngassa@example.com'),
      ('doctor', staff.sublist(0, 9), Audience.staff, 'j.nkoulou@example.com'),
    ]) {
      testWidgets('the pages of a $who fit, and lack no word, in $code', (tester) async {
        final (lacking, mixed) = (<String>{}, <String>{});
        Reading.lacking = lacking.add;
        addTearDown(() => Reading.lacking = null);
        Reading.hold(Language.of(code)!, jsonEncode(table(code)));
        final app = Shown(tester, sizes['fold-closed']!);
        await app.open(places.first, audience: audience, email: email, before: (_) => app.auth.profile.language = code);
        expect(Reading.language.code, code);
        for (final place in places) {
          await app.go(place);
          if (code == 'fr' && place != '/legal') {
            mixed.addAll(leftInEnglish(tester).map((s) => '$place: $s'));
          }
          await app.shoot('$code-$who${place.replaceAll('/', '-')}');
        }
        expect(mixed, isEmpty);
        final said = table(code).values.toSet();
        expect(lacking.difference(said), isEmpty);
      });
    }
  }

  testWidgets('one visit at the desk lacks no word in French', (tester) async {
    final lacking = <String>{};
    Reading.lacking = lacking.add;
    addTearDown(() => Reading.lacking = null);
    Reading.hold(Language.fr, jsonEncode(table('fr')));
    final app = Shown(tester, sizes['fold-closed']!);
    await app.open(
      '/console/visits/next',
      audience: Audience.staff,
      email: 'n.fotso@example.com',
      before: (api) {
        app.auth.profile.language = 'fr';
        aDay(api);
      },
    );
    await app.shoot('fr-visit-next');
    await app.go('/console/visits/waiting');
    await app.shoot('fr-visit-waiting');
    expect(lacking.difference(table('fr').values.toSet()), isEmpty);
  });

  testWidgets('a language chosen in Account is read at once, and kept by the account', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    await choose(tester, app, 'Français');
    expect(Reading.language, Language.fr);
    expect(find.text('Langue'), findsOneWidget);
    expect(find.text('Language'), findsNothing);
    expect(app.auth.profile.language, 'fr');
    await app.go('/home');
    expect(find.text('Next visit'), findsNothing);
    await app.go('/account');
    await choose(tester, app, 'English');
    expect(find.text('Language'), findsOneWidget);
    expect(app.auth.profile.language, 'en');
  });

  testWidgets('it can be chosen before signing in, behind the sheet', (tester) async {
    final app = Shown(tester, sizes['fold-closed']!);
    await app.firstLaunch();
    await tester.tap(find.bySemanticsLabel('Language and theme'));
    await app.settle();
    await tester.tap(find.widgetWithText(CareChoice, 'Français'));
    await app.settle();
    expect(find.text('Langue et thème'), findsOneWidget);
    await app.shoot('fr-look');
    await tester.tap(find.widgetWithText(CarePill, 'Fermer'));
    await app.settle();
    await app.shoot('fr-tour');
  });

  test('dates, counts and holes follow the language', () {
    addTearDown(() => Reading.language = Language.en);
    final day = DateTime.utc(2027, 1, 7, 9);
    expect(count(0, 'visit'), '0 visits');
    Reading.hold(Language.fr, jsonEncode(table('fr')));
    Reading.language = Language.fr;
    expect(count(0, 'visit'), '0 visite');
    expect(count(3, 'visit'), '3 visites');
    expect(ClinicClock.long(day), startsWith('Jeudi 7 janvier 2027'));
    expect(tr('{0} to {1}', ['08:00', '12:00']), '08:00 à 12:00');
  });
}
