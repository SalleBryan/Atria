import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../files/download.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_chart.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/care_switch.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';
import 'report_rules.dart';
import 'shown_top.dart';
import 'staff_files.dart';

/// A report changes slowly; it is read again only now and then.
const _every = Duration(minutes: 5);

/// The unit's report (FR-MSR-01, FR-MSR-02, FR-MSR-04, FR-MSR-07; web:
/// Reports.tsx): a day, week, month or year, opening on its one result, how
/// many of those who were due came. Then how every visit ended and was booked,
/// what the queue measured, and what the fee ledger recorded. The charts stay
/// open beside the detail where there is room, and are the first tab elsewhere.
class ReportsScreen extends StatefulWidget {
  const ReportsScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<ReportsScreen> createState() => _ReportsScreenState();
}

enum _Part { charts, attendance, queue, fees }

class _ReportsScreenState extends State<ReportsScreen> {
  StaffStore get store => widget.store;
  var span = ReportSpan.week;
  String date = ReportSpan.week.startOf(todayIso());
  bool compare = false;
  _Part? show;

  /// The hospital's first day stays known while the next period loads.
  String? first;
  bool busy = false;
  late final LiveRead<Report> live = LiveRead(store.api, _read, every: _every)..addListener(_drawn);

  Future<Report> _read() async {
    final found = Report(await store.api.get(span.path(store.clinicId ?? '', date, compare: compare)));
    first = found.firstDay ?? first;
    return found;
  }

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    live;
  }

  @override
  void dispose() {
    live.dispose();
    super.dispose();
  }

  void _go(_Asked to) {
    if (to == (span: span, date: date, compare: compare)) return;
    setState(() {
      span = to.span;
      date = to.date;
      compare = to.compare;
    });
    live.again();
  }

  void _step(int by) => _go((span: span, date: span.stepped(date, by), compare: compare));

  Future<void> _change() async {
    final asked = await showCareSheet<_Asked>(
      context,
      builder: (_) => _Ask((span: span, date: date, compare: compare), first: first),
    );
    if (asked != null && mounted) _go(asked);
  }

  Future<void> _save(Report report) async {
    final format = await askFormat(
      context,
      title: tr('Download the report'),
      excel: tr('Every table, to count and check'),
    );
    if (format == null || !mounted) return;
    setState(() => busy = true);
    final unit = store.directory?.clinic(store.clinicId)?.name ?? tr('Unit');
    final title = switch (span) {
      ReportSpan.day => tr('Daily report'),
      ReportSpan.week => tr('Weekly report'),
      ReportSpan.month => tr('Monthly report'),
      ReportSpan.year => tr('Annual report'),
    };
    final words = span.words(date);
    final period = words.contains(date.substring(0, 4)) ? words : '$words ${date.substring(0, 4)}';
    await download(context, format, reportFile(report, title: title, period: period, unit: unit));
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final report = live.value;
    final now = todayIso();
    final words = span.words(date);
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          ShownTop(
            span.nameOf(date, now),
            words: words,
            hint: tr('Change what is shown'),
            onChange: () => unawaited(_change()),
            back: tr('Previous period'),
            next: tr('Next period'),
            onBack: first != null && date.compareTo(first!) <= 0 ? null : () => _step(-1),
            onNext: span.stepped(date, 1).compareTo(now) > 0 ? null : () => _step(1),
            tools: [
              if (report != null && !report.empty)
                CareIconButton(
                  'download',
                  label: tr('Download the report'),
                  fill: context.look.card,
                  onTap: busy ? null : () => unawaited(_save(report)),
                ),
            ],
          ),
          const SizedBox(height: 10),
          if (report == null)
            live.failure == null
                ? CareLoading(tr('Loading the report'), height: 300)
                : CareEmpty(
                    icon: 'chart',
                    title: tr('The report could not be loaded'),
                    line: tr('Check your connection and try again.'),
                    action: tr('Try again'),
                    onAction: live.again,
                  )
          else if (report.empty)
            CareEmpty(
              icon: 'chart',
              title: tr('No visits, {0}', [words]),
              line: tr('How visits ended, how they were booked and their fees appear here once there are some.'),
              action: first == null || date.compareTo(first!) > 0 ? tr('See the {0} before', [span.name]) : null,
              onAction: () => _step(-1),
            )
          else
            _report(report, tablet),
        ],
      ),
    );
  }

  Widget _report(Report r, bool tablet) => DayColumns(
    list: (beside) {
      // A tablet held upright has room for who came under the two charts.
      final together = tablet && !beside;
      final parts = [_Part.charts, if (!together) _Part.attendance, if (r.queue != null) _Part.queue, _Part.fees];
      if (beside) return _charts(r);
      final at = parts.contains(show) ? show! : parts.first;
      return [
        _tabs(parts, at),
        const SizedBox(height: 14),
        if (at == _Part.charts) ..._charts(r),
        if (at == _Part.charts && together) ...[const SizedBox(height: 14), ..._attendance(r)],
        ..._part(r, at),
      ];
    },
    front: (beside) {
      if (!beside) return const [];
      final parts = [_Part.attendance, if (r.queue != null) _Part.queue, _Part.fees];
      final at = parts.contains(show) ? show! : parts.first;
      return [_tabs(parts, at), const SizedBox(height: 14), ..._part(r, at)];
    },
  );

  Widget _tabs(List<_Part> parts, _Part at) => CareTabs(
    labels: [
      for (final p in parts)
        switch (p) {
          _Part.charts => tr('Charts'),
          _Part.attendance => tr('Attendance'),
          _Part.queue => tr('Queue'),
          _Part.fees => tr('Fees'),
        },
    ],
    at: parts.indexOf(at),
    onPick: (i) => setState(() => show = parts[i]),
  );

  List<Widget> _part(Report r, _Part at) => switch (at) {
    _Part.charts => const [],
    _Part.attendance => _attendance(r),
    _Part.queue => _queue(r.queue!),
    _Part.fees => _fees(r),
  };

  /// The one result, then how the visits ended and how they were booked.
  List<Widget> _charts(Report r) {
    final open = r.ended(Ending.open);
    final ended = CareRing(
      title: tr('How visits ended'),
      line: [
        tr('{0} booked', [count(r.booked, 'visit')]),
        if (open > 0) tr('{0} not closed yet', [open]),
      ].join(', '),
      whole: r.booked == 1 ? tr('visit') : tr('visits'),
      parts: [for (final how in Ending.values) (label: how.label, color: _ending[how]!, value: r.ended(how))],
    );
    final channels = r.byChannel.where((c) => c.booked > 0).toList();
    final booked = CareRing(
      title: tr('How patients booked'),
      whole: r.booked == 1 ? tr('visit') : tr('visits'),
      parts: [for (final c in channels) (label: c.label, color: _channel[c.label] ?? _other, value: c.booked)],
    );
    return [
      Rise(child: _Result(r)),
      if (r.compared.isNotEmpty) ...[const SizedBox(height: 14), _Compared(r.compared, span)],
      const SizedBox(height: 14),
      if (r.booked > 0)
        LayoutBuilder(
          builder: (context, box) {
            if (channels.isEmpty) return ended;
            if (box.maxWidth < 620) return Column(children: [ended, const SizedBox(height: 14), booked]);
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: ended),
                const SizedBox(width: 14),
                Expanded(child: booked),
              ],
            );
          },
        ),
    ];
  }

  List<Widget> _attendance(Report r) {
    final groups = [
      (tr('By how they booked'), tr('Online, at the desk, by phone or referred.'), r.byChannel),
      (tr('Who booked'), tr('The patient, or staff on their behalf.'), r.byBooker),
      (tr('By reminder'), tr('Shown side by side, not as cause and effect.'), r.byReminder),
    ].where((g) => g.$3.isNotEmpty);
    if (groups.isEmpty) {
      return [
        CareEmpty(
          icon: 'users',
          title: tr('No attendance yet'),
          line: tr('Who came, by how they booked, appears here.'),
        ),
      ];
    }
    return [
      for (final (i, (title, line, rates)) in groups.indexed) ...[
        if (i > 0) const SizedBox(height: 14),
        _Rates(title: title, line: line, rates: rates),
      ],
    ];
  }

  List<Widget> _queue(QueueMeasured q) {
    final look = context.look;
    final (kept, facts) = (q.facts.first, q.facts.skip(1).toList());
    Widget tile((String, String) fact) => CareCard(
      radius: 22,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(fact.$2, style: Words.name(look.title, weight: 700)),
          const SizedBox(height: 2),
          Text(fact.$1, style: Words.detail(look.detail)),
        ],
      ),
    );
    return [
      CareNotice(
        tr('What the queue measured, not why. Late is against the arrival window as last sent to the patient.'),
      ),
      const SizedBox(height: 12),
      SizedBox(width: double.infinity, child: tile(kept)),
      const SizedBox(height: 10),
      CareGrid(least: 150, gap: 10, fill: true, children: [for (final fact in facts) tile(fact)]),
    ];
  }

  List<Widget> _fees(Report r) {
    final note = CareNotice(
      tr("A record of each closed visit's fee and refund. The hospital makes the refunds itself."),
    );
    if (r.entries == 0) {
      return [
        note,
        SizedBox(height: 12),
        CareEmpty(
          icon: 'wallet',
          title: tr('No visits closed yet'),
          line: tr("Each visit's fee is recorded here when it closes."),
        ),
      ];
    }
    return [
      note,
      for (final (title, fees) in [(tr('Refunds'), r.refunds), (tr('By fee'), r.bands)])
        if (fees.isNotEmpty) ...[const SizedBox(height: 14), _Fees(title: title, fees: fees, currency: r.currency)],
    ];
  }
}

