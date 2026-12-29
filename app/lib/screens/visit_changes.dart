import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/booking.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart';
import '../patient/week_times.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/loading.dart';

/// Everything a patient does to a visit: moving it, cancelling it or giving
/// up a place, and choosing a new time for one the hospital could not keep.

/// The visit with what an answer changed in it.
Appointment changed(Appointment visit, Map<String, dynamic> answer) => Appointment({...visit.raw, ...answer});

/// What was done, said over the page, and everything read again behind it.
void _done(BuildContext context, PatientStore store, Appointment visit, String said) {
  store.put(visit);
  unawaited(store.reload(quiet: true));
  unawaited(HapticFeedback.mediumImpact());
  if (context.mounted) say(context, said);
}

String _movedText(Appointment visit) =>
    'Moved to ${dayWord(visit.startAt)} at ${ClinicClock.time(visit.startAt)}. '
    'Your reference stays ${visit.reference}.';

Future<Appointment> _askToMove(Api api, Appointment visit, DateTime at, {String? why}) async {
  final body = {'startAt': wire(at), if (why != null && why.isNotEmpty) 'reason': why};
  return changed(visit, await api.send('POST', '/appointments/${Uri.encodeComponent(visit.id)}/reschedule', body));
}

// ------------------------------------------------------------------- moving

/// Move a visit to another time with the same doctor (FR-VIS-07). It keeps its
/// reference; the free times are what the server would accept.
Future<void> moveVisit(BuildContext context, Appointment visit, PatientData data, PatientStore store) async {
  final moved = await showCareSheet<Appointment>(
    context,
    builder: (_) => _MoveSheet(visit: visit, data: data, api: store.api),
  );
  if (moved != null && context.mounted) _done(context, store, moved, _movedText(moved));
}

class _MoveSheet extends StatefulWidget {
  const _MoveSheet({required this.visit, required this.data, required this.api});
  final Appointment visit;
  final PatientData data;
  final Api api;

  @override
  State<_MoveSheet> createState() => _MoveSheetState();
}

class _MoveSheetState extends State<_MoveSheet> {
  late final AppointmentType? type = widget.data.typeOf(widget.visit);
  late final week = WeekTimes(
    widget.api,
    clinicianId: widget.visit.clinicianId ?? '',
    typeId: widget.visit.typeId,
    until: type == null ? null : lastDate(type!),
  )..addListener(_chosen);
  final note = TextEditingController();
  final _failure = GlobalKey();
  bool busy = false;
  String? failure;

  void _chosen() => setState(() {
    if (week.time != null) failure = null;
  });

  @override
  void dispose() {
    week.dispose();
    note.dispose();
    super.dispose();
  }

