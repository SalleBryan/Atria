import '../l10n/words.dart';
import '../api/api.dart';
import '../ui/care_page.dart' show Mark;
import 'answers.dart' show visitDay;
import 'data.dart';

/// What the server keeps of one visit beside the visit itself
/// (GET /appointments/{id}): what happened to it, the messages about it, its
/// fee once it is over, and what cancelling it now would record.
class VisitRecord {
  VisitRecord(this.raw);
  final Map<String, dynamic> raw;

  List<Map<String, dynamic>> get history => _list(raw['history']);
  List<Map<String, dynamic>> get reminders => _list(raw['reminders']);
  Map<String, dynamic>? get ledger => raw['ledger'] as Map<String, dynamic>?;
  CancelTerms? get terms {
    final found = raw['cancellationPreview'];
    return found is Map<String, dynamic> ? CancelTerms(found) : null;
  }

  static List<Map<String, dynamic>> _list(Object? found) => (found as List? ?? const []).cast<Map<String, dynamic>>();
}

/// The record of a visit, or null when it could not be read.
Future<VisitRecord?> readRecord(Api api, String id) async {
  try {
    return VisitRecord(await api.get('/appointments/${Uri.encodeComponent(id)}'));
  } on ApiError {
    return null;
  }
}

/// The visit as it stands, read after an answer was lost, or null when that
/// cannot be read either. What was asked for may be done already, and then
/// nobody needs to be told it failed.
Future<Appointment?> readBack(Api api, String id) async {
  final found = await readRecord(api, id);
  return found?.raw['startAt'] is String ? Appointment(found!.raw) : null;
}

/// What cancelling now would record (FR-MSR-06).
class CancelTerms {
  CancelTerms(this.raw);
  final Map<String, dynamic> raw;
  String get entitlement => raw['entitlement'] as String? ?? 'FULL';
  String? get amount => moneyWords(raw['amountMinor'] as num?, raw['currency'] as String?);
}

/// "5,000 XAF", or null where there is no amount.
String? moneyWords(num? amount, String? currency) {
  if (amount == null) return null;
  final grouped = '${amount.toInt()}'.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
  return '$grouped ${currency ?? 'XAF'}';
}

Map<String, String> get refundName => {
  'FULL': tr('Full refund'),
  'PARTIAL': tr('Partial refund'),
  'NONE': tr('No refund'),
};

/// What a refund means for the fee, before it is agreed to.
Map<String, String> get refundLine => {
  'FULL': tr('The whole fee is recorded as not owed.'),
  'PARTIAL': tr('Part of the fee is recorded as owed.'),
  'NONE': tr('The fee is recorded as owed.'),
};

Map<String, String> get visitOutcomes => {
  'ATTENDED': tr('Attended'),
  'CANCELLED_IN_WINDOW': tr('Cancelled in time'),
  'CANCELLED_LATE': tr('Cancelled late'),
  'NO_SHOW': tr('Did not come'),
  'CLINIC_CANCELLED': tr('Cancelled by the hospital'),
  'LEFT_UNSEEN': tr('Left before being seen'),
};

/// A closed visit's fee entry as two facts (FR-MSR-05, FR-MSR-07). A record
/// only: the hospital makes any refund itself.
List<(String, String)> feeFacts(Map<String, dynamic>? entry) {
  if (entry == null) return const [];
  final amount = moneyWords(entry['amountMinor'] as num?, entry['currency'] as String?) ?? tr('No fee band');
  final practice = entry['practice'] as String?;
  final outcome = entry['outcome'] as String? ?? '';
  return [
    (tr('Fee record'), practice == null ? amount : '$amount, ${practice.toLowerCase()}'),
    (
      tr('Refund'),
      tr(
        '{0} · {1}. '
        'This is a record; the hospital makes any refund itself.',
        [refundName[entry['entitlement']] ?? tr('No refund'), visitOutcomes[outcome] ?? outcome],
      ),
    ),
  ];
}

/// Who booked a visit, and how: a specialist books their own follow-ups.
String bookedBy(Appointment visit) {
  final doctor = visit.bookedByRole == 'CLINICIAN';
  return switch (visit.channel) {
    'PHONE' => doctor ? tr('Your doctor, by phone') : tr('The reception, by phone'),
    'WALK_IN' => doctor ? tr('Your doctor, in person') : tr('The reception'),
    'REFERRAL' => doctor ? tr('Your doctor, from your referral') : tr('The reception, from your referral'),
    'APP' => tr('Atria app'),
    _ => tr('Atria online'),
  };
}

/// One thing that happened to a visit, or is still to come.
typedef Happened = ({String icon, Mark mark, String title, String line});

String _at(DateTime at) => '${visitDay(at)}, ${ClinicClock.time(at)}';

Map<String, String> get _staff => {
  'RECEPTIONIST': tr('by a receptionist'),
  'CLINICIAN': tr('by the clinician'),
  'CLINIC_MANAGER': tr('by the unit manager'),
  'TENANT_ADMIN': tr('by an administrator'),
};

