import 'package:atria/patient/data.dart';
import 'package:atria/patient/queue_today.dart';
import 'package:flutter_test/flutter_test.dart';

QueueSession session(String date, String start, String end, {int left = 5, String unit = 'u-opd'}) => QueueSession({
  'sessionId': '$unit-$date-$start',
  'clinicId': unit,
  'sessionDate': date,
  'startTime': start,
  'endTime': end,
  'remaining': left,
});

Appointment ticket(String state) => Appointment({
  'appointmentId': 'a-1',
  'sessionId': 'u-opd-2026-12-29-08:00',
  'position': 12,
  'state': state,
  'startAt': '2026-12-29T08:30:00Z',
  'endAt': '2026-12-29T09:00:00Z',
});

PatientData hospital([List<Appointment> visits = const []]) => PatientData(
  appointments: visits,
  clinicians: const [],
  clinics: [
    Clinic({'clinicId': 'u-opd', 'name': 'Outpatient Unit'}),
    Clinic({'clinicId': 'u-two', 'name': 'Second Unit'}),
  ],
  types: [
    AppointmentType({'appointmentTypeId': 't', 'serviceLine': 'GENERAL', 'clinicIds': <String>[]}),
  ],
);

/// What Home may truthfully say about seeing a doctor today, as
/// web/src/patient/queueToday.test.ts holds the web to it.
void main() {
  // 09:00 at the clinic, an hour ahead of UTC.
  final now = DateTime.parse('2026-12-29T08:00:00Z');
  ({String title, String line, String to}) words(
    List<QueueSession>? sessions, {
    bool failed = false,
    List<Appointment> visits = const [],
  }) {
    final data = hospital(visits);
    return queueWords(data, queueUnits(data), sessions, failed: failed, now: now);
  }

  test('a session that is running is open until its end', () {
    final said = words([session('2026-12-29', '08:00', '12:00', left: 1)]);
    expect(said.title, 'See a doctor today');
    expect(said.line, '1 place left, open until 12:00');
    expect(said.to, '/queue');
  });

  test('one later today gives its hours', () {
    expect(words([session('2026-12-29', '13:00', '16:30')]).line, '5 places left, 13:00 to 16:30');
  });

  test('today full, and today over, each say so with the next one', () {
    final tomorrow = session('2026-12-30', '08:00', '12:00');
    expect(
      words([session('2026-12-29', '08:00', '12:00', left: 0), tomorrow]).line,
      'Today is full. Next: Wed 30 Dec, 08:00 to 12:00',
    );
    expect(
      words([session('2026-12-29', '07:00', '09:00'), tomorrow]).line,
      'No sessions left today. Next: Wed 30 Dec, 08:00 to 12:00',
    );
  });

  test('nothing published, and nothing left, are not the same', () {
    expect(words(const []).line, startsWith('No sessions are published yet'));
    expect(
      words([session('2026-12-29', '08:00', '12:00', left: 0)]).line,
      startsWith('Every published session is full'),
    );
  });

  test('with several queues it names the one it opens', () {
    final said = words([
      session('2026-12-29', '13:00', '16:00'),
      session('2026-12-29', '08:00', '12:00', unit: 'u-two'),
    ]);
    expect(said.line, 'Second Unit. 5 places left, open until 12:00');
    expect(said.to, '/queue?unit=u-two');
  });

  test('a place already held today opens its ticket', () {
    final said = words([session('2026-12-29', '08:00', '12:00')], visits: [ticket('BOOKED')]);
    expect(said.title, 'You have a place today');
    expect(said.line, 'Outpatient queue, place 12 · arrive 09:30');
    expect(said.to, '/visits/a-1');
    expect(words(null, visits: [ticket('PATIENT_CANCELLED')]).title, 'See a doctor');
  });

  test('before the sessions are read, and when they cannot be', () {
    expect(words(null).line, "Checking today's sessions");
    expect(words(null, failed: true).line, contains('could not check'));
  });

  test('a reminder is promised only when the visit was booked early enough', () {
    Appointment booked(String at) =>
        Appointment({'appointmentId': 'a', 'startAt': '2026-12-31T09:00:00Z', 'createdAt': at});
    expect(reminderAt(booked('2026-12-29T08:00:00Z')), DateTime.parse('2026-12-30T09:00:00Z'));
    expect(reminderAt(booked('2026-12-30T10:00:00Z')), isNull);
    expect(reminderAt(booked('2026-12-29T08:00:00Z'), 72), isNull);
  });
}
