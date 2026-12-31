import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';
import 'density_rules.dart' show Range;
import 'range_menu.dart';
import 'week_rules.dart';

/// The week (web: WeekView.tsx on a phone, FR-STF-01): each day with its first
/// visits, the day opening for the rest, and how full each clinician is.
class StaffWeekScreen extends StatefulWidget {
  const StaffWeekScreen({super.key, required this.store, this.date, this.clinician});
  final StaffStore store;
  final String? date;
  final String? clinician;

  @override
  State<StaffWeekScreen> createState() => _StaffWeekScreenState();
}

class _StaffWeekScreenState extends State<StaffWeekScreen> {
  /// Visits listed for one day before it leads to the day itself.
  static const _dayCards = 6;

  StaffStore get store => widget.store;
  late String date = widget.date ?? todayIso();
  late String? clinician = widget.clinician;
  late int revision = store.revision;
  late final live = LiveRead<Schedule>(store.api, () => store.schedule(monday, to: ClinicClock.shiftDate(monday, 6)));
  final search = TextEditingController();
  bool searching = false;
  bool people = false;

  /// Clinicians with nobody booked are folded away until asked for.
  bool everyone = false;

  String get monday => mondayOf(date);
  bool get thisWeek => monday == mondayOf(todayIso());
  bool get own => store.ownCalendar;
  String get words => search.text.trim();

  @override
  void initState() {
    super.initState();
    live.addListener(_drawn);
    store.addListener(_changed);
  }

  void _drawn() => setState(() {});

  void _changed() {
    if (store.revision != revision) {
      revision = store.revision;
      unawaited(live.read());
    }
    _drawn();
  }

  @override
  void dispose() {
    store.removeListener(_changed);
    live.dispose();
    search.dispose();
    super.dispose();
  }

  void _go(String to) {
    final other = mondayOf(to) != monday;
    setState(() => date = to);
    if (other) live.again();
  }

  void _pick(String? id) => setState(() {
    clinician = id;
    people = false;
    searching = false;
    search.clear();
  });

  String _dayAt(String day) => Range.day.at(day, clinician: own ? null : clinician);

  Future<void> _pickDay() async {
    final picked = await pickCareDate(
      context,
      value: date,
      first: ClinicClock.shiftDate(todayIso(), -730),
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: tr('Pick a week'),
    );
    if (picked != null) _go(picked);
  }

