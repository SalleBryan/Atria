import '../patient/data.dart';
import 'mock_api.dart';

/// The demo hospital's payments, as the web preview invents them: a few to
/// look into, and what was taken over the last days (web: dev/mockApi.ts).
class MockTakings {
  MockTakings(this.hospital);
  final MockHospital hospital;

  List<Map<String, dynamic>>? _waiting;
  List<Map<String, dynamic>>? _earlier;
  final _undone = <Map<String, dynamic>>[];

  static String _iso(DateTime at) => at.toUtc().toIso8601String();

  Iterable<Map<String, dynamic>> get _priced => hospital.appointments.where((a) => _fee(a) > 0);

  int _fee(Map<String, dynamic> a) {
    final type = hospital.types.where((t) => t['appointmentTypeId'] == a['appointmentTypeId']).firstOrNull;
    final band = hospital.feeBands.where((b) => b['feeBandId'] == type?['feeBandId']).firstOrNull;
    return (band?['baseAmountMinor'] as num?)?.toInt() ?? 0;
  }

  Map<String, dynamic> _of(Map<String, dynamic> a) => {
    'amountMinor': _fee(a),
    'currency': 'XAF',
    'visit': {
      for (final k in const ['appointmentId', 'reference', 'startAt', 'state', 'clinicId', 'patientProfileId']) k: a[k],
    },
    'patient': hospital.patients['${a['patientProfileId']}'] ?? const {'givenName': null, 'familyName': null},
  };

  List<Map<String, dynamic>> _inUnits(int skip, int take) => [
    for (final unit in {for (final a in _priced) a['clinicId']})
      ..._priced.where((a) => a['clinicId'] == unit).skip(skip).take(take),
  ];

  List<Map<String, dynamic>> get waiting => _waiting ??= () {
    final nth = <Object?, int>{};
    return [
      for (final a in _inUnits(0, 3))
        () {
          final i = nth[a['clinicId']] = (nth[a['clinicId']] ?? -1) + 1;
          return <String, dynamic>{
            'paymentId': 'demo-waiting-${a['appointmentId']}',
            'reason': i == 2 ? 'PAID_AGAIN' : 'UNANSWERED',
            'since': _iso(DateTime.now().subtract(Duration(hours: 3 - i))),
            'startedAt': _iso(DateTime.now().subtract(Duration(hours: 28 - i * 2))),
            'payerPhone': '6.. ... ${412 + i * 91}',
            'transId': null,
            // The first answers when asked again; the others stay silent.
            'answers': i == 0,
            ..._of(a),
          };
        }(),
    ];
  }();

  List<Map<String, dynamic>> get earlier => _earlier ??= () {
    final now = DateTime.now();
    final noon = ClinicClock.onDate(ClinicClock.isoDate(now));
    final nth = <Object?, int>{};
    return [
      for (final a in _inUnits(3, 18))
        () {
          final i = nth[a['clinicId']] = (nth[a['clinicId']] ?? -1) + 1;
          // Half of them today, then a few on each day before.
          final ago = i < 9 ? 0 : 1 + (i - 9) % 4;
          final today = now.subtract(Duration(minutes: (i + 1) * 25));
          final at = ago > 0
              ? noon.subtract(Duration(days: ago)).add(Duration(hours: i % 7, minutes: i))
              : (ClinicClock.isoDate(today) == ClinicClock.isoDate(now) ? today : now);
          final mobile = i % 3 == 1;
          return <String, dynamic>{
            'paymentId': 'demo-taken-${a['appointmentId']}',
            'method': mobile ? 'MOBILE_MONEY' : 'CASH',
            'standing': switch (i) {
              3 => 'UNDONE',
              4 => 'GIVEN_BACK',
              7 => 'PAID_AGAIN',
              _ => 'TAKEN',
            },
            'takenAt': _iso(at),
            'takenBy': mobile ? null : 'Nadine Fotso',
            'payerPhone': mobile ? '6.. ... ${217 + i * 37}' : null,
            'undoneAt': i == 3 ? _iso(at.add(const Duration(minutes: 6))) : null,
            'undoneBy': i == 3 ? 'Nadine Fotso' : null,
            'undoneReason': i == 3 ? 'Wrong patient' : null,
            ..._of(a),
          };
        }(),
    ];
  }();

