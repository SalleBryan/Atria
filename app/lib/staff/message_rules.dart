import '../patient/data.dart';
import 'data.dart';

/// What the Messages page says about a day (web: messageView.ts and
/// messageReason.ts). Every figure is a count of the message log.
enum Went {
  failed('FAILED', 'Failed'),
  delivered('DELIVERED', 'Delivered'),
  sent('SENT', 'Sent'),

  /// Held back by Atria, so it never left.
  held('CANCELLED', 'Not sent');

  const Went(this.code, this.label);
  final String code;
  final String label;

  static Went of(Object? code) => values.where((w) => w.code == code).firstOrNull ?? sent;
}

const messageKinds = {
  'BOOKING_CONFIRMATION': 'Booking confirmed',
  'BOOKING_CANCELLATION': 'Visit cancelled',
  'APPOINTMENT_REMINDER': 'Reminder',
  'BOOKING_RESCHEDULED': 'Visit moved',
  'BOOKING_DISRUPTED': 'New time needed',
  'QUEUE_MOVED': 'Queue moved',
  'EARLY_CALL_INVITE': 'Come earlier',
  'BOOKING_DECLINED': 'Request declined',
  'TICKET_CONFIRMATION': 'Queue place',
};

const messageChannels = {'SMS': 'Text', 'EMAIL': 'Email', 'VOICE': 'Voice call'};

/// One line of the message log, with the number on file now.
class LoggedMessage {
  LoggedMessage(Map<String, dynamic> m)
    : id = '${m['messageLogId']}',
      visitId = m['appointmentId'] as String?,
      kindCode = '${m['kind']}',
      channel = '${m['channel']}',
      went = Went.of(m['deliveryState']),
      feedback = m['feedback'] as String?,
      reason = m['failureReason'] as String?,
      at = DateTime.parse('${m['settledAt']}'),
      name = (m['person'] as Map?)?['name'] as String?,
      phone = (m['person'] as Map?)?['phoneE164'] as String?,
      visitAt = DateTime.tryParse('${(m['visit'] as Map?)?['startAt']}');
  final String id;
  final String? visitId;
  final String kindCode;
  final String channel;
  final Went went;
  final String? feedback;

  /// The sending service's own words.
  final String? reason;
  final DateTime at;
  final String? name;
  final String? phone;
  final DateTime? visitAt;

  String get kind => messageKinds[kindCode] ?? kindCode;
  String get by => messageChannels[channel] ?? channel;
  String get who => name ?? 'Unknown patient';

  /// Whether it is one the desk has to make good with a call.
  bool get toCall => went == Went.failed && phone != null;

  /// Why it did not arrive, in words the desk can act on; null where it did.
  String? get why {
    if (feedback == 'BOUNCE') return 'The email address does not exist or is full.';
    if (feedback == 'COMPLAINT') return 'The patient marked it as spam.';
    return went == Went.delivered ? null : reasonWords(reason, channel);
  }
}

/// What the provider's text comes down to.
String? reasonWords(String? reason, String channel) {
  if (reason == null || reason.isEmpty) return null;
  final text = reason.toLowerCase();
  final address = channel == 'SMS' ? 'mobile number' : 'email address';
  if (text.startsWith('no sms address') || text.startsWith('no email address')) return 'No $address on file.';
  if (text.contains('cancelled before the reminder')) return 'Held back: the visit was cancelled.';
  if (text.contains('did not go out')) return 'The reminder was due and did not go out. Phone the patient.';
  if (text.contains('already passed')) return 'Held back: its time had already passed.';
  if (text.contains('sms budget')) return "The day's budget for texts was used up.";
  final moved = RegExp(r'^the appointment is (\w+)').firstMatch(text)?.group(1);
  if (moved != null) return 'Held back: the visit was already "${staffState(moved.toUpperCase()).$1}".';
  if (text.contains('sandbox')) return 'Atria is in test mode and only reaches approved numbers and addresses.';
  if (text.contains('accessdenied') || text.contains('not authorized')) {
    return 'The system could not send it. Tell your administrator.';
  }
  if (text.contains('not verified') || text.contains('rejected')) return 'The $address refused it.';
  if (text.contains('bounce')) {
    return channel == 'SMS' ? 'The mobile number does not exist.' : 'The email address does not exist or is full.';
  }
  if (text.contains('throttl')) return 'The sending service was busy and it did not go out.';
  if (text.contains('could not be rendered')) return 'The message could not be put together. Tell your administrator.';
  return channel == 'SMS'
      ? 'The network did not deliver it. The phone may be off or out of reach.'
      : 'It could not be sent.';
}

typedef MessageCounts = Map<Went, int>;

MessageCounts countsOf(Iterable<LoggedMessage> messages) => {
  for (final went in Went.values) went: messages.where((m) => m.went == went).length,
};

/// The day in one line: what is known to have failed, or that nothing has.
/// Every message arrived only when each is known to have.
({String strong, String? rest, Tone tone}) dayLine(MessageCounts counts) {
  final failed = counts[Went.failed]!, sent = counts[Went.sent]!, arrived = counts[Went.delivered]!;
  final gone = failed + sent + arrived;
  if (failed > 0) {
    return (
      strong: '$failed of $gone ${gone == 1 ? 'message' : 'messages'} did not arrive',
      rest: null,
      tone: Tone.cancelled,
    );
  }
  if (sent > 0) return (strong: 'No message has failed', rest: '$gone sent', tone: Tone.neutral);
  if (arrived > 0) return (strong: 'Every message arrived', rest: '$gone sent', tone: Tone.confirmed);
  final held = counts[Went.held]!;
  return (strong: '$held ${held == 1 ? 'message' : 'messages'} held back', rest: null, tone: Tone.neutral);
}

/// The messages by kind, the most sent first, each with what became of them.
List<({String id, String label, MessageCounts counts})> kindsOf(List<LoggedMessage> messages) {
  final total = <String, int>{};
  for (final m in messages) {
    total.update(m.kindCode, (n) => n + 1, ifAbsent: () => 1);
  }
  final ids = total.keys.toList()
    ..sort((a, b) => total[b] == total[a] ? a.compareTo(b) : total[b]!.compareTo(total[a]!));
  return [
    for (final id in ids)
      (id: id, label: messageKinds[id] ?? id, counts: countsOf(messages.where((m) => m.kindCode == id))),
  ];
}