  Future<void> move() async {
    final at = week.time;
    if (at == null || busy) return;
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final moved = await _askToMove(widget.api, widget.visit, at, why: note.text.trim());
      if (mounted) Navigator.of(context).pop(moved);
    } on ApiError catch (e) {
      if (e.outcomeUnknown) {
        final now = await readBack(widget.api, widget.visit.id);
        if (!mounted) return;
        if (now != null && now.startAt.isAtSameMomentAs(at)) {
          Navigator.of(context).pop(now);
          return;
        }
      }
      if (!mounted) return;
      final gone = e.status == 409 && refusalText(e) == null;
      setState(() {
        busy = false;
        failure = gone
            ? 'That time was just taken. Choose another.'
            : e.outcomeUnknown
            ? unsentText(e)
            : '${failureText(e)} Nothing was changed.';
      });
      unawaited(HapticFeedback.heavyImpact());
      // The time may have been taken: the week is read again.
      week.again();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final at = _failure.currentContext;
        if (at != null && at.mounted) {
          unawaited(Scrollable.ensureVisible(at, duration: const Duration(milliseconds: 250)));
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final visit = widget.visit;
    final doctor = clinicianName(widget.data.clinicianOf(visit));
    final at = week.time;
    return CareSheet(
      icon: 'clock',
      title: 'Move this visit',
      line: 'Your reference stays the same. The old time is freed, and your reminder moves with it.',
      held: busy,
      pills: [
        CarePill('Keep this time', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy ? 'Moving' : (at == null ? 'Move visit' : 'Move to ${ClinicClock.time(at)}, ${ClinicClock.day(at)}'),
          busy: busy,
          onTap: at == null || busy ? null : () => unawaited(move()),
        ),
      ],
      children: [
        CareLine(at: visit.startAt, name: doctor, line: visitWhen(visit)),
        const SizedBox(height: 18),
        IgnorePointer(
          ignoring: busy,
          child: WeekTimesView(week: week, doctor: doctor, bleed: 20),
        ),
        if (failure != null) ...[const SizedBox(height: 16), CareNotice(key: _failure, failure!, tone: CareTone.bad)],
        const SizedBox(height: 20),
        CareField(
          label: 'Tell the unit why (optional)',
          controller: note,
          lines: 2,
          max: 400,
          enabled: !busy,
          capitals: TextCapitalization.sentences,
        ),
      ],
    );
  }
}

// --------------------------------------------------------------- cancelling

/// The reasons offered, as the record keeps them.
const _reasons = ['Feeling better', 'Schedule clash', 'Cost', 'Booked elsewhere', 'Other'];

/// How long before a visit cancelling is free, where neither it nor its type says.
const _defaultWindow = 1440;

/// Cancel a visit, or give up a place in the queue (FR-VIS-03).
Future<void> cancelVisit(
  BuildContext context,
  Appointment visit,
  PatientData data,
  PatientStore store, {
  bool emailed = false,
}) async {
  final done = await showCareSheet<({Appointment visit, String said})>(
    context,
    builder: (_) => _CancelSheet(visit: visit, data: data, api: store.api, emailed: emailed),
  );
  if (done != null && context.mounted) _done(context, store, done.visit, done.said);
}

/// What cancelling now would record is read before anybody agrees to it: in
/// time or late, against the visit's own notice period (D-07), and what
/// becomes of the fee (FR-MSR-06). A time the hospital took away is never
/// late. Keeping the visit comes first; a reason may be given and is never
/// asked for.
class _CancelSheet extends StatefulWidget {
  const _CancelSheet({required this.visit, required this.data, required this.api, required this.emailed});
  final Appointment visit;
  final PatientData data;
  final Api api;
  final bool emailed;

  @override
  State<_CancelSheet> createState() => _CancelSheetState();
}

class _CancelSheetState extends State<_CancelSheet> {
  CancelTerms? terms;
  String? reason;
  final other = TextEditingController();
  bool busy = false;
  String? failure;

  bool get ticket => widget.visit.sessionId != null;
  bool get lost => widget.visit.state == 'DISRUPTED';
  int get window =>
      widget.visit.cancellationWindowMinutes ??
      widget.data.typeOf(widget.visit)?.cancellationWindowMinutes ??
      _defaultWindow;
  Duration get ahead => widget.visit.startAt.difference(DateTime.now());
  bool get late => !lost && ahead.inMinutes < window;

  @override
  void initState() {
    super.initState();
    unawaited(
      readRecord(widget.api, widget.visit.id).then((found) {
        if (mounted) setState(() => terms = found?.terms);
      }),
    );
  }

  @override
  void dispose() {
    other.dispose();
    super.dispose();
  }

  void _gone(Map<String, dynamic> answer, {required bool late}) {
    final ref = widget.visit.reference;
    Navigator.of(context).pop((
      visit: changed(widget.visit, {'state': 'PATIENT_CANCELLED', ...answer}),
      said: ticket
          ? late
                ? 'You gave up your place, $ref. It was close to your arrival time, so it is recorded as late.'
                : 'You gave up your place, $ref. You do not need to come.'
          : late
          ? 'Visit $ref cancelled. It was inside ${lengthWords(window)}, so it is recorded as late.'
          : 'Visit $ref cancelled. The time is free for someone else, and your reminder is removed.',
    ));
  }

