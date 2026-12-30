import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_chart.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart' show say;
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'audit_rules.dart';
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';
import 'files.dart';
import 'refusals.dart';
import 'shown_top.dart';

/// The log is read again only now and then; pulling the page down reads it at once.
const _every = Duration(minutes: 5);

/// The periods offered, in days; the service reads 31 at most.
const _periods = [1, 7, 31];

/// The unit's audit log (FR-ADM-04, FR-ADM-05, FR-STF-13; web: AuditLog.tsx).
/// It opens on the visits staff moved or cancelled in a week, by who did it,
/// the flagged first. The other tab is every action, newest first, under its
/// day. A card says how many patients an action touched, never who they were.
class AuditScreen extends StatefulWidget {
  const AuditScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<AuditScreen> createState() => _AuditScreenState();
}

typedef _Week = ({List<ChangeGroup> actors, int total, int flagged});
typedef _Log = ({
  int count,
  String? next,
  List<Map<String, dynamic>> entries,
  List<({String id, String name})> actors,
  List<String> actions,
});
typedef _Asked = ({int days, String until, String? who, String? did, AuditKind? kind});

class _AuditScreenState extends State<AuditScreen> {
  StaffStore get store => widget.store;
  bool everything = false;

  String week = mondayOf(todayIso());
  int page = 0;
  late final LiveRead<_Week> changes = LiveRead(store.api, _readWeek, every: _every)..addListener(_drawn);

  _Asked asked = (days: 7, until: todayIso(), who: null, did: null, kind: null);

  /// Where each page after the first starts, so a page can be gone back to.
  final cursors = <String>[];
  LiveRead<_Log>? log;

  /// The names and actions to choose from stay while another page is read.
  List<({String id, String name})> actors = const [];
  List<String> actions = const [];
  bool busy = false;
  final scroll = ScrollController();

  Future<_Week> _readWeek() async {
    final found = await store.api.get('/audit/changes?week=$week');
    return (
      actors: [for (final a in (found['actors'] as List? ?? const [])) ChangeGroup((a as Map).cast())],
      total: found['total'] as int? ?? 0,
      flagged: found['flagged'] as int? ?? 0,
    );
  }

  Map<String, String> get _filters => {
    'from': ClinicClock.shiftDate(asked.until, 1 - asked.days),
    'to': asked.until,
    'actor': ?asked.who,
    'action': ?asked.did,
    'kind': ?asked.kind?.code,
  };