/// The web's own colours for how a visit ended and how it was booked. Each has
/// its name and number in words beside it.
const _ending = {
  Ending.attended: Color(0xFF10B981),
  Ending.cancelled: Color(0xFFF59E0B),
  Ending.lateCancelled: Color(0xFFB26A00),
  Ending.noShow: Color(0xFFF43F5E),
  Ending.open: Color(0xFF94A3B8),
};
const _channel = {
  'Online': Color(0xFF3B82F6),
  'At the desk': Color(0xFF06B6D4),
  'By phone': Color(0xFF8B5CF6),
  'Referred': Color(0xFFEC4899),
};
const _other = Color(0xFF64748B);

/// The page's one result, the largest thing on it and on no card: of those who
/// were due, how many came. Before anybody was due, how many are booked.
class _Result extends StatelessWidget {
  const _Result(this.r);
  final Report r;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final due = r.due;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 4, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.end,
            spacing: 12,
            children: [
              Text(
                due > 0 ? percentOf(r.attendance) : '${r.booked}',
                style: Words.title(look.nextInk).copyWith(fontSize: 56, height: 1.05, letterSpacing: -2.2),
              ),
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  due > 0
                      ? tr('{0} of {1} came', [r.attended, count(due, 'patient')])
                      : (r.booked == 1 ? tr('visit booked, not due yet') : tr('visits booked, none due yet')),
                  style: Words.body(look.detail),
                ),
              ),
            ],
          ),
          if (due > 0 && r.attendance != null) ...[
            const SizedBox(height: 8),
            WavyShare(r.attendance!, label: tr('Attendance')),
          ],
        ],
      ),
    );
  }
}