  /// "29 Dec to 4 Jan", with the year where it is another.
  String get _dates {
    final (from, to) = (DateTime.parse(monday), DateTime.parse(ClinicClock.shiftDate(monday, 6)));
    String month(DateTime day) => ClinicClock.monthYear(day.add(const Duration(hours: 11))).substring(0, 3);
    final first = month(from) == month(to) ? '${from.day}' : '${from.day} ${month(from)}';
    final year = to.year == DateTime.parse(todayIso()).year || thisWeek ? '' : ' ${to.year}';
    return tr('{0} to {1} {2}{3}', [first, to.day, month(to), year]);
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final dir = store.directory;
    final week = live.value;
    final units = [
      for (final u in dir?.clinics ?? const <Clinic>[])
        if (u.id == store.clinicId) u,
    ];
    // An old procedure request never had a time (ADR 0026), so it is on no day.
    final all = [
      for (final v in week?.appointments ?? const <Appointment>[])
        if (v.state != 'REQUESTED') v,
    ];
    final theirs = [
      for (final v in all)
        if (own || clinician == null || v.clinicianId == clinician) v,
    ];
    final clinicians = [
      for (final c in store.clinicians)
        if (!own || c.id == store.me.staffId) c,
    ];
    final loads = loadsOf(clinicians, all, dir?.clinics ?? const [], monday);
    final n = tally(theirs);
    final line = [
      if (thisWeek) _dates,
      if (week != null && theirs.isNotEmpty) ...[
        n.booked > 0 ? tr('{0} booked', [count(n.booked, 'visit')]) : tr('Every visit was cancelled'),
        if (n.booked > 0 && n.cancelled > 0) tr('{0} cancelled', [n.cancelled]),
      ],
    ].join(', ');
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;

    final head = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        StaffTop(
          thisWeek ? tr('This week') : _dates,
          line: line,
          tools: [
            if (!own)
              CareIconButton(
                searching ? 'close' : 'search',
                label: searching ? tr('Close the search') : tr('Search'),
                fill: look.card,
                onTap: () => setState(() {
                  search.clear();
                  searching = !searching;
                }),
              ),
            CareIconButton('calendar', label: tr('Pick a week'), fill: look.card, onTap: () => unawaited(_pickDay())),
          ],
          links: [
            if (!thisWeek) CareLink(tr('This week'), onTap: () => _go(todayIso())),
            RangeMenu(Range.week, date: date, clinician: own ? null : clinician),
          ],
        ),
        if (searching) ...[
          const SizedBox(height: 6),
          SearchSuggest(
            controller: search,
            autofocus: true,
            placeholder: tr('Patient, clinician or reference'),
            onChanged: (_) => setState(() => people = false),
            groups: [
              SuggestionGroup(
                id: 'clinicians',
                label: tr('Clinicians'),
                icon: 'user',
                items: [
                  for (final c in clinicians)
                    Suggestion(
                      id: c.id,
                      label: c.name,
                      match: [c.givenName, c.familyName].nonNulls.join(' '),
                      hint: tr('Show only their visits'),
                      onPick: () => _pick(c.id),
                    ),
                ],
              ),
            ],
          ),
        ],
        const SizedBox(height: 10),
        DayTiles(date: date, onPick: _go),
        const SizedBox(height: 14),
      ],
    );

    return RefreshIndicator(
      color: look.next,
      onRefresh: live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          head,
          if (week == null)
            live.failure == null
                ? CareLoading(tr('Loading the week'), height: 300)
                : CareEmpty(
                    icon: 'calendar',
                    title: tr('The week could not be loaded'),
                    line: tr('Check your connection and try again.'),
                    action: tr('Try again'),
                    onAction: live.again,
                  )
          else
            LayoutBuilder(
              builder: (context, box) {
                final beside = box.maxWidth >= besideFrom && all.isNotEmpty;
                Widget column(List<Widget> children) =>
                    Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
                final calendar = _calendar(week, theirs, units);
                final load = own
                    ? [
                        if (loads.isNotEmpty && all.isNotEmpty)
                          HowFull(
                            title: tr('How full your week is'),
                            words: loads.first.share == null
                                ? hoursText(loads.first.minutes)
                                : '${(loads.first.share! * 100).round()}%',
                            basis: tr("Time booked, out of the unit's opening hours"),
                            share: loads.first.share,
                          ),
                      ]
                    : _people(loads, titled: beside);
                if (beside) {
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(flex: 11, child: column(calendar)),
                      const SizedBox(width: 20),
                      Expanded(flex: 9, child: column(load)),
                    ],
                  );
                }
                // The visits come first, and how full the reader's own week is after them.
                if (own) return column([...calendar, const SizedBox(height: 20), ...load]);
                return column([
                  if (all.isNotEmpty && words.isEmpty) ...[
                    CareTabs(
                      labels: [tr('Visits'), tr('Clinicians')],
                      at: people ? 1 : 0,
                      onPick: (i) => setState(() => people = i == 1),
                    ),
                    const SizedBox(height: 12),
                  ],
                  ...(people ? load : calendar),
                ]);
              },
            ),
        ],
      ),
    );
  }

  List<Widget> _calendar(Schedule week, List<Appointment> theirs, List<Clinic> units) {
    final look = context.look;
    final dir = store.directory;
    final name = own ? null : dir?.clinician(clinician)?.name;
    final shown = words.isEmpty
        ? theirs
        : [
            for (final v in theirs)
              if (rank(
                    [
                      week.nameOf(v),
                      v.reference,
                      dir?.clinician(v.clinicianId)?.name,
                      dir?.type(v.typeId)?.name,
                    ].nonNulls.join(' '),
                    words,
                  ) >
                  0)
                v,
          ];
    final narrowed = [
      if (name != null) ...[NarrowedTo(name, onClear: () => _pick(null)), const SizedBox(height: 14)],
    ];
    if (shown.isEmpty) {
      return [
        ...narrowed,
        if (words.isNotEmpty)
          CareEmpty(
            icon: 'search',
            title: tr('No visit this week matches "{0}"', [words]),
            line: tr('They may be booked in another week.'),
            action: tr('Clear the search'),
            onAction: () => setState(search.clear),
          )
        else if (name != null)
          CareEmpty(
            icon: 'user',
            title: tr('Nobody is booked with {0} this week', [name]),
            line: tr('Their visits appear here once patients book with them.'),
            action: tr('Show every clinician'),
            onAction: () => _pick(null),
          )
        else if (own)
          CareEmpty(
            icon: 'calendar',
            title: tr('Nobody is booked with you this week'),
            line: tr(
              'Visits booked with you appear here on their day. '
              'Patients can book only in the hours you are available.',
            ),
            action: tr('See your hours'),
            onAction: () => context.go('/console/availability'),
          )
        else
          CareEmpty(
            icon: 'calendar',
            title: tr('Nobody is booked this week'),
            line: tr('Each visit appears here on its day and at its hour, and how full each clinician is.'),
            action: tr('Book a visit'),
            onAction: () => context.go('/console/patients'),
          ),
      ];
    }
    final all = words.isNotEmpty;
    final days = daysOf(monday, theirs, units, date);
    List<Appointment> on(String day) =>
        shown.where((v) => dateOf(v) == day).toList()..sort((a, b) => a.startAt.compareTo(b.startAt));
    final earlier = [
      if (!all)
        for (final day in days)
          if (day.compareTo(date) < 0) ...on(day),
    ];
    final (today, tomorrow) = (todayIso(), ClinicClock.shiftDate(todayIso(), 1));
    return [
      ...narrowed,
      if (earlier.isNotEmpty) ...[
        CareRow(
          icon: 'calendar',
          title: tr('Earlier this week'),
          detail: count(tally(earlier).booked, 'visit'),
          onTap: () => _go(monday),
        ),
        const SizedBox(height: 20),
      ],
      for (final (i, day) in days.where((d) => all ? on(d).isNotEmpty : d.compareTo(date) >= 0).indexed) ...[
        if (i > 0) const SizedBox(height: 22),
        Rise(
          key: ValueKey(day),
          index: i < 5 ? i : 5,
          child: () {
            final mine = on(day);
            final cards = all ? mine : mine.take(_dayCards).toList();
            final booked = tally(mine).booked;
            final called = ClinicClock.day(ClinicClock.onDate(day));
            final said = mine.isEmpty ? tr('Nobody is booked') : count(booked, 'visit');
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Pressable(
                  onTap: () => context.go(_dayAt(day)),
                  radius: 16,
                  ink: look.next,
                  semanticLabel: tr('{0}, {1}. Open the day', [called, said]),
                  builder: (context, _) => ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              day == today
                                  ? tr('Today, {0}', [called])
                                  : day == tomorrow
                                  ? tr('Tomorrow, {0}', [called])
                                  : called,
                              style: Words.name(look.title, weight: 700),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Text(said, style: Words.detail(look.detail)),
                          const SizedBox(width: 8),
                          AtriaIcon('chevronRight', size: 18, color: look.detail),
                        ],
                      ),
                    ),
                  ),
                ),
                for (final visit in cards) ...[
                  const SizedBox(height: 10),
                  DayVisit(
                    visit: visit,
                    name: week.nameOf(visit),
                    detail: _detail(visit, one: name != null),
                    standing: standingOf(visit, today: day == today, own: own),
                    onOpen: () => openVisit(context, visit),
                  ),
                ],
                if (mine.length > cards.length)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: CareLink(
                        tr('{0}, see the whole day', [count(mine.length - cards.length, 'more visit')]),
                        onTap: () => context.go(_dayAt(day)),
                      ),
                    ),
                  ),
              ],
            );
          }(),
        ),
      ],
    ];
  }

  /// One clinician's week names them once, over the list.
  List<String?> _detail(Appointment visit, {required bool one}) {
    final dir = store.directory;
    final who = placeOrDoctor(store, visit, own: own);
    final type = dir?.type(visit.typeId)?.name;
    return one ? [type] : [who, type];
  }

  List<Widget> _people(List<WeekLoad> loads, {required bool titled}) {
    final look = context.look;
    if (loads.isEmpty) {
      return [
        CareEmpty(
          icon: 'user',
          title: tr('No clinicians in this unit yet'),
          line: tr('Once they are added in Staff accounts, how full their week is appears here.'),
        ),
      ];
    }
    final booked = loads.where((l) => l.visits > 0 || l.clinician.id == clinician).toList();
    final free = loads.length - booked.length;
    final shown = everyone ? loads : booked;
    return [
      if (titled) ...[const SizedBox(height: 10), CarePart(tr('Clinicians'))],
      Padding(
        padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
        child: Text(tr("Time booked, out of the unit's opening hours"), style: Words.detail(look.detail)),
      ),
      for (final (i, load) in shown.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        Rise(
          key: ValueKey(load.clinician.id),
          index: i < 6 ? i : 6,
          child: LoadCard(
            face: initials(load.clinician.givenName, load.clinician.familyName),
            name: load.clinician.name,
            line: load.clinician.specialty,
            left: load.visits == 0 ? tr('Nobody is booked') : count(load.visits, 'visit'),
            right: load.share == null ? hoursText(load.minutes) : '${(load.share! * 100).round()}%',
            share: load.share,
            shareLabel: tr("How full {0}'s week is", [load.clinician.name]),
            quiet: load.visits == 0,
            on: load.clinician.id == clinician,
            onTap: () => _pick(load.clinician.id == clinician ? null : load.clinician.id),
          ),
        ),
      ],
      if (free > 0 && !everyone) ...[
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: CarePill(
            tr('{0} more with nobody booked', [free]),
            kind: PillKind.soft,
            onTap: () => setState(() => everyone = true),
          ),
        ),
      ],
    ];
  }
}

/// How full a stretch of the schedule is, in a figure and a bar, and on what basis.
class HowFull extends StatelessWidget {
  const HowFull({super.key, required this.title, required this.words, required this.basis, this.share});
  final String title;

  /// The share, or the hours where the unit has none to measure them against.
  final String words;
  final String basis;
  final double? share;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Rise(
      child: CareCard(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(header: true, child: Text(title, style: Words.name(look.title, weight: 700))),
            const SizedBox(height: 6),
            Text(words, style: Words.title(look.title)),
            const SizedBox(height: 2),
            Text(basis, style: Words.detail(look.detail)),
            if (share case final double share) ...[const SizedBox(height: 14), LoadBar(share, label: title)],
          ],
        ),
      ),
    );
  }
}