  Future<_Log> _readLog() async {
    final ask = {..._filters, 'limit': '$phonePage', 'cursor': ?cursors.lastOrNull};
    final found = await store.api.get('/audit?${Uri(queryParameters: ask).query}');
    final read = (
      count: found['count'] as int? ?? 0,
      next: found['nextCursor'] as String?,
      entries: (found['entries'] as List? ?? const []).cast<Map<String, dynamic>>(),
      actors: [
        for (final a in (found['actors'] as List? ?? const []).cast<Map<dynamic, dynamic>>())
          (id: '${a['personId']}', name: '${a['name']}'),
      ],
      actions: (found['actions'] as List? ?? const []).cast<String>(),
    );
    actors = read.actors;
    actions = read.actions;
    return read;
  }

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    changes;
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    changes.dispose();
    log?.dispose();
    scroll.dispose();
    super.dispose();
  }

  void _tab(int i) {
    setState(() => everything = i == 1);
    if (everything) log ??= LiveRead(store.api, _readLog, every: _every)..addListener(_drawn);
  }

  void _toWeek(String to) {
    if (to == week) return;
    setState(() {
      week = to;
      page = 0;
    });
    changes.again();
  }

  void _ask(_Asked to) {
    if (to == asked) return;
    setState(() => asked = to);
    cursors.clear();
    log?.again();
  }

  /// Another page of the log starts at its top.
  void _turn(VoidCallback turn) {
    turn();
    log?.again();
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  Future<void> _pickWeek() async {
    final picked = await pickCareDate(
      context,
      value: week,
      first: ClinicClock.shiftDate(todayIso(), -730),
      last: todayIso(),
      title: 'Pick a week',
    );
    if (picked != null) _toWeek(mondayOf(picked));
  }

  Future<void> _change() async {
    final to = await showCareSheet<_Asked>(
      context,
      builder: (_) => _Ask(asked, actors: actors, actions: actions),
    );
    if (to != null && mounted) _ask(to);
  }

  Future<void> _export() async {
    setState(() => busy = true);
    var said = 'The export is recorded in the log.';
    try {
      final csv = await store.api.text('/audit/export?${Uri(queryParameters: _filters).query}');
      if (!await shareFile(fileName(['Audit log', '${_filters['from']} to ${asked.until}'], 'csv'), csv)) {
        said = 'The export could not be made.';
      }
    } on ApiError catch (e) {
      said = staffFailure(e);
    }
    if (!mounted) return;
    setState(() => busy = false);
    say(context, said);
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: () async => everything ? log?.read() : changes.read(),
      child: ListView(
        controller: scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          everything ? _logTop() : _weekTop(),
          CareTabs(labels: const ['Moved or cancelled', 'Every action'], at: everything ? 1 : 0, onPick: _tab),
          const SizedBox(height: 12),
          if (everything) ..._everyAction() else _week(),
        ],
      ),
    );
  }

  /* ---------------------------------------------------- the week's changes */

  bool get thisWeek => week == mondayOf(todayIso());

  Widget _weekTop() {
    String day(String date) => ClinicClock.day(ClinicClock.onDate(date));
    return ShownTop(
      'Audit log',
      words: thisWeek ? 'This week' : '${day(week)} to ${day(ClinicClock.shiftDate(week, 6))}',
      hint: 'Pick a week',
      onChange: () => unawaited(_pickWeek()),
      back: 'Previous week',
      next: 'Next week',
      onBack: () => _toWeek(ClinicClock.shiftDate(week, -7)),
      onNext: thisWeek ? null : () => _toWeek(ClinicClock.shiftDate(week, 7)),
    );
  }

  Widget _week() {
    final look = context.look;
    final found = changes.value;
    if (found == null) {
      return changes.failure == null
          ? const CareLoading('Loading the week', height: 300)
          : _broken('The week could not be loaded', changes.again);
    }
    if (found.actors.isEmpty) {
      return CareEmpty(
        icon: 'calendar',
        title: 'Staff moved or cancelled no visit ${thisWeek ? 'this' : 'that'} week',
        line: 'When they do, each one is listed here with who did it and why.',
        action: thisWeek ? 'See last week' : 'Back to this week',
        onAction: () => _toWeek(thisWeek ? ClinicClock.shiftDate(week, -7) : mondayOf(todayIso())),
      );
    }
    final pages = Pages(found.actors, phonePage, page);
    return DayColumns(
      front: (beside) => [
        if (beside)
          CareBars(
            title: 'By person',
            rows: [
              for (final a in found.actors)
                (
                  id: a.id,
                  label: a.name,
                  parts: [
                    (label: 'Moved', color: look.next, value: a.moved),
                    (label: 'Cancelled', color: const Color(0xFFF59E0B), value: a.cancelled),
                    (label: 'Need a new time', color: const Color(0xFFDC2626), value: a.disrupted),
                  ],
                ),
            ],
          ),
      ],
      list: (_) => [
        _Counted('${count(found.total, 'visit')} changed by staff', found.flagged, 'flagged for review'),
        const SizedBox(height: 4),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Text(
            found.flagged > 0
                ? 'Flagged means the person has a visit of their own with the same clinician within a day of it. '
                      'Ask them before you judge.'
                : "Moved, cancelled, or left without a time by a doctor's time off. Not by patients.",
            style: Words.detail(look.detail),
          ),
        ),
        for (final group in pages.shown) ...[
          const SizedBox(height: 20),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(header: true, child: Text(group.name, style: Words.name(look.title, weight: 700))),
                Text(group.said, style: Words.detail(look.detail)),
              ],
            ),
          ),
          for (final (i, change) in group.changes.indexed) ...[
            const SizedBox(height: 10),
            Rise(
              key: ValueKey(change.id),
              index: i < 6 ? i : 6,
              child: _ChangeCard(
                change,
                onOpen: change.visitId == null
                    ? null
                    : () => unawaited(context.push('/console/visits/${Uri.encodeComponent(change.visitId!)}')),
              ),
            ),
          ],
        ],
        if (pages.pages > 1)
          Pager.of(
            pages,
            noun: 'people',
            onPrevious: () => setState(() => page = pages.page - 1),
            onNext: () => setState(() => page = pages.page + 1),
          ),
      ],
    );
  }

  /* --------------------------------------------------------- every action */

  Widget _logTop() {
    final until = asked.until == todayIso() ? null : ClinicClock.day(ClinicClock.onDate(asked.until));
    final who = actors.where((a) => a.id == asked.who).firstOrNull?.name;
    return ShownTop(
      'Audit log',
      words: [
        if (until == null)
          asked.days == 1 ? 'Today' : 'Last ${asked.days} days'
        else
          asked.days == 1 ? until : '${asked.days} days up to $until',
        ?who,
        if (asked.did != null) capital(didWords(asked.did!)),
        ?asked.kind?.only,
      ].join(', '),
      hint: 'Change what is shown',
      onChange: () => unawaited(_change()),
      tools: [
        if ((log?.value?.count ?? 0) > 0)
          CareIconButton(
            'download',
            label: 'Export the log',
            fill: context.look.card,
            onTap: busy ? null : () => unawaited(_export()),
          ),
      ],
    );
  }

  List<Widget> _everyAction() {
    final look = context.look;
    final found = log?.value;
    if (found == null) {
      return [
        if (log?.failure == null)
          const CareLoading('Loading the log', height: 300)
        else
          _broken('The log could not be loaded', log!.again),
      ];
    }
    final entries = [for (final e in found.entries) AuditEntry(e, store.directory)];
    final narrowed = asked.who != null || asked.did != null || asked.kind != null;
    final last = _periods.last;
    return [
      DayColumns(
        front: (beside) => [if (beside) const _Rules()],
        list: (beside) => [
          if (entries.isEmpty && narrowed)
            CareEmpty(
              icon: 'search',
              title: 'No action matches',
              line: 'Others were recorded in this period.',
              action: 'Clear the filters',
              onAction: () => _ask((days: asked.days, until: asked.until, who: null, did: null, kind: null)),
            )
          else if (entries.isEmpty)
            CareEmpty(
              icon: 'shield',
              title: 'Nothing recorded in this period',
              line: "Who signed in, opened a patient's record or changed something appears here, day by day.",
              action: asked.days == last ? null : 'Look at the last $last days',
              onAction: () => _ask((days: last, until: asked.until, who: null, did: null, kind: null)),
            )
          else ...[
            _Counted(
              count(found.count, 'action'),
              entries.where((e) => e.flags.isNotEmpty).length,
              'on this page to review',
            ),
            for (final (:day, entries: those) in auditByDay(entries)) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 18, 4, 0),
                child: Semantics(header: true, child: Text(_dayName(day), style: Words.name(look.title, weight: 700))),
              ),
              for (final (i, e) in those.indexed) ...[
                const SizedBox(height: 10),
                Rise(key: ValueKey(e.id), index: i < 6 ? i : 6, child: _EntryCard(e)),
              ],
            ],
            if (cursors.isNotEmpty || found.next != null)
              Pager(
                first: cursors.length * phonePage + 1,
                last: cursors.length * phonePage + entries.length,
                total: found.count,
                page: cursors.length,
                pages: (found.count / phonePage).ceil(),
                hasNext: found.next != null,
                noun: 'actions',
                onPrevious: () => _turn(cursors.removeLast),
                onNext: () => _turn(() => cursors.add(found.next!)),
              ),
          ],
          if (!beside) ...[const SizedBox(height: 20), const _Rules()],
        ],
      ),
    ];
  }

  String _dayName(String day) {
    final said = ClinicClock.day(ClinicClock.onDate(day));
    if (day == todayIso()) return 'Today';
    return day == ClinicClock.shiftDate(todayIso(), -1) ? 'Yesterday, $said' : said;
  }

  Widget _broken(String title, VoidCallback again) => CareEmpty(
    icon: 'shield',
    title: title,
    line: 'Check your connection and try again.',
    action: 'Try again',
    onAction: again,
  );
}

