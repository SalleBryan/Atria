import '../l10n/words.dart';
import '../patient/data.dart';
import 'audit_words.dart';
import 'data.dart';

/// How the audit log reads (web: auditView.ts): entries under the day they
/// happened, and the name of what was touched. Only a unit, a colleague or a
/// visit type is ever named: a patient is counted, never named (FR-ADM-05).
enum AuditKind {
  read('READ', 'Read only', 'Only opened'),
  write('WRITE', 'Change', 'Only changed'),
  signIn('SIGN_IN', 'Sign-in', 'Only sign-ins');

  const AuditKind(this.code, this._label, this._only);
  final String code;
  final String _label;
  String get label => tr(_label);

  /// As a choice of what to show.
  final String _only;
  String get only => tr(_only);
}

Map<String, String> get auditRoles => {
  'RECEPTIONIST': tr('Receptionist'),
  'CLINICIAN': tr('Clinician'),
  'CLINIC_MANAGER': tr('Unit manager'),
  'TENANT_ADMIN': tr('Administrator'),
};
Map<String, String> get auditFlags => {
  'POTENTIAL_SELF_BENEFIT': tr('Near their own visit'),
  'TOO_MANY_TRIES': tr('Too many wrong tries'),
};
Map<String, String> get _fields => {
  'privacyNotice': tr('Privacy notice'),
  'roles': tr('Role'),
  'status': tr('Status'),
  'name': tr('Name'),
  'amount': tr('Fee'),
  'phoneE164': tr('Phone'),
  'active': tr('Offered'),
  'durationMinutes': tr('Minutes'),
  'mobile': tr('Mobile'),
  'cash': tr('Cash'),
};
Map<String, String> get _statuses => {
  'AGREED': tr('agreed'),
  'REFUSED': tr('did not agree'),
  'ACTIVE': tr('active'),
  'INVITED': tr('not signed in yet'),
  'SUSPENDED': tr('suspended'),
  'DELETION_PENDING': tr('deleted'),
};

String capital(String words) => words.isEmpty ? words : words[0].toUpperCase() + words.substring(1);

/// An action in words, with the unit, clinician or visit type it touched where that is known.
String didWords(String action, [String? name]) {
  final key = action.replaceAll('.', '_');
  final named = auditDidNamed[key];
  return name != null && named != null ? named.replaceAll('{{name}}', name) : auditDid[key] ?? action;
}

/// How many changes a line says; the export holds the rest.
const _changesSaid = 3;

/// A recorded value short enough to read in a sentence; null for anything built of parts.
String? _said(String field, Object? value) {
  if (value == null || value == '') return tr('nothing');
  if (value is bool) return value ? tr('on') : tr('off');
  if (value is Map) return null;
  final parts = value is List ? value : [value];
  if (parts.any((p) => p is Map || p is List)) return null;
  final names = switch (field) {
    'roles' => auditRoles,
    'status' => _statuses,
    _ => const <String, String>{},
  };
  return [for (final p in parts) names['$p'] ?? '$p'].join(', ');
}

/// "Role: Receptionist, now Unit manager; Phone changed".
String? changeWords(List<Map<dynamic, dynamic>> changes) {
  if (changes.isEmpty) return null;
  final lines = changes.take(_changesSaid).map((c) {
    final field = '${c['field']}';
    final name =
        _fields[field] ?? capital(field.replaceAllMapped(RegExp('[A-Z]'), (m) => ' ${m[0]}').toLowerCase().trim());
    final (was, now) = (_said(field, c['before']), _said(field, c['after']));
    return was == null || now == null ? tr('{0} changed', [name]) : tr('{0}: {1}, now {2}', [name, was, now]);
  });
  final more = changes.length - _changesSaid;
  return [
    lines.join('; '),
    if (more > 0) tr('and {0} more, in the export', [more]),
  ].join(' ');
}

/// One thing somebody did.
class AuditEntry {
  AuditEntry(this._e, StaffDirectory? places) : _places = places;
  final Map<String, dynamic> _e;
  final StaffDirectory? _places;

  String get id => '${_e['auditEntryId']}';
  DateTime get at => DateTime.parse('${_e['occurredAt']}');

