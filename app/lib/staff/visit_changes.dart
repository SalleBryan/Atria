import 'dart:async';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/answers.dart' show visitDay;
import '../patient/booking.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart';
import '../patient/week_times.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_page.dart';
import '../ui/icons.dart';
import 'data.dart';
import 'day_rules.dart';
import 'refusals.dart';

/// Everything staff do to a visit from a pop-up (web: MoveVisit, CancelVisit
/// and PutRight): moving it, cancelling it, taking back what was recorded by
/// mistake, and the fee in cash. Each asks who and why, which the record keeps.

/// Whose decision a change was, which decides what is owed (D-07).
enum Side {
  patient('PATIENT'),
  hospital('CLINIC');

  const Side(this.wire);
  final String wire;
}

/// Each reason carries its answer; "Other" asks outright.
typedef WhyReason = ({String label, Side? by});

List<({Side? by, String label})> get cancelReasons => <WhyReason>[
  (label: kept('Clinician unavailable'), by: Side.hospital),
  (label: kept('Patient called to cancel'), by: Side.patient),
  (label: kept('Double booking'), by: Side.hospital),
  (label: kept('Unit closure'), by: Side.hospital),
  (label: kept('No longer needed'), by: Side.patient),
  (label: kept('Other'), by: null),
];

List<({Side? by, String label})> get moveReasons => <WhyReason>[
  (label: kept('Patient asked to move it'), by: Side.patient),
  (label: kept('Clinician unavailable'), by: Side.hospital),
  (label: kept('Double booking'), by: Side.hospital),
  (label: kept('Unit schedule changed'), by: Side.hospital),
  (label: kept('Other'), by: null),
];

/// How the patient learns of a change staff made to their visit, as the
/// sender does it (services/notify/sender.py): by email, or by text when they
/// have no address and the change was the hospital's.
String toldText(Appointment visit, Side by, String name) {
  if (visit.raw['patientHasEmail'] != false) return tr('{0} is told by email.', [name]);
  if (by == Side.patient) {
    return tr('{0} has no email address, so no notice goes out. They asked for this themselves.', [name]);
  }
  return (visit.raw['patientPhone'] as String?)?.isNotEmpty ?? false
      ? tr('{0} has no email address, so they are told by text.', [name])
      : tr('{0} has no email address or phone number here, so Atria cannot tell them. Please find another way.', [
          name,
        ]);
}

/// Why, and whose decision: the chips, who called it when the reason does not
/// say, and the words "Other" asks for.
class _Why extends StatelessWidget {
  const _Why({
    required this.ask,
    required this.reasons,
    required this.reason,
    required this.onReason,
    required this.whose,
    required this.sides,
    required this.side,
    required this.onSide,
    required this.note,
    required this.noteLabel,
    required this.busy,
  });
  final String ask;
  final List<WhyReason> reasons;
  final WhyReason? reason;
  final ValueChanged<WhyReason> onReason;
  final String whose;
  final (String, String) sides;
  final Side? side;
  final ValueChanged<Side> onSide;
  final TextEditingController note;
  final String noteLabel;
  final bool busy;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      CareAsk(ask),
      const SizedBox(height: 8),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final option in reasons)
            CareChoice(tr(option.label), on: reason == option, onTap: busy ? null : () => onReason(option)),
        ],
      ),
      if (reason != null && reason!.by == null) ...[
        const SizedBox(height: 18),
        CareAsk(whose),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (which, label) in [(Side.patient, sides.$1), (Side.hospital, sides.$2)])
              CareChoice(label, on: side == which, onTap: busy ? null : () => onSide(which)),
          ],
        ),
        const SizedBox(height: 14),
        CareField(
          label: noteLabel,
          controller: note,
          lines: 2,
          max: 400,
          enabled: !busy,
          capitals: TextCapitalization.sentences,
        ),
      ],
    ],
  );
}

/// What the three answers come to: a reason on its own, or "Other" with words.
String? _missing(WhyReason? reason, Side? by, TextEditingController note, String who) => reason == null
    ? tr('Choose a reason first.')
    : by == null
    ? who
    : reason.by == null && note.text.trim().isEmpty
    ? tr('Say why, in a few words.')
    : null;

