import '../api/api.dart';
import '../config.dart';
import '../patient/data.dart' show ClinicClock;
import 'demo.dart' show DemoProfile;
import 'mock_api.dart';

/// The demo patient's children, and the copy of what is held, as the web
/// preview makes them up (web: dev/mockApi.ts). Nobody to begin with.
class MockFamily {
  MockFamily(this.hospital);
  final MockHospital hospital;
  final children = <Map<String, dynamic>>[];
  int most = 10;
  bool underAge = false;
  Map<String, dynamic>? guardian;
  int _made = 0;

  /// The code that links a child with an account of their own.
  static const code = 'K7QM-4XTP';

  Map<String, dynamic> add(String givenName, String born, {String relation = 'PARENT', bool ofAge = false}) {
    _made++;
    final child = {
      'patientProfileId': 'pp-child-$_made',
      'patientNumber': 'DEM-0002${_made.toString().padLeft(2, '0')}',
      'givenName': givenName,
      'familyName': 'Ngo',
      'dateOfBirth': born,
      'relation': relation,
      'hasAccount': ofAge,
      'comesOfAgeOn': '${int.parse(born.substring(0, 4)) + 18}${born.substring(4)}',
      'ofAge': ofAge,
    };
    children.add(child);
    hospital.patients['pp-child-$_made'] = {'givenName': givenName, 'familyName': 'Ngo'};
    return child;
  }

  Never _no(int status, String rule, [Map<String, dynamic> more = const {}]) =>
      throw ApiError(status, 'Refused.', 'conflict', {'rule': rule, ...more});

  Map<String, dynamic>? answer(String method, String path, Object? body, DemoProfile me) {
    final b = body is Map ? body.cast<String, dynamic>() : const <String, dynamic>{};
    switch ((method, path)) {
      case ('GET', '/me/children'):
        return {'children': children, 'most': most, 'ageOfMajority': 18};
      case ('POST', '/me/guardian-code'):
        return {'code': code, 'until': DateTime.now().toUtc().add(const Duration(days: 1)).toIso8601String()};
      case ('POST', '/me/children'):
        if (children.length >= most) _no(409, 'TOO_MANY_CHILDREN', {'most': most});
        if (b['code'] != null && b['code'] != code) _no(404, 'CODE_WRONG');
        final born = b['dateOfBirth'] as String? ?? '2012-08-09';
        final now = DateTime.now();
        if (DateTime.parse(born).isBefore(DateTime(now.year - 18, now.month, now.day))) _no(400, 'OF_AGE');
        final made = add(b['givenName'] as String? ?? 'Samuel', born, relation: '${b['relation']}');
        if (b['familyName'] != null) made['familyName'] = b['familyName'];
        return made;
      case ('POST', '/me/export'):
        return _copyOf('${b['patientProfileId']}', me);
    }
    if (method == 'DELETE' && path.startsWith('/me/children/')) {
      final id = path.split('/').last;
      final child = children.firstWhere((c) => c['patientProfileId'] == id);
      final ahead = hospital.appointments.where((a) => a['patientProfileId'] == id && a['state'] == 'BOOKED').length;
      if (ahead > 0 && child['ofAge'] != true) _no(409, 'VISITS_AHEAD', {'visits': ahead});
      children.remove(child);
      return {'stopped': true};
    }
    return null;
  }

  Map<String, dynamic> _copyOf(String id, DemoProfile me) {
    final child = children.where((c) => c['patientProfileId'] == id).firstOrNull;
    final since = '${ClinicClock.shiftDate(ClinicClock.isoDate(DateTime.now()), -110)}T08:00:00Z';
    String? named(List<Map<String, dynamic>> of, String key, Object? value, List<String> words) {
      final found = of.where((x) => x[key] == value).firstOrNull;
      return found == null ? null : words.map((w) => found[w]).whereType<String>().join(' ');
    }

    final visits = hospital.appointments.where((a) => a['patientProfileId'] == id).toList();
    return {
      'format': 'atria.my-data.v1',
      'madeAt': DateTime.now().toUtc().toIso8601String(),
      'hospital': AtriaConfig.hospital,
      'timeZone': 'Africa/Douala',
      'person':
          child ??
          {
            'givenName': me.givenName,
            'familyName': me.familyName,
            'dateOfBirth': me.dateOfBirth,
            'phoneE164': me.phone,
            'email': me.email,
            'preferredLanguage': me.language,
            'createdAt': since,
            'termsAcceptedAt': since,
          },
      'patient': {
        'patientNumber': child?['patientNumber'] ?? 'DEM-000120',
        'source': child == null ? 'SELF' : 'GUARDIAN',
        'createdAt': since,
        'guardian': child == null
            ? null
            : {'givenName': me.givenName, 'familyName': me.familyName, 'relation': child['relation']},
      },
      'visits': [
        for (final (i, v) in visits.indexed)
          {
            for (final k in const ['appointmentId', 'reference', 'startAt', 'state']) k: v[k],
            'unit': named(hospital.clinics, 'clinicId', v['clinicId'], const ['name']),
            'clinician': named(hospital.clinicians, 'clinicianProfileId', v['clinicianProfileId'], const [
              'givenName',
              'familyName',
            ]),
            'type': named(hospital.types, 'appointmentTypeId', v['appointmentTypeId'], const ['name']),
            'fee': {'amountMinor': 10000, 'currency': 'XAF'},
            if (i == 0)
              'answersBefore': {
                'answers': [
                  {'question': 'What brings you?', 'answer': 'A cough since Monday'},
                  {'question': 'Any allergy?', 'answer': false},
                ],
              },
            'history': [
              {'kind': 'BOOKED', 'occurredAt': v['createdAt'] ?? since, 'byYou': true, 'reason': null},
            ],
          },
      ],
      'messages': [
        for (final v in visits.take(2))
          {
            'appointmentId': v['appointmentId'],
            'kind': 'BOOKING_CONFIRMATION',
            'channel': 'EMAIL',
            'sentTo': me.email,
            'deliveryState': 'DELIVERED',
            'at': v['createdAt'] ?? since,
          },
      ],
      'consents': [
        {'purpose': 'TERMS', 'version': '0.2', 'grantedAt': since, 'byGuardian': child != null},
      ],
      'devicesNotified': 1,
      'leftOut': ['WHO_READ_THE_RECORD', 'REFERRAL_NOTES', 'STAFF_REASONS', 'MESSAGES_OVER_A_YEAR_OLD'],
    };
  }
}
