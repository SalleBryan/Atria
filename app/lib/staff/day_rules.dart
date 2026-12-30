import '../l10n/words.dart';
import '../patient/data.dart';
import 'data.dart';

/// How a day in the console is sorted, from what each visit is waiting for:
/// the same rules as web/src/staff/deskView.ts, doctorView.ts and unitView.ts,
/// kept apart from the screens so they are tested without one.
///
///   due    still expected: the visit holds its time and that time has not run out
///   here   arrived, or with the clinician
///   check  never recorded as arrived, and the no-show grace has passed
///          (FR-STF-05): the desk is asked whether they came
///   done   attended, missed or cancelled
enum DeskGroup { due, here, check, done }

const _here = ['ARRIVED', 'IN_CONSULTATION'];

DeskGroup groupOf(Appointment visit, [DateTime? now]) {
  if (_here.contains(visit.state)) return DeskGroup.here;
  if (!scheduledStates.contains(visit.state)) return DeskGroup.done;
  return noShowDue(visit, now) ? DeskGroup.check : DeskGroup.due;
}

/// Everyone of the day by time, in their groups. An old procedure request
/// (ADR 0026) has no time, so it is on no list.
class DeskDay {
  DeskDay(Iterable<Appointment> visits, [DateTime? now])
    : all = visits.where((v) => v.state != 'REQUESTED').toList()..sort((a, b) => a.startAt.compareTo(b.startAt)) {
    for (final v in all) {
      (switch (groupOf(v, now)) {
        DeskGroup.due => due,
        DeskGroup.here => here,
        DeskGroup.check => check,
        DeskGroup.done => done,
      }).add(v);
    }
  }
  final List<Appointment> all;
  final due = <Appointment>[];
  final here = <Appointment>[];
  final check = <Appointment>[];
  final done = <Appointment>[];

  /// The earliest visit still expected whose time still works.
  Appointment? get next => due.where((v) => v.state != 'DISRUPTED').firstOrNull;

  /// Expected, but their time was taken away.
  List<Appointment> get moves => due.where((v) => v.state == 'DISRUPTED').toList();
}

const _came = ['ARRIVED', 'IN_CONSULTATION', 'COMPLETED', 'AWAITING_FEEDBACK'];
const _calledOff = ['REQUESTED', 'DECLINED', 'PATIENT_CANCELLED', 'CLINIC_CANCELLED'];

/// The day in the four numbers the desk is promised (FR-STF-02): everyone
/// whose visit stands, of them who came, who is waiting, and who never did.
({int booked, int arrived, int waiting, int missed}) countDay(Iterable<Appointment> visits) {
  final standing = visits.where((v) => !_calledOff.contains(v.state)).toList();
  int of(List<String> states) => standing.where((v) => states.contains(v.state)).length;
  return (booked: standing.length, arrived: of(_came), waiting: of(['ARRIVED']), missed: of(['NO_SHOW']));
}

/// Whole minutes since they were due, for someone still expected; 0 before it.
/// A place in a queue is due by the end of its arrival window (ADR 0022).
int minutesLate(Appointment visit, [DateTime? now]) {
  final late = (now ?? DateTime.now()).difference(visit.arrivalWindowEnd ?? visit.startAt).inMinutes;
  return late < 0 ? 0 : late;
}

int minutesOf(Appointment visit) => visit.endAt.difference(visit.startAt).inMinutes;

String minutesText(int minutes) => tr('{0} min', [minutes]);

/// What a visit is waiting for, in a few words, with the colour that carries
/// it. Null where there is nothing to say: expected, and not late.
({String text, Tone tone})? standingOf(Appointment visit, {required bool today, bool own = false, DateTime? now}) {
  if (visit.state == 'DISRUPTED') return (text: tr('New time needed'), tone: Tone.awaiting);
  final group = groupOf(visit, now);
  if (group == DeskGroup.check) return (text: tr('Did they come?'), tone: Tone.awaiting);
  if (group == DeskGroup.due) {
    final late = today ? minutesLate(visit, now) : 0;
    return late > 0 ? (text: tr('{0} min late', [late]), tone: Tone.awaiting) : null;
  }
  final tone = group == DeskGroup.here
      ? Tone.confirmed
      : visit.state.endsWith('CANCELLED')
      ? Tone.cancelled
      : Tone.neutral;
  return (text: _said(visit, own: own), tone: tone);
}

