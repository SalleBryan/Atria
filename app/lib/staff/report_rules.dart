import '../l10n/words.dart';
import '../patient/data.dart';
import 'hours_rules.dart' show spell;

/// What a report covers and what it says (web: reportView.ts): the days of a
/// period, how its visits ended, and what the queue measured. Figures only: a
/// difference is shown, never a reason for it.
enum ReportSpan {
  day('Day', 'Today', 'Yesterday'),
  week('Week', 'This week', 'Last week'),
  month('Month', 'This month', 'Last month'),
  year('Year', 'This year', 'Last year');

  const ReportSpan(this._label, this._now, this._last);
  final String _label;
  String get label => tr(_label);
  final String _now;
  String get now => tr(_now);
  final String _last;
  String get last => tr(_last);

  /// The first day of the period holding this date.
  String startOf(String date) => switch (this) {
    ReportSpan.day => date,
    ReportSpan.week => ClinicClock.shiftDate(date, 1 - DateTime.parse(date).weekday),
    ReportSpan.month => '${date.substring(0, 7)}-01',
    ReportSpan.year => '${date.substring(0, 4)}-01-01',
  };

  /// The first day of the period this many before or after.
  String stepped(String date, int by) {
    final start = startOf(date);
    final at = DateTime.parse(start);
    String iso(int year, int month) {
      final d = DateTime.utc(year, month);
      return '${d.year}-${ClinicClock.two(d.month)}-01';
    }

    return switch (this) {
      ReportSpan.day => ClinicClock.shiftDate(start, by),
      ReportSpan.week => ClinicClock.shiftDate(start, 7 * by),
      ReportSpan.month => iso(at.year, at.month + by),
      ReportSpan.year => iso(at.year + by, 1),
    };
  }

  /// "This week", "Last week", or only "Week" for an older one.
  String nameOf(String date, String today) {
    final start = startOf(date);
    if (start == startOf(today)) return now;
    return start == stepped(today, -1) ? last : label;
  }

  /// The period in words: "28 December to 3 January".
  String words(String date) {
    final start = ClinicClock.onDate(startOf(date));
    final parts = ClinicClock.long(start).split(' ');
    return switch (this) {
      ReportSpan.day => ClinicClock.long(start),
      ReportSpan.week => tr('{0} to {1}', [
        '${parts[1]} ${parts[2]}',
        ClinicClock.long(start.add(const Duration(days: 6))).split(' ').sublist(1, 3).join(' '),
      ]),
      ReportSpan.month => '${parts[2]} ${parts[3]}',
      ReportSpan.year => parts[3],
    };
  }

  String path(String clinicId, String date, {required bool compare}) {
    final start = startOf(date);
    return '/clinics/${Uri.encodeComponent(clinicId)}/report'
        '?${this == ReportSpan.week ? 'week=$start' : 'date=$start&granularity=$name'}'
        '${compare ? '&before=${stepped(start, -1)}' : ''}';
  }
}

int _n(Object? v) => (v as num?)?.toInt() ?? 0;

/// How the visits ended, in the order they are drawn: amber always parts green from red.
enum Ending {
  attended('Came'),
  cancelled('Cancelled in time'),
  lateCancelled('Cancelled late'),
  noShow('Did not come'),
  open('Not closed yet');

  const Ending(this._label);
  final String _label;
  String get label => tr(_label);
}

/// One group's visits, and the share of those due who came.
class Rate {
  Rate(this.label, Map<dynamic, dynamic> r)
    : booked = _n(r['booked']),
      attended = _n(r['attended']),
      noShow = _n(r['noShow']),
      attendance = (r['attendance'] as num?)?.toDouble();
  final String label;
  final int booked;
  final int attended;
  final int noShow;
  final double? attendance;

  String get counts => tr('{0} booked, {1} came, {2} did not', [booked, attended, noShow]);
}

Map<String, String> get bookingChannels => {
  'ONLINE': tr('Online'),
  'WALK_IN': tr('At the desk'),
  'PHONE': tr('By phone'),
  'REFERRAL': tr('Referred'),
};
Map<String, String> get _bookers => {
  'PATIENT': tr('The patient'),
  'RECEPTIONIST': tr('A receptionist'),
  'CLINICIAN': tr('A clinician'),
  'CLINIC_MANAGER': tr('A unit manager'),
  'TENANT_ADMIN': tr('An administrator'),
};
Map<String, String> get _reminders => {
  'SENT': tr('Reminder sent'),
  'FAILED': tr('Reminder failed'),
  'NOT_SENT': tr('No reminder'),
};
Map<String, String> get _refunds => {
  'FULL': tr('Full refund'),
  'PARTIAL': tr('Partial refund'),
  'NONE': tr('No refund'),
};

typedef Fee = ({String label, int visits, int amount});

/// One figure beside the same one a period before.
typedef Beside = ({String label, String now, String said, double before, double after});

String percentOf(double? rate) => rate == null ? tr('Not yet') : '${(rate * 100).round()}%';

/// One unit's period, as the service counts it.
class Report {
  Report(this._r);
  final Map<String, dynamic> _r;

  int get booked => _n(_r['booked']);
  int get attended => _n(_r['attended']);
  int get noShow => _n(_r['noShow']);
  int get cancelled => _n(_r['cancelled']);
  int get lateCancelled => _n(_r['lateCancelled']);

  /// Of those who were due, how many: a visit still to come is in neither.
  int get due => attended + noShow;
  double? get attendance => (_r['attendance'] as num?)?.toDouble() ?? (due == 0 ? null : attended / due);

  /// The hospital's first day of use, as far back as a report goes.
  String? get firstDay => _r['firstDay'] as String?;