/// This period beside the one before it: two bars a figure, and the difference in words.
class _Compared extends StatelessWidget {
  const _Compared(this.figures, this.span);
  final List<Beside> figures;
  final ReportSpan span;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget bar(double share, Color color) => FractionallySizedBox(
      alignment: Alignment.centerLeft,
      widthFactor: share.clamp(.008, 1.0),
      child: Container(
        height: 7,
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4)),
      ),
    );
    return ChartCard(
      title: tr('Beside the {0} before', [span.name]),
      line: tr('A difference is shown, not a reason for it.'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final f in figures) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(f.label, style: Words.body(look.title, weight: 600)),
                      Text(f.said, style: Words.detail(look.detail)),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Text(f.now, style: Words.name(look.title, weight: 700)),
              ],
            ),
            const SizedBox(height: 7),
            ExcludeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [bar(f.before, look.off), const SizedBox(height: 3), bar(f.after, look.next)],
              ),
            ),
            const SizedBox(height: 16),
          ],
          ChartKey([(tr('Before'), look.off), (tr('This period'), look.next)]),
        ],
      ),
    );
  }
}

/// Who came, by one thing about their booking.
class _Rates extends StatelessWidget {
  const _Rates({required this.title, required this.line, required this.rates});
  final String title;
  final String line;
  final List<Rate> rates;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return ChartCard(
      title: title,
      line: line,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, r) in rates.indexed) ...[
            if (i > 0) const SizedBox(height: 18),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(r.label, style: Words.body(look.title, weight: 600)),
                      Text(r.counts, style: Words.detail(look.detail)),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Text(percentOf(r.attendance), style: Words.name(look.title, weight: 700)),
              ],
            ),
            const SizedBox(height: 8),
            ShareBar(r.attendance ?? 0, label: tr('{0} attendance', [r.label])),
          ],
        ],
      ),
    );
  }
}

