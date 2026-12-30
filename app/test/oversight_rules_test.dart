import 'dart:convert';
import 'dart:io';

import 'package:atria/staff/audit_rules.dart';
import 'package:atria/staff/audit_words.dart';
import 'package:atria/staff/files.dart';
import 'package:atria/staff/message_rules.dart';
import 'package:atria/staff/report_rules.dart';
import 'package:atria/ui/care_chart.dart';
import 'package:flutter_test/flutter_test.dart';

LoggedMessage message(String state, {String kind = 'APPOINTMENT_REMINDER', String channel = 'SMS', String? reason}) =>
    LoggedMessage({
      'messageLogId': 'm',
      'kind': kind,
      'channel': channel,
      'deliveryState': state,
      'failureReason': reason,
      'settledAt': '2026-12-30T08:00:00Z',
      'person': {'name': null, 'phoneE164': '+237600000100'},
    });

void main() {
  group('messages', () {
    test('a day is called complete only when every message is known to have arrived', () {
      String line(List<String> states) => dayLine(countsOf(states.map(message))).strong;
      expect(line(['DELIVERED', 'FAILED', 'SENT']), '1 of 3 messages did not arrive');
      expect(line(['FAILED']), '1 of 1 message did not arrive');
      expect(line(['DELIVERED', 'SENT']), 'No message has failed');
      expect(line(['DELIVERED']), 'Every message arrived');
      expect(line(['CANCELLED', 'CANCELLED']), '2 messages held back');
    });

    test('why one did not arrive is said in words the desk can act on', () {
      expect(reasonWords(null, 'SMS'), isNull);
      expect(reasonWords('No SMS address on file', 'SMS'), 'No mobile number on file.');
      expect(reasonWords('The appointment is PATIENT_CANCELLED', 'SMS'), contains('Cancelled by patient'));
      expect(reasonWords('Phone is currently unreachable/unavailable', 'SMS'), startsWith('The network'));
      expect(reasonWords('Bounce: no mailbox', 'EMAIL'), startsWith('The email address does not exist'));
      expect(reasonWords("the day's SMS budget", 'SMS'), contains('budget'));
      expect(message('DELIVERED', reason: 'x').why, isNull);
    });

    test('kinds are listed the most sent first', () {
      final kinds = kindsOf([message('SENT', kind: 'QUEUE_MOVED'), message('SENT'), message('FAILED')]);
      expect(kinds.map((k) => k.label), ['Reminder', 'Queue moved']);
    });
  });

  group('reports', () {
    test('a period starts where the calendar starts it, over a new year too', () {
      expect(ReportSpan.week.startOf('2027-01-01'), '2026-12-28');
      expect(ReportSpan.week.stepped('2027-01-01', 1), '2027-01-04');
      expect(ReportSpan.month.stepped('2027-01-31', -1), '2026-12-01');
      expect(ReportSpan.month.stepped('2026-12-31', 1), '2027-01-01');
      expect(ReportSpan.year.stepped('2026-06-10', -1), '2025-01-01');
      expect(ReportSpan.week.words('2026-12-30'), '28 December to 3 January');
      expect(ReportSpan.month.words('2026-12-30'), 'December 2026');
      expect(ReportSpan.day.nameOf('2026-12-29', '2026-12-30'), 'Yesterday');
      expect(ReportSpan.week.nameOf('2026-12-01', '2026-12-30'), 'Week');
    });

    test('the service is asked in its own words', () {
      expect(
        ReportSpan.week.path('u-1', '2026-12-30', compare: true),
        '/clinics/u-1/report?week=2026-12-28&before=2026-12-21',
      );
      expect(
        ReportSpan.day.path('u-1', '2026-12-30', compare: false),
        '/clinics/u-1/report?date=2026-12-30&granularity=day',
      );
    });

    final report = Report({
      'booked': 10,
      'attended': 6,
      'noShow': 2,
      'cancelled': 1,
      'lateCancelled': 0,
      'comparison': {
        'counts': {
          for (final k in ['booked', 'attended', 'noShow', 'cancelled', 'lateCancelled'])
            k: {'before': 5, 'after': 5, 'change': 0},
          'attended': {'before': 8, 'after': 6, 'change': -2},
        },
        'attendance': {'before': .5, 'after': .75, 'points': 25},
      },
    });

    test('attendance is of those who were due, and a visit to come is in neither', () {
      expect(percentOf(report.attendance), '75%');
      expect(report.ended(Ending.open), 1);
      expect(percentOf(Report({'booked': 3}).attendance), 'Not yet');
      expect(Report(const {}).empty, isTrue);
    });

    test('a difference is shown, never a reason for it', () {
      expect(report.compared.map((c) => c.said), [
        'was 5, no change',
        'was 8, down 2',
        'was 5, no change',
        'was 5, no change',
        'was 5, no change',
        'was 50%, up 25 points',
      ]);
    });

    test('the file has the same nine columns in every row', () {
      final rows = reportRows(report);
      expect(rows.map((r) => r.length).toSet(), {9});
      expect(rows[1], ['How visits ended', 'Attended', '6', '', '', '', '', '', '60% of booked; 67% of closed']);
    });
  });

  group('files', () {
    test('typed text is never run as a formula', () {
      expect(
        csvText([
          ['=SUM(A1)', '+237 6 00', '-12', 'a "b", c'],
        ]),
        "'=SUM(A1),+237 6 00,-12,\"a \"\"b\"\", c\"",
      );
    });
    test('a name holds nothing a phone refuses', () {
      expect(fileName(['Weekly report', 'Ear/Nose', '1 to 7'], 'csv'), 'Atria Weekly report Ear-Nose 1 to 7.csv');
    });
    test(
      'a thousand reads in threes',
      () => expect([figure(999), figure(1500), figure(1234567)], ['999', '1,500', '1,234,567']),
    );
  });

  group('the audit log', () {
    test("an action reads as it does on the web, word for word", () {
      final web = jsonDecode(File('../web/src/i18n/locales/en/audit.json').readAsStringSync()) as Map<String, dynamic>;
      expect({...auditDid, for (final e in auditDidNamed.entries) '${e.key}_named': e.value}, web['did']);
      expect(auditFlags, web['flag']);
      expect({...auditRoles, 'other': 'Staff'}, web['role']);
    });

    test('what it touched is named where it may be', () {
      expect(didWords('schedule.day', 'Cardiology'), 'looked at the day of Cardiology');
      expect(didWords('schedule.day'), "looked at a unit's day");
      expect(didWords('something.new'), 'something.new');
    });

    test('what changed is said from what to what, three at most', () {
      expect(
        changeWords([
          {
            'field': 'roles',
            'before': ['RECEPTIONIST'],
            'after': ['CLINIC_MANAGER'],
          },
          {'field': 'active', 'before': true, 'after': false},
          {
            'field': 'queueHoldMinutes',
            'before': null,
            'after': {'a': 1},
          },
          {'field': 'name', 'before': 'a', 'after': 'b'},
        ]),
        'Role: Receptionist, now Unit manager; Offered: on, now off; Queue hold minutes changed and 1 more, in the export',
      );
      expect(changeWords(const []), isNull);
    });

    test('a sign-in with no account behind it names nobody', () {
      final entry = AuditEntry({
        'actorPersonId': '',
        'actorName': 'x@y.z',
        'action': 'sign_in.unknown',
        'kind': 'SIGN_IN',
        'occurredAt': '2026-12-30T08:00:00Z',
        'source': {'ip': '10.0.0.1', 'reportedIp': '196.1.1.1'},
      }, null);
      expect((entry.who, entry.role, entry.touched), ('Someone', null, null));
      expect(entry.from, 'From 196.1.1.1, through the website');
    });
  });
}
