import 'package:flutter/foundation.dart';

import '../l10n/words.dart';
import '../api/acting.dart';
import '../api/api.dart';
import '../config.dart';
import 'auth.dart';

sealed class SessionState {
  const SessionState();
}

class Loading extends SessionState {
  const Loading();
}

class SignedOut extends SessionState {
  const SignedOut();
}

class SignedIn extends SessionState {
  const SignedIn(this.me, this.audience);
  final Me me;
  final Audience audience;
}

/// Valid tokens the API cannot resolve, such as a patient whose records the
/// sign-up trigger has not written yet.
class Unresolved extends SessionState {
  const Unresolved(this.message);
  final String message;
}

/// Who is signed in, as the API sees them. A Cognito session alone is not
/// enough: the session is signed in only once GET /me answers.
class Session extends ChangeNotifier {
  Session(this.auth, Api api) {
    this.api = ActingApi(api, acting);
  }
  final Auth auth;

  /// Whose visits the pages show, which every request then says.
  final acting = Acting();
  late final Api api;

  SessionState _state = const Loading();
  SessionState get state => _state;

  Future<SessionState> refresh() async {
    final token = await auth.accessToken();
    if (token == null) return _set(const SignedOut());
    try {
      final me = Me(await api.get('/me'));
      final audience = auth.audience ?? (me.isStaff ? Audience.staff : Audience.patient);
      if (audience == Audience.staff && me.isAdmin) {
        // The administration console is the web's alone (the app is for
        // patients and staff at work); an administrator signs in there.
        await auth.signOut();
        return _set(Unresolved(tr('Administrators use the Atria console on the web.')));
      }
      if (audience == Audience.staff && !me.isStaff) {
        // A patient through the staff door has no console to open.
        await auth.signOut();
        return _set(Unresolved(tr('That is a patient account. Use Patient sign-in instead.')));
      }
      return _set(SignedIn(me, audience));
    } on ApiError catch (e) {
      // Signed in already: a connection lost for a moment signs nobody out.
      if (_state is SignedIn && e.passing) return _state;
      return _set(Unresolved(e.message));
    }
  }

  Future<void> signOut({bool everywhere = false}) async {
    await auth.signOut(everywhere: everywhere);
    _set(const SignedOut());
  }

  SessionState _set(SessionState next) {
    _state = next;
    AtriaConfig.served = next is SignedIn ? next.me.hospitalName : null;
    if (next is! SignedIn) acting.lookAfter();
    notifyListeners();
    return next;
  }
}
