import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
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

String _movedText(Appointment visit) => tr(
  'Moved to {0} at {1}. '
  'Your reference stays {2}.',
  [dayWord(visit.startAt), ClinicClock.time(visit.startAt), visit.reference],
);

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
            ? tr('That time was just taken. Choose another.')
            : e.outcomeUnknown
            ? unsentText(e)
            : tr('{0} Nothing was changed.', [failureText(e)]);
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
      title: tr('Move this visit'),
      line: tr('Your reference stays the same. The old time is freed, and your reminder moves with it.'),
      held: busy,
      pills: [
        CarePill(tr('Keep this time'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy
              ? tr('Moving')
              : (at == null ? tr('Move visit') : tr('Move to {0}, {1}', [ClinicClock.time(at), ClinicClock.day(at)])),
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
          label: tr('Tell the unit why (optional)'),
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
List<String> get _reasons => [
  kept('Feeling better'),
  kept('Schedule clash'),
  kept('Cost'),
  kept('Booked elsewhere'),
  kept('Other'),
];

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
                ? tr('You gave up your place, {0}. It was close to your arrival time, so it is recorded as late.', [
                    ref,
                  ])
                : tr('You gave up your place, {0}. You do not need to come.', [ref])
          : late
          ? tr('Visit {0} cancelled. It was inside {1}, so it is recorded as late.', [ref, lengthWords(window)])
          : tr('Visit {0} cancelled. The time is free for someone else, and your reminder is removed.', [ref]),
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
        ? tr('{0} days', [(ahead.inHours / 24).round()])
        : lengthWords((ahead.inMinutes / 60).round().clamp(1, 48) * 60);
    final (title, line) = lost
        ? (
            tr('Nothing is recorded against you'),
            tr('The hospital took this time away, so cancelling it is never late.'),
          )
        : late
        ? (
            tr('This will be recorded as late'),
            tr('The visit is {0} away, inside the {1} notice period.', [
              away,
              Reading.language == Language.en
                  ? lengthWords(window).replaceFirst(RegExp(r's$'), '')
                  : lengthWords(window),
            ]),
          )
        : (
            tr('You are in time'),
            tr('The visit is {0} away. Only a cancellation inside {1} is recorded as late.', [
              away,
              lengthWords(window),
            ]),
          );
    final ink = flagged ? look.wait : look.detail;
    return CareSheet(
      icon: 'calendar',
      title: ticket ? tr('Give up your place?') : tr('Cancel this visit?'),
      line: lost
          ? tr('The hospital could not keep this time. Cancelling closes the visit instead of choosing a new time.')
          : ticket
          ? tr(
              'Your place is taken off the queue and your reminder is removed. You can take another place at any time.',
            )
          : tr(
              'The time goes back on the calendar straight away and your reminder is removed.'
              '{0}',
              [widget.emailed ? tr(' We email you a notice.') : ''],
            ),
      held: busy,
      pills: [
        CarePill(
          ticket ? tr('Keep my place') : tr('Keep my visit'),
          kind: PillKind.soft,
          onTap: busy ? null : () => Navigator.of(context).pop(),
        ),
        CarePill(
          busy
              ? (ticket ? tr('Giving it up') : tr('Cancelling'))
              : (ticket ? tr('Give up my place') : tr('Cancel visit')),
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
                    refundName[refund] ?? tr('No refund'),
                    tone: switch (refund) {
                      'FULL' => Tone.confirmed,
                      'PARTIAL' => Tone.awaiting,
                      _ => Tone.neutral,
                    },
                    onTone: flagged,
                  ),
                  if (terms?.amount case final String fee)
                    Text(tr('Visit fee {0}', [fee]), style: Words.detail(look.title, weight: 700)),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                tr('{0} This is a record only: cancelling here moves no money.', [
                  refundLine[refund] ?? refundLine['NONE']!,
                ]),
                style: Words.detail(ink),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        CareAsk(tr('Why? You do not have to say')),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final option in _reasons)
              CareChoice(
                tr(option),
                on: reason == option,
                onTap: busy ? null : () => setState(() => reason = reason == option ? null : option),
              ),
          ],
        ),
        if (reason == 'Other') ...[
          const SizedBox(height: 14),
          CareField(
            label: tr('Your reason, in a few words'),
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
        tr(
          'Booked for {0} at {1}. '
          'Your reference stays {2}.',
          [dayWord(moved.startAt), ClinicClock.time(moved.startAt), moved.reference],
        ),
      );
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        taking = null;
        unsure = e.outcomeUnknown;
        if (e.status == 409) {
          // The time is gone, or the server names another reason.
          failure = refusalText(e) ?? tr('That time was just taken. Choose another.');
          offers = offers?.where((t) => t != at).toList();
        } else {
          failure = e.outcomeUnknown
              ? tr('{0} Check your visit before choosing again.', [unsentText(e)])
              : e.passing
              ? tr('{0} Your visit has not moved. The times above are still here.', [unsentText(e)])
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
          CareLoading(tr('Finding the next free times'), height: 120)
        else if (unread)
          CareNotice(
            tr('The free times could not be read. Check your connection.'),
            tone: CareTone.bad,
            action: tr('Try again'),
            onAction: () => unawaited(read()),
          )
        else if (times.isEmpty)
          Text(tr('No free time this week with the same doctor. Look at other weeks.'), style: Words.body(look.title))
        else
          for (final (i, at) in times.indexed) ...[if (i > 0) const SizedBox(height: 10), _time(look, at)],
        if (failure != null) ...[
          const SizedBox(height: 12),
          CareNotice(
            failure!,
            tone: CareTone.bad,
            action: unsure ? tr('Check my visit') : null,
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
        CarePill(
          tr('Other times'),
          icon: 'calendar',
          kind: PillKind.quiet,
          onTap: taking == null ? widget.onMore : null,
        ),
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
        semanticLabel: tr('Book {0} at {1}', [day, ClinicClock.time(at)]),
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
                      ? LoadingIndicator(size: 22, color: look.next, label: tr('Booking'))
                      : Text(tr('Book'), style: Words.body(look.nextInk, weight: 700)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
