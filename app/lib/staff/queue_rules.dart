import '../l10n/words.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart' show moneyWords;
import 'data.dart';

/// What the outpatient queue says, worked out from what the server sends (web:
/// queueView.ts). The server decides who is called (core/queue.py, ADR 0022);
/// this only puts its decision into the one thing to do next, and sorts the
/// places into the groups the page shows. It never decides an order of its own.

/// A published outpatient session.
class QueueSessionInfo {
  QueueSessionInfo(this.raw);
  final Map<String, dynamic> raw;

  int _count(String field) => (raw[field] as num?)?.toInt() ?? 0;

  String get id => raw['sessionId'] as String;
  String get date => raw['sessionDate'] as String? ?? '';
  String get start => raw['startTime'] as String? ?? '';
  String get end => raw['endTime'] as String? ?? '';
  String get hours => tr('{0} to {1}', [start, end]);
  String get part =>
      {'MORNING': tr('Morning'), 'AFTERNOON': tr('Afternoon'), 'EVENING': tr('Evening')}[raw['partOfDay']] ??
      tr('Session');
  String get status => raw['status'] as String? ?? 'OPEN';
  bool get closed => status == 'CLOSED';

  /// Closed, or past its hours with nobody left in the room: the server's word.
  bool get over => raw['over'] as bool? ?? closed;
  String get says => {'RUNNING': tr('Running'), 'CLOSED': tr('Closed')}[status] ?? tr('Open');
  Tone get tone => const {'RUNNING': Tone.confirmed, 'CLOSED': Tone.neutral}[status] ?? Tone.neutral;
  int get capacity => _count('capacity');

  /// Places held now: those given out, less those given back.
  int get taken => (raw['taken'] as num?)?.toInt() ?? _count('issuedTickets');
  int get doctors => _count('rosteredClinicianCount');

  /// The pace a doctor kept, or the one planned while there is none yet.
  String get pace {
    final kept = num.tryParse('${raw['actualThroughputPerHour']}');
    final plan = perHour(num.tryParse('${raw['expectedThroughputPerHour']}') ?? 0);
    return kept == null
        ? tr('{0} an hour per doctor, planned', [plan])
        : tr('{0} an hour per doctor, {1} planned', [perHour(kept), plan]);
  }
}

/// The session the desk opens on: the first of the day that is not over. When
/// all are, the last that nobody has closed yet, or the day's first.
QueueSessionInfo? sessionNow(List<QueueSessionInfo> todays) =>
    todays.where((s) => !s.over).firstOrNull ?? todays.where((s) => !s.closed).lastOrNull ?? todays.firstOrNull;

/// Patients an hour, to one decimal: the API keeps two.
String perHour(num value) {
  final said = value.toStringAsFixed(1);
  return said.endsWith('.0') ? said.substring(0, said.length - 2) : said;
}

String doctorsText(int count) => '$count ${count == 1 ? tr('doctor') : tr('doctors')}';

/// The sessions of the fortnight, a day at a time.
List<(String, List<QueueSessionInfo>)> sessionsByDay(List<QueueSessionInfo> sessions) {
  final sorted = [...sessions]..sort((a, b) => '${a.date}${a.start}'.compareTo('${b.date}${b.start}'));
  final days = <String, List<QueueSessionInfo>>{};
  for (final s in sorted) {
    (days[s.date] ??= []).add(s);
  }
  return [for (final MapEntry(:key, :value) in days.entries) (key, value)];
}

enum Group { waiting, here, inside, done }

/// Those a doctor did see: anyone else who is done was not seen by the one named.
const _attended = ['COMPLETED', 'AWAITING_FEEDBACK'];
const _waiting = ['BOOKED', 'CONFIRMED', 'RESCHEDULED'];

/// One place in the queue, with what the desk needs to see about it (ADR 0022).
class Ticket extends Appointment {
  Ticket(super.raw);

  Group get group => _waiting.contains(state)
      ? Group.waiting
      : state == 'ARRIVED'
      ? Group.here
      : state == 'IN_CONSULTATION'
      ? Group.inside
      : Group.done;

