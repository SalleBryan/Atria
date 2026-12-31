import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/words.dart';
import '../auth/auth.dart';
import '../config.dart';

/// A refusal from the API, with the sentence it gave.
class ApiError implements Exception {
  ApiError(this.status, this.message, [this.code, this.detail, this.outcomeUnknown = false]);
  final int status;
  final String message;
  final String? code;

  /// What the API adds to a refusal, such as the patients already on a number.
  final Map<String, dynamic>? detail;

  /// A change that left the phone and was not answered: it may have been made
  /// all the same. Never so for a read.
  final bool outcomeUnknown;

  /// No answer, or a server in trouble: nothing about the request was wrong,
  /// and the same one can be sent again.
  bool get passing => status == 0 || status == 429 || status >= 500;

  @override
  String toString() => message;
}

/// Calls to the Atria API, with the signed-in person's access token.
abstract class Api {
  Future<Map<String, dynamic>> get(String path);
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]);
}

class HttpApi implements Api {
  HttpApi(this._auth, {http.Client? client}) : _client = client ?? http.Client();
  final Auth _auth;
  final http.Client _client;

  @override
  Future<Map<String, dynamic>> get(String path) => send('GET', path);

  @override
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]) async {
    final token = await _auth.accessToken();
    final request = http.Request(method, Uri.parse('${AtriaConfig.apiBase}$path'));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    if (headers != null) request.headers.addAll(headers);
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    final http.Response response;
    try {
      response = await http.Response.fromStream(await _client.send(request));
    } on Exception catch (e) {
      throw ApiError(
        0,
        tr('No connection. Check your network and try again.'),
        null,
        null,
        method != 'GET' && !_neverLeft(e),
      );
    }
    final decoded = _parsed(response.body);
    if (response.statusCode >= 400) {
      final map = decoded is Map<String, dynamic> ? decoded : const <String, dynamic>{};
      throw ApiError(
        response.statusCode,
        sentence(map['message'] as String? ?? tr('Something went wrong.')),
        map['code'] as String?,
        map['detail'] is Map<String, dynamic> ? map['detail'] as Map<String, dynamic> : null,
        // A gateway that gave up on a change may have passed it on first.
        method != 'GET' && (response.statusCode == 502 || response.statusCode == 504),
      );
    }
    return decoded is Map<String, dynamic> ? decoded : {'items': decoded};
  }
}

/// The body as JSON. A gateway's own page of HTML is no reason to stop.
Object? _parsed(String text) {
  if (text.isEmpty) return const <String, dynamic>{};
  try {
    return jsonDecode(text);
  } on FormatException {
    return const <String, dynamic>{};
  }
}

/// Whether Atria could not even be reached, so that nothing was sent.
bool _neverLeft(Exception e) {
  final said = '$e'.toLowerCase();
  return const ['failed host lookup', 'connection refused', 'network is unreachable'].any(said.contains);
}

/// The API speaks in lower case clauses; a screen shows a sentence.
String sentence(String text) {
  final t = text.trim();
  if (t.isEmpty) return t;
  final first = t[0].toUpperCase() + t.substring(1);
  return first.endsWith('.') ? first : '$first.';
}

/// Who is signed in, as GET /me answers.
class Me {
  Me(this.raw);
  final Map<String, dynamic> raw;

  String get personId => raw['personId'] as String;
  String? get givenName => raw['givenName'] as String?;
  String? get familyName => raw['familyName'] as String?;
  String? get email => raw['email'] as String?;
  List<String> get roles => (raw['roles'] as List? ?? const []).cast<String>();
  String? get patientProfileId => raw['patientProfileId'] as String?;
  String? get staffId => raw['staffId'] as String?;
  String? get clinicId => raw['clinicId'] as String?;
  bool get phoneVerified => raw['phoneVerified'] == true;

  /// Whether a code can be texted to confirm the number (FR-ACC-15).
  bool get phoneCodes => raw['phoneCodes'] == true;
  bool get secondFactorRequired => raw['secondFactorRequired'] == true;
  String? get phoneE164 => raw['phoneE164'] as String?;
  String? get dateOfBirth => raw['dateOfBirth'] as String?;
  String? get preferredLanguage => raw['preferredLanguage'] as String?;
  List<String> get languages => (raw['languages'] as List? ?? const []).cast<String>();

  /// What a patient's record still lacks: phone, dateOfBirth, terms (GET /me).
  List<String> get missing => (raw['missing'] as List? ?? const []).cast<String>();

  /// A deletion waiting out its 30 days: purgeAt, by (SELF or ADMIN).
  Map<String, dynamic>? get deletion => raw['deletion'] as Map<String, dynamic>?;

  /// The hospital this account belongs to, by name (ADR 0049).
  String? get hospitalName => switch (raw['hospitalName']) {
    final String name when name.trim().isNotEmpty => name.trim(),
    _ => null,
  };

  /// Whether the hospital asks patients how a visit went (ADR 0041).
  bool get qualityProgramme => raw['qualityProgramme'] == true;

  /// Below the age of majority: a guardian books for them (ADR 0039).
  bool get underAge => raw['underAge'] == true;

  /// Who does, by name, or null while nobody is linked.
  String? get guardian => switch (raw['guardian']) {
    final Map g => [g['givenName'], g['familyName']].whereType<String>().join(' '),
    _ => null,
  };

  /// How many children this person looks after.
  int get childrenCount => (raw['childrenCount'] as num?)?.toInt() ?? 0;

  bool get isStaff => staffId != null;
  bool get isAdmin => roles.contains('TENANT_ADMIN');
  String get name => [givenName, familyName].whereType<String>().join(' ');
}
