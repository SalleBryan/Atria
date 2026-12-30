import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/booking.dart';
import '../patient/calendar.dart';
import '../patient/data.dart';
import '../patient/intake.dart';
import '../patient/visit_record.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'pay_fee.dart';
import 'ticket.dart';
import 'visit_changes.dart';
import 'visit_feedback.dart';

/// One visit on a page of its own, on a phone. On a tablet the same [VisitPane]
/// stands beside the list (visits.dart).
class VisitScreen extends StatelessWidget {
  const VisitScreen({super.key, required this.id, required this.store, required this.me, this.cancel = false});
  final String id;
  final PatientStore store;
  final Me? me;
  final bool cancel;

  @override
  Widget build(BuildContext context) => CarePage(
    top: CareTop(
      tr('Visit details'),
      back: tr('Back to my visits'),
      onBack: () => context.canPop() ? context.pop() : context.go('/visits'),
    ),
    child: VisitPane(id: id, store: store, me: me, cancel: cancel),
  );
}

/// One visit (FR-VIS-01): what it is and what it asks as a statement, what can
/// be done about it, then a card each for the rest.
class VisitPane extends StatelessWidget {
  const VisitPane({super.key, required this.id, required this.store, required this.me, this.cancel = false});
  final String id;
  final PatientStore store;
  final Me? me;

  /// A link that asked to cancel: the pop-up is up at once.
  final bool cancel;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final side = context.isTablet ? 4.0 : 16.0;
      final state = store.state;
      final visit = state is DataReady ? state.data.appointments.where((a) => a.id == id).firstOrNull : null;
      return RefreshIndicator(
        color: context.look.next,
        onRefresh: () => store.reload(quiet: true),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(side, 4, side, 28 + MediaQuery.paddingOf(context).bottom),
          children: [
            switch (state) {
              DataLoading() => CareLoading(tr('Loading your visit'), height: 420),
              DataFailed(:final message) => CareEmpty(
                icon: 'alert',
                title: tr('This visit could not be read'),
                line: message,
                action: tr('Try again'),
                onAction: () => unawaited(store.reload()),
              ),
              DataReady() when visit == null => CareEmpty(
                icon: 'calendar',
                title: tr('This visit is not on your list'),
                line: tr('My visits has everything you have booked.'),
                action: tr('Go to My visits'),
                onAction: () => context.go('/visits'),
              ),
              DataReady(:final data) when visit!.sessionId != null => TicketDetail(
                key: ValueKey(id),
                visit: visit,
                data: data,
                store: store,
                me: me,
                cancel: cancel,
              ),
              DataReady(:final data) when isRequest(visit!) => _Request(visit: visit, data: data),
              DataReady(:final data) => VisitDetail(
                key: ValueKey(id),
                visit: visit!,
                data: data,
                store: store,
                me: me,
                cancel: cancel,
              ),
            },
          ],
        ),
      );
    },
  );
}

/// To the hospital's own door (Clinic.directions).
Future<void> openDirections(Clinic? clinic) async {
  if (clinic == null) return;
  await launchUrl(clinic.directions, mode: LaunchMode.externalApplication);
}

/// Where a unit is, in a line, or who knows.
String addressOf(Clinic? clinic) {
  final where = [clinic?.address, clinic?.whereInside].nonNulls.where((s) => s.isNotEmpty).join(', ');
  return where.isEmpty ? tr('Ask the unit') : where;
}

class VisitDetail extends StatefulWidget {
  const VisitDetail({
    super.key,
    required this.visit,
    required this.data,
    required this.store,
    required this.me,
    this.cancel = false,
  });
  final Appointment visit;
  final PatientData data;
  final PatientStore store;
  final Me? me;
  final bool cancel;

  @override
  State<VisitDetail> createState() => _VisitDetailState();
}

class _VisitDetailState extends State<VisitDetail> {
  VisitRecord? record;
  bool confirming = false;
  String? failure;

  Appointment get visit => widget.visit;
  PatientData get data => widget.data;
  Api get api => widget.store.api;
  bool get emailed => widget.me?.email?.isNotEmpty ?? false;
  bool get texted => widget.me?.phoneE164?.isNotEmpty ?? false;

  /// Going ahead, and still to come.
  bool get active => activeStates.contains(visit.state) && visit.startAt.isAfter(DateTime.now());

  /// A visit the hospital disrupted can be called off for as long as it stays open.
  bool get canCancel => active || visit.state == 'DISRUPTED';