  /// What was paid while the demo was open.
  Iterable<Map<String, dynamic>> get _here sync* {
    for (final a in hospital.appointments) {
      final p = hospital.payments[a['appointmentId']];
      if (p == null || p['paid'] != true) continue;
      final cash = p['method'] == 'CASH';
      yield {
        'paymentId': 'demo-here-${a['appointmentId']}',
        'method': cash ? 'CASH' : 'MOBILE_MONEY',
        'standing': 'TAKEN',
        'takenAt': _iso(p['takenAt'] as DateTime? ?? p['asked'] as DateTime? ?? DateTime.now()),
        'takenBy': p['takenBy'],
        'payerPhone': null,
        ..._of(a),
      };
    }
  }

  /// Cash taken back stays on the list, with why.
  void undone({required String found, required Map<String, dynamic> was, required String reason}) {
    final a = hospital.appointments.where((a) => a['appointmentId'] == found).firstOrNull;
    if (a == null) return;
    _undone.add({
      'paymentId': 'demo-undone-${_undone.length}',
      'method': 'CASH',
      'standing': 'UNDONE',
      'takenAt': _iso(was['takenAt'] as DateTime? ?? DateTime.now()),
      'takenBy': was['takenBy'],
      'undoneAt': _iso(DateTime.now()),
      'undoneBy': was['takenBy'],
      'undoneReason': reason,
      ..._of(a),
    });
  }

  Map<String, dynamic>? answer(
    String method,
    String path,
    Map<String, String> asked,
    Map<String, dynamic> body,
    String? unit,
  ) {
    bool ours(Map<String, dynamic> p) => unit == null || (p['visit'] as Map)['clinicId'] == unit;
    if (method == 'GET' && path == '/payments') {
      return {
        'payments': [
          for (final p in waiting)
            if (ours(p)) ({...p}..remove('answers')),
        ],
      };
    }
    if (method == 'GET' && path == '/payments/taken') {
      final from = asked['from'] ?? ClinicClock.isoDate(DateTime.now());
      final to = asked['to'] ?? from;
      final listed = [
        for (final p in [..._undone, ..._here, ...earlier])
          if (ours(p))
            if (ClinicClock.isoDate(DateTime.parse('${p['takenAt']}')) case final day
                when day.compareTo(from) >= 0 && day.compareTo(to) <= 0)
              p,
      ]..sort((a, b) => '${b['takenAt']}'.compareTo('${a['takenAt']}'));
      final held = listed.where((p) => p['standing'] == 'TAKEN' || p['standing'] == 'PAID_AGAIN');
      return {
        'from': from,
        'to': to,
        'clinicId': unit,
        'payments': listed,
        'totals': [
          for (final way in const ['CASH', 'MOBILE_MONEY'])
            if (held.where((p) => p['method'] == way).toList() case final of when of.isNotEmpty)
              {
                'method': way,
                'currency': 'XAF',
                'count': of.length,
                'amountMinor': of.fold<num>(0, (n, p) => n + (p['amountMinor'] as num)),
              },
        ],
      };
    }
    final done = RegExp(r'^/payments/([^/]+)/(check|close)$').firstMatch(path);
    if (method != 'POST' || done == null) return null;
    final p = waiting.where((p) => p['paymentId'] == Uri.decodeComponent(done.group(1)!)).firstOrNull;
    if (p == null) return null;
    final closes = done.group(2) == 'close';
    if (closes && '${body['note'] ?? ''}'.trim().isEmpty) return null;
    final leaves = closes || p['answers'] == true;
    if (leaves) waiting.remove(p);
    final paid = closes ? p['reason'] == 'PAID_AGAIN' : leaves;
    return {'paymentId': p['paymentId'], 'status': paid ? 'SUCCESSFUL' : 'PENDING', 'paid': paid, 'listed': !leaves};
  }
}
