import 'package:atria/patient/data.dart';
import 'package:atria/patient/visit_record.dart';
import 'package:flutter_test/flutter_test.dart';

Appointment visit(String id, {String? sessionId, String state = 'BOOKED'}) => Appointment({
  'appointmentId': id,
  'clinicId': 'u-opd',
  'startAt': '2026-09-24T11:50:00Z',
  'endAt': '2026-09-24T12:20:00Z',
  'state': state,
  'sessionId': ?sessionId,
});

void main() {
  final now = DateTime.utc(2026, 9, 24, 12);

  test('a queue place stays ahead until its arrival window closes', () {
    final list = [visit('place', sessionId: 'se-1'), visit('visit')];
    expect(upcoming(list, now).map((a) => a.id), ['place']);
    expect(past(list, now).map((a) => a.id), ['visit']);
  });

  test('a visit going on now stays in front, whatever its time says, for that day only', () {
    for (final state in ['ARRIVED', 'IN_CONSULTATION']) {
      final list = [visit('place', sessionId: 'se-1'), visit('here', state: state)];
      expect(upcoming(list, now).map((a) => a.id), ['here', 'place']);
      expect(past(list, now), isEmpty);
      expect(past(list, now.add(const Duration(days: 1))), hasLength(2));
    }
    expect(upcoming([visit('seen', state: 'COMPLETED')], now), isEmpty);
  });

  test('a place given up is not ahead', () {
    final list = [visit('place', sessionId: 'se-1', state: 'PATIENT_CANCELLED')];
    expect(upcoming(list, now), isEmpty);
  });

  test('a closed fee is a record, and the hospital makes the refund', () {
    expect(feeFacts(null), isEmpty);
    expect(
      feeFacts({
        'amountMinor': 25000,
        'currency': 'XAF',
        'practice': 'SPECIALIST',
        'outcome': 'CANCELLED_LATE',
        'entitlement': 'PARTIAL',
      }),
      [
        ('Fee record', '25,000 XAF, specialist'),
        ('Refund', 'Partial refund · Cancelled late. This is a record; the hospital makes any refund itself.'),
      ],
    );
  });

  test('what happened says who did it, and where it was before', () {
    final moved = happened({
      'kind': 'RESCHEDULED',
      'actorRole': 'RECEPTIONIST',
      'byYou': false,
      'occurredAt': '2026-09-20T08:00:00Z',
      'previousStartAt': '2026-09-24T11:50:00Z',
      'reason': 'The doctor is away',
    });
    expect(moved.title, startsWith('Moved from Thu 24 Sep, 12:50 by a receptionist'));
    expect(moved.line, 'Sun 20 Sep, 09:00 · The doctor is away');
    expect(happened({'kind': 'CANCELLED', 'byYou': true}).title, 'Cancelled by you');
    expect(happened({'kind': 'CANCELLED', 'toState': 'CLINIC_CANCELLED'}).title, 'Cancelled by the hospital');
    expect(happened({'kind': 'SOMETHING_NEW'}).title, 'Something new');
  });

  test('a visit from before the record began still says it was booked', () {
    final told = activity(visit('old'), null, emailed: true, leadHours: 24);
    expect(told.map((t) => t.title), containsAll(['Booked in Atria', 'Confirmation email sent']));
    expect(
      activity(visit('gone', state: 'PATIENT_CANCELLED'), null, emailed: false, leadHours: 24).last.title,
      contains('ancelled'),
    );
  });
}
