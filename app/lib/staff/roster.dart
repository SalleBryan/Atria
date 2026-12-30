import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_lane.dart';
import 'day_rules.dart';
import 'hours_rules.dart';

/// From this many doctors a search is worth its place.
const _searchFrom = 6;
const _rows = 50;

/// The unit's doctors on a day (FR-STF-08; web: Roster.tsx): who works, when,
/// and how full each day is. Each is a card with their day drawn on it, all to
/// the same hours, so a gap in the unit shows as a gap on the page. The one
/// chosen opens beside the list where there is room, and in a sheet elsewhere.
class RosterScreen extends StatefulWidget {
  const RosterScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<RosterScreen> createState() => _RosterScreenState();
}

class _RosterScreenState extends State<RosterScreen> {
  StaffStore get store => widget.store;
  String date = todayIso();
  late final LiveRead<List<RosterRow>> live = LiveRead(store.api, _read)..addListener(_drawn);
  final words = TextEditingController();
  Attendance show = Attendance.all;
  String? chosen;
  int page = 0;

  Future<List<RosterRow>> _read() async {
    final found = await store.api.get('/clinics/${Uri.encodeComponent(store.clinicId ?? '')}/roster?date=$date');
    return [for (final r in (found['clinicians'] as List? ?? const [])) RosterRow((r as Map).cast())];
  }

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    // Read from the first frame, not from the first look at it.
    live;
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    live.dispose();
    words.dispose();
    super.dispose();
  }

  bool get today => date == todayIso();
  bool get past => date.compareTo(todayIso()) < 0;

  void _go(String to) {
    if (to == date) return;
    setState(() {
      date = to;
      show = Attendance.all;
      page = 0;
    });
    live.again();
  }

  Future<void> _pickDay() async {
    final picked = await pickCareDate(
      context,
      value: date,
      first: ClinicClock.shiftDate(todayIso(), -730),
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: tr('Pick a day'),
    );
    if (picked != null) _go(picked);
  }

  void _show(Attendance which) => setState(() {
    show = which;
    page = 0;
  });

  void _clear() {
    words.clear();
    setState(() => page = 0);
  }

  bool get _books => store.books && store.booksDoctors && !past;

  void _book(RosterRow row) =>
      unawaited(context.push('/console/book?clinician=${Uri.encodeComponent(row.clinicianId)}'));

  void _seeDay(RosterRow row) =>
      context.go(Uri(path: '/console', queryParameters: {'date': date, 'clinician': row.clinicianId}).toString());

  Future<void> _open(RosterRow row) async {
    final act = await showCareSheet<VoidCallback>(
      context,
      builder: (sheet) => CareSheet(
        icon: 'stethoscope',
        title: row.name,
        line: row.specialty ?? tr('Their day'),
        pills: [
          CarePill(
            tr('See their visits'),
            kind: _books ? PillKind.soft : PillKind.main,
            onTap: () => Navigator.of(sheet).pop(() => _seeDay(row)),
          ),
          if (_books) CarePill(tr('Book a visit'), onTap: () => Navigator.of(sheet).pop(() => _book(row))),
        ],
        children: [CareFacts(title: _dayName, facts: _facts(row, whole: true))],
      ),
    );
    if (mounted) act?.call();
  }

  String get _dayName => today ? tr('Today') : ClinicClock.day(ClinicClock.onDate(date));

  /// What the card has not said; with [whole], the status and hours too.
  List<(String, String)> _facts(RosterRow row, {bool whole = false}) {
    final off = offLines(row);
    final free = row.workingMinutes - row.bookedMinutes;
    return [
      if (whole) ...[(tr('Status'), _said(row).$1), (tr('Hours'), hoursOf(row))],
      if (off.isNotEmpty) (tr('Time off'), off.join(', ')),
      if (!row.allDayOff || row.visits > 0) (tr('Visits'), '${row.visits}'),
      if (row.workingMinutes > 0) ...[
        (tr('Booked'), tr('{0} of {1}', [spell(row.bookedMinutes), spell(row.workingMinutes)])),
        (tr('Not booked'), free > 0 ? spell(free) : tr('None left')),
      ],
    ];
  }

  (String, Tone) _said(RosterRow row) =>
      past && row.status == 'SCHEDULED' ? (tr('Worked'), Tone.neutral) : RosterRow.said(row.status);

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final rows = live.value;
    final line = rows == null ? null : rosterLine(rows, today: today, past: past);
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          StaffTop(
            tr('Roster'),
            line: line,
            tools: [
              CareIconButton(
                'calendar',
                label: tr('Pick a day'),
                fill: context.look.card,
                onTap: () => unawaited(_pickDay()),
              ),
            ],
            links: [if (!today) CareLink(tr('Today'), onTap: () => _go(todayIso()))],
          ),
          const SizedBox(height: 10),
          DayTiles(date: date, onPick: _go),
          if ((rows?.length ?? 0) >= _searchFrom) ...[
            const SizedBox(height: 12),
            SearchSuggest(
              controller: words,
              placeholder: tr('Name or specialty'),
              onChanged: (_) => setState(() => page = 0),
              groups: const [],
            ),
          ],
          const SizedBox(height: 14),
          if (rows == null)
            live.failure == null
                ? CareLoading(tr('Loading the roster'), height: 300)
                : CareEmpty(
                    icon: 'stethoscope',
                    title: tr('The roster could not be loaded'),
                    line: tr('Check your connection and try again.'),
                    action: tr('Try again'),
                    onAction: live.again,
                  )
          else if (rows.isEmpty)
            CareEmpty(
              icon: 'stethoscope',
              title: tr('No doctors in this unit yet'),
              line: tr('An administrator adds them in Staff accounts. Their hours and visits then appear here.'),
            )
          else if (line == null && words.text.trim().isEmpty && show != Attendance.away)
            ..._nobody(rows)
          else
            _list(rows),
        ],
      ),
    );
  }

  List<Widget> _nobody(List<RosterRow> rows) {
    final next = ClinicClock.shiftDate(date, 1);
    return [
      CareEmpty(
        icon: 'calendar',
        title: tr('Nobody {0} on {1}', [past ? tr('worked') : tr('works'), ClinicClock.long(ClinicClock.onDate(date))]),
        line: rows.length == 1
            ? tr("The unit's doctor is off or on leave.")
            : tr('All {0} doctors are off or on leave.', [rows.length]),
        action: tr('See {0}', [ClinicClock.day(ClinicClock.onDate(next))]),
        onAction: () => _go(next),
      ),
      const SizedBox(height: 10),
      CarePill(tr('See who is away'), kind: PillKind.soft, onTap: () => _show(Attendance.away)),
    ];
  }

  Widget _list(List<RosterRow> rows) {
    final asked = words.text.trim();
    final listed = asked.isEmpty
        ? attending(rows, show)
        : rows.where((r) => rank('${r.name} ${r.specialty ?? ''}', asked) > 0).toList();
    final pages = Pages(listed, _rows, page);
    final span = spanOf(rows);
    final away = attending(rows, Attendance.away).isNotEmpty;
    return DayColumns(
      front: (beside) {
        final row = listed.where((r) => r.clinicianId == chosen).firstOrNull ?? listed.firstOrNull;
        if (!beside || row == null) return const [];
        final facts = _facts(row);
        return [
          CareStatement(
            eyebrow: _said(row).$1,
            title: row.name,
            standing: row.allDayOff ? Standing.off : Standing.on,
            facts: [
              Text(
                [row.specialty, hoursOf(row)].nonNulls.join(' · '),
                style: Words.body(row.allDayOff ? context.look.detail : quietOnStatement),
              ),
            ],
            actions: [
              Expanded(
                child: CarePills(
                  pills: [
                    CarePill(
                      tr('See their visits'),
                      kind: row.allDayOff ? PillKind.soft : (_books ? PillKind.quietOnStatement : PillKind.onStatement),
                      onTap: () => _seeDay(row),
                    ),
                    if (_books)
                      CarePill(
                        tr('Book a visit'),
                        kind: row.allDayOff ? PillKind.main : PillKind.onStatement,
                        onTap: () => _book(row),
                      ),
                  ],
                ),
              ),
            ],
          ),
          if (facts.isNotEmpty) ...[const SizedBox(height: 14), CareFacts(title: _dayName, facts: facts)],
        ];
      },
      list: (beside) => [
        if (asked.isEmpty && (away || show != Attendance.all)) ...[
          CareTabs(
            labels: [
              for (final which in Attendance.values)
                '${switch (which) {
                  Attendance.all => tr('Everyone'),
                  Attendance.working => tr('Working'),
                  Attendance.away => tr('Away'),
                }} ${attending(rows, which).length}',
            ],
            at: show.index,
            onPick: (i) => _show(Attendance.values[i]),
          ),
          const SizedBox(height: 14),
        ],
        if (listed.isEmpty) _none(asked),
        if (listed.isNotEmpty && span != null && context.isTablet && show != Attendance.away)
          Padding(padding: const EdgeInsets.fromLTRB(16, 0, 18, 6), child: LaneHours(span)),
        for (final (i, row) in pages.shown.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(
            key: ValueKey('$date ${row.clinicianId}'),
            index: i < 6 ? i : 6,
            child: _DoctorDay(
              row: row,
              said: _said(row),
              span: span,
              now: today,
              on: beside && row == (listed.where((r) => r.clinicianId == chosen).firstOrNull ?? listed.firstOrNull),
              onTap: () => beside ? setState(() => chosen = row.clinicianId) : unawaited(_open(row)),
            ),
          ),
        ],
        if (pages.pages > 1)
          Pager.of(
            pages,
            noun: 'doctors',
            onPrevious: () => setState(() => page = pages.page - 1),
            onNext: () => setState(() => page = pages.page + 1),
          ),
      ],
    );
  }

  Widget _none(String asked) {
    if (asked.isNotEmpty) {
      return CareEmpty(
        icon: 'search',
        title: tr('No doctor matches "{0}"', [asked]),
        line: tr('Check the spelling, or search by specialty.'),
        action: tr('Show every doctor'),
        onAction: _clear,
      );
    }
    final away = show == Attendance.away;
    return CareEmpty(
      icon: 'stethoscope',
      title: away ? tr('Nobody is away') : tr('Nobody works this day'),
      line: away
          ? tr('Doctors who are off or on leave this day appear here.')
          : tr('Doctors with hours on this day appear here.'),
      action: tr('Show every doctor'),
      onAction: () => _show(Attendance.all),
    );
  }
}