  int get place => position ?? 1 << 30;
  bool get urgent => raw['urgent'] == true;
  bool get late => raw['late'] == true;
  bool get due => raw['due'] == true;
  int get passedOver => (raw['bypassCount'] as num?)?.toInt() ?? 0;
  bool get attended => _attended.contains(state);
  bool get toArrive => state == 'BOOKED' || state == 'CONFIRMED';

  Map<String, dynamic>? get invite => raw['invite'] as Map<String, dynamic>?;
  String? get invited => invite?['status'] as String?;
  DateTime? get eta => DateTime.tryParse('${invite?['eta'] ?? ''}');

  String get from => ClinicClock.time(arrivalWindowStart ?? startAt);
  String get until => ClinicClock.time(arrivalWindowEnd ?? endAt);

  /// What they will be asked for at the hospital, or nothing when nobody set a fee.
  String? get fee => feeOf(raw['fee'] as Map<String, dynamic>?);
}

/// A fee in words, "Free" when it is nothing.
String? feeOf(Map<String, dynamic>? fee) {
  if (fee == null) return null;
  final amount = fee['amountMinor'] as num? ?? 0;
  return amount == 0 ? tr('Free', const [], 'fee') : moneyWords(amount, fee['currency'] as String?);
}

/// How a place that is over stands.
String overText(Ticket ticket) => ticket.raw['outcome'] == 'LEFT_UNSEEN'
    ? tr('Left unseen')
    : {
            'NO_SHOW': tr('Did not come'),
            'PATIENT_CANCELLED': tr('Cancelled by patient'),
            'CLINIC_CANCELLED': tr('Cancelled by the hospital'),
            'DISRUPTED': tr('New time needed'),
          }[ticket.state] ??
          tr('Seen');

/// What a card says about a place beside its times, in the order it matters.
List<(String, Tone)> marksOf(Ticket ticket) {
  final waits = ticket.group == Group.waiting;
  return [
    if (ticket.urgent) (tr('Urgent'), Tone.cancelled),
    if (ticket.late) (tr('Late'), Tone.awaiting),
    if (ticket.due && !ticket.late && waits) (tr('Not here yet'), Tone.awaiting),
    if (ticket.passedOver > 0) (tr('Passed over'), Tone.neutral),
    if (waits)
      ?switch (ticket.invited) {
        'open' => (tr('Invited'), Tone.neutral),
        'accepted' => (
          ticket.eta == null ? tr('Coming') : tr('Coming by {0}', [ClinicClock.time(ticket.eta!)]),
          Tone.confirmed,
        ),
        'declined' => (tr('Said no'), Tone.neutral),
        'expired' => (tr('Invite ended'), Tone.neutral),
        _ => null,
      },
  ];
}

/// The one thing to do next.
sealed class NextStep {
  const NextStep();
}

/// Someone is here and a free doctor takes them now. [passes] are booked
/// patients this goes ahead of.
class CallThem extends NextStep {
  const CallThem(this.ticket, {this.passes = const [], this.minutes = 0, this.breach = false});
  final Ticket ticket;
  final List<({String id, int place, DateTime? until})> passes;
  final int minutes;

  /// The call would run past the time of somebody it goes ahead of.
  final bool breach;
}

/// The doctor waits for a booked patient who has been passed over already.
class HeldFor extends NextStep {
  const HeldFor(this.id, this.place, this.until, {required this.running, required this.canCall});
  final String id;
  final int place;
  final DateTime until;

  /// A free doctor is being kept waiting; until then no minutes are counted.
  final bool running;
  final bool canCall;
}

/// Nobody is here; this is the first of those expected.
class NobodyHere extends NextStep {
  const NobodyHere(this.ticket);
  final Ticket ticket;
}

class EveryoneCalled extends NextStep {
  const EveryoneCalled();
}

class NoPlaces extends NextStep {
  const NoPlaces();
}