/// How many, and how many of them ask for a second look.
class _Counted extends StatelessWidget {
  const _Counted(this.total, this.flagged, this.why);
  final String total;
  final int flagged;
  final String why;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(text: total, style: Words.body(look.title, weight: 700)),
            const TextSpan(text: ', '),
            if (flagged > 0)
              TextSpan(text: '$flagged $why', style: Words.body(look.wait, weight: 700))
            else
              const TextSpan(text: 'none flagged for review'),
          ],
        ),
        style: Words.body(look.detail),
      ),
    );
  }
}

/// Why an entry asks for a second look, in amber.
class _Flags extends StatelessWidget {
  const _Flags(this.flags);
  final List<String> flags;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    if (flags.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Wrap(
        spacing: 8,
        runSpacing: 6,
        children: [
          for (final flag in flags)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(color: look.waitSoft, borderRadius: BorderRadius.circular(14)),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AtriaIcon('alert', size: 15, color: look.wait),
                  const SizedBox(width: 7),
                  Flexible(child: Text(flag, style: Words.small(look.wait, weight: 700))),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// One visit somebody moved or cancelled, which opens it.
class _ChangeCard extends StatelessWidget {
  const _ChangeCard(this.change, {required this.onOpen});
  final StaffChange change;
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final at = '${ClinicClock.day(change.at)} at ${ClinicClock.time(change.at)}';
    final patients = change.visitId == null ? needNewTime(change.patients) : null;
    return CareCard(
      radius: 24,
      onTap: onOpen,
      padding: const EdgeInsets.fromLTRB(18, 14, 16, 14),
      semanticLabel: [change.did, at, change.reason, ?patients, ...change.flags].join(', '),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(change.did, style: Words.name(look.title, weight: 700)),
                const SizedBox(height: 2),
                Text(at, style: Words.detail(look.detail)),
                Text(change.reason, style: Words.detail(look.title)),
                if (patients != null) Text(patients, style: Words.detail(look.wait, weight: 700)),
                _Flags(change.flags),
              ],
            ),
          ),
          if (onOpen != null) ...[const SizedBox(width: 10), AtriaIcon('chevronRight', size: 18, color: look.detail)],
        ],
      ),
    );
  }
}