  /// Empty for a sign-in that no staff account stands behind.
  bool get known => '${_e['actorPersonId'] ?? ''}'.isNotEmpty;
  String get who => known ? '${_e['actorName']}' : tr('Someone');
  String? get role => known ? auditRoles[_e['actorRole']] ?? tr('Staff') : null;
  AuditKind get kind => AuditKind.values.where((k) => k.code == _e['kind']).firstOrNull ?? AuditKind.read;
  int get patients => (_e['patientCount'] as num?)?.toInt() ?? 0;
  String? get reason => _e['reason'] as String?;
  List<String> get flags => [for (final f in (_e['flags'] as List? ?? const [])) auditFlags[f] ?? '$f'];
  String? get changed => changeWords((_e['changes'] as List? ?? const []).cast<Map<dynamic, dynamic>>());

  String get did => didWords('${_e['action']}', _touched);

  String? get _touched => switch (_e['subjectType']) {
    'STAFF' => _e['subjectName'] as String?,
    'CLINIC' => _places?.clinic(_e['subjectId'] as String?)?.name,
    'APPOINTMENT_TYPE' => _places?.type(_e['subjectId'] as String?)?.name,
    'CLINICIAN' => _places?.clinician(_e['subjectId'] as String?)?.name,
    _ => null,
  };

  /// Where it was done from. Through the website, the address is the web host's word for it.
  String get from {
    final source = _e['source'] as Map? ?? const {};
    if (source['reportedIp'] != null) return tr('From {0}, through the website', [source['reportedIp']]);
    return '${source['ip'] ?? ''}'.isEmpty ? tr('Unknown address') : tr('From {0}', [source['ip']]);
  }

  /// A sign-in touches nobody's record.
  String? get touched => switch ((kind, patients)) {
    (AuditKind.signIn, _) => null,
    (_, 0) => tr('No patient data'),
    (_, 1) => tr('1 patient'),
    (_, final n) => tr('{0} patients', [n]),
  };
}

/// Entries by day, in the order they came: the newest day first.
List<({String day, List<AuditEntry> entries})> auditByDay(List<AuditEntry> entries) {
  final days = <({String day, List<AuditEntry> entries})>[];
  for (final e in entries) {
    final day = ClinicClock.isoDate(e.at);
    if (days.isEmpty || days.last.day != day) days.add((day: day, entries: []));
    days.last.entries.add(e);
  }
  return days;
}

/// What one person moved, cancelled or left without a time in a week (FR-STF-13).
class ChangeGroup {
  ChangeGroup(this._g);
  final Map<String, dynamic> _g;

  String get id => '${_g['actorPersonId']}';
  String get name => '${_g['actorName']}';
  String get role => auditRoles[_g['actorRole']] ?? tr('Staff');
  int _n(String key) => (_g[key] as num?)?.toInt() ?? 0;
  int get cancelled => _n('cancellations');
  int get moved => _n('reschedules');

  /// Patients whose visit lost its time to a clinician's time off.
  int get disrupted => _n('disrupted');

  String get said => [
    role,
    if (moved > 0) tr('{0} moved', [moved]),
    if (cancelled > 0) tr('{0} cancelled', [cancelled]),
    if (disrupted > 0) needNewTime(disrupted),
  ].join(', ');

  List<StaffChange> get changes => [
    for (final c in (_g['changes'] as List? ?? const [])) StaffChange((c as Map).cast()),
  ];
}

String needNewTime(int patients) =>
    patients == 1 ? tr('1 patient needs a new time') : tr('{0} patients need a new time', [patients]);

class StaffChange {
  StaffChange(this._c);
  final Map<String, dynamic> _c;

  String get id => '${_c['auditEntryId']}';
  DateTime get at => DateTime.parse('${_c['occurredAt']}');
  String get did => capital(didWords('${_c['action']}'));

  /// None for time off, which may take many visits at once.
  String? get visitId => _c['appointmentId'] as String?;
  int get patients => (_c['patients'] as num?)?.toInt() ?? 0;
  String get reason => _c['reason'] == null ? tr('No reason recorded') : tr('Reason given: {0}', [_c['reason']]);
  List<String> get flags => [for (final f in (_c['flags'] as List? ?? const [])) auditFlags[f] ?? '$f'];
}