/// One session as it runs.
class LiveQueue {
  LiveQueue(this.raw)
    : session = QueueSessionInfo(raw),
      all = [for (final a in (raw['appointments'] as List? ?? const [])) Ticket(a as Map<String, dynamic>)]
        ..sort((a, b) => a.place.compareTo(b.place)),
      names = {
        for (final MapEntry(:key, :value) in (raw['patients'] as Map<String, dynamic>? ?? const {}).entries)
          key: PatientName((value as Map)['givenName'] as String?, value['familyName'] as String?),
      };
  final Map<String, dynamic> raw;
  final QueueSessionInfo session;
  final Map<String, PatientName> names;

  /// The places, in the order they were taken.
  final List<Ticket> all;

  List<Ticket> of(Group group) => [
    for (final t in all)
      if (t.group == group) t,
  ];

  /// Everyone still to be called.
  List<Ticket> get line => [
    for (final t in all)
      if (t.group == Group.here || t.group == Group.waiting) t,
  ];

  int get seen => all.where((t) => t.attended).length;

  String nameOf(Ticket ticket) {
    final full = names[ticket.patientId]?.full ?? '';
    return full.isEmpty ? tr('Patient') : full;
  }

  String named(String id) {
    final found = all.where((t) => t.id == id).firstOrNull;
    return found == null ? tr('A patient') : nameOf(found);
  }

  NextStep get next {
    final preview = raw['callPreview'] as Map<String, dynamic>?;
    final here = of(Group.here);
    if (preview?['hold'] case final Map<String, dynamic> hold) {
      return HeldFor(
        hold['appointmentId'] as String,
        (hold['position'] as num?)?.toInt() ?? 0,
        DateTime.parse(hold['until'] as String),
        running: hold['running'] == true,
        canCall: here.isNotEmpty,
      );
    }
    if (here.isNotEmpty) {
      return CallThem(
        here.where((t) => t.id == preview?['candidate']).firstOrNull ?? here.first,
        passes: [
          for (final p in (preview?['bypassed'] as List? ?? const []).cast<Map<String, dynamic>>())
            (
              id: p['appointmentId'] as String,
              place: (p['position'] as num?)?.toInt() ?? 0,
              until: DateTime.tryParse('${p['windowEnd'] ?? ''}'),
            ),
        ],
        minutes: (preview?['expectedConsultMinutes'] as num?)?.toInt() ?? 0,
        breach: preview?['wouldBreachWindow'] == true,
      );
    }
    final waiting = of(Group.waiting);
    if (waiting.isNotEmpty) return NobodyHere(waiting.first);
    return all.isEmpty ? const NoPlaces() : const EveryoneCalled();
  }

  /// The number to ring for the patient the doctor is held for.
  String? get heldPhone => raw['heldPhone'] as String?;
  String? get walkInFee => feeOf(raw['walkInFee'] as Map<String, dynamic>?);
  Map<String, dynamic>? get policy => raw['policy'] as Map<String, dynamic>?;
  Map<String, dynamic>? get invites => raw['invites'] as Map<String, dynamic>?;

  String get pace {
    final plan = perHour(raw['plannedPerHour'] as num? ?? 0);
    final kept = raw['actualPerHour'] as num?;
    return kept == null
        ? tr('{0} an hour planned. The real pace shows after the first quarter of an hour.', [plan])
        : tr('{0} an hour so far, {1} planned', [perHour(kept), plan]);
  }
}

/// Whole minutes left of a hold, never below none.
int minutesLeft(DateTime until, DateTime now) {
  final left = until.difference(now);
  return left.isNegative ? 0 : (left.inSeconds / 60).ceil();
}

/// Who may do what with the queue (spec/roles.py, "queue.*" and "session.*").
class QueueActs {
  const QueueActs(this.role);
  final StaffRole role;

  bool get _desk => role == StaffRole.receptionist;
  bool get _manager => role == StaffRole.manager;
  bool get _unit => role != StaffRole.admin;

  bool get calls => _unit;
  bool get adds => _unit;

  /// A doctor calls for themselves; anyone else says for whom.
  bool get isDoctor => role == StaffRole.clinician;
  bool get closesVisits => isDoctor || _manager;

