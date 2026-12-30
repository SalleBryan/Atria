import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart' show unsentText;
import '../patient/data.dart';

/// Why something a colleague asked for did not go through, in words about the
/// patient rather than to them (web/src/components/refusals.ts, reader
/// "staff"). Null where the API named no rule known here.
String? staffRefusal(ApiError e) {
  final d = e.detail ?? const {};
  final at = DateTime.tryParse('${d['startAt'] ?? ''}');
  final when = at == null ? '' : '${ClinicClock.day(at)}, ${ClinicClock.time(at)}';
  final date = d['date'] is String ? ClinicClock.day(ClinicClock.onDate(d['date'] as String)) : tr('another day');
  final missed = (d['noShows'] as num?)?.toInt() ?? 0;
  final here = (d['here'] as num?)?.toInt() ?? 1;
  return switch (d['rule']) {
    'PATIENT_HAS_VISIT' => tr(
      'This patient already has a visit at that time: {0}, {1}. '
      'Choose another time, or move that visit first.',
      [d['reference'] ?? '', when],
    ),
    'CLINICIAN_NOT_WORKING' => tr('The doctor is not working at that time any more. Choose another time.'),
    'VISIT_STARTED' => tr('This visit has already started.'),
    'STILL_PROCESSING' => tr(
      "This booking is still being made. Look at the patient's visits in a moment before you try again.",
    ),
    'TURN_AFTER_CLOSING' => tr('This session ends before their turn would come. Choose another session.'),
    'NOT_TODAY' => tr('This visit is on {0}, not today, so an arrival cannot be recorded.', [date]),
    'CALLED_FROM_QUEUE' => tr('A place in the queue is called from the Queue page.'),
    'CLINICIAN_AWAY' => tr('That doctor is marked away now. Choose another doctor.'),
    'DOCTOR_HAS_PATIENT' => tr(
      'That doctor still has a patient ({0}). Finish that visit first, or choose another doctor.',
      [d['reference'] ?? ''],
    ),
    'HELD_FOR_BOOKED_PATIENT' => tr(
      'The doctor is held for place {0}, who has not arrived. '
      'Phone them, or call someone else with a reason.',
      [d['position'] ?? ''],
    ),
    'PATIENTS_HERE' => tr('{0} {1} here. See them before closing the session.', [
      here,
      here == 1 ? tr('patient is') : tr('patients are'),
    ]),
    'SESSION_CLOSED' => tr('This session has closed. Give the patient a place in the next one.'),
    'INVITATION_CLOSED' => tr('That invitation has closed.'),
    'GUARDIAN_REQUIRED' => tr('The patient is under age. A guardian must be linked first, or you can book for them.'),
    'MISSED_VISITS' => tr('This patient has {0} missed {1} in {2} days.', [
      missed,
      missed == 1 ? tr('visit') : tr('visits'),
      d['days'] ?? '',
    ]),
    'NOTHING_TO_UNDO' => tr('There is no arrival or missed visit to undo here any more.'),
    'NOT_HERE' => tr('This patient is not recorded as here, so they cannot have left.'),
    'UNDO_SAME_DAY' => tr('This visit was on {0}. A record can only be undone on the day itself.', [date]),
    _ => null,
  };
}

/// Why it did not go through: the rule, the connection, or the API's own words.
String staffFailure(ApiError e) => e.outcomeUnknown ? unsentText(e) : staffRefusal(e) ?? sentence(unsentText(e));
