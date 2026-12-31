import 'dart:convert';

import '../api/api.dart';
import '../auth/auth.dart';
import 'mock_api.dart';
import 'mock_family.dart';

/// The people the demo signs in as, the web preview's personas
/// (web/src/dev/Preview.tsx). The email picks who; any password but "wrong"
/// works. Every name and number is invented.
///
///     amina@example.com         patient (and any other patient email)
///     n.fotso@example.com       front desk, Medical Unit
///     j.nkoulou@example.com     clinician, Medical Unit
///     r.owona@example.com       unit manager, Medical Unit
///     k.ngassa@example.com      front desk, outpatient department (runs the queue)
///     w.mbua@example.com        outpatient doctor (calls the queue)
///     m.tabe@example.com        unit manager, outpatient department (publishes and closes sessions)
///     e.ekane@example.com       surgeon
///     s.eyenga@example.com      administrator (sent to the web console)
///     new.*@example.com         staff first sign-in (sets a password)
///     totp.*@example.com        staff with an authenticator code
const staffPeople = <String, Map<String, dynamic>>{
  'n.fotso@example.com': {
    'personId': 'p-desk',
    'givenName': 'Nadine',
    'familyName': 'Fotso',
    'email': 'n.fotso@example.com',
    'roles': ['RECEPTIONIST'],
    'staffId': 's-desk',
    'clinicId': 'u-rhb-medicine',
    'languages': ['fr', 'en'],
  },
  'j.nkoulou@example.com': {
    'personId': 'p-nkoulou',
    'givenName': 'Jean-Paul',
    'familyName': 'Nkoulou',
    'email': 'j.nkoulou@example.com',
    'roles': ['CLINICIAN'],
    'staffId': 's-nkoulou',
    'clinicId': 'u-rhb-medicine',
    'languages': ['fr', 'en'],
  },
  'r.owona@example.com': {
    'personId': 'p-manager',
    'givenName': 'Rodrigue',
    'familyName': 'Owona',
    'email': 'r.owona@example.com',
    'roles': ['CLINIC_MANAGER'],
    'staffId': 's-manager',
    'clinicId': 'u-rhb-medicine',
    'languages': ['fr'],
  },
  'k.ngassa@example.com': {
    'personId': 'p-ngassa',
    'givenName': 'Kofi',
    'familyName': 'Ngassa',
    'email': null,
    'roles': ['RECEPTIONIST'],
    'staffId': 's-ngassa',
    'clinicId': 'u-rhb-opd',
    'languages': ['en'],
  },
  'w.mbua@example.com': {
    'personId': 'p-mbua',
    'givenName': 'Walters',
    'familyName': 'Mbua',
    'email': null,
    'roles': ['CLINICIAN'],
    'staffId': 's-mbua',
    'clinicId': 'u-rhb-opd',
    'languages': ['en'],
  },
  'm.tabe@example.com': {
    'personId': 'p-tabe',
    'givenName': 'Mercy',
    'familyName': 'Tabe',
    'email': 'm.tabe@example.com',
    'roles': ['CLINIC_MANAGER'],
    'staffId': 's-tabe',
    'clinicId': 'u-rhb-opd',
    'languages': ['en'],
  },
  'e.ekane@example.com': {
    'personId': 'p-ekane',
    'givenName': 'Emmanuel',
    'familyName': 'Ekane',
    'email': null,
    'roles': ['CLINICIAN'],
    'staffId': 's-ekane',
    'clinicId': 'u-rhb-surgery',
    'languages': ['en'],
  },
  's.eyenga@example.com': {
    'personId': 'p-admin',
    'givenName': 'Sandrine',
    'familyName': 'Eyenga',
    'email': 's.eyenga@example.com',
    'roles': ['TENANT_ADMIN'],
    'staffId': 's-admin',
    'clinicId': null,
    'languages': ['fr', 'en'],
  },
};

/// The demo: invented people against a stand-in API, for looking at screens
/// and running workflows without anyone signing in with a real password.
/// Built only with `--dart-define=ATRIA_DEMO=true`.
class DemoAuth implements Auth {
  bool _in = false;
  Audience? _audience;
  String? _pendingStaff;

  /// Which staff persona is signed in, when staff are.
  Map<String, dynamic>? staff;

  /// The demo patient's record as GET /me tells it; Google and a new
  /// sign-up start without a mobile or a date of birth, as the real ones do.
  final profile = DemoProfile();
  final Map<String, NewAccount> _pendingSignUps = {};

  /// What an account not confirmed yet was made with, for the tests.
  NewAccount? pendingFor(String email) => _pendingSignUps[email];

  @override
  Audience? get audience => _audience;

