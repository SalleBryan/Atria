import 'dart:math';

import '../l10n/words.dart';
import '../api/api.dart';
import '../staff/day_rules.dart' show count;
import 'data.dart';

/// Booking a time, as web/src/patient/BookDoctor.tsx does it: what is free,
/// asking for it, and what each answer means to the person who asked.

/// One key for one choice. It is sent again with the same time, so a retry
/// after a lost answer returns the booking instead of a false conflict.
String newKey() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

/// A version 4 UUID, which a payment is known by.
String newUuid() {
  final r = Random.secure();
  final b = List.generate(16, (_) => r.nextInt(256));
  b[6] = b[6] & 0x0f | 0x40;
  b[8] = b[8] & 0x3f | 0x80;
  final hex = b.map((n) => n.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-'
      '${hex.substring(20)}';
}

/// An instant as the API writes it.
String wire(DateTime at) => at.toUtc().toIso8601String().replaceFirst(RegExp(r'\.\d+Z$'), 'Z');

/// The free starts of a run of dates, up to a week, in one request (NFR-PERF-01).
Future<Map<String, List<DateTime>>> freeDays(Api api, String clinicianId, String typeId, String from, String to) async {
  final found = await api.get(
    '/clinicians/${Uri.encodeComponent(clinicianId)}/slots?from=$from&to=$to&typeId=${Uri.encodeComponent(typeId)}',
  );
  return {
    for (final e in (found['days'] as Map? ?? const {}).entries)
      '${e.key}': [for (final s in (e.value as List? ?? const [])) DateTime.parse((s as Map)['startAt'] as String)],
  };
}

/// The last date that can be booked, where the kind of visit sets one.
String? lastDate(AppointmentType type) =>
    type.maxAdvanceDays == null ? null : ClinicClock.isoDate(DateTime.now().add(Duration(days: type.maxAdvanceDays!)));

/// How a request for a time or a place ended.
sealed class Asked {
  const Asked();
}

class Made extends Asked {
  const Made(this.visit);
  final Appointment visit;
}

/// Somebody else has it: nothing was written (FR-BKG-03).
class Gone extends Asked {
  const Gone();
}

/// A rule stands in the way, and trying the same again will not help.
/// [again]: what is free has changed, so it is read afresh.
class Refused extends Asked {
  const Refused(this.why, {this.again = false});
  final String why;
  final bool again;
}

/// It did not get through; the choice is kept.
class Unsent extends Asked {
  const Unsent(this.why, {required this.outcomeUnknown, required this.passing});
  final String why;
  final bool outcomeUnknown;

  /// The same request may work in a moment.
  final bool passing;
}

/// Why a time was refused when it is not simply that somebody took it
/// (web/src/components/refusals.ts). The API answers 409 for several reasons
/// and names the rule it applied.
String? refusalText(ApiError e) {
  final d = e.detail ?? const {};
  final at = DateTime.tryParse('${d['startAt'] ?? ''}');
  final when = at == null ? '' : '${ClinicClock.day(at)}, ${ClinicClock.time(at)}';
  final missed = (d['noShows'] as num?)?.toInt() ?? 0;
  return switch (d['rule']) {
    'PATIENT_HAS_VISIT' => tr(
      'You already have a visit at that time: {0}, {1}. '
      'Choose another time, or move that visit first.',
      [d['reference'] ?? '', when],
    ),
    'CLINICIAN_NOT_WORKING' => tr('The doctor is not seeing patients at that time any more. Choose another time.'),
    'VISIT_STARTED' => tr('This visit has already started, so it cannot be changed here. Speak to the desk.'),
    'INVITATION_CLOSED' => tr('This invitation has closed. Your place has not changed: come at your arrival time.'),
    'STILL_PROCESSING' => tr('Your booking is still being made. Look in My visits in a moment before you try again.'),
    'TURN_AFTER_CLOSING' => tr('This session ends before your turn would come. Choose another session.'),
    'SESSION_CLOSED' => tr('This session has closed. Choose another session.'),
    'GUARDIAN_REQUIRED' => tr(
      'An adult books for you while you are under age. '
      'Under Account, Your guardian, get a code to give them.',
    ),
    'MISSED_VISITS' => tr(
      'After {0} missed {1} in {2} days, visits can be booked up to '
      '{3} hours ahead. The desk can book further ahead for you.',
      [missed, missed == 1 ? tr('visit') : tr('visits'), d['days'] ?? '', d['bookWithinHours'] ?? ''],
    ),
    _ => null,
  };
}

/// What happened, for a change that did not get through.
String unsentText(ApiError e) => switch (e) {
  ApiError(status: 0, outcomeUnknown: true) => tr(
    'The connection dropped before we heard back, so we cannot tell whether it went through.',
  ),
  ApiError(status: 0) => tr('You are offline, so nothing was sent.'),
  ApiError(outcomeUnknown: true) => tr('Atria did not answer in time, so we cannot tell whether it went through.'),
  ApiError(status: 429) => tr('That was a lot in a short time. Wait a minute, then go on.'),
  ApiError(passing: true) => tr('Atria is having trouble right now. Wait a moment and try again.'),
  _ => e.message,
};

/// Why a change to a visit did not go through, for the patient.
String failureText(ApiError e) => refusalText(e) ?? unsentText(e);

Asked _refused(ApiError e, {required bool conflictIsGone}) {
  final why = refusalText(e);
  if (why != null) {
    return Refused(why, again: const ['CLINICIAN_NOT_WORKING', 'SESSION_CLOSED'].contains(e.detail?['rule']));
  }
  if (e.status == 409 && conflictIsGone) return const Gone();
  return Unsent(unsentText(e), outcomeUnknown: e.outcomeUnknown, passing: e.passing);
}

/// Ask for one time with one doctor (FR-BKG-01, FR-BKG-02).
Future<Asked> askForTime(
  Api api, {
  required String typeId,
  required String clinicianId,
  required DateTime at,
  required String key,
  Map<String, Object?>? answers,
}) async {
  try {
    final made = await api.send(
      'POST',
      '/appointments',
      {
        'appointmentTypeId': typeId,
        'clinicianProfileId': clinicianId,
        'startAt': wire(at),
        if (answers != null) 'intake': {'answers': answers, 'consent': true},
      },
      {'Idempotency-Key': key},
    );
    return Made(Appointment(made));
  } on ApiError catch (e) {
    return _refused(e, conflictIsGone: true);
  }
}

/// Take the next place in a session (FR-BKG-09). There is no key here, so a
/// lost answer is looked up in My visits before anybody tries again.
Future<Asked> askForPlace(Api api, String sessionId) async {
  try {
    return Made(Appointment(await api.send('POST', '/sessions/${Uri.encodeComponent(sessionId)}/tickets')));
  } on ApiError catch (e) {
    return _refused(e, conflictIsGone: false);
  }
}

/// "today", "tomorrow" or "Wed 23 Dec", for the middle of a sentence.
String dayWord(DateTime at, [DateTime? now]) => switch (ClinicClock.daysOff(at, now)) {
  0 => tr('today'),
  1 => tr('tomorrow'),
  _ => ClinicClock.day(at),
};

/// "24 hours", "90 minutes".
String lengthWords(int minutes) {
  return minutes % 60 == 0 ? count(minutes ~/ 60, 'hour') : count(minutes, 'minute');
}
