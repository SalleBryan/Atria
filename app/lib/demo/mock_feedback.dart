import '../patient/data.dart';
import 'mock_api.dart';

/// What the demo hospital's patients said, as the web preview invents it.
class MockFeedback {
  MockFeedback(this.hospital);
  final MockHospital hospital;

  /// How many answered: enough, a few, or nobody.
  int? answers;
  final _handled = <String>{};

  static const _words = [
    'The doctor took the time to explain my medicine twice. Thank you.',
    'We waited for more than an hour after the time on my message.',
    'Everybody was kind to my mother.',
    'It was hard to find the unit. A sign at the entrance would help.',
  ];

  static Map<String, dynamic> _figures(int answers, List<double> scores, int back) {
    final enough = answers >= 5;
    return {
      'answers': answers,
      'enough': enough,
      'waitingScore': enough ? scores[0] : null,
      'clarityScore': enough ? scores[1] : null,
      'respectScore': enough ? scores[2] : null,
      'wouldReturnPercent': enough ? back : null,
    };
  }

  Map<String, dynamic>? answer(String method, String path, {required bool own, String? unit}) {
    final looked = RegExp(r'^/feedback/([^/]+)/handled$').firstMatch(path)?.group(1);
    if (method == 'POST' && looked != null) {
      _handled.add(Uri.decodeComponent(looked));
      return {'appointmentId': looked, 'handledAt': DateTime.now().toUtc().toIso8601String()};
    }
    if (method != 'GET' || path != '/feedback') return null;
    final total = answers ?? (own ? 18 : 43);
    final few = total < 5;
    final read = {
      'scope': own ? 'own' : 'clinic',
      'on': true,
      'least': 5,
      'total': _figures(total, const [3.4, 4.5, 4.7], 88),
    };
    if (own) return {...read, 'comments': few ? const <String>[] : _words};
    final staff = hospital.clinicians.where((c) => c['clinicId'] == unit).take(8).toList();
    final seen = hospital.appointments.where((a) => a['clinicId'] == unit).take(2).toList();
    return {
      ...read,
      'clinicians': [
        if (total > 0)
          for (final (i, c) in staff.indexed)
            {
              'clinicianProfileId': c['clinicianProfileId'],
              'name': '${c['givenName']} ${c['familyName']}',
              ..._figures(few ? 1 : 2 + (i * 7) % 19, [
                3.1 + ((i * 3) % 16) / 10,
                4.2 + (i % 7) / 10,
                4.4 + (i % 5) / 10,
              ], 80 + (i * 5) % 19),
            },
      ]..sort((a, b) => '${a['name']}'.compareTo('${b['name']}')),
      'concerns': [
        if (!few)
          for (final (i, a) in seen.indexed)
            {
              'appointmentId': a['appointmentId'],
              'reference': a['reference'],
              'visitDay': ClinicClock.shiftDate(ClinicClock.isoDate(DateTime.now()), -2 - i),
              'clinicId': a['clinicId'],
              'clinicianProfileId': staff.elementAtOrNull(i)?['clinicianProfileId'],
              'comment': const [
                'Somebody spoke loudly about my result in the corridor, where other patients could hear.',
                'My bag was taken from the waiting room while I was inside.',
              ][i],
              'handledAt': _handled.contains(a['appointmentId']) ? '2026-01-01T00:00:00Z' : null,
            },
      ]..sort((a, b) => (a['handledAt'] == null ? 0 : 1) - (b['handledAt'] == null ? 0 : 1)),
    };
  }
}
