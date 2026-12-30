import '../l10n/words.dart';
import 'data.dart';

/// Which visits wait for the patient to answer, and what each one asks
/// (web/src/patient/answers.ts).
///
/// A disrupted visit has lost its time, so the patient chooses another; one
/// whose type only staff may book cannot be moved by the patient, so they are
/// sent to the unit instead. A procedure the unit has placed is booked at a
/// time the patient has not agreed to yet, so they confirm it.
enum Ask { newTime, callUnit, confirmTime }

/// A time staff set that the patient has not agreed to.
bool unconfirmed(Appointment visit, AppointmentType? type) =>
    type?.serviceLine == 'PROCEDURE' && const ['BOOKED', 'RESCHEDULED'].contains(visit.state);

Ask? askOf(Appointment visit, AppointmentType? type, [DateTime? now]) {
  if (visit.sessionId != null) return null;
  // Kept until the day closes, also once the old time has passed: a new one can still be chosen.
  if (visit.state == 'DISRUPTED') return choosesOwnTime(type) ? Ask.newTime : Ask.callUnit;
  if (unconfirmed(visit, type) && visit.startAt.isAfter(now ?? DateTime.now())) return Ask.confirmTime;
  return null;
}

/// A visit in one of these states is going ahead, so its card needs no label.
const asPlanned = ['BOOKED', 'CONFIRMED'];

/// An old procedure request (ADR 0026): it never held a time.
bool isRequest(Appointment visit) => const ['REQUESTED', 'DECLINED'].contains(visit.state);

/// The state in words, with its tone. A time the unit set is not confirmed
/// until the patient says so.
(String, Tone) standingOf(Appointment visit, PatientData data) => askOf(visit, data.typeOf(visit)) == Ask.confirmTime
    ? (tr('Confirm the time'), Tone.awaiting)
    : stateLabel(visit.state);

/// Who or what a visit is with: a queue place reads as the queue and the place.
String visitName(Appointment visit, PatientData data) {
  if (visit.sessionId != null) return tr('Outpatient queue, place {0}', [visit.position ?? '']);
  if (isRequest(visit)) return data.typeOf(visit)?.name ?? tr('Procedure');
  return clinicianName(data.clinicianOf(visit));
}

/// "Mon 28 Dec", with the year when the day alone could be taken for another year's.
String visitDay(DateTime at, [DateTime? now]) {
  final today = now ?? DateTime.now();
  final year = ClinicClock.isoDate(at).substring(0, 4);
  // Half a year either side of now, a day and a month say enough.
  final plain = year == ClinicClock.isoDate(today).substring(0, 4) || at.difference(today).inDays.abs() < 182;
  return plain ? ClinicClock.day(at) : '${ClinicClock.day(at)} $year';
}

/// When a visit is, for its card. One that is off gives no time to come at.
String visitWhen(Appointment visit, [DateTime? now]) {
  final (at, time) = (visit.startAt, ClinicClock.time(visit.startAt));
  if (isRequest(visit)) return tr('asked {0}', [visitDay(visit.createdAt, now)]);
  if (visit.state.endsWith('CANCELLED')) return tr('Was {0}, {1}', [visitDay(at, now), time]);
  final near = at.difference(now ?? DateTime.now()).inDays.abs() < 3 ? ClinicClock.near(at, now) : visitDay(at, now);
  // A queue place has an arrival, not an appointed minute.
  final waits = visit.sessionId != null && activeStates.contains(visit.state);
  return waits ? tr('{0}, arrive {1}', [near, time]) : '$near, $time';
}

/// What a visit that waits for an answer asks, in a line, and what is done about it.
(String, String) askingWords(Ask ask, Appointment visit) {
  final (day, time) = (visitDay(visit.startAt), ClinicClock.time(visit.startAt));
  return switch (ask) {
    Ask.newTime => (tr('{0} at {1} no longer works', [day, time]), tr('Choose a new time')),
    Ask.callUnit => (tr('{0} at {1} no longer works', [day, time]), tr('See what to do')),
    Ask.confirmTime => (tr('The unit chose {0}, {1}', [day, time]), tr('Confirm the time')),
  };
}
