import '../l10n/words.dart';
import 'day_rules.dart' show count;

/// What patients say of their visits, as the reader may see it (web:
/// staff/Feedback.tsx, ADR 0041).
List<({String key, String label, String short})> get feedbackScores => [
  (key: 'waitingScore', label: tr('The wait'), short: tr('Wait')),
  (key: 'clarityScore', label: tr('Clear explanations'), short: tr('Clarity')),
  (key: 'respectScore', label: tr('Respect'), short: tr('Respect')),
];

/// The averages of some answers, or how many there are while they are few.
class FeedbackFigures {
  FeedbackFigures(this.raw, {this.id = '', String? name}) : name = name ?? tr('No longer listed');
  final Map<String, dynamic> raw;
  final String id;
  final String name;

  int get answers => (raw['answers'] as num?)?.toInt() ?? 0;

  /// Decided by the server: no average is shown to anybody before it.
  bool get enough => raw['enough'] == true;
  int get percent => (raw['wouldReturnPercent'] as num?)?.round() ?? 0;
  double score(String key) => (raw[key] as num?)?.toDouble() ?? 0;

  String said(int least) => enough
      ? tr('{0}% of {1} would come back', [percent, count(answers, 'patient')])
      : tr('{0} so far. Averages appear from {1}.', [count(answers, 'answer'), least]);
}

/// Something about safety or behaviour: the one thing that names a visit.
class FeedbackConcern {
  FeedbackConcern(this.raw);
  final Map<String, dynamic> raw;

  String get visitId => '${raw['appointmentId']}';
  String get day => '${raw['visitDay']}'.substring(0, 10);
  String? get clinicianId => raw['clinicianProfileId'] as String?;
  String get comment => raw['comment'] as String? ?? '';
  bool get handled => raw['handledAt'] != null;
}

class FeedbackRead {
  FeedbackRead(this.raw);
  final Map<String, dynamic> raw;

  /// A doctor reads only their own.
  bool get own => raw['scope'] == 'own';
  int get least => (raw['least'] as num?)?.toInt() ?? 5;
  late final total = FeedbackFigures((raw['total'] as Map? ?? const {}).cast());

  /// Null where this reader has no such list.
  late final List<String>? comments = (raw['comments'] as List?)?.cast<String>();
  late final List<FeedbackFigures>? doctors = _maps('clinicians')
      ?.map((c) => FeedbackFigures(c, id: '${c['clinicianProfileId']}', name: c['name'] as String?))
      .toList();
  late final List<FeedbackConcern>? concerns = _maps('concerns')?.map(FeedbackConcern.new).toList();

  int get waiting => concerns?.where((c) => !c.handled).length ?? 0;

  Iterable<Map<String, dynamic>>? _maps(String key) => (raw[key] as List?)?.map((e) => (e as Map).cast());
}