  int get entries => _n((_r['ledger'] as Map?)?['entries']);
  String get currency => (_r['ledger'] as Map?)?['currency'] as String? ?? 'XAF';

  bool get empty => booked == 0 && entries == 0 && (queue?.tickets ?? 0) == 0;

  int ended(Ending how) => switch (how) {
    Ending.attended => attended,
    Ending.cancelled => cancelled,
    Ending.lateCancelled => lateCancelled,
    Ending.noShow => noShow,
    Ending.open => (booked - attended - noShow - cancelled - lateCancelled).clamp(0, booked),
  };

  List<Rate> _rates(String list, String key, Map<String, String> names) => [
    for (final r in (_r[list] as List? ?? const []).cast<Map<dynamic, dynamic>>())
      Rate(names[r[key]] ?? '${r[key]}', r),
  ];

  List<Rate> get byChannel => _rates('byChannel', 'channel', bookingChannels);
  List<Rate> get byBooker => _rates('byBookedBy', 'bookedBy', _bookers);
  List<Rate> get byReminder => _rates('byReminder', 'reminder', _reminders);

  List<Fee> _fees(String list, String Function(Map<dynamic, dynamic>) name) => [
    for (final f in ((_r['ledger'] as Map?)?[list] as List? ?? const []).cast<Map<dynamic, dynamic>>())
      (label: name(f), visits: _n(f['entries']), amount: _n(f['amountMinor'])),
  ];

  List<Fee> get refunds => _fees('byEntitlement', (f) => _refunds[f['entitlement']] ?? '${f['entitlement']}');
  List<Fee> get bands => _fees('byBand', (f) => '${f['practice']}');

  QueueMeasured? get queue {
    final q = _r['queue'] as Map?;
    return q == null ? null : QueueMeasured(q.cast());
  }

  /// This period beside the one before it; nothing where none was asked for.
  List<Beside> get compared {
    final c = _r['comparison'] as Map?;
    if (c == null) return const [];
    final counts = c['counts'] as Map;
    final kinds = {
      'booked': tr('Booked'),
      'attended': tr('Came'),
      'cancelled': tr('Cancelled in time'),
      'lateCancelled': tr('Cancelled late'),
      'noShow': tr('Did not come'),
    };
    final top = [
      1,
      for (final k in kinds.keys) ...[_n(counts[k]['before']), _n(counts[k]['after'])],
    ].reduce((a, b) => a > b ? a : b);
    String by(int change, String words) =>
        change == 0 ? tr('no change') : '${change > 0 ? tr('up') : tr('down')} $words';
    final share = c['attendance'] as Map;
    final (before, after) = ((share['before'] as num?)?.toDouble(), (share['after'] as num?)?.toDouble());
    final points = share['points'] as num?;
    final off = points?.abs() ?? 0;
    return [
      for (final MapEntry(key: k, value: label) in kinds.entries)
        (
          label: label,
          now: '${_n(counts[k]['after'])}',
          said: tr('was {0}, {1}', [
            _n(counts[k]['before']),
            by(_n(counts[k]['change']), '${_n(counts[k]['change']).abs()}'),
          ]),
          before: _n(counts[k]['before']) / top,
          after: _n(counts[k]['after']) / top,
        ),
      (
        label: tr('Attendance'),
        now: percentOf(after),
        said: points == null
            ? tr('No earlier figure to compare')
            : tr('was {0}, {1}', [
                percentOf(before),
                by(points.sign.toInt(), '$off ${off == 1 ? tr('point') : tr('points')}'),
              ]),
        before: before ?? 0,
        after: after ?? 0,
      ),
    ];
  }
}

/// What the general queue measured. Measurements only, never a saving.
class QueueMeasured {
  QueueMeasured(this._q);
  final Map<String, dynamic> _q;

  int get tickets => _n(_q['tickets']);

  /// Of those who arrived in their window, how many were seen in it.
  String get kept {
    final arrived = _n(_q['arrivedInWindow']);
    if (arrived == 0) return tr('Nobody arrived in theirs');
    return tr('{0} of {1} who arrived in it', [arrived - _n(_q['promiseBreached']), arrived]);
  }

  static String _long(Object? minutes) => minutes == null ? tr('Not available here') : spell((minutes as num).round());

  /// In the order the files list them.
  List<(String, String)> get facts => [
    (tr('Seen within their arrival window'), kept),
    (tr('Places in the queue'), '$tickets'),
    (tr('Seen by a doctor'), '${_n(_q['seen'])}'),
    (tr('Typical wait after arriving'), _long(_q['medianWaitMinutes'])),
    (tr('Typical consultation'), _long(_q['medianConsultationMinutes'])),
    (tr('Typical time past the window, when late'), _long(_q['medianBreachMinutes'])),
    (tr('Longest time past the window'), _long(_q['longestBreachMinutes'])),
    (tr('Doctor free while someone waited'), _long(_q['doctorIdleWhileWaitingMinutes'])),
    (tr('Places passed over once or more'), '${_n(_q['bypassed'])}'),
    (tr('Places marked urgent'), '${_n(_q['urgent'])}'),
    (tr('Places that arrived late'), '${_n(_q['late'])}'),
    for (final MapEntry(:key, :value) in (_q['byChannel'] as Map? ?? const {}).entries)
      (
        switch (key) {
          'ONLINE' => tr('Taken online'),
          'WALK_IN' => tr('Taken at the desk'),
          'PHONE' => tr('Taken by phone'),
          'REFERRAL' => tr('Taken by referral'),
          _ => '$key',
        },
        '${_n(value)}',
      ),
  ];
}
