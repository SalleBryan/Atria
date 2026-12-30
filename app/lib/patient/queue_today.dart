import 'package:flutter/foundation.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import 'data.dart';

/// What Home may truthfully say about seeing a doctor today (FR-BKG-09), as
/// web/src/patient/queueToday.ts works it out. The sessions are the ones the
/// queue page offers, so Home never promises a place the next screen does not
/// have. Times are the hospital's wall clock, as the sessions carry them.
class QueueSession {
  QueueSession(this.raw, {this.unitId});
  final Map<String, dynamic> raw;

  /// Which unit it was read from, whatever the answer leaves out.
  final String? unitId;
  String get id => raw['sessionId'] as String;
  String get clinicId => unitId ?? raw['clinicId'] as String? ?? '';
  String get date => raw['sessionDate'] as String;
  String get start => raw['startTime'] as String;
  String get end => raw['endTime'] as String;
  int get capacity => (raw['capacity'] as num?)?.toInt() ?? 0;
  int get remaining => (raw['remaining'] as num?)?.toInt() ?? 0;
  int get issued => (raw['issuedTickets'] as num?)?.toInt() ?? capacity - remaining;
  int get clinicians => (raw['rosteredClinicianCount'] as num?)?.toInt() ?? 1;
  String get part => switch (raw['partOfDay']) {
    'MORNING' => tr('Morning session'),
    'AFTERNOON' => tr('Afternoon session'),
    'EVENING' => tr('Evening session'),
    _ => tr('Session'),
  };

  /// "morning", for the middle of a sentence.
  String get partWord => switch (raw['partOfDay']) {
    'MORNING' => tr('morning'),
    'AFTERNOON' => tr('afternoon'),
    'EVENING' => tr('evening'),
    _ => tr('{0} to {1}', [start, end]),
  };
  DateTime get day => DateTime.parse('${date}T12:00:00Z');
}

/// Every unit that may run a queue: those giving a general consultation. The
/// sessions say which of them do.
List<Clinic> queueUnits(PatientData data) => [
  for (final unit in data.clinics)
    if (data.types.any((t) => t.serviceLine == 'GENERAL' && t.offeredAt(unit.id))) unit,
];

/// The published sessions of [units]. One unit that cannot be read does not
/// hide the others; `failed` says that at least one could not be.
Future<({List<QueueSession>? sessions, bool failed})> readSessions(Api api, List<Clinic> units) async {
  var failed = false;
  final reads = await Future.wait([
    for (final unit in units)
      api
          .get('/clinics/${Uri.encodeComponent(unit.id)}/sessions')
          .then<List<QueueSession>?>(
            (found) => [
              for (final s in (found['sessions'] as List? ?? const []))
                QueueSession(s as Map<String, dynamic>, unitId: unit.id),
            ],
          )
          .catchError((Object _) {
            failed = true;
            return null;
          }),
  ]);
  final found = reads.nonNulls.toList();
  return (sessions: found.isEmpty ? null : found.expand((s) => s).toList(), failed: failed);
}

/// The soonest session with a place left.
QueueSession? nextPlaces(List<QueueSession> sessions) =>
    (sessions.where((s) => s.remaining > 0).toList()
          ..sort((a, b) => '${a.date}${a.start}'.compareTo('${b.date}${b.start}')))
        .firstOrNull;

/// The units' sessions, for a screen to listen to. They stay through a failed
/// refresh; [failed] says the last read did not work.
class QueueSessions extends ChangeNotifier {
  List<QueueSession>? found;
  bool failed = false;
  int _asked = 0;
  bool _gone = false;

  Future<void> read(Api api, List<Clinic> units) async {
    final asked = ++_asked;
    final read = units.isEmpty ? (sessions: <QueueSession>[], failed: false) : await readSessions(api, units);
    if (_gone || asked != _asked) return;
    found = read.sessions ?? found;
    failed = read.failed;
    notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    super.dispose();
  }
}

sealed class QueueOffer {
  const QueueOffer();
}

/// A place can be taken today; [started] when the session is already running.
class PlaceToday extends QueueOffer {
  const PlaceToday(this.session, {required this.started});
  final QueueSession session;
  final bool started;
}

/// Nothing left today, and the next session with a place. [full] when today
/// still has sessions but no places.
class PlaceLater extends QueueOffer {
  const PlaceLater(this.session, {required this.full});
  final QueueSession session;
  final bool full;
}

/// Sessions are published, and every one of them is full.
class AllFull extends QueueOffer {
  const AllFull();
}

