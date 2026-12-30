import '../l10n/words.dart';
import '../files/document.dart';
import 'data.dart';
import 'visit_record.dart' show happened, moneyWords, visitOutcomes;

/// A person's copy of what the hospital holds about them (FR-PRV-03, ADR 0042;
/// web: utils/myDataExport.ts): what the service gave and nothing else, in
/// words, and what was left out.
FileDocument myDataFile(Map<String, dynamic> copy) {
  Map<String, dynamic> map(Object? found) => found is Map ? found.cast() : const {};
  List<Map<String, dynamic>> list(Object? found) => [for (final e in found as List? ?? const []) map(e)];
  String at(Object? iso) {
    final when = DateTime.tryParse('${iso ?? ''}');
    return when == null ? '' : '${ClinicClock.day(when)} ${ClinicClock.local(when).year}, ${ClinicClock.time(when)}';
  }

  // The words for a value the service names, or the name itself where there are none yet.
  String word(Map<String, String> words, Object? value) => value == null ? '' : words['$value'] ?? '$value';
  String said(Object? value) => switch (value) {
    null => '',
    true => tr('Yes'),
    false => tr('No'),
    _ => '$value',
  };
  String joined(Iterable<Object?> parts, [String by = ' ']) =>
      parts.where((p) => p != null && '$p'.isNotEmpty).join(by);
  List<List<Object?>> held(List<List<Object?>> rows) => rows.where((r) => '${r.last ?? ''}'.isNotEmpty).toList();

  final person = map(copy['person']), patient = map(copy['patient']);
  final guardian = map(patient['guardian']), notice = map(patient['privacyNotice']);
  final visits = list(copy['visits']);
  final who = joined([person['givenName'], person['familyName']]);
  final born = person['dateOfBirth'] as String?;
  final devices = (copy['devicesNotified'] as num?)?.toInt() ?? 0;
  String visit(Object? id) => '${visits.where((v) => v['appointmentId'] == id).firstOrNull?['reference'] ?? ''}';

  const code = FileKind.code;
  return FileDocument(
    name: fileName([tr('Copy of my data'), who, '${copy['madeAt']}'.substring(0, 10)]),
    code: 'ATR-DATA · Copy of my data',
    kicker: tr('Copy of my data'),
    title: who,
    line: tr('What the hospital holds about you in Atria on the day this was made.'),
    about: [
      (tr('Hospital'), '${copy['hospital'] ?? ''}'),
      (tr('Made'), at(copy['madeAt'])),
      (tr('Patient number'), '${patient['patientNumber'] ?? ''}'),
    ],
    parts: [
      FilePart(
        tr('Your details'),
        line: tr('As they are on your record.'),
        none: tr('No details are held.'),
        columns: [FileColumn(tr('What'), 2), FileColumn(tr('What is held'), 4)],
        rows: held([
          [tr('Name'), who],
          [tr('Patient number'), patient['patientNumber']],
          [
            tr('Date of birth'),
            born == null ? '' : ClinicClock.long(ClinicClock.onDate(born)).split(' ').skip(1).join(' '),
          ],
          [tr('Mobile'), person['phoneE164']],
          [tr('Mobile confirmed'), at(person['phoneVerifiedAt'])],
          [tr('Email'), person['email']],
          [
            tr('Language of messages'),
            word({'en': 'English', 'fr': tr('French'), 'pcm': tr('Pidgin')}, person['preferredLanguage']),
          ],
          [tr('Patient since'), at(patient['createdAt'] ?? person['createdAt'])],
          [
            tr('Registered'),
            word({
              'SELF': tr('Online'),
              'DESK': tr('At the front desk'),
              'GUARDIAN': tr('By a guardian'),
            }, patient['source']),
          ],
          [
            tr('Guardian'),
            guardian.isEmpty
                ? ''
                : '${joined([guardian['givenName'], guardian['familyName']])} '
                      '(${word({'PARENT': tr('parent'), 'GUARDIAN': tr('legal guardian'), 'RELATIVE': tr('relative')}, guardian['relation'])})',
          ],
          [tr('Agreed to the terms'), at(person['termsAcceptedAt'])],
          [
            tr('Privacy notice at the desk'),
            notice.isEmpty
                ? ''
                : '${word({'AGREED': tr('Agreed'), 'REFUSED': tr('Did not agree')}, notice['answer'])}, ${at(notice['at'])}',
          ],
          [tr('Devices that get notifications'), devices == 0 ? '' : '$devices'],
        ]),
      ),
      FilePart(
        tr('Your visits'),
        line: tr('The last five years, and those to come.'),
        none: tr('No visit is held yet.'),
        columns: [
          FileColumn(tr('Reference'), 1.3, kind: code),
          FileColumn(tr('When'), 1.8),
          FileColumn(tr('Visit'), 2),
          FileColumn(tr('With'), 2.4),
          FileColumn(tr('State'), 1.2),
        ],
        rows: [
          for (final v in visits)
            [
              v['reference'],
              at(v['startAt']),
              v['type'],
              joined([v['clinician'], v['unit']], ', '),
              v['state'] == null ? '' : stateLabel('${v['state']}').$1,
            ],
        ],
      ),
      FilePart(
        tr('Kept with your visits'),
        line: tr('Fees, the answers you gave and what you said afterwards.'),
        none: tr('Nothing is kept beside your visits.'),
        columns: [
          FileColumn(tr('Reference'), 1.3, kind: code),
          FileColumn(tr('What'), 2.6),
          FileColumn(tr('What is held'), 4),
        ],
        rows: [
          for (final v in visits)
            for (final (what, value) in _beside(v, map, list, said, joined))
              if (value.isNotEmpty) [v['reference'], what, value],
        ],
      ),
      FilePart(
        tr('What happened to each visit'),
        line: tr('Every step, oldest first.'),
        none: tr('No visit is held yet.'),
        columns: [
          FileColumn(tr('Reference'), 1.3, kind: code),
          FileColumn(tr('When'), 1.8),
          FileColumn(tr('What happened'), 2.6),
          FileColumn(tr('Reason you gave'), 2.4),
        ],
        rows: [
          for (final v in visits)
            for (final e in list(v['history'])) [v['reference'], at(e['occurredAt']), happened(e).title, e['reason']],
        ],
      ),
      FilePart(
        tr('Messages about your visits'),
        line: tr('The last year.'),
        none: tr('No message in the last year.'),
        columns: [
          FileColumn(tr('Reference'), 1.3, kind: code),
          FileColumn(tr('When'), 1.8),
          FileColumn(tr('About'), 1.8),
          FileColumn(tr('Sent to'), 2.4),
          FileColumn(tr('State'), 1.2),
        ],
        rows: [
          for (final m in list(copy['messages']))
            [
              visit(m['appointmentId']),
              at(m['at']),
              word(_about, m['kind']),
              joined([
                word({
                  'SMS': tr('Text'),
                  'EMAIL': tr('Email'),
                  'PUSH': tr('Notification'),
                  'VOICE': tr('Voice call'),
                }, m['channel']),
                m['sentTo'],
              ], ', '),
              word({
                'SENT': tr('Sent'),
                'DELIVERED': tr('Delivered'),
                'FAILED': tr('Failed'),
                'CANCELLED': tr('Not sent'),
              }, m['deliveryState']),
            ],
        ],
      ),
      FilePart(
        tr('What you agreed to'),
        line: tr('And when.'),
        none: tr('Nothing is held.'),
        columns: [
          FileColumn(tr('What was agreed to'), 3),
          FileColumn(tr('When'), 1.8),
          FileColumn(tr('By'), 1.4),
          FileColumn(tr('Taken back'), 1.8),
        ],
        rows: [
          for (final c in list(copy['consents']))
            [
              // Read aloud at the desk, the same thing is agreed to by anybody, not only for a child.
              joined([word(c['method'] == 'DESK_SPOKEN' ? _atDesk : _agreed, c['purpose']), c['version']]),
              at(c['grantedAt']),
              c['byGuardian'] == true ? tr('A guardian') : tr('The patient'),
              at(c['withdrawnAt']),
            ],
        ],
      ),
    ],
    notes: (
      tr('What is not in this copy'),
      [
        for (final what in copy['leftOut'] as List? ?? const []) word(_leftOut, what),
        tr('You can ask the hospital for these at the front desk.'),
      ],
    ),
  );
}