String _written(WhyReason reason, TextEditingController note) =>
    reason.by == null ? '${reason.label}: ${note.text.trim()}' : reason.label;

String _line(Appointment visit, StaffDirectory? dir) => [
  tr('{0}, {1} to {2}', [visitDay(visit.startAt), ClinicClock.time(visit.startAt), ClinicClock.time(visit.endAt)]),
  dir?.clinician(visit.clinicianId)?.name,
  visit.reference,
].nonNulls.join(' · ');

/// Brings what went wrong into view.
void _show(GlobalKey key) => WidgetsBinding.instance.addPostFrameCallback((_) {
  final at = key.currentContext;
  if (at != null && at.mounted) {
    unawaited(Scrollable.ensureVisible(at, duration: const Duration(milliseconds: 250), alignment: .5));
  }
});

// ------------------------------------------------------------------- moving

/// Moves a visit to another time with the same doctor (FR-VIS-07). Returns the
/// visit at its new time, with what to say.
Future<(Appointment, String)?> staffMoveVisit(BuildContext context, StaffStore store, Appointment visit, String name) =>
    showCareSheet(
      context,
      builder: (_) => _MoveSheet(store: store, visit: visit, name: name),
    );

class _MoveSheet extends StatefulWidget {
  const _MoveSheet({required this.store, required this.visit, required this.name});
  final StaffStore store;
  final Appointment visit;
  final String name;

  @override
  State<_MoveSheet> createState() => _MoveSheetState();
}

class _MoveSheetState extends State<_MoveSheet> {
  Appointment get visit => widget.visit;
  late final AppointmentType? type = widget.store.directory?.type(visit.typeId);
  late final week = WeekTimes(
    widget.store.api,
    clinicianId: visit.clinicianId ?? '',
    typeId: visit.typeId,
    until: type == null ? null : lastDate(type!),
  )..addListener(_drawn);
  late final note = TextEditingController()..addListener(_drawn);
  final _failure = GlobalKey();
  WhyReason? reason;
  Side? side;
  bool busy = false;
  String? failure;

  void _drawn() => setState(() {});
  Side? get by => reason?.by ?? side;

  @override
  void dispose() {
    week.dispose();
    note.dispose();
    super.dispose();
  }

  void _moved(Appointment moved) => Navigator.of(context).pop((
    moved,
    tr(
      '{0} moved to {1}, {2}. '
      '{3}',
      [
        visit.reference,
        ClinicClock.day(moved.startAt),
        ClinicClock.time(moved.startAt),
        toldText(visit, Side.hospital, widget.name),
      ],
    ),
  ));

  Future<void> move() async {
    final at = week.time;
    final missing = at == null ? tr('Choose a time first.') : _missing(reason, by, note, tr('Say whose move it is.'));
    if (missing != null) {
      unawaited(HapticFeedback.heavyImpact());
      setState(() => failure = missing);
      return _show(_failure);
    }
    setState(() {
      busy = true;
      failure = null;
    });
    final api = widget.store.api;
    try {
      final answer = await api.send('POST', '/appointments/${Uri.encodeComponent(visit.id)}/reschedule', {
        'startAt': wire(at!),
        'rescheduledBy': by!.wire,
        'reason': _written(reason!, note),
      });
      if (mounted) _moved(Appointment({...visit.raw, ...answer}));
    } on ApiError catch (e) {
      if (e.outcomeUnknown) {
        final now = await readBack(api, visit.id);
        if (!mounted) return;
        if (now != null && now.startAt.isAtSameMomentAs(at!)) return _moved(now);
      }
      if (!mounted) return;
      final gone = e.status == 409 && staffRefusal(e) == null;
      setState(() {
        busy = false;
        failure = gone
            ? tr('That time was just taken. Choose another.')
            : e.outcomeUnknown
            ? staffFailure(e)
            : tr('{0} Nothing was changed.', [staffFailure(e)]);
      });
      unawaited(HapticFeedback.heavyImpact());
      // The time may have been taken: the week is read again.
      week.again();
      _show(_failure);
    }
  }