  Future<void> cancel() async {
    setState(() {
      busy = true;
      failure = null;
    });
    final written = other.text.trim();
    final why = reason == 'Other' && written.isNotEmpty ? 'Other: $written' : reason;
    try {
      final answer = await widget.api.send('DELETE', '/appointments/${Uri.encodeComponent(widget.visit.id)}', {
        'reason': ?why,
      });
      if (mounted) _gone(answer, late: answer['outcome'] == 'CANCELLED_LATE');
    } on ApiError catch (e) {
      if (e.outcomeUnknown) {
        final now = await readBack(widget.api, widget.visit.id);
        if (!mounted) return;
        if (now?.state.endsWith('CANCELLED') ?? false) return _gone(now!.raw, late: late);
      }
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        busy = false;
        failure = failureText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final visit = widget.visit;
    final refund = terms?.entitlement ?? (late ? 'PARTIAL' : 'FULL');
    final flagged = !lost && (terms == null ? late : refund != 'FULL');
    final away = ahead.inHours >= 48
        ? '${(ahead.inHours / 24).round()} days'
        : lengthWords((ahead.inMinutes / 60).round().clamp(1, 48) * 60);
    final (title, line) = lost
        ? ('Nothing is recorded against you', 'The hospital took this time away, so cancelling it is never late.')
        : late
        ? (
            'This will be recorded as late',
            'The visit is $away away, inside the ${lengthWords(window).replaceFirst(RegExp(r's$'), '')} notice period.',
          )
        : (
            'You are in time',
            'The visit is $away away. Only a cancellation inside ${lengthWords(window)} is recorded as late.',
          );
    final ink = flagged ? look.wait : look.detail;
    return CareSheet(
      icon: 'calendar',
      title: ticket ? 'Give up your place?' : 'Cancel this visit?',
      line: lost
          ? 'The hospital could not keep this time. Cancelling closes the visit instead of choosing a new time.'
          : ticket
          ? 'Your place is taken off the queue and your reminder is removed. You can take another place at any time.'
          : 'The time goes back on the calendar straight away and your reminder is removed.'
                '${widget.emailed ? ' We email you a notice.' : ''}',
      held: busy,
      pills: [
        CarePill(
          ticket ? 'Keep my place' : 'Keep my visit',
          kind: PillKind.soft,
          onTap: busy ? null : () => Navigator.of(context).pop(),
        ),
        CarePill(
          busy ? (ticket ? 'Giving it up' : 'Cancelling') : (ticket ? 'Give up my place' : 'Cancel visit'),
          kind: PillKind.danger,
          busy: busy,
          onTap: busy ? null : () => unawaited(cancel()),
        ),
      ],
      children: [
        CareLine(at: visit.startAt, name: visitName(visit, widget.data), line: visitWhen(visit)),
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
          decoration: BoxDecoration(
            color: flagged ? look.waitSoft : look.ground,
            borderRadius: BorderRadius.circular(24),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: AtriaIcon(
                      flagged ? 'alert' : 'checkMark',
                      size: 18,
                      color: flagged ? look.wait : look.goodMark,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(child: Text(title, style: Words.body(look.title, weight: 700))),
                ],
              ),
              const SizedBox(height: 4),
              Text(line, style: Words.detail(ink)),
              const SizedBox(height: 12),
              Wrap(
                spacing: 12,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  CareChip(
                    refundName[refund] ?? 'No refund',
                    tone: switch (refund) {
                      'FULL' => Tone.confirmed,
                      'PARTIAL' => Tone.awaiting,
                      _ => Tone.neutral,
                    },
                    onTone: flagged,
                  ),
                  if (terms?.amount case final String fee)
                    Text('Visit fee $fee', style: Words.detail(look.title, weight: 700)),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                '${refundLine[refund] ?? refundLine['NONE']!} This is a record only: cancelling here moves no money.',
                style: Words.detail(ink),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        const CareAsk('Why? You do not have to say'),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final option in _reasons)
              CareChoice(
                option,
                on: reason == option,
                onTap: busy ? null : () => setState(() => reason = reason == option ? null : option),
              ),
          ],
        ),
        if (reason == 'Other') ...[
          const SizedBox(height: 14),
          CareField(
            label: 'Your reason, in a few words',
            controller: other,
            lines: 2,
            max: 300,
            enabled: !busy,
            capitals: TextCapitalization.sentences,
          ),
        ],
        if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
      ],
    );
  }
}

// ----------------------------------------------------- a visit without a time

const _offered = 3;

/// The next free times with the same doctor, each taken in one tap
/// (FR-STF-10), for a visit the hospital could not keep. [onMore] opens every
/// other time. Nothing moves until one is tapped.
class NewTimeOffer extends StatefulWidget {
  const NewTimeOffer({super.key, required this.visit, required this.store, required this.onMore});
  final Appointment visit;
  final PatientStore store;
  final VoidCallback onMore;

