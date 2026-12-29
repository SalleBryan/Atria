import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/booking.dart';
import '../patient/calendar.dart';
import '../patient/data.dart';
import '../patient/live_ticket.dart';
import '../patient/queue_today.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart' show Pop;
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'pay_fee.dart';
import 'visit.dart';
import 'visit_changes.dart';

/// A place in the queue as a patient reads it (FR-BKG-11): the day and part of
/// day, the arrival window, and the place as Nth of M.
///
/// On the day, how many are ahead and when the patient is likely to be seen
/// stand beside the arrival window; before it they would only look live, so
/// the ticket says they are coming instead. No doctor is named: one is
/// assigned at check-in.
class TicketDetail extends StatefulWidget {
  const TicketDetail({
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
  State<TicketDetail> createState() => _TicketDetailState();
}

/// Waiting to come, so the ticket still tells the patient when to.
bool ticketWaits(String state) => state == 'BOOKED' || state == 'CONFIRMED';

class _TicketDetailState extends State<TicketDetail> {
  LiveTicket? live;
  QueueSession? session;

  @override
  void initState() {
    super.initState();
    _follow();
    unawaited(_session());
    if (widget.cancel) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && ticketWaits(widget.visit.state)) giveUp();
      });
    }
  }

  @override
  void didUpdateWidget(TicketDetail old) {
    super.didUpdateWidget(old);
    _follow();
  }

  @override
  void dispose() {
    live?.dispose();
    super.dispose();
  }

  /// Followed while there is still a turn to wait for.
  void _follow() {
    final waiting = ticketWaits(widget.visit.state) || widget.visit.state == 'ARRIVED';
    if (waiting && live == null) {
      live = LiveTicket(widget.store.api, widget.visit.id)..addListener(_changed);
    } else if (!waiting && live != null) {
      live!.dispose();
      live = null;
    }
  }

  /// What the server says of this place now stands over the list it was opened
  /// from; the list, Home and the buttons here follow.
  void _changed() {
    final found = live?.found;
    if (!mounted) return;
    if (found != null) {
      final visit = widget.visit;
      final now = changed(visit, {
        for (final key in const ['state', 'position', 'arrivalWindowStart', 'arrivalWindowEnd'])
          if (found[key] != null) key: found[key],
      });
      if ((now.state, now.position, now.arrivalWindowStart, now.arrivalWindowEnd) !=
          (visit.state, visit.position, visit.arrivalWindowStart, visit.arrivalWindowEnd)) {
        widget.store.put(now);
        unawaited(widget.store.reload(quiet: true));
      }
    }
    setState(() {});
  }

  Future<void> _session() async {
    try {
      final found = await widget.store.api.get('/sessions/${Uri.encodeComponent(widget.visit.sessionId!)}');
      if (mounted) setState(() => session = QueueSession(found));
    } on ApiError {
      // The ticket stands without the session's figures.
    }
  }

  void giveUp() => unawaited(cancelVisit(context, widget.visit, widget.data, widget.store));

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final visit = widget.visit;
    final data = widget.data;
    final clinic = data.clinicOf(visit);
    final type = data.typeOf(visit);
    final waiting = ticketWaits(visit.state);
    final cancelled = visit.state.endsWith('CANCELLED');
    final here = const ['ARRIVED', 'IN_CONSULTATION'].contains(visit.state);
    final (state, _) = standingOf(visit, data);
    final from = visit.arrivalWindowStart ?? visit.startAt;
    final until = visit.arrivalWindowEnd ?? visit.endAt;
    final window = '${ClinicClock.time(from)} to ${ClinicClock.time(until)}';
    final today = ClinicClock.isoDate(DateTime.now());
    final day = ClinicClock.isoDate(from);
    final now = day == today && live?.found != null ? live : null;
    final asOf = live?.asOf == null ? null : ClinicClock.time(live!.asOf!);
    final total = (live?.found?['issuedTickets'] as num?)?.toInt() ?? session?.issued;
    final position = visit.position ?? '';
    // Closing gives every waiting place back; until that has reached this
    // ticket, nobody is sent to the desk.
    final closed = waiting && (live?.closed ?? false);
    final texted = widget.me?.phoneE164?.isNotEmpty ?? false;
    final emailed = widget.me?.email?.isNotEmpty ?? false;
    final on = waiting || here;
    final (ink, quiet) = on ? (onStatement, quietOnStatement) : (look.title, look.detail);
    final time = ClinicClock.time(from);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Rise(
          child: CareStatement(
            standing: on ? Standing.on : Standing.off,
            eyebrow: waiting ? 'Your place in the queue' : state,
            title: waiting
                ? '${ClinicClock.near(from)}, from $time'
                : cancelled
                ? 'Was ${visitDay(from)}, $time'
                : '${visitDay(from)}, $time',
            titleSize: on ? null : 28,
            face: on && context.isTablet
                ? CareFace(words: '$position', size: 84, fill: onStatement.withValues(alpha: .16), ink: onStatement)
                : null,
            facts: [
              Text(total == null ? 'Place $position' : 'Place $position of $total', style: Words.name(ink)),
              const SizedBox(height: 4),
              Text(
                [type?.name ?? 'General consultation', session?.part, clinic?.name].nonNulls.join(' · '),
                style: Words.detail(quiet),
              ),
              if (now != null || waiting) ...[
                const SizedBox(height: 16),
                if (now != null) ...[
                  CareGrid(
                    least: 122,
                    gap: 10,
                    fill: true,
                    children: [
                      _Now(
                        'Ahead of you',
                        now.next
                            ? 'You are next'
                            : now.ahead == 0
                            ? 'No one'
                            : now.ahead == 1
                            ? '1 patient'
                            : '${now.ahead} patients',
                      ),
                      if (now.expected != null) _Now('Seen around', ClinicClock.time(now.expected!)),
                    ],
                  ),
                  if (waiting) const SizedBox(height: 10),
                ],
                if (waiting) _Now('Arrive', window),
              ],
              if (now != null && asOf != null) ...[
                const SizedBox(height: 12),
                CareSaid('clock', 'Estimated at $asOf. It updates here.', ink: quiet, small: true),
              ],
            ],
          ),
        ),
        const SizedBox(height: 14),
        if (live?.invite case final Map<String, dynamic> invite when waiting && !closed)
          _Invite(
            invite: invite,
            api: widget.store.api,
            id: visit.id,
            onAnswered: live!.answered,
            onGone: () {
              unawaited(live?.read());
              unawaited(widget.store.reload(quiet: true));
            },
          ),
        VisitKeys([
          if (waiting && !closed) ...[
            if (clinic != null)
              VisitKey('pin', 'Get directions', 'Directions', () => unawaited(openDirections(clinic))),
            VisitKey('calendar', 'Add to calendar', 'Calendar', () => unawaited(addToCalendar(context, visit, data))),
          ],
          if (waiting) VisitKey('close', 'Give up my place', 'Give up', giveUp, takesAway: true),
        ]),
        Rise(
          index: 2,
          child: CareCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(waiting ? 'Your place' : 'This booking', style: Words.name(look.title)),
                ),
                const SizedBox(height: 10),
                Text(
                  closed
                      ? 'This session has closed, so please do not come for this place. If you still want to be seen, '
                            'take a place in another session.'
                      : waiting
                      ? 'Come to the ${clinic?.name ?? 'outpatient'} desk between ${ClinicClock.time(from)} and '
                            '${ClinicClock.time(until)}. A doctor is assigned when you check in.'
                      : cancelled
                      ? 'You no longer have a place in this queue, and you do not need to come. Take a new place if you '
                            'still want to be seen.'
                      : here
                      ? 'You are checked in. A doctor is assigned from the queue as one becomes free.'
                      : 'This visit is closed. It stays in your history.',
                  style: Words.body(look.title),
                ),
                if ((live?.stale ?? false) && now != null && asOf != null) ...[
                  const SizedBox(height: 14),
                  CareNotice(
                    'We could not refresh your place. It was last updated at $asOf and may have changed. We keep '
                    'trying, and come to the desk as planned if you are unsure.',
                  ),
                ],
                if (waiting && live?.grace != null) ...[
                  const SizedBox(height: 14),
                  CareSaid(
                    'info',
                    'Come within ${live!.grace} minutes of the end of your arrival time. After that you still keep '
                        'your place, but those already here are seen first.',
                    mark: look.nextInk,
                  ),
                ],
                if (waiting && day.compareTo(today) > 0) ...[
                  const SizedBox(height: 14),
                  CareSaid(
                    'bell',
                    'On the day, this page shows how many are ahead of you and when you are likely to be seen.',
                    mark: look.nextInk,
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        PayFee(api: widget.store.api, visitId: visit.id, service: type?.name, asks: on && !closed),
        Rise(
          index: 3,
          child: CareCards(
            children: [
              CareFacts(
                title: 'Details',
                facts: [
                  ('Reference', visit.reference),
                  ('Unit', clinic?.name ?? 'Not listed'),
                  ('Address', addressOf(clinic)),
                  if (session != null) ('Session', '${session!.start} to ${session!.end}'),
                  if (waiting)
                    (
                      'If the queue moves',
                      texted ? 'We text you a new arrival time' : 'The new arrival time shows here',
                    ),
                ],
              ),
              CareTimeline(
                title: 'Activity',
                steps: [
                  (
                    icon: 'checkMark',
                    mark: Mark.good,
                    title: 'Place taken, number $position',
                    line: '${visitDay(visit.createdAt)}, ${ClinicClock.time(visit.createdAt)}',
                  ),
                  if (emailed)
                    (icon: 'mail', mark: Mark.told, title: 'Confirmation email sent', line: 'With your arrival time'),
                  (
                    icon: cancelled ? 'close' : 'bell',
                    mark: cancelled ? Mark.bad : Mark.wait,
                    title: waiting ? 'Watching the queue for you' : state,
                    line: cancelled
                        ? 'Your place was given back to the queue'
                        : waiting
                        ? texted
                              ? 'An SMS if your arrival time moves, and a reminder before the day'
                              : 'This page follows your arrival time'
                        : visit.state == 'NO_SHOW'
                        ? 'No arrival was recorded for this place'
                        : 'Thank you for coming',
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// One figure of the ticket, on the statement's own blue. It pops when it changes.
class _Now extends StatelessWidget {
  const _Now(this.name, this.says);
  final String name;
  final String says;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
    decoration: BoxDecoration(color: onStatement.withValues(alpha: .16), borderRadius: BorderRadius.circular(22)),
    child: MergeSemantics(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(name, style: Words.detail(quietOnStatement, weight: 600)),
          const SizedBox(height: 3),
          Pop(
            value: says,
            child: Text(says, style: Words.heading(onStatement)),
          ),
        ],
      ),
    ),
  );
}

/// A doctor is free sooner (ADR 0022 R4): can the patient come? Answered with
/// a button, and nobody's place moves whatever they say.
class _Invite extends StatefulWidget {
  const _Invite({
    required this.invite,
    required this.api,
    required this.id,
    required this.onAnswered,
    required this.onGone,
  });
  final Map<String, dynamic> invite;
  final Api api;
  final String id;
  final ValueChanged<Map<String, dynamic>> onAnswered;
  final VoidCallback onGone;

  @override
  State<_Invite> createState() => _InviteState();
}

class _InviteState extends State<_Invite> {
  String? sending;
  String? failure;

  Future<void> answer(String choice) async {
    setState(() {
      sending = choice;
      failure = null;
    });
    try {
      final done = await widget.api.send('POST', '/appointments/${Uri.encodeComponent(widget.id)}/invite-reply', {
        'answer': choice,
      });
      unawaited(HapticFeedback.mediumImpact());
      if (done['invite'] case final Map<String, dynamic> invite) widget.onAnswered(invite);
    } on ApiError catch (e) {
      final why = refusalText(e);
      // Closed while they were deciding: trying again would never work.
      if (why != null) widget.onGone();
      if (mounted) {
        setState(() => failure = why ?? 'That did not go through. Try again, or tell the desk when you arrive.');
      }
    } finally {
      if (mounted) setState(() => sending = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final status = widget.invite['status'] as String? ?? 'expired';
    if (status == 'expired') return const SizedBox.shrink();
    String at(Object? instant) {
      final time = DateTime.tryParse('${instant ?? ''}');
      return time == null ? '' : ClinicClock.time(time);
    }

    CarePill pill(String choice, String label, PillKind kind) => CarePill(
      sending == choice ? 'Sending' : label,
      kind: kind,
      busy: sending == choice,
      onTap: sending == null ? () => unawaited(answer(choice)) : null,
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Rise(
        index: 1,
        child: Semantics(
          liveRegion: true,
          child: CareCard(
            color: look.waitGround,
            lifted: false,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(header: true, child: Text('A doctor is free sooner', style: Words.name(look.title))),
                const SizedBox(height: 8),
                if (status == 'open') ...[
                  Text(
                    'Can you be at the desk by ${at(widget.invite['expiresAt'])}? Your place does not change whatever '
                    'you answer.',
                    style: Words.body(look.title),
                  ),
                  const SizedBox(height: 16),
                  CarePills(
                    pills: [
                      pill('YES', 'Yes, I am coming', PillKind.main),
                      pill('NO', 'No, keep my place', PillKind.quiet),
                    ],
                  ),
                ] else
                  CareSaid(
                    'checkMark',
                    status == 'accepted'
                        ? 'Thank you. We expect you by ${at(widget.invite['eta'] ?? widget.invite['expiresAt'])}. '
                              'Check in at the desk when you arrive.'
                        : 'Understood. Your place is unchanged.',
                    ink: look.title,
                    mark: look.wait,
                  ),
                if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
