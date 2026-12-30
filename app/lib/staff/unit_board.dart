import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../patient/data.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';

/// Read beside the day, and again when the day or the unit turns to another.
class UnitReads extends ChangeNotifier {
  UnitReads(this.store);
  final StaffStore store;
  String? _for;
  LiveRead<List<RosterRow>>? roster;

  /// Messages that failed on the day, and how many came this week.
  LiveRead<int>? failed;
  LiveRead<({int came, int due})>? week;

  void turnTo(String? unit, String date) {
    final to = '$unit $date';
    if (to == _for) return;
    _for = to;
    _drop();
    if (unit == null) return;
    final api = store.api;
    final at = '/clinics/${Uri.encodeComponent(unit)}';
    roster = LiveRead(api, () async {
      final found = await api.get('$at/roster?date=$date');
      return [for (final r in (found['clinicians'] as List? ?? const [])) RosterRow((r as Map).cast())];
    })..addListener(notifyListeners);
    if (date != todayIso()) return;
    failed = LiveRead(api, () async {
      final found = await api.get('$at/messages?day=$date');
      return ((found['counts'] as Map?)?['FAILED'] as num?)?.toInt() ?? 0;
    })..addListener(notifyListeners);
    week = LiveRead(api, () async {
      final found = await api.get('$at/report?week=${mondayOf(date)}');
      int of(String key) => (found[key] as num?)?.toInt() ?? 0;
      return (came: of('attended'), due: of('attended') + of('noShow'));
    })..addListener(notifyListeners);
  }

  void _drop() {
    roster?.dispose();
    failed?.dispose();
    week?.dispose();
    roster = null;
    failed = null;
    week = null;
  }

  @override
  void dispose() {
    _drop();
    super.dispose();
  }
}

/// A unit's day for its manager (web: UnitBoard.tsx): what needs them, who is
/// working and how full their day is, and every visit.
///
/// The day itself is one line under its name. What is in trouble comes first,
/// each a card that opens the matter. Choosing a doctor shows their visits.
class UnitBoard extends StatelessWidget {
  const UnitBoard({super.key, required this.day, required this.reads});
  final StaffDay day;
  final UnitReads reads;

  /// How many doctors at work stand under what needs the manager; the rest are on their own tab.
  static const _atWork = 4;

  bool get _searching => day.words.trim().isNotEmpty;

  String _show(bool beside) {
    if (_searching) return 'visits';
    final wanted = day.show ?? (day.clinician == null ? 'needs' : 'visits');
    return beside && wanted == 'doctors' ? 'needs' : wanted;
  }

  List<RosterRow> get _doctors => reads.roster?.value ?? const [];