  @override
  void initState() {
    super.initState();
    unawaited(read());
    if (widget.cancel) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && canCancel) cancel();
      });
    }
  }

  // Moved, cancelled or changed on the hospital's side: what happened is read again.
  @override
  void didUpdateWidget(VisitDetail old) {
    super.didUpdateWidget(old);
    final (now, before) = (visit, old.visit);
    if (now.state != before.state || now.startAt != before.startAt || now.version != before.version) unawaited(read());
  }

  Future<void> read() async {
    final found = await readRecord(api, visit.id);
    if (mounted && found != null) setState(() => record = found);
  }

  void cancel() => unawaited(cancelVisit(context, visit, data, widget.store, emailed: emailed));
  void move() => unawaited(moveVisit(context, visit, data, widget.store));

  Future<void> confirm() async {
    setState(() {
      confirming = true;
      failure = null;
    });
    try {
      final answer = await api.send('POST', '/appointments/${Uri.encodeComponent(visit.id)}/confirm');
      if (!mounted) return;
      unawaited(HapticFeedback.mediumImpact());
      widget.store.put(changed(visit, {'state': 'CONFIRMED', ...answer}));
      unawaited(widget.store.reload(quiet: true));
      say(context, tr('Thank you. The unit knows you are coming.'));
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() => failure = failureText(e));
      // Refused, not lost on the way: the visit is no longer what is shown.
      if (e.status == 409) unawaited(widget.store.reload(quiet: true));
    } finally {
      if (mounted) setState(() => confirming = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final clinician = data.clinicianOf(visit);
    final clinic = data.clinicOf(visit);
    final type = data.typeOf(visit);
    final ask = askOf(visit, type);
    // Cancelled or without a time: nothing on the page may read as a time to come at.
    final off = visit.state.endsWith('CANCELLED') || visit.state == 'DISRUPTED';
    final going =
        !off && (activeStates.contains(visit.state) || const ['ARRIVED', 'IN_CONSULTATION'].contains(visit.state));
    // Staff size a procedure when they place it, so its own length comes before the type's.
    final held = visit.endAt.difference(visit.startAt).inMinutes;
    final minutes = held > 0 ? held : (type?.durationUnits ?? 0) * data.gridUnitMinutes;
    final doctor = clinicianName(clinician);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Rise(child: _statement(context, ask, going: going)),
        const SizedBox(height: 14),
        VisitKeys([
          if (active && ask == null && choosesOwnTime(type)) VisitKey('repeat', tr('Move visit'), tr('Move'), move),
          if (active && !off) ...[
            if (clinic != null)
              VisitKey('pin', tr('Get directions'), tr('Directions'), () => unawaited(openDirections(clinic))),
            VisitKey(
              'calendar',
              tr('Add to calendar'),
              tr('Calendar'),
              () => unawaited(addToCalendar(context, visit, data)),
            ),
          ],
          if (canCancel && ask == null) VisitKey('close', tr('Cancel visit'), tr('Cancel'), cancel, takesAway: true),
        ]),
        if (visit.state == 'COMPLETED') VisitFeedback(api: api, visitId: visit.id, doctor: doctor),
        // Read again after a cancel or a move, which decide whether the answers can still change.
        if (type?.intakeForm != null)
          BeforeVisitCard(
            key: ValueKey('${visit.id}-${visit.state}-${visit.startAt}'),
            api: api,
            appointmentId: visit.id,
            clinician: doctor,
          ),
        PayFee(api: api, visitId: visit.id, service: type?.name, asks: going),
        Rise(
          index: 3,
          child: CareCards(
            children: [
              CareFacts(
                title: tr('Details'),
                facts: [
                  (tr('Reference'), visit.reference),
                  (tr('Visit'), [type?.name, if (minutes > 0) lengthWords(minutes)].nonNulls.join(', ')),
                  (tr('Unit'), clinic?.name ?? tr('Not listed')),
                  (tr('Address'), addressOf(clinic)),
                  (tr('Booked'), visitDay(visit.createdAt)),
                  (tr('Booked with'), bookedBy(visit)),
                  ...feeFacts(record?.ledger),
                ],
              ),
              CareTimeline(
                title: tr('Activity'),
                steps: activity(visit, record, emailed: emailed, leadHours: data.reminderLeadHours),
              ),
            ],
          ),
        ),
        // The page asks for an answer: calling the visit off comes after everything else.
        if (canCancel && ask != null) ...[
          const SizedBox(height: 14),
          VisitKeys([VisitKey('close', tr('Cancel visit'), tr('Cancel'), cancel, takesAway: true)], last: true),
        ],
      ],
    );
  }

  Widget _statement(BuildContext context, Ask? ask, {required bool going}) {
    final look = context.look;
    final clinician = data.clinicianOf(visit);
    final clinic = data.clinicOf(visit);
    final unit = clinic?.name ?? tr('The unit');
    final doctor = clinicianName(clinician);
    final (day, time) = (visitDay(visit.startAt), ClinicClock.time(visit.startAt));
    final (state, _) = standingOf(visit, data);
    final lostTime = tr('{0} can no longer see you on {1} at {2}. Please do not come at that time.', [
      doctor,
      day,
      time,
    ]);
    final phone = clinic?.phone;

    switch (ask) {
      case Ask.newTime:
        return CareStatement(
          standing: Standing.ask,
          eyebrow: state,
          title: tr('Choose a new time'),
          facts: [
            Text(lostTime, style: Words.body(look.title)),
            const SizedBox(height: 18),
            NewTimeOffer(visit: visit, store: widget.store, onMore: move),
          ],
        );
      case Ask.callUnit:
        return CareStatement(
          standing: Standing.ask,
          eyebrow: state,
          title: tr('The unit sets your new time'),
          facts: [
            Text(
              tr('{0} {1} gives procedures their time, so it cannot be chosen here. Call them to agree on another.', [
                lostTime,
                unit,
              ]),
              style: Words.body(look.title),
            ),
          ],
          actions: [
            if (phone != null)
              Expanded(
                child: CarePill(
                  tr('Call {0}', [phone]),
                  icon: 'phone',
                  onTap: () => unawaited(launchUrl(Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'\s'), '')))),
                ),
              ),
          ],
        );
      case Ask.confirmTime:
        return CareStatement(
          standing: Standing.ask,
          eyebrow: state,
          title: '$day, $time',
          facts: [
            Text(doctor, style: Words.name(look.title)),
            const SizedBox(height: 4),
            Text(
              tr(
                '{0} chose this time for your procedure. Tell them you will be there.'
                '{1}',
                [
                  unit,
                  phone == null ? '' : tr(' If you cannot come, cancel it or call {0}.', [phone]),
                ],
              ),
              style: Words.body(look.title),
            ),
            ..._failed,
          ],
          actions: [Expanded(child: _confirm(tr('Confirm the time'), PillKind.main))],
        );
      case null:
        break;
    }

    final cancelled = visit.state.endsWith('CANCELLED');
    final here = const ['ARRIVED', 'IN_CONSULTATION'].contains(visit.state);
    final on = going && (active || here);
    final (ink, quiet) = on ? (onStatement, quietOnStatement) : (look.title, look.detail);
    final fires = reminderAt(visit, data.reminderLeadHours);
    final told = switch ((texted, emailed)) {
      (true, true) => tr('text and email'),
      (true, false) => tr('text'),
      (false, true) => tr('email'),
      _ => null,
    };
    return CareStatement(
      standing: on ? Standing.on : Standing.off,
      eyebrow: state,
      title: cancelled || visit.state == 'DISRUPTED'
          ? tr('Was {0}, {1}', [day, time])
          : '${ClinicClock.near(visit.startAt)}, $time',
      titleSize: on ? null : 28,
      face: on && context.isTablet ? _face(initials(clinician?.givenName, clinician?.familyName)) : null,
      facts: [
        Text(doctor, style: Words.name(ink)),
        const SizedBox(height: 4),
        Text(
          [clinician?.specialty, clinic?.name].nonNulls.where((s) => s.isNotEmpty).join(' · '),
          style: Words.detail(quiet),
        ),
        for (final (icon, line) in [
          if (cancelled) ('info', tr('This visit is cancelled. You do not need to come for it.')),
          if (active && visit.state == 'CONFIRMED') ('checkMark', tr('The unit knows you are coming.')),
          if (active && told != null && fires != null && fires.isAfter(DateTime.now()))
            ('bell', tr('We will {0} you {1} at {2}', [told, visitDay(fires), ClinicClock.time(fires)])),
        ]) ...[const SizedBox(height: 10), CareSaid(icon, line, ink: quiet, small: true)],
        ..._failed,
      ],
      actions: [
        if (active && visit.state == 'BOOKED') Expanded(child: _confirm(tr("I'll be there"), PillKind.onStatement)),
      ],
    );
  }

  List<Widget> get _failed => [
    if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
  ];

  Widget _confirm(String label, PillKind kind) => CarePill(
    confirming ? tr('Confirming') : label,
    icon: 'checkMark',
    kind: kind,
    busy: confirming,
    onTap: confirming ? null : () => unawaited(confirm()),
  );
}

