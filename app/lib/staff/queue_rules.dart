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
  String get hours => '$start to $end';
  String get part =>
      const {'MORNING': 'Morning', 'AFTERNOON': 'Afternoon', 'EVENING': 'Evening'}[raw['partOfDay']] ?? 'Session';
  String get status => raw['status'] as String? ?? 'OPEN';
  bool get closed => status == 'CLOSED';
  String get says => const {'RUNNING': 'Running', 'CLOSED': 'Closed'}[status] ?? 'Open';
  Tone get tone => const {'RUNNING': Tone.confirmed, 'CLOSED': Tone.neutral}[status] ?? Tone.neutral;
  int get capacity => _count('capacity');

  /// Places held now: those given out, less those given back.
  int get taken => (raw['taken'] as num?)?.toInt() ?? _count('issuedTickets');
  int get doctors => _count('rosteredClinicianCount');

  /// The pace a doctor kept, or the one planned while there is none yet.
  String get pace {
    final kept = num.tryParse('${raw['actualThroughputPerHour']}');
    final plan = perHour(num.tryParse('${raw['expectedThroughputPerHour']}') ?? 0);
    return kept == null ? '$plan an hour per doctor, planned' : '${perHour(kept)} an hour per doctor, $plan planned';
  }
}

/// Patients an hour, to one decimal: the API keeps two.
String perHour(num value) {
  final said = value.toStringAsFixed(1);
  return said.endsWith('.0') ? said.substring(0, said.length - 2) : said;
}

String doctorsText(int count) => '$count ${count == 1 ? 'doctor' : 'doctors'}';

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
  return amount == 0 ? 'Free' : moneyWords(amount, fee['currency'] as String?);
}

/// How a place that is over stands.
String overText(Ticket ticket) => ticket.raw['outcome'] == 'LEFT_UNSEEN'
    ? 'Left unseen'
    : const {
            'NO_SHOW': 'Did not come',
            'PATIENT_CANCELLED': 'Cancelled by patient',
            'CLINIC_CANCELLED': 'Cancelled by the hospital',
            'DISRUPTED': 'New time needed',
          }[ticket.state] ??
          'Seen';

/// What a card says about a place beside its times, in the order it matters.
List<(String, Tone)> marksOf(Ticket ticket) {
  final waits = ticket.group == Group.waiting;
  return [
    if (ticket.urgent) ('Urgent', Tone.cancelled),
    if (ticket.late) ('Late', Tone.awaiting),
    if (ticket.due && !ticket.late && waits) ('Not here yet', Tone.awaiting),
    if (ticket.passedOver > 0) ('Passed over', Tone.neutral),
    if (waits)
      ?switch (ticket.invited) {
        'open' => ('Invited', Tone.neutral),
        'accepted' => (ticket.eta == null ? 'Coming' : 'Coming by ${ClinicClock.time(ticket.eta!)}', Tone.confirmed),
        'declined' => ('Said no', Tone.neutral),
        'expired' => ('Invite ended', Tone.neutral),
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
    return full.isEmpty ? 'Patient' : full;
  }

  String named(String id) {
    final found = all.where((t) => t.id == id).firstOrNull;
    return found == null ? 'A patient' : nameOf(found);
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
        ? '$plan an hour planned. The real pace shows after the first quarter of an hour.'
        : '${perHour(kept)} an hour so far, $plan planned';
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

const queueRuleGroups = <(String, List<QueueRule>)>[
  (
    'Who is called',
    [
      (
        name: 'holdMinutes',
        title: 'Hold the doctor for a booked patient',
        short: 'Doctor held for',
        help: 'After a booked patient who is not here has been passed over, the next free doctor waits this long for them while the desk phones.',
        values: [0, 1, 2, 3, 5, 8, 10, 15, 20, 30],
      ),
      (
        name: 'lateGraceMinutes',
        title: 'Late after the window ends',
        short: 'Late after',
        help: "How long after a patient's arrival window ends they count as late and go behind everyone who is here.",
        values: [0, 5, 10, 15, 20, 30, 45, 60],
      ),
      (
        name: 'maxBypass',
        title: 'Times a booked patient may be passed over',
        short: 'Can be passed over',
        help: 'How many times someone who is here may be called ahead of a booked patient whose window has opened and who has not arrived.',
        values: [0, 1, 2, 3],
      ),
    ],
  ),
  (
    'Inviting patients early',
    [
      (
        name: 'earlyCallInvites',
        title: 'Who sends invitations',
        short: 'Sent by',
        help: 'Either way the doctor is never held and nobody is moved.',
        values: ['desk', 'auto'],
      ),
      (
        name: 'inviteLeadMinutes',
        title: 'Invite early this long before a doctor is free',
        short: 'Invite before',
        help: 'A booked patient who is not here is asked to come earlier when a doctor is free, or will be within this long, and nobody is waiting.',
        values: [0, 3, 5, 10, 15, 20, 30],
      ),
      (
        name: 'inviteFanout',
        title: 'Invitations out at once',
        short: 'Invitations',
        help: 'How many booked patients may be invited at the same time. None means no invitations are sent.',
        values: [0, 1, 2, 3, 4, 5, 8, 10],
      ),
      (
        name: 'inviteOpenMinutes',
        title: 'How long an invitation stays open',
        short: 'Open for',
        help: 'The time the patient is asked to arrive within. An answer after it is refused; nobody loses their place either way.',
        values: [5, 10, 15, 20, 30, 45, 60, 90, 120],
      ),
    ],
  ),
];

/// A rule's value in words.
String ruleText(String name, Object? value) => switch ((name, value)) {
  ('holdMinutes', 0) => 'Do not hold',
  ('maxBypass', 0) => 'Never, hold at once',
  ('maxBypass', 1) => 'Once',
  ('maxBypass', 2) => 'Twice',
  ('maxBypass', 3) => 'Three times',
  ('inviteLeadMinutes', 0) => 'Only when free',
  ('inviteFanout', 0) => 'None',
  ('earlyCallInvites', 'desk') => 'The desk sends them',
  ('earlyCallInvites', 'auto') => 'Sent by themselves',
  ('inviteFanout' || 'maxBypass', _) => '$value',
  _ => '$value min',
};

/// Who set a rule that this level leaves alone.
String setBy(String? source, String level) => source == level
    ? 'the level above'
    : const {'tenant': "the hospital's defaults", 'unit': "the unit's rules", 'session': 'this session'}[source] ??
          'the built-in default';