/// What the ledger recorded, by one thing about the fee.
class _Fees extends StatelessWidget {
  const _Fees({required this.title, required this.fees, required this.currency});
  final String title;
  final List<Fee> fees;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return ChartCard(
      title: title,
      child: Column(
        children: [
          for (final (i, f) in fees.indexed) ...[
            if (i > 0) const SizedBox(height: 14),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(f.label, style: Words.body(look.title, weight: 600)),
                      Text(count(f.visits, 'visit'), style: Words.detail(look.detail)),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Text('${figure(f.amount)} $currency', style: Words.body(look.title, weight: 700)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

typedef _Asked = ({ReportSpan span, String date, bool compare});

/// Which period, and whether beside the one before it.
class _Ask extends StatefulWidget {
  const _Ask(this.now, {required this.first});
  final _Asked now;
  final String? first;

  @override
  State<_Ask> createState() => _AskState();
}

class _AskState extends State<_Ask> {
  late var asked = widget.now;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final span = asked.span;
    return CareSheet(
      icon: 'chart',
      title: tr('What to show'),
      line: tr('A day, week, month or year of your unit.'),
      pills: [
        CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(context).pop()),
        CarePill(tr('Show the report'), onTap: () => Navigator.of(context).pop(asked)),
      ],
      children: [
        ChoiceLine(
          tr('Period'),
          options: [for (final s in ReportSpan.values) (s, s.label)],
          value: span,
          onPick: (to) => setState(
            () => asked = (
              span: to,
              // The current week leads to the current month, not to the one its Monday is in.
              date: to.startOf(asked.date == span.startOf(todayIso()) ? todayIso() : asked.date),
              compare: asked.compare,
            ),
          ),
        ),
        const SizedBox(height: 18),
        CarePressField(
          label: tr('Which {0}', [span.name]),
          icon: 'calendar',
          words: span.words(asked.date),
          onTap: () async {
            final earliest = widget.first ?? '2026-01-01';
            final picked = await pickCareDate(
              context,
              value: asked.date.compareTo(earliest) < 0 ? earliest : asked.date,
              first: earliest,
              last: todayIso(),
              title: tr('Pick a day in the {0}', [span.name]),
            );
            if (picked != null) {
              setState(() => asked = (span: span, date: span.startOf(picked), compare: asked.compare));
            }
          },
        ),
        const SizedBox(height: 18),
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(tr('Compare with the {0} before', [span.name]), style: Words.body(look.title, weight: 600)),
                  Text(tr('A difference is shown, not a reason for it.'), style: Words.detail(look.detail)),
                ],
              ),
            ),
            const SizedBox(width: 12),
            CareSwitch(
              label: tr('Compare with the {0} before', [span.name]),
              on: asked.compare,
              onChanged: (on) => setState(() => asked = (span: span, date: asked.date, compare: on)),
            ),
          ],
        ),
      ],
    );
  }
}
