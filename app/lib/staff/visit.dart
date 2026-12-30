import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/answers.dart' show visitDay;
import '../patient/data.dart';
import '../patient/visit_record.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'doctor_day.dart' show PatientAnswers;
import 'day_rules.dart';
import 'refusals.dart';
import 'visit_changes.dart';

/// What is due now about a visit, and only that.
enum VisitDue { came, newTime, arrive, start, complete }

/// The patient is in the hospital, so a fee still owed can be asked for.
const _hereNow = ['ARRIVED', 'IN_CONSULTATION'];

/// What the reader may do about this visit now (spec/roles.py): nothing is
/// offered and then refused. A specialist reads their own visits alone.
class VisitActs {
  VisitActs(Appointment visit, StaffStore store, [DateTime? now])
    : this.of(visit, role: store.role, staffId: store.me.staffId, now: now);

  VisitActs.of(this.visit, {required this.role, required this.staffId, DateTime? now}) : now = now ?? DateTime.now();
  final Appointment visit;
  final StaffRole role;
  final String? staffId;
  final DateTime now;

  bool get _records => role != StaffRole.admin;
  bool get _today => ClinicClock.isoDate(visit.startAt) == ClinicClock.isoDate(now);
  bool get _scheduled => scheduledStates.contains(visit.state);
  bool get _ahead => visit.startAt.isAfter(now) || visit.state == 'DISRUPTED';
  bool get _consults => role == StaffRole.clinician || role == StaffRole.manager;

  bool get canCancel => _records && activeStates.contains(visit.state) && _ahead;

  /// A place in the queue has no time of its own to move, and the API refuses it.
  bool get canMove => _records && _scheduled && visit.sessionId == null && _ahead;

  bool get _over => noShowDue(visit, now);
  bool get canArrive => _records && _scheduled && !_over && _today;

  VisitDue? get due => _records && _over
      ? VisitDue.came
      : canMove && visit.state == 'DISRUPTED'
      ? VisitDue.newTime
      : canArrive
      ? VisitDue.arrive
      // A place in the queue is called from the queue, which names the doctor and keeps the order.
      : visit.state == 'ARRIVED' && _consults && visit.sessionId == null
      ? VisitDue.start
      : visit.state == 'IN_CONSULTATION' && _consults
      ? VisitDue.complete
      : null;

  Fix? get undo => undoOf(visit, records: _records, now: now);

  /// Once called, only whoever called them knows they did not come in.
  bool get canLeave =>
      visit.state == 'ARRIVED' && _records ||
      visit.state == 'IN_CONSULTATION' && (role == StaffRole.manager || _consults && visit.clinicianId == staffId);

  /// Whoever is at the desk takes the fee, and only once the patient is there.
  bool get collects => role == StaffRole.receptionist && _hereNow.contains(visit.state);
  bool get takesCash => role == StaffRole.receptionist;
}

/// How a visit stands, whatever the day.
(String, Tone) visitStanding(Appointment visit) {
  if (visit.raw['outcome'] == 'LEFT_UNSEEN') return (tr('Left unseen'), Tone.neutral);
  final (said, tone) = staffState(visit.state);
  return (
    said,
    switch (tone) {
      StaffTone.confirmed => Tone.confirmed,
      StaffTone.awaiting => Tone.awaiting,
      StaffTone.cancelled => Tone.cancelled,
      StaffTone.booked || StaffTone.neutral => Tone.neutral,
    },
  );
}

/// One visit (FR-VIS-02) and what can happen to it from here (web:
/// VisitPage.tsx). The patient is the page's name, and the line under it says
/// how the visit stands. One strong card holds what is due now; with nothing
/// due there is none. What puts a record right is rare, so it stands last.
class StaffVisitScreen extends StatefulWidget {
  const StaffVisitScreen({super.key, required this.store, required this.id});
  final StaffStore store;
  final String id;

  @override
  State<StaffVisitScreen> createState() => _StaffVisitScreenState();
}

class _StaffVisitScreenState extends State<StaffVisitScreen> {
  StaffStore get store => widget.store;
  Api get api => store.api;
  Appointment? visit;
  VisitRecord? record;
  DeskFee? fee;
  String? name;