/// A patient who left unseen did not simply cancel (ADR 0033). [own]: said to
/// the clinician whose patient it is.
String _said(Appointment visit, {required bool own}) {
  if (visit.raw['outcome'] == 'LEFT_UNSEEN') return tr('Left unseen');
  return switch (visit.state) {
    'ARRIVED' => own ? tr('Here') : tr('Waiting'),
    'IN_CONSULTATION' => own ? tr('With you') : tr('With the clinician'),
    'COMPLETED' || 'AWAITING_FEEDBACK' => own ? tr('Seen') : tr('Attended'),
    'NO_SHOW' => tr('Did not come'),
    _ => staffState(visit.state).$1,
  };
}

/// Where a doctor's one patient of the moment stands.
///
///   seeing      in consultation: the visit to finish
///   ready       arrived: the earliest booked of those waiting
///   next        nobody here yet: the next one expected whose time still works
enum Stage { seeing, ready, next }

bool _seen(Appointment v) => v.state == 'COMPLETED' || v.state == 'AWAITING_FEEDBACK';

class DoctorDayView {
  DoctorDayView(Iterable<Appointment> visits, [DateTime? now]) : day = DeskDay(visits, now);
  final DeskDay day;

  late final ({Appointment visit, Stage stage})? now = () {
    final seeing = day.here.where((v) => v.state == 'IN_CONSULTATION').firstOrNull;
    if (seeing != null) return (visit: seeing, stage: Stage.seeing);
    final ready = day.here.where((v) => v.state == 'ARRIVED').firstOrNull;
    if (ready != null) return (visit: ready, stage: Stage.ready);
    final next = day.next;
    return next == null ? null : (visit: next, stage: Stage.next);
  }();

  /// Everyone not finished and not in question.
  late final see = day.all.where((v) => day.here.contains(v) || day.due.contains(v)).toList();
  late final seen = day.done.where(_seen).toList();
}

/// One clinician's day on the unit's roster (GET /clinics/{id}/roster).
class RosterRow {
  RosterRow(this.raw);
  final Map<String, dynamic> raw;
  String get clinicianId => raw['clinicianProfileId'] as String;
  String? get given => raw['givenName'] as String?;
  String? get family => raw['familyName'] as String?;
  String get name => 'Dr ${[given, family].nonNulls.join(' ')}';
  String? get specialty => raw['specialty'] as String?;
  String get status => raw['status'] as String? ?? 'OFF';
  String? get startsAt => raw['startsAt'] as String?;
  String? get endsAt => raw['endsAt'] as String?;
  int get visits => (raw['visits'] as num?)?.toInt() ?? 0;
  int get bookedMinutes => (raw['bookedMinutes'] as num?)?.toInt() ?? 0;
  int get workingMinutes => (raw['workingMinutes'] as num?)?.toInt() ?? 0;

  /// How full the day is, 0 to 1, or null where they do not work.
  double? get load => (raw['load'] as num?)?.toDouble().clamp(0, 1).toDouble();
  List<({String kind, String? from, String? to})> get timeOff => [
    for (final t in (raw['timeOff'] as List? ?? const []).cast<Map<String, dynamic>>())
      (kind: t['kind'] as String? ?? '', from: t['startTime'] as String?, to: t['endTime'] as String?),
  ];

  /// Away the whole day: off, on leave, or blocked with no hours given.
  bool get allDayOff => status == 'OFF' || status == 'LEAVE' || timeOff.any((t) => t.from == null || t.to == null);

  static (String, Tone) said(String status) => switch (status) {
    'ON_SHIFT' => (tr('Working'), Tone.confirmed),
    'LATER' => (tr('Starts later'), Tone.neutral),
    'SCHEDULED' => (tr('Working'), Tone.neutral),
    'UNAVAILABLE' => (tr('Unavailable'), Tone.cancelled),
    'FINISHED' => (tr('Finished'), Tone.neutral),
    'LEAVE' => (tr('On leave'), Tone.awaiting),
    'OFF' => (tr('Day off'), Tone.neutral),
    _ => (status, Tone.neutral),
  };
}