  Map<String, dynamic> _staffFor(String email) {
    final known = staffPeople[email];
    if (known != null) return known;
    // new.* and totp.* sign in as the front desk once past their step.
    return staffPeople['n.fotso@example.com']!;
  }

  @override
  Future<SignInStep> signIn(Audience audience, String email, String password) async {
    await Future<void>.delayed(const Duration(milliseconds: 600));
    if (password == 'wrong') throw AuthFailure('That email and password do not match.');
    final address = email.trim().toLowerCase();
    _audience = audience;
    if (audience == Audience.staff) {
      if (address.startsWith('new.') || address.startsWith('totp.')) {
        _pendingStaff = address;
        return address.startsWith('new.') ? SignInStep.newPassword : SignInStep.authenticatorCode;
      }
      staff = _staffFor(address);
    } else {
      staff = null;
    }
    _in = true;
    return SignInStep.done;
  }

  @override
  Future<SignInStep> confirmAuthenticatorCode(String code) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    if (code.trim() != demoCode) throw AuthFailure('That code is not right. Check your authenticator and try again.');
    staff = _staffFor(_pendingStaff ?? '');
    _in = true;
    return SignInStep.done;
  }

  // The demo's code is always 123456; anything else is refused.
  static const demoCode = '123456';

  // The one join code the demo knows (ADR 0049).
  static const hospitalCode = 'K7XQM2PA';

  @override
  Future<void> signUp(NewAccount account) async {
    await Future<void>.delayed(const Duration(milliseconds: 500));
    if (account.email.startsWith('taken')) {
      throw AuthFailure(
        'An account already uses that email. Sign in instead, or reset the password.',
        'UsernameExistsException',
      );
    }
    _pendingSignUps[account.email.trim()] = account;
  }

  @override
  Future<void> confirmSignUp(String email, String code) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    if (code.trim() != demoCode) {
      throw AuthFailure('That code is not right. Check the latest email and try again.', 'CodeMismatchException');
    }
    final account = _pendingSignUps.remove(email.trim());
    if (account != null) profile.fromSignUp(account);
  }

  @override
  Future<void> resendSignUpCode(String email) async => Future<void>.delayed(const Duration(milliseconds: 300));

  @override
  Future<void> forgotPassword(Audience audience, String email) async =>
      Future<void>.delayed(const Duration(milliseconds: 400));

  @override
  Future<void> confirmNewPassword(Audience audience, String email, String code, String password) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    if (code.trim() != demoCode) {
      throw AuthFailure('That code is not right. Check the latest email and try again.', 'CodeMismatchException');
    }
  }

  String? _newEmail;

  @override
  Future<void> changeEmail(String email) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    _newEmail = email.trim();
  }

  @override
  Future<void> confirmEmailChange(String code) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    if (code.trim() != demoCode) {
      throw AuthFailure('That code is not right. Check the latest email and try again.', 'CodeMismatchException');
    }
    if (_newEmail != null) profile.email = _newEmail!;
  }

  @override
  Future<SignInStep> signInWithGoogle({void Function()? returned}) async {
    await Future<void>.delayed(const Duration(milliseconds: 700));
    returned?.call();
    await Future<void>.delayed(const Duration(milliseconds: 900));
    profile.fromGoogle();
    _audience = Audience.patient;
    staff = null;
    _in = true;
    return SignInStep.done;
  }

  @override
  Future<SignInStep> setNewPassword(String password) async {
    await Future<void>.delayed(const Duration(milliseconds: 400));
    staff = _staffFor(_pendingStaff ?? '');
    _in = true;
    return SignInStep.done;
  }

  @override
  Future<String?> accessToken() async => _in ? 'demo-token' : null;

  @override
  Future<void> signOut({bool everywhere = false}) async {
    _in = false;
    _audience = null;
    staff = null;
  }
}

class DemoApi implements Api {
  DemoApi(this._auth);
  final DemoAuth _auth;
  final hospital = MockHospital();
  late final family = MockFamily(hospital);

  @override
  Future<Map<String, dynamic>> get(String path) => send('GET', path);

