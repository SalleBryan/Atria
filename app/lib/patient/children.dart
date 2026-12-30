import 'dart:async';

import 'package:flutter/foundation.dart';

import '../l10n/words.dart';
import '../api/acting.dart';
import '../api/api.dart';
import '../auth/session.dart';

/// The children a guardian looks after (FR-ACC-16, ADR 0039; web:
/// patient/children.tsx), and whose visits the pages show.
enum Relation {
  parent('PARENT', 'You are their parent'),
  guardian('GUARDIAN', 'You are their legal guardian'),
  relative('RELATIVE', 'You are a relative');

  const Relation(this.code, this._says);
  final String code;
  final String _says;
  String get says => tr(_says);

  static Relation? of(Object? code) => values.where((r) => r.code == code).firstOrNull;
}

class Child {
  Child(this.raw);
  final Map<String, dynamic> raw;
  String get id => '${raw['patientProfileId']}';
  String get givenName => raw['givenName'] as String? ?? '';
  String get familyName => raw['familyName'] as String? ?? '';
  String get name => [givenName, familyName].where((n) => n.isNotEmpty).join(' ');
  String? get number => raw['patientNumber'] as String?;
  String? get born => raw['dateOfBirth'] as String?;
  Relation? get relation => Relation.of(raw['relation']);

  /// Somebody who has come of age has a record that is theirs alone.
  bool get ofAge => raw['ofAge'] == true;
}

/// The list, asked for only when the account has one.
class ChildrenStore extends ChangeNotifier {
  ChildrenStore(this.session) {
    session.addListener(_check);
    _check();
  }
  final Session session;
  Acting get acting => session.acting;

  List<Child>? children;
  String? failure;

  /// How many one account may look after, and until what age: the hospital's settings.
  int most = 0;
  int ageOfMajority = 0;
  bool _asked = false;
  bool _gone = false;

  List<Child> get under => [...?children?.where((c) => !c.ofAge)];

  Me? get _me => switch (session.state) {
    SignedIn(:final me) => me,
    _ => null,
  };

  /// Whether the account has any, as GET /me says.
  bool get none => (_me?.childrenCount ?? 0) == 0;

  void _check() {
    if (_asked || none) return;
    _asked = true;
    unawaited(reload());
  }

  Future<void> reload() async {
    try {
      final read = await session.api.get('/me/children');
      if (_gone) return;
      children = [for (final c in read['children'] as List? ?? const []) Child((c as Map).cast())];
      most = (read['most'] as num?)?.toInt() ?? 0;
      ageOfMajority = (read['ageOfMajority'] as num?)?.toInt() ?? 0;
      failure = null;
      _asked = true;
      // Somebody who came of age, or is no longer looked after, is nobody to act for.
      final chosen = acting.child?.id;
      if (chosen != null && !under.any((c) => c.id == chosen)) acting.lookAfter();
    } on ApiError catch (e) {
      if (_gone) return;
      if (children == null) failure = e.message;
    }
    notifyListeners();
  }

  /// After one was added or let go: the list, and the count on the account.
  Future<void> changed() => Future.wait([reload(), session.refresh()]);

  @override
  void dispose() {
    _gone = true;
    session.removeListener(_check);
    super.dispose();
  }
}

/// The rules a refusal can name, in words for the person asking.
String? childRefusal(ApiError e) {
  final detail = e.detail ?? const {};
  final visits = (detail['visits'] as num?)?.toInt() ?? 1;
  return switch (detail['rule']) {
    'OF_AGE' => tr('Somebody of age has an account of their own, and needs no guardian.'),
    'CODE_WRONG' => tr('That code does not work. It may be over a day old or used already. Ask them for a new one.'),
    'HAS_GUARDIAN' => tr('This child already has a guardian. The front desk can change that.'),
    'TOO_MANY_CHILDREN' => tooManyChildren((detail['most'] as num?)?.toInt() ?? 0),
    'VISITS_AHEAD' =>
      visits == 1
          ? tr('They still have a visit to come. Cancel it first, or let the visit pass.')
          : tr('They still have {0} visits to come. Cancel them first, or let them pass.', [visits]),
    'GUARDIAN_AGE_UNKNOWN' => tr('Add your own date of birth under Personal details first.'),
    'GUARDIAN_UNDER_AGE' => tr('You need to be of age to look after a child here.'),
    'OWN_ACCOUNT' => tr('That is your own code. It is for your parent or guardian.'),
    _ => null,
  };
}

String tooManyChildren(int most) => most == 1
    ? tr('One account can look after 1 child. The front desk can help with more.')
    : tr('One account can look after {0} children. The front desk can help with more.', [most]);