/// The fee, the answers and what was said afterwards, of one visit.
Iterable<(String, String)> _beside(
  Map<String, dynamic> v,
  Map<String, dynamic> Function(Object?) map,
  List<Map<String, dynamic>> Function(Object?) list,
  String Function(Object?) said,
  String Function(Iterable<Object?>, [String]) joined,
) sync* {
  final record = map(v['feeRecord']), fee = map(v['fee']), referral = map(v['referral']), given = map(v['feedback']);
  yield (
    tr('Fee'),
    moneyWords((record['amountMinor'] ?? fee['amountMinor']) as num?, '${record['currency'] ?? fee['currency']}') ?? '',
  );
  yield (tr('How it ended'), visitOutcomes['${record['outcome']}'] ?? said(record['outcome']));
  yield (tr('Number to call back'), said(v['callbackPhone']));
  yield (tr('What you wrote'), said(v['requestNote']));
  yield (tr('Referred by'), joined([referral['referringClinicianName'], referral['referringFacility']], ', '));
  for (final a in list(map(v['answersBefore'])['answers'])) {
    yield ('${a['question']}', said(a['answer']));
  }
  for (final (key, label) in [
    ('waitingScore', tr('The wait')),
    ('clarityScore', tr('How clearly things were explained')),
    ('respectScore', tr('The respect you were shown')),
  ]) {
    yield (label, given[key] == null ? '' : tr('{0} of 5', [given[key]]));
  }
  yield (tr('Would you come back?'), said(given['wouldReturn']));
  yield (tr('Your comment'), said(given['comment']));
}

