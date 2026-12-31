import 'package:atria/auth/auth.dart';
import 'package:atria/prefs.dart';
import 'package:atria/screens/finish_account.dart';
import 'package:atria/screens/home.dart';
import 'package:atria/screens/passwords.dart';
import 'package:atria/screens/sign_in.dart';
import 'package:atria/screens/sign_up.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/entry.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// Every page on the way in, at every size: signing in, creating an account,
/// a forgotten password, and what comes before Home.
void main() {
  setUpAll(loadFonts);

  final fields = find.byType(TextField);
  Finder pill(String label) => find.byWidgetPredicate((w) => w is CarePill && w.label == label);

  Future<Shown> signedOut(WidgetTester tester, Size size, String place, {double words = 1}) async {
    final app = Shown(tester, size, words: words);
    await app.firstLaunch(prefs: AppPrefs(onboarded: true));
    await app.go(place);
    return app;
  }

  Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
    await tester.ensureVisible(what.first);
    await app.settle();
    await tester.tap(what.first);
    await app.settle();
  }

  Future<void> next(WidgetTester tester, Shown app) => tap(tester, app, find.byType(CareGo));

  Future<void> signUpTo(WidgetTester tester, Shown app, int step, {String email = 'brice@example.com'}) async {
    await tester.enterText(fields.at(0), 'Brice');
    await tester.enterText(fields.at(1), 'Tagne');
    await tester.enterText(fields.at(2), '02041990');
    await next(tester, app);
    if (step == 1) return;
    await tester.enterText(fields.at(0), email);
    await tester.enterText(fields.at(1), '670000177');
    await next(tester, app);
    if (step == 2) return;
    await tester.enterText(fields.at(0), 'Hill-Clinic-2026');
    await tester.enterText(fields.at(1), 'Hill-Clinic-2026');
    await tap(tester, app, find.textContaining('I agree'));
    await next(tester, app);
  }

  for (final (name, size, words) in [
    for (final MapEntry(:key, :value) in sizes.entries) (key, value, 1.0),
    ('tablet-side', const Size(1366, 1024), 1.0),
    ('large', sizes['phone-small']!, 1.6),
  ]) {
    testWidgets('every page on the way in fits on $name', (tester) async {
      final app = await signedOut(tester, size, '/sign-in', words: words);
      await app.shoot('entry-sign-in-$name');
      await app.go('/staff/sign-in');
      await app.shoot('entry-staff-$name');
      await app.go('/create-account');
      await app.shoot('entry-create-$name');
      await signUpTo(tester, app, 2);
      await app.shoot('entry-password-$name');
      await app.go('/verify-email?email=amina.ngo@example.com');
      await app.shoot('entry-verify-$name');
      await app.go('/forgot-password');
      await app.shoot('entry-forgot-$name');
      expect(tester.takeException(), isNull);
      expect(find.textContaining(RegExp('welcome|hello', caseSensitive: false)), findsNothing);
    });
  }

  testWidgets('a wrong password says so, and the button opens again', (tester) async {
    final app = await signedOut(tester, sizes['phone']!, '/sign-in');
    await tester.enterText(fields.at(0), 'amina@example.com');
    await tester.enterText(fields.at(1), 'wrong');
    await next(tester, app);
    expect(find.text('That email and password do not match.'), findsOneWidget);
    await app.shoot('entry-sign-in-wrong');
    await tester.enterText(fields.at(1), 'right');
    await tester.pump();
    expect(find.text('That email and password do not match.'), findsNothing);
    await next(tester, app);
    expect(find.byType(HomeScreen), findsOneWidget);
  });

  testWidgets('a field says what is wrong once it has been left', (tester) async {
    final app = await signedOut(tester, sizes['phone']!, '/sign-in');
    await tester.tap(fields.at(0));
    await tester.enterText(fields.at(0), 'amina');
    await app.settle();
    expect(find.textContaining('Enter a full email address'), findsNothing);
    await tester.tap(fields.at(1));
    await app.settle();
    expect(find.textContaining('Enter a full email address'), findsOneWidget);
    await tester.enterText(fields.at(0), 'amina@example.com');
    await app.settle();
    expect(find.textContaining('Enter a full email address'), findsNothing);
  });

  group('creating an account', () {
    testWidgets('ends on Home, once the email is confirmed', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/create-account');
      await signUpTo(tester, app, 3);
      expect(find.byType(VerifyEmailScreen), findsOneWidget);
      expect(find.textContaining('New code in'), findsOneWidget);
      await tester.enterText(fields, '111111');
      await app.settle();
      expect(find.textContaining('That code is not right'), findsOneWidget);
      await app.shoot('entry-verify-wrong');
      await tester.enterText(fields, DemoCode.right);
      await app.settle();
      await app.settle();
      expect(find.byType(HomeScreen), findsOneWidget);
      expect(app.auth.profile.givenName, 'Brice');
    });

    testWidgets('with a hospital code says which hospital it is, and carries the code', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/create-account');
      await tester.enterText(fields.at(0), 'Brice');
      await tester.enterText(fields.at(1), 'Tagne');
      await tester.enterText(fields.at(2), '02041990');
      await tap(tester, app, find.text('I have a hospital code'));
      await tester.enterText(fields.at(3), 'nobodys1');
      await next(tester, app);
      expect(find.text('No hospital has this code'), findsOneWidget);
      expect(find.text('Step 1 of 3'), findsOneWidget);
      await app.shoot('entry-code-wrong');
      // The whole link is as good as the code in it.
      await tester.enterText(fields.at(3), 'https://atria.example/join/k7xq-m2pa');
      await next(tester, app);
      expect(find.text('Step 2 of 3'), findsOneWidget);
      expect(find.text('Your account will be with Practice Hospital.'), findsOneWidget);
      await app.shoot('entry-code');
      await tester.enterText(fields.at(0), 'brice@example.com');
      await tester.enterText(fields.at(1), '670000177');
      await next(tester, app);
      await tester.enterText(fields.at(0), 'Hill-Clinic-2026');
      await tester.enterText(fields.at(1), 'Hill-Clinic-2026');
      await tap(tester, app, find.textContaining('I agree'));
      await next(tester, app);
      expect(app.auth.pendingFor('brice@example.com')?.hospitalCode, 'K7XQM2PA');
    });

    testWidgets('keeps what was typed, a step back and forth', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/create-account');
      await signUpTo(tester, app, 1);
      expect(find.text('Step 2 of 3'), findsOneWidget);
      await tap(tester, app, find.bySemanticsLabel('Back to the step before'));
      expect(find.text('Tagne'), findsOneWidget);
      // The phone's own way back goes a step at a time too.
      await next(tester, app);
      await tester.binding.handlePopRoute();
      await app.settle();
      expect(find.text('Step 1 of 3'), findsOneWidget);
    });

    testWidgets('an email that is taken is mended where it was typed', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/create-account');
      await signUpTo(tester, app, 3, email: 'taken@example.com');
      expect(find.text('Step 2 of 3'), findsOneWidget);
      expect(find.textContaining('An account already uses that email'), findsOneWidget);
      await app.shoot('entry-taken');
      await tester.enterText(fields.at(0), 'brice@example.com');
      await next(tester, app);
      await next(tester, app);
      expect(find.byType(VerifyEmailScreen), findsOneWidget);
      await tap(tester, app, find.text('Change the email'));
      expect(find.text('How to reach you'), findsOneWidget);
    });

    testWidgets('the terms are read over the form', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/create-account');
      await signUpTo(tester, app, 2);
      await tester.enterText(fields.at(0), 'Hill-Clinic-2026');
      await tap(tester, app, find.text('Read the terms and privacy notice'));
      expect(find.text('What Atria is'), findsOneWidget);
      await tap(tester, app, find.bySemanticsLabel('Back'));
      expect(find.text('Choose a password'), findsOneWidget);
      await next(tester, app);
      expect(find.text('Agree to the terms to create an account'), findsOneWidget);
      expect(find.text('Meet every rule below'), findsNothing);
      await app.shoot('entry-terms');
    });
  });

  group('a forgotten password', () {
    testWidgets('is changed with the code, and signs in', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/sign-in');
      await tester.enterText(fields.at(0), 'amina@example.com');
      await tap(tester, app, find.text('Forgot password?'));
      // The email goes along, so it is not typed twice.
      expect(find.text('amina@example.com'), findsOneWidget);
      await next(tester, app);
      expect(find.text('Enter the code'), findsOneWidget);
      await app.shoot('entry-reset-code');
      await tester.enterText(fields, '111111');
      await app.settle();
      await tester.enterText(fields.at(0), 'Hill-Clinic-2026');
      await tester.enterText(fields.at(1), 'Hill-Clinic-2026');
      await app.shoot('entry-reset-password');
      await next(tester, app);
      // The code was refused, not the password, which is kept.
      expect(find.text('Enter the code'), findsOneWidget);
      expect(find.textContaining('That code is not right'), findsOneWidget);
      await tester.enterText(fields, DemoCode.right);
      await app.settle();
      await next(tester, app);
      await app.settle();
      expect(find.byType(HomeScreen), findsOneWidget);
    });

    testWidgets('leads back to the right door for staff', (tester) async {
      final app = await signedOut(tester, sizes['phone']!, '/staff/forgot-password');
      expect(find.text('Staff console'), findsOneWidget);
      await tap(tester, app, find.text('Sign in'));
      expect(tester.widget<SignInScreen>(find.byType(SignInScreen)).audience, Audience.staff);
    });
  });

  testWidgets('a first staff sign-in chooses a password, and not the temporary one', (tester) async {
    final app = await signedOut(tester, sizes['phone']!, '/staff/sign-in');
    await tester.enterText(fields.at(0), 'new.nurse@example.com');
    await tester.enterText(fields.at(1), 'Temporary-1234');
    await next(tester, app);
    expect(find.byType(NewStaffPasswordScreen), findsOneWidget);
    await tester.enterText(fields.at(0), 'Temporary-1234');
    await tester.enterText(fields.at(1), 'Temporary-1234');
    await next(tester, app);
    expect(find.text('Choose a different one from the temporary password'), findsOneWidget);
    await app.shoot('entry-first');
    await tester.enterText(fields.at(0), 'Hill-Clinic-2026');
    await tester.enterText(fields.at(1), 'Hill-Clinic-2026');
    await next(tester, app);
    expect(find.byType(NewStaffPasswordScreen), findsNothing);
    expect(find.byType(SignInScreen), findsNothing);
  });

  testWidgets('Google finishes the account before Home', (tester) async {
    final app = await signedOut(tester, sizes['phone']!, '/sign-in');
    await tester.ensureVisible(find.text('Continue with Google'));
    await tester.tap(find.text('Continue with Google'));
    await tester.pump(const Duration(milliseconds: 1000));
    await app.shoot('entry-google');
    await app.settle();
    expect(find.byType(CompleteProfileScreen), findsOneWidget);
    await app.shoot('entry-finish');
    await next(tester, app);
    expect(find.text('Agree to the terms to use Atria'), findsOneWidget);
    await tester.enterText(fields.at(2), '14031994');
    await tester.enterText(fields.at(3), '670000142');
    await tap(tester, app, find.textContaining('I agree'));
    await next(tester, app);
    expect(find.byType(HomeScreen), findsOneWidget);
  });

  group('a deleted account', () {
    Future<Shown> deleted(WidgetTester tester, String by) async {
      final app = Shown(tester, sizes['phone']!);
      app.auth.profile.deletion = {
        'purgeAt': DateTime.now().toUtc().add(const Duration(days: 11, hours: 5)).toIso8601String(),
        'graceDays': 30,
        'by': by,
      };
      await app.open('/home');
      return app;
    }

    testWidgets('can be taken back', (tester) async {
      final app = await deleted(tester, 'SELF');
      expect(find.text('12'), findsOneWidget);
      await app.shoot('entry-restore');
      await next(tester, app);
      expect(find.byType(HomeScreen), findsOneWidget);
    });

    testWidgets('that the hospital deleted is the hospital\'s to restore', (tester) async {
      final app = await deleted(tester, 'ADMIN');
      expect(find.byType(CareGo), findsNothing);
      expect(find.textContaining('The front desk at'), findsOneWidget);
      await app.shoot('entry-restore-hospital');
      await tap(tester, app, pill('Sign out'));
      expect(find.byType(SignInScreen), findsOneWidget);
    });
  });
}

/// The demo's code, which every page here takes.
abstract final class DemoCode {
  static const right = '123456';
}
