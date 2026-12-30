import 'dart:math' as math;

import 'package:atria/demo/demo.dart';
import 'package:atria/patient/data.dart';

/// One visit as the API gives it, [from] minutes from [now].
Map<String, dynamic> aVisit(
  String id, {
  required int from,
  String state = 'BOOKED',
  String patient = 'pp-ekambi',
  String? clinician = 's-nkoulou',
  String clinic = 'u-rhb-medicine',
  String type = 'at-spec-first',
  int lasts = 30,
  DateTime? now,
  Map<String, dynamic> more = const {},
}) {
  final start = (now ?? DateTime.now()).toUtc().add(Duration(minutes: from));
  return {
    'appointmentId': id,
    'reference': 'APT-$id',
    'clinicId': clinic,
    'patientProfileId': patient,
    'appointmentTypeId': type,
    'clinicianProfileId': clinician,
    'sessionId': null,
    'startAt': start.toIso8601String(),
    'endAt': start.add(Duration(minutes: lasts)).toIso8601String(),
    'state': state,
    'channel': 'WEB',
    'version': 1,
    'createdAt': start.subtract(const Duration(days: 3)).toIso8601String(),
    ...more,
  };
}

/// [from] minutes from now, kept within today: just after midnight a visit two
/// hours ago would be yesterday's, and just before it one to come tomorrow's.
int _today(int from) {
  final now = ClinicClock.local(DateTime.now());
  final gone = now.hour * 60 + now.minute;
  return from.clamp(1 - math.max(gone, 1), math.max(1439 - gone, 0));
}

/// Today in one unit, with one visit of every kind a day page tells apart:
/// one never recorded, one waiting, two still to come, one without a time,
/// one seen and one cancelled.
void aDay(DemoApi api) {
  final names = api.hospital.patients.keys.where((id) => id != 'pp-preview').toList();
  _clearToday(api);
  api.hospital.appointments.addAll([
    aVisit('seen', from: _today(-180), state: 'COMPLETED', patient: names[0]),
    aVisit('asked', from: _today(-120), patient: names[1]),
    aVisit('waiting', from: _today(-35), state: 'ARRIVED', patient: names[2]),
    aVisit('next', from: _today(-5), patient: names[3]),
    aVisit('later', from: _today(40), patient: names[4 % names.length]),
    aVisit('moved', from: _today(70), state: 'DISRUPTED', patient: names[5 % names.length]),
    aVisit('off', from: _today(100), state: 'PATIENT_CANCELLED', patient: names[6 % names.length]),
  ]);
}

/// Nobody booked today, in any unit.
void nobodyToday(DemoApi api) => _clearToday(api);

/// Nobody booked at all.
void nobodyEver(DemoApi api) => api.hospital.appointments.clear();

void _clearToday(DemoApi api) {
  final today = ClinicClock.isoDate(DateTime.now());
  api.hospital.appointments.removeWhere((a) => ClinicClock.isoDate(DateTime.parse(a['startAt'] as String)) == today);
}