/// One action: when, who, and what they did, then what it touched.
class _EntryCard extends StatelessWidget {
  const _EntryCard(this.e);
  final AuditEntry e;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return MergeSemantics(
      child: CareCard(
        radius: 24,
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: MediaQuery.textScalerOf(context).scale(50),
              child: Text(
                ClinicClock.time(e.at),
                softWrap: false,
                style: Words.name(
                  look.onSoft,
                  weight: 700,
                ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: e.who, style: Words.body(look.title, weight: 700)),
                        TextSpan(text: ' ${e.did}'),
                      ],
                    ),
                    style: Words.body(look.title),
                  ),
                  if (e.changed != null) Text(e.changed!, style: Words.detail(look.title)),
                  if (e.reason != null) Text('Reason given: ${e.reason}', style: Words.detail(look.title)),
                  const SizedBox(height: 3),
                  Wrap(
                    spacing: 12,
                    runSpacing: 1,
                    children: [
                      for (final said in [e.role, e.kind.label, e.touched, e.from].nonNulls)
                        Text(said, style: Words.detail(look.detail)),
                    ],
                  ),
                  _Flags(e.flags),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// What the log is, and what it never holds.
class _Rules extends StatelessWidget {
  const _Rules();

  @override
  Widget build(BuildContext context) => const ChartCard(
    title: 'How the log is kept',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CareSaid('eye', "Every time staff sign in, or open or change a patient's record or the hospital's settings."),
        SizedBox(height: 12),
        CareSaid('lock', 'A sign-in shows here a few minutes later. Passwords and codes are never kept.'),
        SizedBox(height: 12),
        CareSaid('shield', 'No one can change or delete an entry.'),
        SizedBox(height: 12),
        CareSaid('user', 'The log counts the patients an action touched. It never names them.'),
        SizedBox(height: 12),
        CareSaid('download', 'The export names their records, and is itself recorded.'),
      ],
    ),
  );
}