Widget _face(String words) =>
    CareFace(words: words.isEmpty ? 'DR' : words, size: 84, fill: onStatement.withValues(alpha: .16), ink: onStatement);

/// One thing that can be done about a visit.
class VisitKey {
  const VisitKey(this.icon, this.label, this.short, this.onTap, {this.takesAway = false});
  final String icon;
  final String label;

  /// Its name where it stands under the icon.
  final String short;
  final VoidCallback onTap;
  final bool takesAway;
}

/// What can be done about a visit: a row of keys on a phone, named under each,
/// and a line of buttons where there is room. Nothing at all takes no space.
class VisitKeys extends StatelessWidget {
  const VisitKeys(this.keys, {super.key, this.last = false});
  final List<VisitKey> keys;

  /// The last thing on the page, with no room left under it.
  final bool last;

  @override
  Widget build(BuildContext context) {
    if (keys.isEmpty) return const SizedBox.shrink();
    return Rise(
      index: 1,
      child: Padding(
        padding: EdgeInsets.only(bottom: last ? 0 : 14),
        child: LayoutBuilder(
          builder: (context, box) => box.maxWidth >= 600
              ? Wrap(spacing: 10, runSpacing: 10, children: [for (final key in keys) _key(context, key, beside: true)])
              : keys.length == 1
              ? _key(context, keys.single, beside: true)
              : CareGrid(
                  least: 70,
                  gap: 8,
                  fill: true,
                  children: [for (final key in keys) _key(context, key, beside: false)],
                ),
        ),
      ),
    );
  }