  @override
  State<NewTimeOffer> createState() => _NewTimeOfferState();
}

class _NewTimeOfferState extends State<NewTimeOffer> {
  List<DateTime>? offers;
  DateTime? taking;
  String? failure;

  /// The answer was lost, so the visit is looked at before anything is taken twice.
  bool unsure = false;
  bool unread = false;

  @override
  void initState() {
    super.initState();
    unawaited(read());
  }

  Future<void> read() async {
    if (unread) {
      setState(() {
        unread = false;
        offers = null;
      });
    }
    final today = ClinicClock.isoDate(DateTime.now());
    try {
      final days = await freeDays(
        widget.store.api,
        widget.visit.clinicianId ?? '',
        widget.visit.typeId,
        today,
        ClinicClock.shiftDate(today, 6),
      );
      final all = days.values.expand((times) => times).toList()..sort();
      if (mounted) setState(() => offers = all.take(_offered).toList());
    } on ApiError {
      if (mounted) {
        setState(() {
          unread = true;
          offers = const [];
        });
      }
    }
  }

  Future<void> take(DateTime at) async {
    setState(() {
      taking = at;
      failure = null;
    });
    try {
      final moved = await _askToMove(widget.store.api, widget.visit, at);
      if (!mounted) return;
      _done(
        context,
        widget.store,
        moved,
        'Booked for ${dayWord(moved.startAt)} at ${ClinicClock.time(moved.startAt)}. '
        'Your reference stays ${moved.reference}.',
      );
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        taking = null;
        unsure = e.outcomeUnknown;
        if (e.status == 409) {
          // The time is gone, or the server names another reason.
          failure = refusalText(e) ?? 'That time was just taken. Choose another.';
          offers = offers?.where((t) => t != at).toList();
        } else {
          failure = e.outcomeUnknown
              ? '${unsentText(e)} Check your visit before choosing again.'
              : e.passing
              ? '${unsentText(e)} Your visit has not moved. The times above are still here.'
              : failureText(e);
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final times = offers;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (times == null)
          const CareLoading('Finding the next free times', height: 120)
        else if (unread)
          CareNotice(
            'The free times could not be read. Check your connection.',
            tone: CareTone.bad,
            action: 'Try again',
            onAction: () => unawaited(read()),
          )
        else if (times.isEmpty)
          Text('No free time this week with the same doctor. Look at other weeks.', style: Words.body(look.title))
        else
          for (final (i, at) in times.indexed) ...[if (i > 0) const SizedBox(height: 10), _time(look, at)],
        if (failure != null) ...[
          const SizedBox(height: 12),
          CareNotice(
            failure!,
            tone: CareTone.bad,
            action: unsure ? 'Check my visit' : null,
            onAction: () {
              setState(() {
                unsure = false;
                failure = null;
              });
              unawaited(widget.store.reload(quiet: true));
            },
          ),
        ],
        const SizedBox(height: 12),
        CarePill('Other times', icon: 'calendar', kind: PillKind.quiet, onTap: taking == null ? widget.onMore : null),
      ],
    );
  }

  Widget _time(Look look, DateTime at) {
    final day = ClinicClock.near(at);
    return Opacity(
      opacity: taking == null || taking == at ? 1 : .55,
      child: Pressable(
        onTap: taking == null ? () => unawaited(take(at)) : null,
        radius: 22,
        ink: look.next,
        semanticLabel: 'Book $day at ${ClinicClock.time(at)}',
        builder: (context, pressed) => AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          constraints: const BoxConstraints(minHeight: 60),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
          decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(pressed ? 12 : 22)),
          child: Row(
            children: [
              Expanded(child: Text(day, style: Words.body(look.detail, weight: 600))),
              Text(ClinicClock.time(at), style: Words.heading(look.title)),
              const SizedBox(width: 14),
              ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48),
                child: Align(
                  alignment: Alignment.centerRight,
                  widthFactor: 1,
                  child: taking == at
                      ? LoadingIndicator(size: 22, color: look.next, label: 'Booking')
                      : Text('Book', style: Words.body(look.nextInk, weight: 700)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