  @override
  Widget build(BuildContext context) {
    final visits = day.visits;
    final doctors = _doctors;
    final sum = sumOf(visits, today: day.today);
    final working = atWork(doctors, today: day.today).length;
    return DayPage(
      day: day,
      head: DayHead(
        day: day,
        line: day.live.value == null
            ? ''
            : reads.roster?.value == null
            ? sum
            : '$sum, ${doctors.isEmpty ? 'no doctors yet' : '$working of ${count(doctors.length, 'doctor')} working'}',
        onClinician: (c) => day.go(show: 'visits', clinician: c.id),
      ),
      children: [
        LayoutBuilder(
          builder: (context, box) {
            final beside = box.maxWidth >= besideFrom;
            final main = Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: _main(context, visits, beside),
            );
            if (!beside) return main;
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(flex: 11, child: main),
                const SizedBox(width: 20),
                Expanded(
                  flex: 9,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 12),
                      const CarePart('Doctors'),
                      const SizedBox(height: 14),
                      _doctorCards(),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ],
    );
  }

  Widget _doctorCards() => DoctorCards(
    roster: reads.roster,
    chosen: day.clinician,
    onPick: (id) => id == day.clinician ? day.go(show: 'needs', everyone: true) : day.go(show: 'visits', clinician: id),
  );

  List<Widget> _main(BuildContext context, List<Appointment> visits, bool beside) {
    final show = _show(beside);
    final needs = needsOf(visits, _doctors, failedMessages: reads.failed?.value ?? 0);
    final tab = switch (show) {
      'moves' || 'check' => 'visits',
      _ => show,
    };
    final tabs = [
      ('needs', 'Needs you ${needs.length}'),
      if (!beside) ('doctors', 'Doctors ${_doctors.length}'),
      ('visits', 'Visits ${DeskDay(visits).all.length}'),
    ];
    return [
      if (!_searching) ...[
        CareTabs(
          labels: [for (final t in tabs) t.$2],
          at: tabs.indexWhere((t) => t.$1 == tab),
          onPick: (i) => day.go(show: tabs[i].$1, everyone: true),
        ),
        if (show == 'visits' && day.clinician == null && visits.isNotEmpty) DayCounts(visits, ahead: day.ahead),
        const SizedBox(height: 10),
      ],
      ...switch (tab) {
        'needs' => _needs(context, visits, needs, beside),
        'doctors' => [_doctorCards()],
        _ => _visits(context, visits, show),
      },
    ];
  }

  List<Widget> _needs(BuildContext context, List<Appointment> visits, List<Need> needs, bool beside) {
    final unread =
        reads.roster?.failure != null && reads.roster?.value == null ||
        reads.failed?.failure != null && reads.failed?.value == null;
    final checking = (reads.roster?.loading ?? false) || (reads.failed?.loading ?? false);
    final working = atWork(_doctors, today: day.today);
    final week = reads.week?.value;
    final rows = [
      if (unread)
        OpenRow(
          icon: 'alert',
          title: 'Some checks could not be made',
          line: "The doctors' hours or today's messages could not be read. Press to try again.",
          onTap: () {
            unawaited(reads.roster?.read());
            unawaited(reads.failed?.read());
          },
        ),
      for (final need in needs) _need(context, need),
    ];
    return [
      ..._apart(rows),
      if (rows.isEmpty)
        checking
            ? const CareLoading('Checking the unit')
            : const CareEmpty(
                icon: 'check',
                title: 'Nothing needs you now',
                line: 'Doctors away with patients booked, visits without a time and failed messages appear here.',
              ),
      if (!beside && working.isNotEmpty) ...[
        const SizedBox(height: 20),
        CarePart(
          day.today ? 'Working now' : 'Working that day',
          link: working.length > _atWork ? 'See all ${_doctors.length}' : null,
          onLink: () => day.go(show: 'doctors'),
        ),
        const SizedBox(height: 10),
        ..._apart([
          for (final row in working.take(_atWork))
            OpenRow(
              face: initials(row.given, row.family),
              plain: true,
              title: row.name,
              line: [
                row.visits == 0 ? 'Nobody booked' : count(row.visits, 'visit'),
                ?aheadOf(row, visits, today: day.today),
              ].join(', '),
              onTap: () => day.go(show: 'visits', clinician: row.clinicianId),
            ),
        ]),
      ],
      if (week != null && week.due > 0) ...[
        const SizedBox(height: 20),
        OpenRow(
          icon: 'chart',
          plain: true,
          title: 'This week',
          line: '${week.came} of ${count(week.due, 'patient')} came',
          onTap: () => context.go('/console/reports'),
        ),
      ],
    ];
  }

  Widget _need(BuildContext context, Need need) {
    final n = need.count;
    final who = day.store.directory?.clinician(need.clinicianId)?.name ?? 'A doctor';
    final (icon, title, line) = switch (need.kind) {
      NeedKind.away when need.allDay => (
        'user',
        '$who is away',
        '${count(n, 'patient')} still booked. Move or cancel the ${n == 1 ? 'visit' : 'visits'}.',
      ),
      NeedKind.away => (
        'user',
        '$who is away for part of the day',
        '${count(n, 'patient')} booked inside that time. Move or cancel the ${n == 1 ? 'visit' : 'visits'}.',
      ),
      NeedKind.moves => (
        'calendar',
        n == 1 ? '1 patient needs a new time' : '$n patients need a new time',
        'Choose one for them, or let them do it',
      ),
      NeedKind.check => (
        'clock',
        n == 1 ? '1 visit has no arrival' : '$n visits have no arrival',
        'Say whether they came',
      ),
      NeedKind.messages => (
        'mail',
        '${count(n, 'message')} failed today',
        n == 1 ? 'Phone this patient' : 'Phone these patients',
      ),
    };
    return OpenRow(
      icon: icon,
      title: title,
      line: line,
      onTap: () => switch (need.kind) {
        NeedKind.messages => context.go('/console/messages?show=FAILED'),
        NeedKind.away => day.go(show: 'visits', clinician: need.clinicianId),
        _ => day.go(show: need.kind.name, everyone: true),
      },
    );
  }

  List<Widget> _visits(BuildContext context, List<Appointment> visits, String show) {
    final of = DeskDay(visits);
    final chosen = day.store.directory?.clinician(day.clinician)?.name;
    final theirs = openFirst(visits).where((v) => day.clinician == null || v.clinicianId == day.clinician).toList();
    final listed = _searching
        ? day.matching(theirs)
        : switch (show) {
            'check' => of.check,
            'moves' => of.moves,
            _ => theirs,
          };
    final narrowed =
        chosen ??
        switch (show) {
          'check' => 'Did they come?',
          'moves' => 'New time needed',
          _ => null,
        };
    return [
      if (narrowed != null && !_searching) ...[
        NarrowedTo(
          narrowed,
          every: 'Show every visit',
          onClear: () => day.go(show: 'visits', everyone: true),
        ),
        const SizedBox(height: 10),
      ],
      if (listed.isNotEmpty)
        PagedDay(
          key: ValueKey((day.date, show, day.clinician, day.words)),
          visits: listed,
          card: (visit) {
            final group = groupOf(visit);
            return DayVisit(
              visit: visit,
              name: day.nameOf(visit),
              detail: [
                // One doctor's visits name them once, over the list.
                if (chosen == null) placeOrDoctor(day.store, visit),
                day.store.directory?.type(visit.typeId)?.name,
              ],
              standing: group == DeskGroup.check ? null : standingOf(visit, today: day.today),
              busy: day.busy,
              onOpen: () => openVisit(context, visit),
              act: day.today && group == DeskGroup.due && visit.state != 'DISRUPTED' ? 'Arrived' : null,
              onAct: () => unawaited(day.record(context, visit, DayAction.arrive)),
              onAnswer: group == DeskGroup.check
                  ? (came) => unawaited(day.record(context, visit, came ? DayAction.arrive : DayAction.missed))
                  : null,
            );
          },
        )
      else if (_searching)
        NoMatch(day.words)
      else if (show == 'check')
        const CareEmpty(
          icon: 'check',
          title: 'Nothing left to check',
          line: 'Visits that end with no arrival recorded are asked about here.',
        )
      else if (show == 'moves')
        const CareEmpty(
          icon: 'check',
          title: 'Nobody needs a new time',
          line: 'Patients whose time is taken away appear here until they have another.',
        )
      else if (chosen != null)
        CareEmpty(
          icon: 'user',
          title: 'Nobody is booked with $chosen on this day',
          line: 'Visits booked with them on this day will be listed here.',
        )
      else
        CareEmpty(
          icon: 'calendar',
          title: nobodyOn(day),
          line: 'Each person booked appears here with their time, their doctor and a button to mark them as arrived.',
          action: 'Book a visit',
          onAction: () => context.go('/console/patients'),
        ),
    ];
  }

  static List<Widget> _apart(List<Widget> rows) => [
    for (final (i, row) in rows.indexed) ...[if (i > 0) const SizedBox(height: 10), Rise(index: i, child: row)],
  ];
}

/// The unit's doctors in the roster's order: working first, then later, then away.
class DoctorCards extends StatelessWidget {
  const DoctorCards({super.key, required this.roster, required this.chosen, required this.onPick});
  final LiveRead<List<RosterRow>>? roster;
  final String? chosen;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) {
    final rows = roster?.value;
    if (rows == null) {
      return roster?.failure == null
          ? const CareLoading('Loading the doctors')
          : CareEmpty(
              icon: 'user',
              title: 'The doctors could not be loaded',
              line: 'Check your connection and try again.',
              action: 'Try again',
              onAction: roster?.again,
            );
    }
    if (rows.isEmpty) {
      return const CareEmpty(
        icon: 'user',
        title: 'No doctors in this unit yet',
        line: 'An administrator adds them in Staff accounts. Their hours and visits then appear here.',
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, row) in rows.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(
            index: i < 6 ? i : 6,
            child: DoctorCard(row: row, on: row.clinicianId == chosen, onTap: () => onPick(row.clinicianId)),
          ),
        ],
      ],
    );
  }
}

/// One doctor's day: how they stand, their hours, and how full it is.
class DoctorCard extends StatelessWidget {
  const DoctorCard({super.key, required this.row, required this.on, required this.onTap});
  final RosterRow row;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final off = row.status == 'OFF' || row.status == 'LEAVE';
    return LoadCard(
      face: initials(row.given, row.family),
      name: row.name,
      line: row.specialty,
      standing: RosterRow.said(row.status),
      left: off || row.startsAt == null ? 'Not working' : '${row.startsAt} to ${row.endsAt}',
      right: count(row.visits, 'visit'),
      share: row.load,
      shareLabel: "How full ${row.name}'s day is",
      quiet: off,
      on: on,
      onTap: onTap,
    );
  }
}
