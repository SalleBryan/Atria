import 'dart:convert';
import 'dart:io';

import 'package:atria/api/api.dart';
import 'package:atria/screens/account.dart';
import 'package:atria/screens/account_changes.dart';
import 'package:atria/screens/sign_in.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_form.dart';
import 'package:atria/ui/care_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// Account at every size: the list, each part of it, and the pop-ups that
/// change what it holds.
void main() {
  setUpAll(loadFonts);

  Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
    await tester.ensureVisible(what.first);
    await app.settle();
    await tester.tap(what.first);
    await app.settle();
  }

  Finder pill(String label) => find.byWidgetPredicate((w) => w is CarePill && w.label == label);
  Finder change(String what) => find.bySemanticsLabel('Change your $what');

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('every part of it fits on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/account');
      final tablet = size.width >= 768;
      expect(find.text('Amina Ngo'), findsWidgets);
      expect(find.text('Sign out'), findsOneWidget);
      // On a tablet the first part is open beside the list already.
      expect(find.text('Date of birth'), tablet ? findsOneWidget : findsNothing);
      await app.shoot('account-$name');
      for (final part in AccountSection.values) {
        await app.go('/account/${part.name}');
        expect(find.byType(AccountPartScreen), tablet ? findsNothing : findsOneWidget);
        await app.shoot('account-${part.name}-$name');
      }
      await app.go('/legal?doc=privacy');
      expect(find.text('In short', skipOffstage: false), findsOneWidget);
      await app.shoot('account-legal-$name');
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('larger words still fit a small phone', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 1.6);
    await app.open('/account');
    await app.shoot('account-large');
    for (final part in AccountSection.values) {
      await app.go('/account/${part.name}');
      await app.shoot('account-${part.name}-large');
    }
    await app.go('/account/details');
    await tap(tester, app, change('name'));
    await app.shoot('account-name-large');
    expect(tester.takeException(), isNull);
  });

  testWidgets('each part opens on a phone and leads back', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    await tap(tester, app, find.text('Personal details'));
    expect(find.byType(AccountPartScreen), findsOneWidget);
    await tap(tester, app, find.bySemanticsLabel('Back to your account'));
    expect(find.byType(AccountPartScreen), findsNothing);
    expect(find.text('Notifications'), findsOneWidget);
  });

  testWidgets('nothing on it greets anybody', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    expect(find.textContaining(RegExp('welcome|hello|good morning', caseSensitive: false)), findsNothing);
  });

  group('changing what it holds', () {
    testWidgets('a name, which the list then shows', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/details');
      await tap(tester, app, change('name'));
      await tester.enterText(find.byType(TextField).at(0), '');
      await tap(tester, app, pill('Save'));
      expect(find.text('Enter your given name.'), findsOneWidget);
      await app.shoot('account-name-wrong');
      await tester.enterText(find.byType(TextField).at(0), 'Aminatou');
      await app.settle();
      expect(find.text('Enter your given name.'), findsNothing);
      await tap(tester, app, pill('Save'));
      expect(find.text('Aminatou Ngo'), findsOneWidget);
      expect(find.text('Your name is saved. The front desk sees it too.'), findsOneWidget);
    });

    testWidgets('a date of birth, typed or chosen', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/details');
      await tap(tester, app, change('date of birth'));
      await tester.enterText(find.byType(TextField), '31/02/1990');
      await tap(tester, app, pill('Save'));
      expect(find.textContaining('Enter your date of birth as day'), findsOneWidget);
      await tap(tester, app, find.bySemanticsLabel('Choose from a calendar'));
      expect(find.byType(DatePickerDialog), findsOneWidget);
      await app.shoot('account-calendar');
      await tester.tap(find.text('Cancel'));
      await app.settle();
      await tester.enterText(find.byType(TextField), '02041990');
      await tap(tester, app, pill('Save'));
      expect(find.textContaining('2 April 1990'), findsOneWidget);
    });

    testWidgets('a refusal says why and keeps what was typed', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/details');
      await tap(tester, app, change('name'));
      await tester.enterText(find.byType(TextField).at(1), 'Ngono');
      app.line.refusals.add(ApiError(0, 'No connection. Check your network and try again.'));
      await tap(tester, app, pill('Save'));
      expect(find.byType(CareNotice), findsOneWidget);
      expect(find.text('Ngono'), findsOneWidget);
      await tap(tester, app, pill('Save'));
      expect(find.text('Amina Ngono'), findsOneWidget);
    });

    testWidgets('a confirmed mobile changes only by a code to the new one', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/details');
      expect(find.text('Verified'), findsOneWidget);
      await tap(tester, app, change('mobile'));
      await tester.enterText(find.byType(TextField), '677123456');
      await tap(tester, app, pill('Save'));
      // Asked first: every text costs the hospital money.
      expect(find.text('Send the code'), findsOneWidget);
      expect(app.auth.profile.phone, '+237670000142');
      await tap(tester, app, pill('Send the code'));
      expect(find.byType(CareCode), findsOneWidget);
      expect(find.textContaining('New code in'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '000000');
      await app.settle();
      expect(find.text('That is not the code. You have 4 tries left.'), findsOneWidget);
      await app.shoot('account-code');
      await tester.enterText(find.byType(TextField), '482913');
      await app.settle();
      expect(app.auth.profile.phone, '+237677123456');
      expect(find.text('Your mobile number is confirmed.'), findsOneWidget);
      expect(find.text(maskedPhone('+237677123456')), findsOneWidget);
    });

    testWidgets('a mobile not confirmed yet is saved at once, and can be confirmed', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/details');
      app.auth.profile.verified = false;
      await app.go('/account');
      await app.go('/account/details');
      await tap(tester, app, change('name'));
      await tap(tester, app, pill('Save'));
      expect(find.text('Not verified yet'), findsOneWidget);
      await app.shoot('account-unverified');
      await tap(tester, app, pill('Confirm this number'));
      app.line.refusals.add(ApiError(409, 'no', 'CONFLICT', {'rule': 'TOO_MANY_TODAY'}));
      await tap(tester, app, pill('Send the code'));
      expect(find.textContaining('No more codes can be sent today'), findsOneWidget);
      await tap(tester, app, pill('Not now'));
      await tap(tester, app, change('mobile'));
      await tester.enterText(find.byType(TextField), '12');
      await tap(tester, app, pill('Save'));
      expect(find.textContaining('Enter a Cameroonian mobile number'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '6 99 11 22 33');
      await tap(tester, app, pill('Save'));
      expect(app.auth.profile.phone, '+237699112233');
      expect(find.text(maskedPhone('+237699112233')), findsOneWidget);
    });

    testWidgets('the language messages come in', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account');
      await tap(tester, app, find.text('Language of messages'));
      await app.shoot('account-language');
      await tap(tester, app, find.text('Français'));
      await tap(tester, app, pill('Save'));
      expect(app.auth.profile.language, 'fr');
      expect(find.text('Your messages now come in Français.'), findsOneWidget);
    });
  });

  testWidgets('a connection lost for a moment signs nobody out', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account/details');
    await tap(tester, app, change('name'));
    app.line.noMe = 1;
    await tap(tester, app, pill('Save'));
    expect(find.byType(SignInScreen), findsNothing);
    expect(find.byType(AccountPartScreen), findsOneWidget);
  });

  group('notifications', () {
    testWidgets('show the next text as it will arrive', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/notifications');
      expect(find.textContaining('Atria reminder: appointment'), findsOneWidget);
    });

    testWidgets('say so when no reminder is planned', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open(
        '/account/notifications',
        before: (api) => api.hospital.appointments.removeWhere((a) => a['patientProfileId'] == 'pp-preview'),
      );
      expect(find.text('No reminder is planned'), findsOneWidget);
      await app.shoot('account-no-reminder');
      await tap(tester, app, pill('Find care'));
      expect(find.byType(AccountPartScreen), findsNothing);
    });

    testWidgets('can be read again when they could not be', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      app.line.down = true;
      await app.open('/account/notifications');
      expect(find.text('This could not be read'), findsOneWidget);
      app.line.down = false;
      await tap(tester, app, pill('Try again'));
      expect(find.text('SMS reminders'), findsOneWidget);
    });
  });

  group('units', () {
    testWidgets('choosing one shows where it is', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/units');
      final names = [for (final c in app.api.hospital.clinics) '${c['name']}'];
      await tap(tester, app, find.widgetWithText(CareRow, names[1]));
      expect(find.widgetWithText(CareCard, 'Directions to the hospital'), findsOneWidget);
      expect(find.text(names[1]), findsAtLeast(2));
    });

    testWidgets('say so when none are listed', (tester) async {
      final app = Shown(tester, sizes['phone']!);
      await app.open('/account/units', before: (api) => api.hospital.clinics.clear());
      expect(find.text('No units are listed yet'), findsOneWidget);
      await app.shoot('account-no-units');
    });
  });

  testWidgets('signing out asks where', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    await tap(tester, app, find.text('Sign out'));
    await app.shoot('account-sign-out');
    await tap(tester, app, find.text('This device'));
    expect(find.byType(SignInScreen), findsOneWidget);
  });

  testWidgets('deleting says what happens, and signs out', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account/details');
    await tap(tester, app, find.text('Delete your account'));
    expect(find.textContaining('within 30 days'), findsOneWidget);
    await app.shoot('account-delete');
    await tap(tester, app, pill('Keep my account'));
    expect(app.auth.profile.deletion, isNull);
    await tap(tester, app, find.text('Delete your account'));
    await tap(tester, app, pill('Delete my account'));
    expect(app.auth.profile.deletion, isNotNull);
    expect(find.byType(SignInScreen), findsOneWidget);
  });

  testWidgets('the terms and the privacy notice open part by part', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account');
    await tap(tester, app, find.text('Terms and privacy'));
    expect(find.text('What Atria is'), findsOneWidget);
    await tap(tester, app, find.text('Privacy notice'));
    await tap(tester, app, find.text('Why we use it'));
    expect(find.text('To create your account and keep it safe.'), findsOneWidget);
    expect(find.text('To be completed'), findsOneWidget);
    await app.shoot('account-legal-open');
    expect(find.textContaining('{{'), findsNothing);
  });

  test('the legal text is the same as the web has', () {
    final web = File('../web/src/i18n/locales/en/legal.json').readAsStringSync();
    expect(jsonDecode(File('assets/legal/en.json').readAsStringSync()), jsonDecode(web));
  });

  test('a mobile is shown with its middle hidden', () {
    expect(maskedPhone('+237670000142').replaceAll('\u00A0', ' '), '+237 6 70 •• •• 42');
    expect(maskedPhone(null), 'Not given');
    expect(localMobile('+237670000142'), '6 70 00 01 42');
  });
}