  @override
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]) async {
    await Future<void>.delayed(Duration(milliseconds: method == 'GET' ? 300 : 500));
    final me = _auth.profile;
    final staff = _auth.staff;
    if (path.startsWith('/hospitals/')) {
      if (path.endsWith('/${DemoAuth.hospitalCode}')) return {'name': 'Practice Hospital'};
      throw ApiError(404, 'No hospital has that code.', 'not_found');
    }
    if (path == '/me' && method == 'PATCH') {
      me.patch(body as Map);
    } else if (path == '/me' && method == 'DELETE') {
      return me.delete(hospital);
    } else if (path == '/me/restore') {
      me.deletion = null;
    } else if (path == '/me/email') {
      return {};
    } else if (path == '/me/phone/code') {
      return me.sendCode((body as Map?)?['phoneE164'] as String?);
    } else if (path == '/me/phone/verify') {
      me.verify('${(body as Map)['code']}');
    }
    if (staff == null) {
      if (family.answer(method, path, body, me) case final Map<String, dynamic> found) {
        return jsonDecode(jsonEncode(found)) as Map<String, dynamic>;
      }
      hospital.asked = headers?['X-Atria-For'] ?? 'pp-preview';
    }
    if (path == '/me' || path.startsWith('/me/')) {
      if (staff != null) {
        return {
          ...staff,
          'tenantId': 't-cm-001',
          'qualityProgramme': true,
          'preferredLanguage': me.language,
          'phoneE164': '+12025550142',
          'phoneVerified': true,
          'patientProfileId': null,
          'missing': <String>[],
          'deletion': null,
          'permissions': <String, String>{},
          'landing': <String>[],
        };
      }
      return {
        'personId': 'p-preview',
        'givenName': me.givenName,
        'familyName': me.familyName,
        'email': me.email,
        'phoneE164': me.phone,
        'dateOfBirth': me.dateOfBirth,
        'preferredLanguage': me.language,
        'missing': me.missing,
        'deletion': me.deletion,
        'tenantId': 't-cm-001',
        'roles': ['PATIENT'],
        'patientProfileId': 'pp-preview',
        'staffId': null,
        'clinicId': null,
        'phoneVerified': me.phone != null && me.verified,
        'phoneCodes': me.phone != null,
        'languages': [me.language],
        'underAge': family.underAge,
        'guardian': family.guardian,
        'childrenCount': family.children.length,
        'permissions': <String, String>{},
        'landing': ['Upcoming visits'],
      };
    }
    final answer = hospital.answer(
      method,
      path,
      body,
      patientSide: staff == null,
      staffRoles: [...(staff?['roles'] as List? ?? const [])].cast<String>(),
      staffId: staff?['staffId'] as String?,
      clinicId: staff?['clinicId'] as String?,
    );
    // A copy, as over a real connection: what a screen holds never changes by itself.
    return jsonDecode(jsonEncode(answer)) as Map<String, dynamic>;
  }
}

/// The demo patient's own record, which the account screens change.
class DemoProfile {
  String givenName = 'Amina';
  String familyName = 'Ngo';
  String email = 'amina.ngo@example.com';
  String? phone = '+237670000142';
  String? dateOfBirth = '1994-03-14';
  bool termsAccepted = true;
  String language = 'en';
  bool verified = true;
  Map<String, dynamic>? deletion;

  List<String> get missing => [
    if (phone == null) 'phone',
    if (dateOfBirth == null) 'dateOfBirth',
    if (!termsAccepted) 'terms',
  ];

  void fromGoogle() {
    phone = null;
    dateOfBirth = null;
    termsAccepted = false;
  }

  void fromSignUp(NewAccount account) {
    givenName = account.givenName;
    familyName = account.familyName;
    email = account.email.trim();
    phone = account.phone;
    dateOfBirth = account.birthdate;
    termsAccepted = true;
  }

  void patch(Map body) {
    givenName = body['givenName'] as String? ?? givenName;
    familyName = body['familyName'] as String? ?? familyName;
    if (body['phoneE164'] case final String number when number != phone) {
      phone = number;
      verified = false;
    }
    dateOfBirth = body['dateOfBirth'] as String? ?? dateOfBirth;
    language = body['preferredLanguage'] as String? ?? language;
    if (body['acceptTerms'] == true) termsAccepted = true;
  }

  /// The number a code was sent to, and how many tries it has left.
  String? _asked;
  int _tries = 5;

  Map<String, dynamic> sendCode(String? number) {
    _asked = number ?? phone;
    _tries = 5;
    return {'nextAt': iso(DateTime.now().toUtc().add(const Duration(seconds: 60)))};
  }

  /// Any six digits will do, apart from six noughts.
  void verify(String code) {
    if (_asked == null || _tries == 0) {
      throw ApiError(409, 'that code is no longer good', 'CONFLICT', {'rule': 'CODE_OVER'});
    }
    if (code == '000000') {
      _tries--;
      throw ApiError(409, 'that is not the code', 'CONFLICT', {'rule': 'CODE_WRONG', 'left': _tries});
    }
    phone = _asked;
    verified = true;
    _asked = null;
  }

  Map<String, dynamic> delete(MockHospital hospital) {
    final now = DateTime.now().toUtc();
    deletion = {
      'requestedAt': iso(now),
      'purgeAt': iso(now.add(const Duration(days: 30))),
      'by': 'SELF',
      'graceDays': 30,
    };
    return {...deletion!, 'cancelledVisits': hospital.cancelAhead('pp-preview')};
  }
}