  @override
  Widget build(BuildContext context) {
    final at = week.time;
    final dir = widget.store.directory;
    return CareSheet(
      icon: 'clock',
      title: tr('Move this visit'),
      line: tr(
        'The new time is held and the old one freed in one step, and the reminder moves with it. '
        '{0}',
        [toldText(visit, Side.hospital, widget.name)],
      ),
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
        CareLine(at: visit.startAt, name: widget.name, line: _line(visit, dir)),
        const SizedBox(height: 18),
        IgnorePointer(
          ignoring: busy,
          child: WeekTimesView(
            week: week,
            doctor: dir?.clinician(visit.clinicianId)?.name ?? tr('The clinician'),
            bleed: 20,
          ),
        ),
        const SizedBox(height: 20),
        _Why(
          ask: tr('Why? Kept in the audit log'),
          reasons: moveReasons,
          reason: reason,
          onReason: (r) => setState(() => (reason = r, failure = null)),
          whose: tr('Whose move is it?'),
          sides: (tr("The patient's"), tr("The hospital's")),
          side: side,
          onSide: (s) => setState(() => side = s),
          note: note,
          noteLabel: tr('Say why, in a few words'),
          busy: busy,
        ),
        if (failure != null) ...[const SizedBox(height: 16), CareNotice(key: _failure, failure!, tone: CareTone.bad)],
      ],
    );
  }
}

// --------------------------------------------------------------- cancelling

/// How long before a visit cancelling is free, where neither it nor its type says.
const _defaultWindow = 1440;

/// Cancels a visit for the desk (FR-VIS-03). Returns what to say.
Future<String?> staffCancelVisit(BuildContext context, StaffStore store, Appointment visit, String name) =>
    showCareSheet(
      context,
      builder: (_) => _CancelSheet(store: store, visit: visit, name: name),
    );

/// Staff must say who called the visit off, because the two owe the patient
/// different things (D-07): a clinic cancellation keeps the whole entitlement,
/// and a patient's is late inside the visit's notice period. What confirming
/// will record is read before the button is pressed.
class _CancelSheet extends StatefulWidget {
  const _CancelSheet({required this.store, required this.visit, required this.name});
  final StaffStore store;
  final Appointment visit;
  final String name;

  @override
  State<_CancelSheet> createState() => _CancelSheetState();
}

class _CancelSheetState extends State<_CancelSheet> {
  Appointment get visit => widget.visit;
  late final note = TextEditingController()..addListener(() => setState(() {}));
  final _failure = GlobalKey();
  final _terms = GlobalKey();
  WhyReason? reason;
  Side? side;
  bool busy = false;
  String? failure;

  Side? get by => reason?.by ?? side;
  int get window =>
      visit.cancellationWindowMinutes ??
      widget.store.directory?.type(visit.typeId)?.cancellationWindowMinutes ??
      _defaultWindow;

  @override
  void dispose() {
    note.dispose();
    super.dispose();
  }

  void _chosen(void Function() change) {
    setState(() {
      change();
      failure = null;
    });
    if (by != null) _show(_terms);
  }