/// One doctor's day: how they stand, their hours drawn beside the others', and
/// how much of it is booked.
class _DoctorDay extends StatelessWidget {
  const _DoctorDay({
    required this.row,
    required this.said,
    required this.span,
    required this.now,
    required this.on,
    required this.onTap,
  });
  final RosterRow row;
  final (String, Tone) said;
  final Span? span;
  final bool now;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final away = row.allDayOff;
    final off = offLines(row);
    final visits = count(row.visits, 'visit');
    final share = row.load == null ? null : (row.load! * 100).round();
    final full = (row.load ?? 0) >= nearlyFull;
    return Semantics(
      selected: on,
      child: CareCard(
        onTap: onTap,
        radius: 24,
        on: on ? look.nextInk : null,
        padding: const EdgeInsets.fromLTRB(16, 16, 18, 16),
        semanticLabel: [
          row.name,
          row.specialty,
          said.$1,
          hoursOf(row),
          ...off,
          if (!away || row.visits > 0) visits,
          if (share != null) tr('{0}% full', [share]),
        ].nonNulls.join(', '),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                CareFace(
                  words: initials(row.given, row.family),
                  size: 46,
                  fill: away ? look.ground : null,
                  ink: away ? look.detail : null,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(row.name, style: Words.name(look.title, weight: 700)),
                      Wrap(
                        spacing: 10,
                        children: [
                          if (row.specialty != null) Text(row.specialty!, style: Words.detail(look.detail)),
                          Text(said.$1, style: Words.detail(toneInk(look, said.$2), weight: 700)),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (!away && span != null) ...[
              const SizedBox(height: 12),
              DayLane(
                span: span!,
                start: row.startsAt,
                end: row.endsAt,
                off: [
                  for (final t in row.timeOff)
                    if (t.from != null && t.to != null) (from: t.from!, to: t.to!),
                ],
                now: now,
              ),
            ],
            if (!away || off.isNotEmpty || row.visits > 0) const SizedBox(height: 10),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (!away) Text(hoursOf(row), style: Words.detail(look.title, weight: 700)),
                      for (final line in off) Text(line, style: Words.detail(look.detail)),
                    ],
                  ),
                ),
                if (!away || row.visits > 0) ...[
                  const SizedBox(width: 12),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(visits, style: Words.detail(look.title, weight: 700)),
                      if (share != null)
                        Text(
                          tr('{0}% full', [share]),
                          style: Words.detail(full ? look.wait : look.detail, weight: full ? 700 : 500),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }
}
