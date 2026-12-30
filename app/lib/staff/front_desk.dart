import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/widgets.dart';
import 'day.dart';
import 'day_rules.dart';

/// The receptionist's day: who is still to come, who is here, and who never
/// showed (web: FrontDesk.tsx, FR-STF-01 and FR-STF-02).
///
/// One card is blue: the next arrival, or beside a list on a wide screen the
/// visit chosen from it, while there is something to record about it. What is
/// left to settle is one line over it. The rest are cards with one button.
class FrontDesk extends StatelessWidget {
  const FrontDesk({super.key, required this.day, this.payments = 0});
  final StaffDay day;

  /// The mobile payments nobody has answered for (ADR 0035).
  final int payments;

  static List<(String, String)> get _tabs => [
    ('due', tr('To arrive')),
    ('here', tr('Here')),
    ('check', tr('Did they come?')),
    ('all', tr('All')),
  ];

  @override
  Widget build(BuildContext context) {
    final store = day.store;
    final chosen = store.directory?.clinician(day.clinician);
    final theirs = day.visits.where((v) => day.clinician == null || v.clinicianId == day.clinician).toList();
    return DayPage(
      day: day,
      head: DayHead(
        day: day,
        onClinician: (c) => day.go(clinician: c.id),
      ),
      children: [
        if (theirs.isEmpty)
          _NoVisits(day: day, clinician: chosen?.name)
        else
          DayColumns(
            front: (beside) => _front(context, theirs, beside: beside),
            list: (beside) => _list(context, theirs, chosen?.name, beside: beside),
          ),
      ],
    );
  }

  bool get _searching => day.words.trim().isNotEmpty;

  /// Another day is only looked up, so it has one list; today opens on who is to come.
  String get _show => !day.today ? 'all' : day.show ?? 'due';

  /// The visit on the strong card: the next arrival. Beside the list it is the
  /// one chosen there, and with nobody left to come the first of the list.
  Appointment? _of(DeskDay of, {required bool beside}) {
    if (beside) {
      return of.all.where((v) => v.id == day.open).firstOrNull ??
          (day.today && !_searching && _show != 'check' && _show != 'here' ? of.next : null) ??
          _listed(of, beside: beside).firstOrNull;
    }
    return day.today && !_searching && _show != 'check' ? of.next : null;
  }

  List<Appointment> _listed(DeskDay of, {required bool beside}) {
    if (_searching) return day.matching(of.all);
    return switch (_show) {
      // The one on the card over the list is not said twice.
      'due' => beside ? of.due : of.due.where((v) => v != of.next).toList(),
      'here' => of.here,
      'check' => of.check,
      _ => of.all,
    };
  }

  List<Widget> _front(BuildContext context, List<Appointment> theirs, {required bool beside}) {
    final of = DeskDay(theirs);
    final visit = _of(of, beside: beside);
    return [
      if (!beside) ..._unsettled(context, of),
      if (visit != null) ...[
        Rise(
          key: ValueKey(visit.id),
          child: NowCard(
            day: day,
            visit: visit,
            what: _what(of, visit),
            pills: switch (groupOf(visit)) {
              DeskGroup.check => cameOrNot(context, day, visit),
              DeskGroup.due when day.today && visit.state != 'DISRUPTED' => [
                recordPill(context, day, visit, tr('Arrived'), DayAction.arrive),
              ],
              _ => const [],
            },
          ),
        ),
        if (beside) ...[const SizedBox(height: 14), DayFacts(day: day, visit: visit)],
      ],
    ];
  }

  String _what(DeskDay of, Appointment visit) {
    final time = ClinicClock.time(visit.startAt);
    if (groupOf(visit) == DeskGroup.check) return tr('No arrival recorded, {0}', [time]);
    if (day.today && visit == of.next) {
      final late = minutesLate(visit);
      return late > 0 ? tr('Next to arrive, {0}, {1} min late', [time, late]) : tr('Next to arrive, {0}', [time]);
    }
    return '${standingOf(visit, today: day.today)?.text ?? tr('Expected')}, $time';
  }

  /// Payments to look into and arrivals never recorded, in one line. With both it asks which.
  List<Widget> _unsettled(BuildContext context, DeskDay of) {
    if (!day.today || _searching) return const [];
    final arrivals = _show == 'check' ? 0 : of.check.length;
    if (arrivals == 0 && payments == 0) return const [];
    void toArrivals() => day.go(show: 'check');
    void toPayments() => context.go('/console/payments');
    final said = [
      if (payments > 0) count(payments, 'payment'),
      if (arrivals > 0) count(arrivals, 'arrival'),
    ].join(tr(' and '));
    return [
      SettleLine(
        tr('{0} to settle', [said]),
        onTap: payments == 0
            ? toArrivals
            : arrivals == 0
            ? toPayments
            : () => unawaited(
                pickAction(
                  context,
                  tr('What to settle'),
                  icon: 'alert',
                  line: tr('Both can wait, but not past today.'),
                  [
                    (icon: 'wallet', label: tr('{0} to look into', [count(payments, 'payment')]), run: toPayments),
                    (icon: 'clock', label: tr('{0} to settle', [count(arrivals, 'arrival')]), run: toArrivals),
                  ],
                ),
              ),
      ),
      const SizedBox(height: 14),
    ];
  }