/// The day is nearly full from here, and the bar changes colour (web: rosterView.ts).
const nearlyFull = .85;

/// What a unit's day asks of its manager, and in what order. Each is a fact
/// with someone to help, never a score:
///
///   away      a doctor is off, on leave or blocked at the time of a visit
///             still expected with them: those patients would find nobody
///   moves     visits whose time was taken away, still without a new one
///   check     visits that ended with no arrival recorded
///   messages  messages that failed today, so the patient may not know
///   payments  mobile payments nobody has answered for, or made twice
///
/// What takes away a patient's visit comes before what is only missing on record.
enum NeedKind { away, moves, check, messages, payments }

typedef Need = ({NeedKind kind, int count, String? clinicianId, bool allDay});

/// Whether the doctor is not there at this visit's start, on the hospital's clock.
bool awayAt(RosterRow row, Appointment visit) {
  if (row.allDayOff) return true;
  final start = ClinicClock.time(visit.startAt);
  return row.timeOff.any((t) => start.compareTo(t.from!) >= 0 && start.compareTo(t.to!) < 0);
}

List<Need> needsOf(
  Iterable<Appointment> visits,
  List<RosterRow> roster, {
  int failedMessages = 0,
  int payments = 0,
  DateTime? now,
}) {
  final day = DeskDay(visits, now);
  final expected = day.due.where((v) => v.state != 'DISRUPTED').toList();
  Need need(NeedKind kind, int count) => (kind: kind, count: count, clinicianId: null, allDay: false);
  final away = <Need>[
    for (final row in roster)
      (
        kind: NeedKind.away,
        count: expected.where((v) => v.clinicianId == row.clinicianId && awayAt(row, v)).length,
        clinicianId: row.clinicianId,
        allDay: row.allDayOff,
      ),
  ]..sort((a, b) => b.count - a.count);
  return [
    ...away,
    need(NeedKind.moves, day.moves.length),
    need(NeedKind.check, day.check.length),
    need(NeedKind.messages, failedMessages),
    need(NeedKind.payments, payments),
  ].where((n) => n.count > 0).toList();
}

/// Those still open first, each part by time: what is over is only looked up.
List<Appointment> openFirst(Iterable<Appointment> visits, [DateTime? now]) {
  final day = DeskDay(visits, now);
  bool open(Appointment v) => !day.done.contains(v);
  return [...day.all.where(open), ...day.done];
}

/// The day in one state, in words: how many are still to be seen today, or
/// booked on another day.
String sumOf(Iterable<Appointment> visits, {required bool today, DateTime? now}) {
  final day = DeskDay(visits, now);
  final booked = countDay(visits).booked;
  if (booked == 0) return tr('Nobody booked');
  if (!today) return tr('{0} booked', [booked]);
  final left = day.here.length + day.due.length - day.moves.length;
  if (left > 0) return tr('{0} to see', [left]);
  return day.check.isEmpty ? tr('Everyone seen') : tr('No one else expected');
}

/// Who is seeing patients: now, on the day itself, or at some time of another day.
List<RosterRow> atWork(List<RosterRow> roster, {required bool today}) =>
    roster.where((r) => r.status == (today ? 'ON_SHIFT' : 'SCHEDULED')).toList();

/// What comes next for a doctor at work: time blocked later on, else their
/// next patient. Nothing once both are over.
String? aheadOf(RosterRow row, Iterable<Appointment> visits, {required bool today, DateTime? now}) {
  final clock = ClinicClock.time(now ?? DateTime.now());
  final blocked = row.timeOff
      .where((t) => t.from != null && t.to != null && (!today || t.to!.compareTo(clock) > 0))
      .firstOrNull;
  if (blocked != null) return tr('blocked {0} to {1}', [blocked.from, blocked.to]);
  final next = DeskDay(
    visits,
    now,
  ).due.where((v) => v.state != 'DISRUPTED' && v.clinicianId == row.clinicianId).firstOrNull;
  return next == null ? null : tr('next at {0}', [ClinicClock.time(next.startAt)]);
}

/// "1 visit", "3 visits".
String count(int n, String one, [String? many]) => '$n ${tr(Reading.one(n) ? one : (many ?? '${one}s'))}';