/// Which days, and whose actions of what kind.
class _Ask extends StatefulWidget {
  const _Ask(this.now, {required this.actors, required this.actions});
  final _Asked now;
  final List<({String id, String name})> actors;
  final List<String> actions;

  @override
  State<_Ask> createState() => _AskState();
}

class _AskState extends State<_Ask> {
  late int days = widget.now.days;
  late String until = widget.now.until;
  late String? who = widget.now.who;
  late String? did = widget.now.did;
  late AuditKind? kind = widget.now.kind;

  @override
  Widget build(BuildContext context) {
    final current = until == todayIso();
    return CareSheet(
      icon: 'shield',
      title: 'What to show',
      line: 'The log is kept for good, so any day can be read.',
      pills: [
        CarePill('Close', kind: PillKind.soft, onTap: () => Navigator.of(context).pop()),
        CarePill(
          'Show the log',
          onTap: () => Navigator.of(context).pop((days: days, until: until, who: who, did: did, kind: kind)),
        ),
      ],
      children: [
        ChoiceLine(
          'Period',
          options: [
            for (final n in _periods)
              (n, n == 1 ? (current ? 'Today' : '1 day') : (current ? 'Last $n days' : '$n days')),
          ],
          value: days,
          onPick: (n) => setState(() => days = n),
        ),
        const SizedBox(height: 18),
        CarePressField(
          label: 'Up to',
          icon: 'calendar',
          words: current ? 'Today' : ClinicClock.long(ClinicClock.onDate(until)),
          onTap: () async {
            final picked = await pickCareDate(
              context,
              value: until,
              first: ClinicClock.shiftDate(todayIso(), -3650),
              last: todayIso(),
              title: 'Last day to show',
            );
            if (picked != null) setState(() => until = picked);
          },
        ),
        const SizedBox(height: 18),
        ChoiceLine<AuditKind?>(
          'Show',
          options: [(null, 'Everything'), for (final k in AuditKind.values) (k, k.only)],
          value: kind,
          onPick: (k) => setState(() => kind = k),
        ),
        const SizedBox(height: 18),
        CareSelect<String?>(
          label: 'Who',
          icon: 'user',
          value: who,
          options: [
            (value: null, label: 'Anyone', hint: null),
            for (final a in widget.actors) (value: a.id, label: a.name, hint: null),
          ],
          onPick: (id) => setState(() => who = id),
        ),
        const SizedBox(height: 14),
        CareSelect<String?>(
          label: 'Action',
          value: did,
          options: [
            (value: null, label: 'Any action', hint: null),
            for (final id in widget.actions) (value: id, label: capital(didWords(id)), hint: null),
          ],
          onPick: (id) => setState(() => did = id),
        ),
      ],
    );
  }
}