/// One entry of a visit's history, as its patient reads it.
Happened happened(Map<String, dynamic> event) {
  final kind = event['kind'] as String? ?? '';
  final who = event['byYou'] == true ? tr('by you') : _staff[event['actorRole']];
  String by(String what) => who == null ? what : '$what $who';
  final before = DateTime.tryParse('${event['previousStartAt'] ?? ''}');
  final (icon, mark, title) = switch (kind) {
    'BOOKED' => ('checkMark', Mark.good, by(tr('Booked'))),
    'REQUESTED' => ('clipboard', Mark.good, by(tr('Requested'))),
    'PLACED' => ('calendar', Mark.told, by(tr('Time set'))),
    'CONFIRMED' => ('checkMark', Mark.told, by(tr('Confirmed'))),
    'RESCHEDULED' => ('repeat', Mark.told, by(before == null ? tr('Moved') : tr('Moved from {0}', [_at(before)]))),
    'DISRUPTED' => ('alert', Mark.wait, tr('New time needed')),
    'CANCELLED' => (
      'close',
      Mark.bad,
      event['toState'] == 'CLINIC_CANCELLED' ? tr('Cancelled by the hospital') : by(tr('Cancelled')),
    ),
    'DECLINED' => ('close', Mark.bad, tr('Request declined')),
    'ARRIVED' => ('pin', Mark.told, tr('Arrived')),
    'CONSULTATION_STARTED' => ('stethoscope', Mark.told, tr('Consultation started')),
    'COMPLETED' => ('checkMark', Mark.good, tr('Visit completed')),
    'NO_SHOW' => (
      'user',
      Mark.bad,
      event['actorRole'] == 'SYSTEM' ? tr('Closed as not attended') : tr('Recorded as not attended'),
    ),
    'LEFT_UNSEEN' => ('user', Mark.bad, tr('Left before being seen')),
    'ARRIVAL_UNDONE' => ('repeat', Mark.wait, by(tr('Arrival taken back'))),
    'NO_SHOW_UNDONE' => ('repeat', Mark.wait, by(tr('Missed visit taken back'))),
    _ => ('bell', Mark.told, sentence(kind.toLowerCase().replaceAll('_', ' ')).replaceFirst(RegExp(r'\.$'), '')),
  };
  final at = DateTime.tryParse('${event['occurredAt'] ?? ''}');
  final reason = kind == 'LEFT_UNSEEN' ? null : event['reason'] as String?;
  return (
    icon: icon,
    mark: mark,
    title: title,
    line: [if (at != null) _at(at), if (reason != null && reason.isNotEmpty) reason].join(' · '),
  );
}

/// What became of a message about the visit.
Happened _reminded(Map<String, dynamic> message) {
  final state = message['deliveryState'] as String? ?? 'SENT';
  final (mark, said) = switch (state) {
    'SCHEDULED' => (Mark.wait, tr('being sent')),
    'DELIVERED' => (Mark.good, 'delivered'),
    'FAILED' => (Mark.bad, 'failed'),
    'CANCELLED' => (Mark.wait, tr('not sent')),
    _ => (Mark.good, 'sent'),
  };
  final at = DateTime.tryParse('${message['settledAt'] ?? message['sentAt'] ?? ''}');
  return (
    icon: state == 'FAILED' ? 'close' : 'bell',
    mark: mark,
    title: tr('{0} reminder {1}', [message['channel'] == 'SMS' ? 'SMS' : tr('Email'), said]),
    line: at == null ? '' : _at(at),
  );
}

/// Everything that happened to a visit, then what is still to come. Until the
/// record arrives, and for a visit kept before events were, the steps are
/// worked out from the visit itself, so the card is never empty.
List<Happened> activity(Appointment visit, VisitRecord? record, {required bool emailed, required int leadHours}) {
  final booked = _at(visit.createdAt);
  final cancelled = visit.state.endsWith('CANCELLED');
  final off = cancelled || visit.state == 'DISRUPTED';
  final fires = reminderAt(visit, leadHours);
  final hours = leadHours == 1 ? tr('1 hour') : tr('{0} hours', [leadHours]);
  final events = record?.history ?? const [];
  final reminders = record?.reminders ?? const [];
  return [
    if (events.isNotEmpty)
      for (final event in events) happened(event)
    else ...[
      (icon: 'checkMark', mark: Mark.good, title: tr('Booked in Atria'), line: booked),
      if (emailed) (icon: 'mail', mark: Mark.told, title: tr('Confirmation email sent'), line: booked),
      if (off)
        (
          icon: cancelled ? 'close' : 'alert',
          mark: cancelled ? Mark.bad : Mark.wait,
          title: stateLabel(visit.state).$1,
          line: cancelled
              ? tr('The time went back on the calendar and the reminder was removed')
              : tr('The doctor is no longer available; the reminder was removed'),
        ),
    ],
    if (reminders.isNotEmpty)
      for (final message in reminders) _reminded(message)
    else if (!off)
      (
        icon: 'bell',
        mark: Mark.wait,
        title: fires == null
            ? tr('SMS confirmation sent')
            : fires.isAfter(DateTime.now())
            ? tr('SMS reminder scheduled')
            : tr('SMS reminder'),
        line: fires == null
            ? tr('The visit was less than {0} away when booked', [hours])
            : tr('{0}, {1} before', [_at(fires), hours]),
      ),
  ];
}