  List<Widget> _list(BuildContext context, List<Appointment> theirs, String? clinician, {required bool beside}) {
    final of = DeskDay(theirs);
    final listed = _listed(of, beside: beside);
    final front = _of(of, beside: beside);
    final tabs = [
      for (final t in _tabs)
        if (t.$1 != 'check' || _show == 'check') t,
    ];
    int size(String id) => switch (id) {
      'due' => of.due.length,
      'here' => of.here.length,
      'check' => of.check.length,
      _ => of.all.length,
    };
    return [
      if (beside) ..._unsettled(context, of),
      if (!_searching) ...[
        if (day.today)
          CareTabs(
            labels: [for (final (id, label) in tabs) '$label ${size(id)}'],
            at: tabs.indexWhere((t) => t.$1 == _show),
            onPick: (i) => day.go(show: tabs[i].$1),
          ),
        if (_show == 'all') DayCounts(theirs, ahead: day.ahead),
        const SizedBox(height: 8),
        if (clinician != null) ...[
          NarrowedTo(clinician, onClear: () => day.go(show: day.show, everyone: true)),
          const SizedBox(height: 10),
        ],
      ],
      if (listed.isNotEmpty)
        PagedDay(
          key: ValueKey((day.date, _show, day.clinician, day.words)),
          visits: listed,
          card: (visit) => DayVisit(
            visit: visit,
            name: day.nameOf(visit),
            detail: [
              // One doctor's day names them once, over the list.
              if (clinician == null) placeOrDoctor(day.store, visit),
              day.store.directory?.type(visit.typeId)?.name,
            ],
            // Where both answers stand on the card, they ask the question.
            standing: groupOf(visit) == DeskGroup.check && !beside ? null : standingOf(visit, today: day.today),
            on: beside && visit == front,
            busy: day.busy,
            onOpen: () => beside ? day.pick(visit) : openVisit(context, visit),
            // One without a time is opened to be given one, not marked as here.
            act: day.today && groupOf(visit) == DeskGroup.due && visit.state != 'DISRUPTED' ? tr('Arrived') : null,
            onAct: () => unawaited(day.record(context, visit, DayAction.arrive)),
            onAnswer: groupOf(visit) == DeskGroup.check && !beside
                ? (came) => unawaited(day.record(context, visit, came ? DayAction.arrive : DayAction.missed))
                : null,
          ),
        )
      else if (_searching)
        NoMatch(day.words)
      else if (_show == 'due' && front != null)
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          child: Text(
            tr('Nobody else is expected after {0}.', [day.nameOf(front)]),
            style: Words.body(context.look.detail),
          ),
        )
      else
        switch (_show) {
          'here' => CareEmpty(
            icon: 'users',
            title: tr('Nobody is waiting'),
            line: tr('People you mark as arrived stay here until they have been seen.'),
          ),
          'check' => CareEmpty(
            icon: 'check',
            title: tr('Nothing left to check'),
            line: tr('Visits that end with no arrival recorded are asked about here.'),
          ),
          _ => CareEmpty(
            icon: 'check',
            title: tr('Nobody else is expected today'),
            line: of.check.isEmpty
                ? tr('Everyone booked has arrived, been seen or cancelled.')
                : tr('{0} ended with no arrival recorded.', [count(of.check.length, 'visit')]),
            action: of.check.isEmpty ? null : tr('Check them'),
            onAction: () => day.go(show: 'check'),
          ),
        },
    ];
  }
}

/// A day with nobody booked: what this page will hold, and how to fill it.
class _NoVisits extends StatelessWidget {
  const _NoVisits({required this.day, required this.clinician});
  final StaffDay day;
  final String? clinician;

  @override
  Widget build(BuildContext context) => CareEmpty(
    icon: 'calendar',
    title: clinician != null ? tr('Nobody is booked with {0} on this day', [clinician]) : nobodyOn(day),
    line: tr('Each person booked appears here with their time, their doctor and a button to mark them as arrived.'),
    action: clinician != null ? tr('Show every clinician') : tr('Book a visit'),
    onAction: () => clinician != null ? day.go(everyone: true) : context.go('/console/patients'),
  );
}