  /// Why there is nothing to show: not theirs to read, or not read this time.
  bool hidden = false;
  bool broken = false;

  /// What is being recorded, and why the last one was not.
  VisitDue? acting;
  bool missing = false;
  String? failure;
  String? checked;
  bool checking = false;
  bool activityShown = false;

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    unawaited(read());
  }

  void _drawn() => setState(() {});

  @override
  void dispose() {
    store.removeListener(_drawn);
    super.dispose();
  }

  Future<void> read() async {
    try {
      final raw = await api.get('/appointments/${Uri.encodeComponent(widget.id)}');
      final found = Appointment(raw);
      // The patient's name comes from the day the visit sits on, which the reader can read anyway.
      final more = await Future.wait<Object?>([
        if (name == null)
          store
              .schedule(ClinicClock.isoDate(found.startAt))
              .then<Object?>((day) => day.patients[found.patientId]?.full, onError: (_) => null)
        else
          Future.value(name),
        DeskFee.read(api, found.id),
      ]);
      if (!mounted) return;
      setState(() {
        visit = found;
        record = VisitRecord(raw);
        final known = more[0] as String?;
        if (known != null && known.isNotEmpty) name = known;
        fee = more[1] as DeskFee? ?? fee;
        hidden = broken = false;
      });
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        hidden = e.status == 403 || e.status == 404;
        // What is on screen stays there when reading it again fails.
        if (hidden) visit = null;
        broken = visit == null;
      });
    }
  }

  String get who => name ?? tr('Patient');

  Future<void> act(VisitDue what, String path, String said, {bool notCome = false}) async {
    setState(() {
      acting = what;
      missing = notCome;
      failure = null;
    });
    try {
      await api.send('POST', '/appointments/${Uri.encodeComponent(widget.id)}/$path');
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) say(context, said);
      store.changed();
    } on ApiError catch (e) {
      unawaited(HapticFeedback.heavyImpact());
      if (mounted) setState(() => failure = staffFailure(e));
    }
    if (!mounted) return;
    // It may have gone through all the same: the visit as it stands says which.
    await read();
    if (mounted) setState(() => acting = null);
  }

  /// A pop-up that changed something says what; the page and the lists behind it read again.
  Future<void> ask(Future<String?> open) async {
    final said = await open;
    if (said == null || !mounted) return;
    unawaited(HapticFeedback.mediumImpact());
    setState(() => failure = null);
    say(context, said);
    store.changed();
    await read();
  }

  Future<void> move() => ask(staffMoveVisit(context, store, visit!, who).then((moved) => moved?.$2));

  Future<void> check() async {
    setState(() {
      checking = true;
      checked = null;
    });
    final found = await DeskFee.read(api, widget.id);
    if (!mounted) return;
    setState(() {
      checking = false;
      fee = found ?? fee;
      checked = found == null
          ? tr('We could not check the payment. Try again in a few seconds.')
          : tr('Checked at {0}.', [ClinicClock.time(DateTime.now())]);
    });
    if (found?.paid ?? false) say(context, tr('{0} is paid.', [found!.amount]));
  }

  void back() => context.canPop() ? context.pop() : context.go('/console');

  @override
  Widget build(BuildContext context) {
    final shown = visit;
    final tablet = context.isTablet;
    return CarePage(
      top: CareTop(shown == null ? tr('Visit') : '', back: tr('Back to the schedule'), onBack: back),
      child: shown == null
          ? SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: hidden
                  ? CareEmpty(
                      icon: 'lock',
                      title: tr('This visit is not on a list you can see'),
                      line: tr('It may belong to another unit, or the link may be old.'),
                      action: tr('Back to the schedule'),
                      onAction: back,
                    )
                  : broken
                  ? CareEmpty(
                      icon: 'calendar',
                      title: tr('The visit could not be loaded'),
                      line: tr('Check your connection and try again.'),
                      action: tr('Try again'),
                      onAction: () {
                        setState(() => broken = false);
                        unawaited(read());
                      },
                    )
                  : CareLoading(tr('Loading the visit'), height: 320),
            )
          : RefreshIndicator(
              color: context.look.next,
              onRefresh: read,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: EdgeInsets.fromLTRB(
                  tablet ? 28 : 16,
                  0,
                  tablet ? 28 : 16,
                  28 + MediaQuery.paddingOf(context).bottom,
                ),
                children: [_page(context, shown)],
              ),
            ),
    );
  }

  Widget _page(BuildContext context, Appointment visit) {
    final look = context.look;
    final acts = VisitActs(visit, store);
    final standing = visitStanding(visit);
    final today = ClinicClock.isoDate(visit.startAt) == todayIso();
    final span = tr(
      '{0}, '
      '{1} to {2}',
      [
        today ? tr('today') : ClinicClock.day(visit.startAt),
        ClinicClock.time(visit.startAt),
        ClinicClock.time(visit.endAt),
      ],
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(header: true, child: Text(who, style: Words.title(look.title))),
              const SizedBox(height: 4),
              Wrap(
                spacing: 10,
                children: [
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      standing.$1,
                      style: Words.body(
                        standing.$2 == Tone.neutral ? look.title : toneInk(look, standing.$2),
                        weight: 700,
                      ),
                    ),
                  ),
                  Text(
                    visit.sessionId != null && visit.position != null
                        ? tr('Place {0}, {1}', [visit.position, span])
                        : span,
                    style: Words.body(look.detail),
                  ),
                ],
              ),
            ],
          ),
        ),
        if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 14)],
        LayoutBuilder(
          builder: (context, box) {
            final main = _main(context, visit, acts);
            final happened = _activity(visit);
            Widget column(List<Widget> children) =>
                Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
            if (box.maxWidth >= 700) {
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    flex: 11,
                    child: column([...main, ..._details(context, visit, acts), ..._right(context, visit, acts)]),
                  ),
                  const SizedBox(width: 18),
                  Expanded(flex: 9, child: happened),
                ],
              );
            }
            return column([
              ...main,
              CareTabs(
                labels: [tr('Details'), tr('Activity')],
                at: activityShown ? 1 : 0,
                onPick: (i) => setState(() => activityShown = i == 1),
              ),
              const SizedBox(height: 14),
              if (activityShown) happened else ..._details(context, visit, acts),
              ..._right(context, visit, acts),
            ]);
          },
        ),
      ],
    );
  }

  /// What is due, the phones to call, and the visit's own choices.
  List<Widget> _main(BuildContext context, Appointment visit, VisitActs acts) {
    final due = _due(context, visit, acts);
    final phones = [
      (tr("Patient's phone"), visit.raw['patientPhone'] as String?),
      if (visit.raw['callbackPhone'] != visit.raw['patientPhone'])
        (tr('Call back on'), visit.raw['callbackPhone'] as String?),
    ];
    final moves = acts.canMove && acts.due != VisitDue.newTime;
    return [
      if (due != null) ...[Rise(key: ValueKey(acts.due), child: due), const SizedBox(height: 14)],
      for (final (label, number) in phones)
        if (number != null && number.isNotEmpty) ...[
          CareRow(
            icon: 'phone',
            title: label,
            detail: number,
            onTap: () => unawaited(launchUrl(Uri(scheme: 'tel', path: number.replaceAll(RegExp(r'\s'), '')))),
          ),
          const SizedBox(height: 10),
        ],
      if (moves || acts.canCancel) ...[
        const SizedBox(height: 4),
        CarePills(
          pills: [
            if (moves)
              CarePill(
                tr('Move visit'),
                icon: 'repeat',
                kind: PillKind.soft,
                onTap: acting == null ? () => unawaited(move()) : null,
              ),
            if (acts.canCancel)
              CarePill(
                tr('Cancel visit'),
                kind: PillKind.quiet,
                onTap: acting == null ? () => unawaited(ask(staffCancelVisit(context, store, visit, who))) : null,
              ),
          ],
        ),
        const SizedBox(height: 14),
      ],
    ];
  }

  Widget? _due(BuildContext context, Appointment visit, VisitActs acts) {
    CarePill pill(VisitDue what, String label, String path, String said, {bool quiet = false, bool notCome = false}) =>
        CarePill(
          label,
          icon: quiet ? null : 'checkMark',
          kind: quiet ? PillKind.quietOnStatement : PillKind.onStatement,
          busy: acting == what && missing == notCome,
          onTap: acting == null ? () => unawaited(act(what, path, said, notCome: notCome)) : null,
        );
    final here = tr('{0} is here. Arrival recorded.', [who]);
    final owed = acts.takesCash && (fee?.saysFor(visit.state) ?? false) && !fee!.paid ? fee : null;
    final late = minutesLate(visit);
    CareStatement card(String what, String title, List<CarePill> pills, {String? more}) => CareStatement(
      eyebrow: what,
      title: title,
      facts: [if (more != null) Text(more, style: Words.body(quietOnStatement))],
      actions: [Expanded(child: CarePills(pills: pills))],
    );
    return switch (acts.due) {
      VisitDue.came => card(tr('No arrival was recorded'), tr('Did they come?'), [
        pill(VisitDue.came, tr('They came'), 'arrive', here),
        pill(
          VisitDue.came,
          tr('Did not come'),
          'no-show',
          tr('{0} is recorded as not having come.', [who]),
          quiet: true,
          notCome: true,
        ),
      ]),
      VisitDue.newTime => card(tr('The hospital took this time away'), tr('Choose a new time'), [
        CarePill(
          tr('Move visit'),
          icon: 'repeat',
          kind: PillKind.onStatement,
          onTap: acting == null ? () => unawaited(move()) : null,
        ),
        if (acts.canArrive) pill(VisitDue.arrive, tr('Record arrival'), 'arrive', here, quiet: true),
      ]),
      VisitDue.arrive => card(
        tr('Not here yet'),
        late > 0
            ? tr('{0} {1} late', [late, late == 1 ? tr('minute') : tr('minutes')])
            : tr('Due at {0}', [ClinicClock.time(visit.startAt)]),
        [pill(VisitDue.arrive, tr('Record arrival'), 'arrive', here)],
        more: owed == null ? null : tr('{0} to pay at the desk.', [owed.amount]),
      ),
      VisitDue.start => card(tr('Here and waiting'), tr('Ready to be seen'), [
        pill(VisitDue.start, tr('Start consultation'), 'start', tr('Consultation started.')),
      ]),
      VisitDue.complete => card(tr('When you are done'), tr('Is the visit over?'), [
        pill(VisitDue.complete, tr('Complete visit'), 'complete', tr('Visit completed.')),
      ]),
      null when acts.collects && owed != null => _payDue(context, visit, owed),
      null => null,
    };
  }

  /// A fee still owed by somebody who is here. Whoever takes cash records it
  /// as the main step, unless a prompt still waits on a phone.
  Widget _payDue(BuildContext context, Appointment visit, DeskFee owed) => CareStatement(
    eyebrow: tr('To pay at the desk'),
    title: owed.amount,
    facts: [
      Text(
        [
          owed.open ? tr('The payer has not approved the mobile payment yet.') : tr('Mobile payment not received yet.'),
          ?checked,
        ].join(' '),
        style: Words.body(quietOnStatement),
      ),
    ],
    actions: [
      Expanded(
        child: CarePills(
          pills: [
            if (!owed.open)
              CarePill(
                tr('Paid in cash'),
                icon: 'checkMark',
                kind: PillKind.onStatement,
                onTap: checking ? null : () => unawaited(ask(takeCash(context, api, visit, owed, who))),
              ),
            CarePill(
              checking ? tr('Checking') : tr('Check the payment again'),
              kind: owed.open ? PillKind.onStatement : PillKind.quietOnStatement,
              busy: checking,
              onTap: checking ? null : () => unawaited(check()),
            ),
          ],
        ),
      ),
    ],
  );

  List<Widget> _details(BuildContext context, Appointment visit, VisitActs acts) {
    final dir = store.directory;
    final own = store.ownCalendar;
    final type = dir?.type(visit.typeId);
    final doctor = dir?.clinician(visit.clinicianId);
    final asks = type?.intakeForm != null || type?.raw['intakeFormId'] != null;
    final referral = visit.raw['referral'] as Map<String, dynamic>?;
    final reminder = reminderAt(visit, dir?.reminderLeadHours ?? 24);
    String at(DateTime i) => '${visitDay(i)}, ${ClinicClock.time(i)}';
    final by = switch (visit.bookedByRole) {
      'RECEPTIONIST' => tr('A receptionist'),
      'CLINICIAN' => tr('A clinician'),
      'CLINIC_MANAGER' => tr('The unit manager'),
      _ => tr('The patient'),
    };
    final via = switch (visit.channel) {
      'PHONE' => tr('by phone'),
      'WALK_IN' => tr('at the desk'),
      'REFERRAL' => tr('by referral'),
      'APP' => tr('in the app'),
      _ => tr('online'),
    };
    final scheduled = scheduledStates.contains(visit.state) && !noShowDue(visit);
    return [
      // What the patient wrote is what their clinician came to read.
      if (asks && own) ...[PatientAnswers(api: api, visitId: visit.id), const SizedBox(height: 12)],
      CareFacts(
        title: tr('The visit'),
        facts: [
          (tr('Visit'), takesText(visit, type)),
          if (fee?.saysFor(visit.state) ?? false) (tr('Fee payment'), fee!.said),
          ...feeFacts(record?.ledger),
          (tr('Unit'), dir?.clinic(visit.clinicId)?.name ?? tr('Not named')),
          (tr('Booked'), at(visit.createdAt)),
          (tr('Booked by'), '$by, $via'),
          if (scheduled)
            (
              tr('Text reminder'),
              reminder == null
                  ? tr('None, booked after it was due')
                  : reminder.isAfter(DateTime.now())
                  ? tr('Goes out {0}', [at(reminder)])
                  : tr('Was due {0}', [at(reminder)]),
            ),
          if (referral != null)
            (
              tr('Referred by'),
              [
                referral['referringClinicianName'],
                referral['referringFacility'],
              ].nonNulls.where((s) => '$s'.isNotEmpty).join(', '),
            ),
          if (referral?['referralNote'] case final String note) (tr('Referral note'), note),
          (tr('Reference'), visit.reference),
        ],
      ),
      if (visit.clinicianId != null) ...[
        const SizedBox(height: 12),
        OpenRow(
          face: initials(doctor?.givenName, doctor?.familyName),
          plain: true,
          title: doctor?.name ?? tr('Clinician'),
          line: [doctor?.specialty, own ? tr('See your week') : tr('See their week')].nonNulls.join(' · '),
          onTap: () => context.go(
            Uri(
              path: '/console/week',
              queryParameters: {'date': ClinicClock.isoDate(visit.startAt), if (!own) 'clinician': visit.clinicianId!},
            ).toString(),
          ),
        ),
      ],
      if (asks && !own) ...[
        const SizedBox(height: 12),
        Padding(
          padding: EdgeInsets.symmetric(horizontal: 6),
          child: CareSaid('lock', tr("The patient's answers are read only by them and their clinician."), small: true),
        ),
      ],
    ];
  }

  Widget _activity(Appointment visit) => CareTimeline(
    title: tr('Activity'),
    steps: activity(
      visit,
      record,
      emailed: visit.raw['patientHasEmail'] != false,
      leadHours: store.directory?.reminderLeadHours ?? 24,
    ),
  );

  /// What puts the record right, last and under its own heading.
  List<Widget> _right(BuildContext context, Appointment visit, VisitActs acts) {
    final taken = fee?.takenAt;
    final undoesCash = acts.takesCash && taken != null && ClinicClock.isoDate(taken) == todayIso();
    final undo = acts.undo;
    if (undo == null && !acts.canLeave && !undoesCash) return const [];
    CarePill pill(String label, Future<String?> Function() open, {String? icon}) =>
        CarePill(label, icon: icon, kind: PillKind.soft, onTap: acting == null ? () => unawaited(ask(open())) : null);
    return [
      const SizedBox(height: 24),
      CarePart(tr('Put something right')),
      const SizedBox(height: 10),
      CarePills(
        pills: [
          if (undo != null) pill(undo.open, () => putRight(context, api, visit, who, undo), icon: 'undo'),
          if (undoesCash) pill(tr('Undo cash payment'), () => undoCash(context, api, visit, fee!, who), icon: 'undo'),
          if (acts.canLeave) pill(Fix.left.open, () => putRight(context, api, visit, who, Fix.left)),
        ],
      ),
    ];
  }
}
