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
  final date = d['date'] is String ? ClinicClock.day(ClinicClock.onDate(d['date'] as String)) : 'another day';
  final missed = (d['noShows'] as num?)?.toInt() ?? 0;
  final here = (d['here'] as num?)?.toInt() ?? 1;
  return switch (d['rule']) {
    'PATIENT_HAS_VISIT' =>
      'This patient already has a visit at that time: ${d['reference'] ?? ''}, $when. '
          'Choose another time, or move that visit first.',
    'CLINICIAN_NOT_WORKING' => 'The doctor is not working at that time any more. Choose another time.',
    'VISIT_STARTED' => 'This visit has already started.',
    'STILL_PROCESSING' =>
      "This booking is still being made. Look at the patient's visits in a moment before you try again.",
    'TURN_AFTER_CLOSING' => 'This session ends before their turn would come. Choose another session.',
    'NOT_TODAY' => 'This visit is on $date, not today, so an arrival cannot be recorded.',
    'CALLED_FROM_QUEUE' => 'A place in the queue is called from the Queue page.',
    'CLINICIAN_AWAY' => 'That doctor is marked away now. Choose another doctor.',
    'DOCTOR_HAS_PATIENT' =>
      'That doctor still has a patient (${d['reference'] ?? ''}). Finish that visit first, or choose another doctor.',
    'HELD_FOR_BOOKED_PATIENT' =>
      'The doctor is held for place ${d['position'] ?? ''}, who has not arrived. '
          'Phone them, or call someone else with a reason.',
    'PATIENTS_HERE' => '$here ${here == 1 ? 'patient is' : 'patients are'} here. See them before closing the session.',
    'SESSION_CLOSED' => 'This session has closed. Give the patient a place in the next one.',
    'INVITATION_CLOSED' => 'That invitation has closed.',
    'GUARDIAN_REQUIRED' => 'The patient is under age. A guardian must be linked first, or you can book for them.',
    'MISSED_VISITS' =>
      'This patient has $missed missed ${missed == 1 ? 'visit' : 'visits'} in ${d['days'] ?? ''} days.',
    'NOTHING_TO_UNDO' => 'There is no arrival or missed visit to undo here any more.',
    'NOT_HERE' => 'This patient is not recorded as here, so they cannot have left.',
    'UNDO_SAME_DAY' => 'This visit was on $date. A record can only be undone on the day itself.',
    _ => null,
  };
}

/// Why it did not go through: the rule, the connection, or the API's own words.
String staffFailure(ApiError e) => e.outcomeUnknown ? unsentText(e) : staffRefusal(e) ?? sentence(unsentText(e));