  Widget _key(BuildContext context, VisitKey key, {required bool beside}) {
    final look = context.look;
    final (ink, words) = key.takesAway ? (look.badMark, look.bad) : (look.nextInk, look.onSoft);
    return Pressable(
      onTap: key.onTap,
      radius: 26,
      scale: .95,
      ink: ink,
      semanticLabel: key.label,
      builder: (context, pressed) => AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        constraints: BoxConstraints(minHeight: beside ? 52 : 80),
        padding: EdgeInsets.symmetric(horizontal: beside ? 18 : 4, vertical: 8),
        decoration: BoxDecoration(
          color: look.card,
          borderRadius: BorderRadius.circular(pressed ? 14 : 26),
          boxShadow: look.lift,
        ),
        child: beside
            ? Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  AtriaIcon(key.icon, size: 19, color: ink),
                  const SizedBox(width: 9),
                  Flexible(child: Text(key.label, style: Words.body(words, weight: 700))),
                ],
              )
            : Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  AtriaIcon(key.icon, size: 21, color: ink),
                  const SizedBox(height: 7),
                  FittedBox(child: Text(key.short, softWrap: false, style: Words.detail(words, weight: 700))),
                ],
              ),
      ),
    );
  }
}

/// A procedure asked for before requests were withdrawn (ADR 0026): closed,
/// whether or not the unit answered.
class _Request extends StatelessWidget {
  const _Request({required this.visit, required this.data});
  final Appointment visit;
  final PatientData data;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final clinic = data.clinicOf(visit);
    final declined = visit.state == 'DECLINED';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Rise(
          child: CareStatement(
            standing: Standing.off,
            eyebrow: declined ? tr('Not scheduled') : tr('Closed'),
            title: visitName(visit, data),
            titleSize: 28,
            facts: [
              Text(
                [
                  clinic?.name,
                  tr('asked {0}', [visitDay(visit.createdAt)]),
                ].nonNulls.join(' · '),
                style: Words.detail(look.detail),
              ),
              const SizedBox(height: 10),
              Text(
                declined
                    ? tr('{0} A doctor can talk it through with you.', [
                        visit.declineReason ?? tr('The unit could not schedule this.'),
                      ])
                    : tr(
                        'No time was set for this, and procedures are no longer asked for here. See a doctor: if you need '
                        'it, the hospital books it for you.',
                      ),
                style: Words.body(look.title),
              ),
            ],
            actions: [Expanded(child: CarePill(tr('See a doctor'), onTap: () => context.go('/queue')))],
          ),
        ),
        const SizedBox(height: 14),
        Rise(
          index: 1,
          child: CareFacts(
            title: tr('Your request'),
            facts: [
              (tr('Reference'), visit.reference),
              (tr('Unit'), clinic?.name ?? tr('Not listed')),
              (tr('What you wrote'), visit.requestNote ?? tr('Nothing added')),
            ],
          ),
        ),
      ],
    );
  }
}