Map<String, String> get _about => {
  'BOOKING_CONFIRMATION': tr('Booking confirmed'),
  'BOOKING_CANCELLATION': tr('Visit cancelled'),
  'APPOINTMENT_REMINDER': tr('Reminder'),
  'BOOKING_RESCHEDULED': tr('Visit moved'),
  'BOOKING_DISRUPTED': tr('New time needed'),
  'QUEUE_MOVED': tr('Queue moved'),
  'EARLY_CALL_INVITE': tr('Come earlier'),
  'BOOKING_DECLINED': tr('Request declined'),
  'TICKET_CONFIRMATION': tr('Queue place'),
};
Map<String, String> get _agreed => {
  'TERMS': tr('The terms and the privacy notice'),
  'CARE_CONTEXT': tr('Sharing answers before a visit'),
  'FEEDBACK': tr('Keeping what you said about a visit'),
  'BOOKING': tr('A guardian booking for a child'),
  'REMINDERS': tr('Messages about a child going to the guardian'),
};
Map<String, String> get _atDesk => {
  'BOOKING': tr('Keeping details to book visits'),
  'REMINDERS': tr('Text messages about visits'),
};
Map<String, String> get _leftOut => {
  'WHO_READ_THE_RECORD': tr('Which colleagues opened your record, because it names them.'),
  'REFERRAL_NOTES': tr('Notes one doctor wrote to another when referring you.'),
  'STAFF_REASONS': tr('The reason a colleague gave when they moved or cancelled a visit.'),
  'MESSAGES_OVER_A_YEAR_OLD': tr('Messages about visits more than a year ago.'),
};
