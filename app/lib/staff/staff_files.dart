import '../l10n/words.dart';
import '../config.dart';
import '../files/document.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart' show moneyWords;
import 'payment_rules.dart';
import 'report_rules.dart';

/// What the staff's files hold (web: utils/reportExport.ts, auditExport.ts).
/// The files are documents in English, whatever the screen's language.

/// "30 December 2026, 14:05": when a file was made, on the hospital's clock.
String madeAt([DateTime? at]) {
  final now = at ?? DateTime.now();
  return '${ClinicClock.long(now).split(' ').skip(1).join(' ')}, ${ClinicClock.time(now)}';
}

FileDocument reportFile(Report r, {required String title, required String period, required String unit}) {
  final open = r.ended(Ending.open);
  final closed = r.booked - open;
  double part(int n, int whole) => whole == 0 ? 0 : n / whole;
  Object rate(double? share) => share == null
      ? FileMark(tr('Not yet'), FileTone.info)
      : FileMark(
          percentOf(share),
          share >= .8
              ? FileTone.ok
              : share >= .6
              ? FileTone.wait
              : FileTone.bad,
        );
  FilePart rates(String title, String line, String label, List<Rate> held) => FilePart(
    title,
    line: line,
    none: tr('Nothing to show for this period.'),
    columns: [
      FileColumn(label, 2.6),
      FileColumn(tr('Booked'), 1, kind: FileKind.count),
      FileColumn(tr('Came'), 1, kind: FileKind.count),
      FileColumn(tr('Did not'), 1, kind: FileKind.count),
      FileColumn(tr('Attendance'), 1.3, kind: FileKind.share),
    ],
    rows: [
      for (final x in held) [x.label, x.booked, x.attended, x.noShow, rate(x.attendance)],
    ],
  );
  FilePart fees(String title, String line, String label, List<Fee> held) => FilePart(
    title,
    line: line,
    none: tr('No visit closed in this period.'),
    columns: [
      FileColumn(label, 3),
      FileColumn(tr('Visits'), 1, kind: FileKind.count),
      FileColumn(tr('Amount ({0})', [r.currency]), 1.6, kind: FileKind.count),
    ],
    rows: [
      for (final f in held) [f.label, f.visits, f.amount],
    ],
  );
  return FileDocument(
    name: fileName([title, unit, period]),
    code: 'ATR-RPT · $title',
    kicker: title,
    title: unit,
    line: tr('How visits ended, attendance and the fee ledger. A record of the period; no money moves through Atria.'),
    about: [
      (tr('Hospital'), AtriaConfig.hospital),
      (tr('Period'), period),
      (tr('Made'), madeAt()),
      (tr('Visits booked'), inThrees(r.booked)),
    ],
    tiles: [
      FileTile(tr('Booked'), r.booked),
      FileTile(tr('Attended'), r.attended, tone: FileTone.ok),
      FileTile(tr('No-show'), r.noShow, tone: r.noShow > 0 ? FileTone.bad : null),
      FileTile(tr('All cancelled'), r.cancelled + r.lateCancelled),
      r.attendance == null
          ? FileTile(tr('Attendance'), tr('Not yet'), accent: true)
          : FileTile(tr('Attendance'), r.attendance!, accent: true, share: true),
    ],
    parts: [
      FilePart(
        tr('How visits ended'),
        line: tr('Every booked visit, as a share of the visits booked and of those closed.'),
        none: tr('No visit was booked in this period.'),
        columns: [
          FileColumn(tr('Outcome'), 3),
          FileColumn(tr('Visits'), 1, kind: FileKind.count),
          FileColumn(tr('Share of booked'), 1.4, kind: FileKind.share),
          FileColumn(tr('Share of closed'), 1.4, kind: FileKind.share),
        ],
        rows: [
          for (final (how, label) in [
            (Ending.attended, tr('Attended')),
            (Ending.noShow, tr('No-show')),
            (Ending.cancelled, tr('Cancelled')),
            (Ending.lateCancelled, tr('Late cancelled')),
          ])
            [label, r.ended(how), part(r.ended(how), r.booked), part(r.ended(how), closed)],
          [tr('Still open'), open, part(open, r.booked), tr('Not closed')],
        ],
      ),
      if (r.compared.isNotEmpty)
        FilePart(
          tr('Compared with the earlier period'),
          line: tr('A difference is shown, not a reason for it.'),
          none: tr('There is no earlier period.'),
          columns: [FileColumn(tr('Figure'), 3), FileColumn(tr('This period'), 1.4), FileColumn(tr('Change'), 2.4)],
          rows: [
            for (final c in r.compared) [c.label, c.now, c.said],
          ],
        ),
      rates(
        tr('How patients booked'),
        tr("How this period's bookings reached the unit, and how many of each came."),
        tr('Channel'),
        r.byChannel,
      ),
      rates(tr('Who booked'), tr('The patient, or staff on their behalf.'), tr('Booked by'), r.byBooker),
      rates(
        tr('Attendance by reminder'),
        tr('Shown side by side, not as cause and effect.'),
        tr('Reminder'),
        r.byReminder,
      ),
      if (r.queue case final queue?)
        FilePart(
          tr('The general queue'),
          line: tr('What the queue measured. Late is against the arrival window as last sent to the patient.'),
          none: tr('No queue in this period.'),
          columns: [FileColumn(tr('Measure'), 3.4), FileColumn(tr('Value'), 2.6)],
          rows: [
            for (final (label, says) in queue.facts) [label, says],
          ],
        ),
      fees(
        tr('Refunds'),
        tr("Each closed visit's refund. The hospital makes the refunds itself."),
        tr('Refund'),
        r.refunds,
      ),
      fees(tr('Fees'), tr("Each closed visit's fee, by what it was for."), tr('Fee band'), r.bands),
    ],
  );
}

