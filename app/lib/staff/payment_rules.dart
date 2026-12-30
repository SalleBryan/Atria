import '../l10n/words.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart' show moneyWords;

/// The payments as the hospital keeps them (web: paymentsView.ts): the ones
/// nobody has answered for (ADR 0035), and what was taken (ADR 0036).

/// How a fee was paid.
enum Way {
  cash('CASH', 'Cash'),
  mobile('MOBILE_MONEY', 'Mobile money');

  const Way(this.code, this._label);
  final String code;
  final String _label;
  String get label => tr(_label);

  static Way of(Object? code) => Way.values.firstWhere((w) => w.code == code, orElse: () => mobile);
}

/// How one stands. What was undone or given back stays on the list, and out of the totals.
enum Standing {
  taken('TAKEN', 'Taken'),
  paidAgain('PAID_AGAIN', 'Paid twice'),
  undone('UNDONE', 'Recorded by mistake'),
  givenBack('GIVEN_BACK', 'Given back');

  const Standing(this.code, this._label);
  final String code;
  final String _label;
  String get label => tr(_label);

  bool get counted => this == taken || this == paidAgain;

  static Standing of(Object? code) => Standing.values.firstWhere((s) => s.code == code, orElse: () => taken);
}

DateTime? _at(Object? v) => v is String ? DateTime.tryParse(v) : null;

/// What both lists say of a payment: whose, how much, and for which visit.
abstract class _Payment {
  _Payment(this.raw);
  final Map<String, dynamic> raw;

  Map<String, dynamic> get _visit => (raw['visit'] as Map? ?? const {}).cast();

  String get id => '${raw['paymentId']}';
  String get visitId => '${_visit['appointmentId']}';
  String? get reference => _visit['reference'] as String?;
  String? get clinicId => _visit['clinicId'] as String?;
  DateTime? get visitAt => _at(_visit['startAt']);

  String get name {
    final patient = (raw['patient'] as Map? ?? const {}).cast<String, dynamic>();
    final said = [patient['givenName'], patient['familyName']].whereType<String>().join(' ').trim();
    return said.isEmpty ? tr('Patient') : said;
  }

  num get minor => raw['amountMinor'] as num? ?? 0;
  String get currency => raw['currency'] as String? ?? 'XAF';
  String get amount => moneyWords(minor, currency)!;

  /// Masked, as it is kept.
  String? get payer => raw['payerPhone'] as String?;

  /// What opens the visit: "Open the visit, 30 Dec, 09:00".
  String get openWords => visitAt == null
      ? tr('Open the visit')
      : tr('Open the visit, {0}, {1}', [ClinicClock.day(visitAt!), ClinicClock.time(visitAt!)]);
}

/// One a person has to look into: the payment service never said what became
/// of it, or the visit was paid for twice.
class OpenPayment extends _Payment {
  OpenPayment(super.raw);

  bool get twice => raw['reason'] == 'PAID_AGAIN';
  String get why => twice ? tr('Paid twice') : tr('No answer');
  DateTime get asked => _at(raw['startedAt']) ?? _at(raw['since']) ?? DateTime.now();
  String get closes => twice ? tr('Money given back') : tr('No money taken');
}

/// One that came, by either way.
class TakenPayment extends _Payment {
  TakenPayment(super.raw);

  Way get way => Way.of(raw['method']);
  Standing get standing => Standing.of(raw['standing']);
  DateTime get at => _at(raw['takenAt']) ?? DateTime.now();

  /// Who took the cash. A mobile payment has nobody.
  String? get by => raw['takenBy'] as String?;
  DateTime? get undoneAt => _at(raw['undoneAt']);
  String? get reason => raw['undoneReason'] as String?;

  /// "Taken by Brenda, 09:12", or the time alone.
  String saidWhen({required bool dated}) {
    final when = [if (dated) ClinicClock.day(at), ClinicClock.time(at)].join(', ');
    return way == Way.cash && by != null ? tr('Taken by {0}, {1}', [by, when]) : when;
  }

  String? get undoneWords {
    if (undoneAt == null) return null;
    final who = raw['undoneBy'] as String?;
    return [
          tr('Taken back'),
          if (who != null) tr('by {0}', [who]),
          tr('at {0}', [ClinicClock.time(undoneAt!)]),
        ].join(' ') +
        (reason == null ? '' : ': $reason');
  }
}

typedef Sum = ({int count, num minor});

class Takings {
  Takings(this.raw);
  final Map<String, dynamic> raw;

  String get from => '${raw['from']}';
  String get to => '${raw['to']}';
  late final List<TakenPayment> payments = [
    for (final p in (raw['payments'] as List? ?? const [])) TakenPayment((p as Map).cast()),
  ];

  List<String> get currencies => {for (final p in payments) p.currency}.toList();

  /// What came in one currency, by one way or by both. The sums are the
  /// server's, so every screen and file says the same.
  Sum sum(String currency, [Way? way]) {
    final of = [
      for (final s in (raw['totals'] as List? ?? const []).cast<Map<dynamic, dynamic>>())
        if (s['currency'] == currency && (way == null || s['method'] == way.code)) s,
    ];
    return (
      count: of.fold(0, (n, s) => n + ((s['count'] as num?)?.toInt() ?? 0)),
      minor: of.fold<num>(0, (n, s) => n + (s['amountMinor'] as num? ?? 0)),
    );
  }

  /// Cash, mobile money, then both, for each currency.
  List<({String label, String currency, Sum sum})> get totals => [
    for (final c in currencies) ...[
      for (final w in Way.values) (label: w.label, currency: c, sum: sum(c, w)),
      (label: tr('Together'), currency: c, sum: sum(c)),
    ],
  ];
}