class NonePublished extends QueueOffer {
  const NonePublished();
}

bool _over(QueueSession s, DateTime now) =>
    '${s.date}T${s.end}'.compareTo('${ClinicClock.isoDate(now)}T${ClinicClock.time(now)}') <= 0;

QueueOffer queueOffer(List<QueueSession> sessions, [DateTime? now]) {
  final at = now ?? DateTime.now();
  final today = ClinicClock.isoDate(at);
  // The list may have been read a while ago, so one that has ended since is dropped here too.
  final ahead = sessions.where((s) => !_over(s, at)).toList()
    ..sort((a, b) => '${a.date}${a.start}'.compareTo('${b.date}${b.start}'));
  if (ahead.isEmpty) return const NonePublished();
  final session = ahead.where((s) => s.remaining > 0).firstOrNull;
  if (session == null) return const AllFull();
  if (session.date == today) {
    return PlaceToday(session, started: session.start.compareTo(ClinicClock.time(at)) <= 0);
  }
  return PlaceLater(session, full: ahead.any((s) => s.date == today));
}

/// The place this patient already holds today: a second one in the same
/// session is refused, so Home opens the ticket instead.
Appointment? placeToday(List<Appointment> all, List<QueueSession> sessions, [DateTime? now]) {
  const holding = ['BOOKED', 'CONFIRMED', 'ARRIVED', 'IN_CONSULTATION'];
  final at = now ?? DateTime.now();
  final today = ClinicClock.isoDate(at);
  final held =
      all
          .where((a) => a.sessionId != null && holding.contains(a.state) && ClinicClock.isoDate(a.startAt) == today)
          .where((a) => a.endAt.isAfter(at) || sessions.any((s) => s.id == a.sessionId && !_over(s, at)))
          .toList()
        ..sort((a, b) => a.startAt.compareTo(b.startAt));
  return held.firstOrNull;
}

/// "46 places left, 07:30 to 12:00": the queue in one line, and where a tap leads.
({String title, String line, String to}) queueWords(
  PatientData data,
  List<Clinic> units,
  List<QueueSession>? sessions, {
  required bool failed,
  DateTime? now,
}) {
  const queue = '/queue';
  final held = placeToday(data.appointments, sessions ?? const [], now);
  if (held != null) {
    final state = switch (held.state) {
      'BOOKED' || 'CONFIRMED' => tr('arrive {0}', [ClinicClock.time(held.startAt)]),
      _ => stateLabel(held.state).$1,
    };
    return (
      title: tr('You have a place today'),
      line: tr('Outpatient queue, place {0} · {1}', [held.position ?? '', state]),
      to: '/visits/${held.id}',
    );
  }
  if (sessions == null) {
    return (
      title: tr('See a doctor'),
      line: failed
          ? tr("Take a place in the outpatient queue. We could not check today's sessions.")
          : tr("Checking today's sessions"),
      to: queue,
    );
  }
  switch (queueOffer(sessions, now)) {
    case PlaceToday(:final session, :final started):
      final places = tr('{0} {1} left', [session.remaining, session.remaining == 1 ? tr('place') : tr('places')]);
      final line = started
          ? tr('{0}, open until {1}', [places, session.end])
          : tr('{0}, {1} to {2}', [places, session.start, session.end]);
      // With several queues open, the one described here is the one it opens on.
      final several = sessions.map((s) => s.clinicId).toSet().length > 1;
      final unit = several ? units.where((u) => u.id == session.clinicId).firstOrNull : null;
      return (
        title: tr('See a doctor today'),
        line: unit == null ? line : '${unit.name}. $line',
        to: unit == null ? queue : '$queue?unit=${Uri.encodeQueryComponent(unit.id)}',
      );
    case PlaceLater(:final session, :final full):
      return (
        title: tr('See a doctor'),
        line: tr(
          '{0} '
          'Next: {1}, {2} to {3}',
          [
            full ? tr('Today is full.') : tr('No sessions left today.'),
            ClinicClock.day(session.day),
            session.start,
            session.end,
          ],
        ),
        to: queue,
      );
    case AllFull():
      return (
        title: tr('See a doctor'),
        line: tr('Every published session is full. The desk can tell you about new ones.'),
        to: queue,
      );
    case NonePublished():
      return (
        title: tr('See a doctor'),
        line: tr('No sessions are published yet. The desk can add you when you arrive.'),
        to: queue,
      );
  }
}
