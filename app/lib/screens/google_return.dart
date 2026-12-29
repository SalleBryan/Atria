import 'package:flutter/material.dart';

import '../auth/auth.dart';
import '../auth/session.dart';
import '../ui/care_page.dart';
import '../ui/entry.dart';

/// Continue with Google from sign-in or sign-up: the browser, then the
/// tokens, then GET /me. [returned] fires as the browser hands back, so the
/// screen can say it is signing in. Returns what to tell the patient when it
/// did not finish, or null once they are signed in; nothing fails silently.
Future<String?> continueWithGoogle(Session session, {required void Function() returned}) async {
  try {
    await session.auth.signInWithGoogle(returned: returned);
    final state = await session.refresh();
    return switch (state) {
      SignedIn() => null,
      Unresolved(:final message) => message,
      _ => 'Google sign-in did not complete. Try again.',
    };
  } on AuthFailure catch (e) {
    return e.message;
  } on Object catch (e) {
    debugPrint('Google sign-in failed: $e');
    return 'Google sign-in did not complete. Try again.';
  }
}

/// While Atria finishes with Google (the web's AuthCallback).
class SigningIn extends StatelessWidget {
  const SigningIn({super.key});

  @override
  Widget build(BuildContext context) => const EntryPage(
    title: 'Signing you in',
    lede: Text('One moment while Google confirms it is you.'),
    dock: [],
    children: [CareLoading('Signing you in', height: 260)],
  );
}