  Future<void> cancel() async {
    final missing = _missing(reason, by, note, tr('Say who called it off.'));
    if (missing != null) {
      unawaited(HapticFeedback.heavyImpact());
      setState(() => failure = missing);
      return _show(_failure);
    }
    setState(() {
      busy = true;
      failure = null;
    });
    final api = widget.store.api;
    void done() => Navigator.of(context)
        .pop(tr('{0} cancelled. The time is free again. {1}', [visit.reference, toldText(visit, by!, widget.name)]));
    try {
      await api.send('DELETE', '/appointments/${Uri.encodeComponent(visit.id)}', {
        'cancelledBy': by!.wire,
        'reason': _written(reason!, note),
      });
      if (mounted) done();
    } on ApiError catch (e) {
      if (e.outcomeUnknown) {
        final now = await readBack(api, visit.id);
        if (!mounted) return;
        if (now?.state.endsWith('CANCELLED') ?? false) return done();
      }
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        busy = false;
        failure = e.outcomeUnknown ? staffFailure(e) : tr('{0} Nothing was changed; try again.', [staffFailure(e)]);
      });
      _show(_failure);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    // The hospital took this time away, so it is never the patient's late cancellation.
    final lost = visit.state == 'DISRUPTED';
    final late = !lost && by == Side.patient && visit.startAt.difference(DateTime.now()).inMinutes < window;
    final notice = lengthWords(window);
    final (title, line) = lost
        ? (tr('The hospital took this time away'), tr('Nothing is held against the patient, whoever cancels it.'))
        : by == Side.hospital
        ? (tr('Cancelled by the hospital'), tr('Nothing is held against the patient.'))
        : late
        ? (
            tr('Counts as a late cancellation'),
            tr('Less than {0} ahead, which is the notice this visit needs.', [notice]),
          )
        : (tr('Cancelled in time'), tr('More than {0} ahead, so nothing is held against the patient.', [notice]));
    return CareSheet(
      icon: 'calendar',
      title: tr('Cancel this visit?'),
      line: tr('The time is free again at once and the reminder is removed. Recorded against your account.'),
      held: busy,
      pills: [
        CarePill(tr('Keep appointment'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy ? tr('Cancelling') : tr('Cancel visit'),
          kind: PillKind.danger,
          busy: busy,
          onTap: busy ? null : () => unawaited(cancel()),
        ),
      ],
      children: [
        CareLine(at: visit.startAt, name: widget.name, line: _line(visit, widget.store.directory)),
        const SizedBox(height: 18),
        _Why(
          ask: tr('Reason, kept in the audit log'),
          reasons: cancelReasons,
          reason: reason,
          onReason: (r) => _chosen(() => reason = r),
          whose: tr('Who called it off?'),
          sides: (tr('The patient'), tr('The institution')),
          side: side,
          onSide: (s) => _chosen(() => side = s),
          note: note,
          noteLabel: tr('Say why, in a few words'),
          busy: busy,
        ),
        if (by != null) ...[
          const SizedBox(height: 16),
          Container(
            key: _terms,
            padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
            decoration: BoxDecoration(
              color: late ? look.waitSoft : look.ground,
              borderRadius: BorderRadius.circular(24),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: AtriaIcon(late ? 'alert' : 'checkMark', size: 18, color: late ? look.wait : look.goodMark),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: Words.body(look.title, weight: 700)),
                      const SizedBox(height: 2),
                      Text(line, style: Words.detail(late ? look.wait : look.detail)),
                      const SizedBox(height: 10),
                      CareChip(
                        refundName[late ? 'PARTIAL' : 'FULL']!,
                        tone: late ? Tone.awaiting : Tone.confirmed,
                        onTone: late,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          CareSaid('mail', toldText(visit, by!, widget.name), small: true),
        ],
        if (failure != null) ...[const SizedBox(height: 14), CareNotice(key: _failure, failure!, tone: CareTone.bad)],
      ],
    );
  }
}

// ----------------------------------------------------------- putting right

/// What can be put right about a visit (ADR 0033): an arrival or a missed
/// visit taken back the same day, and a patient who was here and left unseen.
enum Fix {
  arrival('Undo arrival'),
  missed('Undo missed visit'),
  left('Left unseen');

  const Fix(this._open);
  final String _open;
  String get open => tr(_open);
}

/// What can still be taken back about this visit, today.
Fix? undoOf(Appointment visit, {required bool records, DateTime? now}) {
  final today = ClinicClock.isoDate(now ?? DateTime.now());
  if (!records || ClinicClock.isoDate(visit.startAt) != today) return null;
  return switch (visit.state) {
    'ARRIVED' => Fix.arrival,
    'NO_SHOW' => Fix.missed,
    _ => null,
  };
}

/// Asks before something is put right, with a reason where the record keeps
/// one. Returns what to say once it is done.
Future<String?> putRight(BuildContext context, Api api, Appointment visit, String name, Fix fix) {
  final (title, line, go, said) = switch (fix) {
    Fix.arrival => (
      tr('Undo the arrival of {0}', [name]),
      tr('The visit goes back to how it was. The reason is kept with your name and the time.'),
      tr('Undo arrival'),
      tr('The arrival of {0} is taken back.', [name]),
    ),
    Fix.missed => (
      tr('Undo the missed visit of {0}', [name]),
      tr(
        'It no longer counts as missed. If they are here, record their arrival next. '
        'The reason is kept with your name and the time.',
      ),
      tr('Undo missed visit'),
      tr('{0} is no longer recorded as missed.', [name]),
    ),
    Fix.left => (
      tr('{0} left before being seen', [name]),
      tr('The visit closes as cancelled by the patient, with a full refund recorded. This cannot be undone.'),
      tr('Record that they left'),
      tr('{0} is recorded as having left before being seen.', [name]),
    ),
  };
  return askStaff(
    context,
    icon: fix == Fix.left ? 'user' : 'undo',
    title: title,
    line: line,
    go: go,
    reason: fix != Fix.left,
    act: (reason) async {
      final at = '/appointments/${Uri.encodeComponent(visit.id)}/${fix == Fix.left ? 'left' : 'undo'}';
      try {
        await api.send('POST', at, fix == Fix.left ? null : {'reason': reason});
      } on ApiError catch (e) {
        // No answer came back: the visit itself says whether it was done.
        final now = e.outcomeUnknown ? await readBack(api, visit.id) : null;
        if (now == null || now.state == visit.state) return e.outcomeUnknown ? unsentText(e) : failureText(e);
      }
      return null;
    },
    said: said,
  );
}

// ------------------------------------------------------------------ the fee

/// A visit's fee as the desk reads it (web: SandboxPayment's useDeskFee).
class DeskFee {
  DeskFee(this.raw);
  final Map<String, dynamic> raw;
  static const _open = ['INITIATING', 'CREATED', 'PENDING', 'INITIATION_UNKNOWN'];

  /// The visit did not happen, so an unpaid fee is not asked for.
  static const _nothingOwed = [
    'DISRUPTED',
    'NO_SHOW',
    'PATIENT_CANCELLED',
    'CLINIC_CANCELLED',
    'REQUESTED',
    'DECLINED',
  ];

  bool get paid => raw['paid'] == true;
  bool get open => !paid && _open.contains(raw['status']);
  bool get byCash => raw['method'] == 'CASH';
  String get amount => moneyWords(raw['amount'] as num?, raw['currency'] as String?) ?? '';
  DateTime? get takenAt => byCash && paid ? DateTime.tryParse('${raw['takenAt'] ?? ''}') : null;

  /// Whether there is anything to say of it for a visit standing so.
  bool saysFor(String state) => ((raw['amount'] as num?) ?? 0) > 0 && (paid || open || !_nothingOwed.contains(state));

  String get said {
    if (paid && byCash) {
      final by = raw['takenBy'] as String?;
      final at = takenAt == null ? '' : tr(' at {0}', [ClinicClock.time(takenAt!)]);
      return by == null
          ? tr('{0} paid in cash{1}', [amount, at])
          : tr('{0} paid in cash, taken by {1}{2}', [amount, by, at]);
    }
    if (paid) return tr('Paid in full, {0} by mobile money', [amount]);
    return open ? tr('{0}, waiting for the payer to approve', [amount]) : tr('Not paid, {0} owed', [amount]);
  }

  static String _path(String id) => '/appointments/${Uri.encodeComponent(id)}/payment';

  static Future<DeskFee?> read(Api api, String id) async {
    try {
      return DeskFee(await api.get(_path(id)));
    } on ApiError {
      return null;
    }
  }
}

final _dice = Random.secure();

/// One press is one payment, however often it has to be sent.
String _attempt() {
  String hex(int n) => List.generate(n, (_) => _dice.nextInt(16).toRadixString(16)).join();
  return '${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[_dice.nextInt(4)]}${hex(3)}-${hex(12)}';
}

/// The desk took the fee in cash (ADR 0036). Returns what to say.
Future<String?> takeCash(BuildContext context, Api api, Appointment visit, DeskFee fee, String name) {
  final attempt = _attempt();
  return askStaff(
    context,
    icon: 'wallet',
    title: tr('{0} in cash?', [fee.amount]),
    line: tr('Count the money first. Atria records that {0} paid, with your name and the time.', [name]),
    go: tr('Paid in cash'),
    said: tr('{0} paid {1} in cash.', [name, fee.amount]),
    act: (_) async {
      try {
        await api.send('POST', '${DeskFee._path(visit.id)}/cash', {'attemptId': attempt});
        return null;
      } on ApiError catch (e) {
        final now = await DeskFee.read(api, visit.id);
        if (now != null && now.paid && now.byCash) return null;
        if (e.outcomeUnknown || e.status == 0) {
          return tr('No answer came back, so it may not be recorded. Try again; it is never recorded twice.');
        }
        if (now?.paid ?? false) return tr('This visit is already paid. Do not take the money.');
        if (now?.open ?? false) {
          return tr("A mobile payment is waiting on the patient's phone. Check that payment first.");
        }
        return tr('The cash was not recorded. Read the visit again, then try once more.');
      }
    },
  );
}

/// Cash recorded by mistake is taken back the same day, with a reason (ADR 0036).
Future<String?> undoCash(BuildContext context, Api api, Appointment visit, DeskFee fee, String name) => askStaff(
  context,
  icon: 'undo',
  title: tr('Undo the cash payment of {0}', [name]),
  line: tr(
    'The {0} is no longer counted, and the visit is unpaid again. '
    'What was recorded stays in the audit log, with your reason.',
    [fee.amount],
  ),
  go: tr('Undo cash payment'),
  reason: true,
  said: tr('The cash payment of {0} is taken back.', [name]),
  act: (reason) async {
    try {
      await api.send('POST', '${DeskFee._path(visit.id)}/cash/undo', {'reason': reason});
      return null;
    } on ApiError {
      final now = await DeskFee.read(api, visit.id);
      return now != null && now.byCash && !now.paid
          ? null
          : tr('That was not taken back. It can only be done on the day the cash was taken.');
    }
  },
);

/// One question before something others will see on the record. [act] says why
/// it could not be done, or null once it is; then the answer is [said].
Future<String?> askStaff(
  BuildContext context, {
  required String icon,
  required String title,
  required String line,
  required String go,
  required String said,
  required Future<String?> Function(String reason) act,
  bool reason = false,
  String reasonLabel = 'Reason, kept in the audit log',
  String reasonMissing = 'Say why, in a few words.',
}) => showCareSheet<String>(
  context,
  builder: (_) => _AskSheet(
    icon: icon,
    title: title,
    line: line,
    go: go,
    said: said,
    act: act,
    reason: reason,
    reasonLabel: reasonLabel,
    reasonMissing: reasonMissing,
  ),
);

/// One question, a reason where one is kept, and one thing done.
class _AskSheet extends StatefulWidget {
  const _AskSheet({
    required this.icon,
    required this.title,
    required this.line,
    required this.go,
    required this.said,
    required this.act,
    required this.reason,
    required this.reasonLabel,
    required this.reasonMissing,
  });
  final String icon;
  final String title;
  final String line;
  final String go;
  final String said;
  final bool reason;
  final String reasonLabel;
  final String reasonMissing;

  /// Says why it could not be done, or null once it is.
  final Future<String?> Function(String reason) act;

  @override
  State<_AskSheet> createState() => _AskSheetState();
}

class _AskSheetState extends State<_AskSheet> {
  final why = TextEditingController();
  bool busy = false;
  String? failure;

  @override
  void dispose() {
    why.dispose();
    super.dispose();
  }

  Future<void> _go() async {
    final reason = why.text.trim();
    if (widget.reason && reason.isEmpty) {
      unawaited(HapticFeedback.heavyImpact());
      setState(() => failure = tr(widget.reasonMissing));
      return;
    }
    setState(() {
      busy = true;
      failure = null;
    });
    final wrong = await widget.act(reason);
    if (!mounted) return;
    if (wrong == null) return Navigator.of(context).pop(widget.said);
    unawaited(HapticFeedback.heavyImpact());
    setState(() {
      busy = false;
      failure = sentence(wrong);
    });
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: widget.icon,
    title: widget.title,
    line: widget.line,
    held: busy,
    pills: [
      CarePill(tr('Go back'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
      CarePill(widget.go, busy: busy, onTap: busy ? null : () => unawaited(_go())),
    ],
    children: [
      if (widget.reason)
        CareField(
          label: tr(widget.reasonLabel),
          controller: why,
          lines: 2,
          max: 400,
          enabled: !busy,
          capitals: TextCapitalization.sentences,
          onChanged: (_) => setState(() => failure = null),
        ),
      if (failure != null) ...[if (widget.reason) const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
    ],
  );
}

/// What a visit takes: "First visit, 30 minutes".
String takesText(Appointment visit, AppointmentType? type) =>
    [type?.name, lengthWords(minutesOf(visit))].nonNulls.join(', ');
