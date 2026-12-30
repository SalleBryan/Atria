import '../l10n/words.dart';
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

  const Went(this.code, this._label);
  final String code;
  final String _label;
  String get label => tr(_label);

  static Went of(Object? code) => values.where((w) => w.code == code).firstOrNull ?? sent;
}

Map<String, String> get messageKinds => {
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

Map<String, String> get messageChannels => {'SMS': tr('Text'), 'EMAIL': tr('Email'), 'VOICE': tr('Voice call')};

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
  String get who => name ?? tr('Unknown patient');

  /// Whether it is one the desk has to make good with a call.
  bool get toCall => went == Went.failed && phone != null;

  /// Why it did not arrive, in words the desk can act on; null where it did.
  String? get why {
    if (feedback == 'BOUNCE') return tr('The email address does not exist or is full.');
    if (feedback == 'COMPLAINT') return tr('The patient marked it as spam.');
    return went == Went.delivered ? null : reasonWords(reason, channel);
  }
}

/// What the provider's text comes down to.
String? reasonWords(String? reason, String channel) {
  if (reason == null || reason.isEmpty) return null;
  final text = reason.toLowerCase();
  final address = channel == 'SMS' ? tr('mobile number') : tr('email address');
  if (text.startsWith('no sms address') || text.startsWith('no email address')) return tr('No {0} on file.', [address]);
  if (text.contains('cancelled before the reminder')) return tr('Held back: the visit was cancelled.');
  if (text.contains('did not go out')) return tr('The reminder was due and did not go out. Phone the patient.');
  if (text.contains('already passed')) return tr('Held back: its time had already passed.');
  if (text.contains('sms budget')) return tr("The day's budget for texts was used up.");
  final moved = RegExp(r'^the appointment is (\w+)').firstMatch(text)?.group(1);
  if (moved != null) return tr('Held back: the visit was already "{0}".', [staffState(moved.toUpperCase()).$1]);
  if (text.contains('sandbox')) return tr('Atria is in test mode and only reaches approved numbers and addresses.');
  if (text.contains('accessdenied') || text.contains('not authorized')) {
    return tr('The system could not send it. Tell your administrator.');
  }
  if (text.contains('not verified') || text.contains('rejected')) return tr('The {0} refused it.', [address]);
  if (text.contains('bounce')) {
    return channel == 'SMS'
        ? tr('The mobile number does not exist.')
        : tr('The email address does not exist or is full.');
  }
  if (text.contains('throttl')) return tr('The sending service was busy and it did not go out.');
  if (text.contains('could not be rendered')) {
    return tr('The message could not be put together. Tell your administrator.');
  }
  return channel == 'SMS'
      ? tr('The network did not deliver it. The phone may be off or out of reach.')
      : tr('It could not be sent.');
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
      strong: tr('{0} of {1} {2} did not arrive', [failed, gone, gone == 1 ? tr('message') : tr('messages')]),
      rest: null,
      tone: Tone.cancelled,
    );
  }
  if (sent > 0) return (strong: tr('No message has failed'), rest: tr('{0} sent', [gone]), tone: Tone.neutral);
  if (arrived > 0) return (strong: tr('Every message arrived'), rest: tr('{0} sent', [gone]), tone: Tone.confirmed);
  final held = counts[Went.held]!;
  return (
    strong: tr('{0} {1} held back', [held, held == 1 ? tr('message') : tr('messages')]),
    rest: null,
    tone: Tone.neutral,
  );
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