  /// Only the front desk marks a place urgent (owner's decision, 2026-11-13).
  bool get marksUrgent => _desk;
  bool get invites => _desk || _manager;
  bool get answersInvites => _desk;
  bool get tunes => _desk || _manager;

  /// Says how many doctors a session has.
  bool get staffs => _unit;
  bool get publishes => _manager;
  bool get setsRules => _manager;
}

// ---------------------------------------------------------------- the rules

/// One rule of the queue, with the values it may take (web: QueueRules.tsx).
/// The server says which level set each; its limits are core/queue.py's.
typedef QueueRule = ({String name, String title, String short, String help, List<Object> values});

List<(String, List<({String help, String name, String short, String title, List<Object> values})>)>
get queueRuleGroups => <(String, List<QueueRule>)>[
  (
    tr('Who is called'),
    [
      (
        name: 'holdMinutes',
        title: tr('Hold the doctor for a booked patient'),
        short: tr('Doctor held for'),
        help: tr(
          'After a booked patient who is not here has been passed over, the next free doctor waits this long for them while the desk phones.',
        ),
        values: [0, 1, 2, 3, 5, 8, 10, 15, 20, 30],
      ),
      (
        name: 'lateGraceMinutes',
        title: tr('Late after the window ends'),
        short: tr('Late after'),
        help: tr(
          "How long after a patient's arrival window ends they count as late and go behind everyone who is here.",
        ),
        values: [0, 5, 10, 15, 20, 30, 45, 60],
      ),
      (
        name: 'maxBypass',
        title: tr('Times a booked patient may be passed over'),
        short: tr('Can be passed over'),
        help: tr(
          'How many times someone who is here may be called ahead of a booked patient whose window has opened and who has not arrived.',
        ),
        values: [0, 1, 2, 3],
      ),
    ],
  ),
  (
    tr('Inviting patients early'),
    [
      (
        name: 'earlyCallInvites',
        title: tr('Who sends invitations'),
        short: tr('Sent by'),
        help: tr('Either way the doctor is never held and nobody is moved.'),
        values: ['desk', 'auto'],
      ),
      (
        name: 'inviteLeadMinutes',
        title: tr('Invite early this long before a doctor is free'),
        short: tr('Invite before'),
        help: tr(
          'A booked patient who is not here is asked to come earlier when a doctor is free, or will be within this long, and nobody is waiting.',
        ),
        values: [0, 3, 5, 10, 15, 20, 30],
      ),
      (
        name: 'inviteFanout',
        title: tr('Invitations out at once'),
        short: tr('Invitations'),
        help: tr('How many booked patients may be invited at the same time. None means no invitations are sent.'),
        values: [0, 1, 2, 3, 4, 5, 8, 10],
      ),
      (
        name: 'inviteOpenMinutes',
        title: tr('How long an invitation stays open'),
        short: tr('Open for'),
        help: tr(
          'The time the patient is asked to arrive within. An answer after it is refused; nobody loses their place either way.',
        ),
        values: [5, 10, 15, 20, 30, 45, 60, 90, 120],
      ),
    ],
  ),
];

/// A rule's value in words.
String ruleText(String name, Object? value) => switch ((name, value)) {
  ('holdMinutes', 0) => tr('Do not hold'),
  ('maxBypass', 0) => tr('Never, hold at once'),
  ('maxBypass', 1) => tr('Once'),
  ('maxBypass', 2) => tr('Twice'),
  ('maxBypass', 3) => tr('Three times'),
  ('inviteLeadMinutes', 0) => tr('Only when free'),
  ('inviteFanout', 0) => tr('None'),
  ('earlyCallInvites', 'desk') => tr('The desk sends them'),
  ('earlyCallInvites', 'auto') => tr('Sent by themselves'),
  ('inviteFanout' || 'maxBypass', _) => '$value',
  _ => tr('{0} min', [value]),
};

/// Who set a rule that this level leaves alone.
String setBy(String? source, String level) => source == level
    ? tr('the level above')
    : {
            'tenant': tr("the hospital's defaults"),
            'unit': tr("the unit's rules"),
            'session': tr('this session'),
          }[source] ??
          tr('the built-in default');