/// What a person reads of an entry; the workbook holds every column (web: auditExport.READ).
const _read = {
  "When (hospital's clock)": 1.5,
  'Who': 1.7,
  'Role': 1.4,
  'Action': 2.2,
  'Reason': 2.0,
  'Before and after': 2.6,
};

/// The audit log's entries, as the server words them (GET /audit/export).
FileDocument auditFile(Map<String, dynamic> file, {required String unit}) {
  final columns = (file['columns'] as List).cast<String>();
  final rows = (file['rows'] as List).cast<List<dynamic>>();
  final (from, to) = (file['from'] as String, file['to'] as String);
  final period = from == to ? from : tr('{0} to {1}', [from, to]);
  return FileDocument(
    name: fileName([tr('Audit log'), period]),
    code: 'ATR-AUD · Audit log',
    kicker: tr('Audit log'),
    title: unit,
    line: tr(
      'Each entry is kept as it was written. Making this file is itself an entry in the log. '
      'The Excel file also holds every identifier.',
    ),
    about: [
      (tr('Hospital'), AtriaConfig.hospital),
      (tr('Period'), period),
      (tr('Made'), madeAt()),
      (tr('Entries'), inThrees(rows.length)),
    ],
    parts: [
      FilePart(
        tr('Entries'),
        line: tr("Newest first, on the hospital's own clock."),
        none: tr('Nothing was recorded.'),
        columns: [
          for (final label in columns)
            FileColumn(
              label,
              _read[label] ?? 1.6,
              kind: RegExp(r'\bIDs?$|code$|address$|host$').hasMatch(label) ? FileKind.code : FileKind.words,
            ),
        ],
        rows: rows,
        read: [
          for (final label in _read.keys)
            if (columns.contains(label)) columns.indexOf(label),
        ],
      ),
    ],
  );
}

const _standingTone = {
  Standing.taken: FileTone.ok,
  Standing.paidAgain: FileTone.bad,
  Standing.undone: FileTone.wait,
  Standing.givenBack: FileTone.wait,
};

/// What was taken (web: utils/takingsExport.ts). A line names its visit by
/// reference: no file carries a patient's name (FR-MSR-03).
FileDocument takingsFile(Takings read, {required String unit, required String? Function(String?) unitOf}) {
  String day(String iso) => '${ClinicClock.day(ClinicClock.onDate(iso))} ${iso.substring(0, 4)}';
  final period = read.from == read.to ? day(read.from) : tr('{0} to {1}', [day(read.from), day(read.to)]);
  return FileDocument(
    name: fileName([tr('Payments taken'), unit, period]),
    code: 'ATR-PAY · Payments taken',
    kicker: tr('Payments taken'),
    title: unit,
    line: tr(
      'Visit fees taken at the desk in cash and by mobile money. '
      'Visits are named by reference, never by patient.',
    ),
    about: [(tr('Hospital'), AtriaConfig.hospital), (tr('Period'), period), (tr('Made'), madeAt())],
    tiles: [
      for (final t in read.totals)
        FileTile(t.label, moneyWords(t.sum.minor, t.currency)!, accent: t.label == tr('Together')),
    ],
    parts: [
      FilePart(
        tr('Money taken'),
        line: tr('Cash recorded by mistake and money given back are left out.'),
        none: tr('Nothing was taken in this period.'),
        columns: [
          FileColumn(tr('Paid by'), 3),
          FileColumn(tr('Payments'), 1, kind: FileKind.count),
          FileColumn(tr('Amount'), 1.5, kind: FileKind.count),
          FileColumn(tr('Currency'), 1),
        ],
        rows: [
          for (final t in read.totals) [t.label, t.sum.count, t.sum.minor, t.currency],
        ],
      ),
      FilePart(
        tr('Payments taken'),
        line: tr('Every payment recorded in the period, newest first.'),
        none: tr('Nothing was taken in this period.'),
        columns: [
          FileColumn(tr('Day'), 1.3),
          FileColumn(tr('Time'), .9),
          FileColumn(tr('Visit'), 1.5, kind: FileKind.code),
          FileColumn(tr('Unit'), 1.8),
          FileColumn(tr('Paid by'), 1.5),
          FileColumn(tr('Amount'), 1.2, kind: FileKind.count),
          FileColumn(tr('Currency'), 1),
          FileColumn(tr('Taken by'), 1.7),
          FileColumn(tr('Standing'), 1.8),
          FileColumn(tr('Why it was taken back'), 2),
        ],
        rows: [
          for (final p in read.payments)
            [
              ClinicClock.day(p.at),
              ClinicClock.time(p.at),
              p.reference,
              unitOf(p.clinicId),
              p.way.label,
              p.minor,
              p.currency,
              p.by,
              FileMark(p.standing.label, _standingTone[p.standing]!),
              p.reason,
            ],
        ],
        read: const [0, 1, 2, 4, 5, 6, 7, 8],
      ),
    ],
  );
}
