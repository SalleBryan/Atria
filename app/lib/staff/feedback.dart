import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_chart.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart' show count;
import 'feedback_rules.dart';
import 'refusals.dart';
import 'shown_top.dart';

/// Answers come in slowly.
const _every = Duration(minutes: 5);
List<(int, String)> get _periods => [(30, tr('Last 30 days')), (90, tr('Last 3 months')), (365, tr('Last 12 months'))];

/// What patients say of their visits (FR-DIR-09, ADR 0041; web: Feedback.tsx):
/// a doctor their own averages and comments, with nothing that says who or
/// when; a unit's manager the unit's averages and its concerns.
///
/// No average is shown before enough people answered, and doctors are listed
/// by name: nothing here ranks anyone.
class FeedbackScreen extends StatefulWidget {
  const FeedbackScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

enum _Show { concerns, doctors, comments }

class _FeedbackScreenState extends State<FeedbackScreen> {
  int days = 90;
  _Show? show;

  /// The concern being recorded as looked into.
  String? busy;
  String? failure;
  late final LiveRead<FeedbackRead> live = LiveRead(widget.store.api, _read, every: _every)..addListener(_drawn);

  Future<FeedbackRead> _read() async {
    final from = ClinicClock.shiftDate(todayIso(), 1 - days);
    return FeedbackRead(await widget.store.api.get('/feedback?from=$from&to=${todayIso()}'));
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

  void _over(int to) {
    if (to == days) return;
    setState(() => days = to);
    live.again();
  }

  Future<void> _change() async {
    final to = await showCareSheet<int>(
      context,
      builder: (sheet) => CareSheet(
        icon: 'star',
        title: tr('Period'),
        line: tr('The answers sent in it.'),
        pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
        children: [ChoiceLine(tr('Show'), options: _periods, value: days, onPick: (n) => Navigator.of(sheet).pop(n))],
      ),
    );
    if (to != null && mounted) _over(to);
  }

  Future<void> _handled(FeedbackConcern c) async {
    setState(() {
      busy = c.visitId;
      failure = null;
    });
    try {
      await widget.store.api.send('POST', '/feedback/${Uri.encodeComponent(c.visitId)}/handled');
      unawaited(HapticFeedback.mediumImpact());
      await live.read();
    } on ApiError catch (e) {
      // Somebody else looked into it first.
      if (e.status == 409) {
        await live.read();
      } else {
        failure = staffFailure(e);
      }
    }
    if (mounted) setState(() => busy = null);
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final read = live.value;
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          ShownTop(
            tr('What patients say'),
            words: _periods.firstWhere((p) => p.$1 == days).$2,
            hint: tr('Change what is shown'),
            onChange: () => unawaited(_change()),
          ),
          const SizedBox(height: 10),
          if (read == null)
            live.failure == null
                ? CareLoading(tr('Reading what patients say'), height: 300)
                : CareEmpty(
                    icon: 'star',
                    title: tr('This could not be read'),
                    line: tr('Check the connection and try again.'),
                    action: tr('Try again'),
                    onAction: live.again,
                  )
          else if (read.total.answers == 0)
            CareEmpty(
              icon: 'star',
              title: tr('Nobody has answered yet'),
              line: read.own
                  ? tr(
                      'After a visit with you, patients are asked how it went. Your averages and their comments '
                      'appear here from {0} answers, without names.',
                      [read.least],
                    )
                  : tr(
                      'After a visit, patients are asked how it went. Averages appear here from {0} answers, '
                      'and concerns at once.',
                      [read.least],
                    ),
              action: days == 365 ? null : tr('Look at the last 12 months'),
              onAction: () => _over(365),
            )
          else
            _said(read),
        ],
      ),
    );
  }

  Widget _said(FeedbackRead read) {
    final parts = [
      if (read.concerns != null) _Show.concerns,
      if (read.doctors != null) _Show.doctors,
      if (read.comments != null) _Show.comments,
    ];
    final at = parts.contains(show) ? show! : parts.firstOrNull;
    final note = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: Text(
        read.own
            ? tr('Nothing here changes a fee, and patients never see it.')
            : tr('Doctors are in order of name. Nothing here changes a fee, and patients never see it.'),
        style: Words.detail(context.look.detail),
      ),
    );
    return DayColumns(
      list: (beside) => [
        Rise(child: _Result(read)),
        if (read.total.enough) ...[const SizedBox(height: 14), _Averages(read.total)],
        if (beside) ...[const SizedBox(height: 14), note],
        if (!beside) ...[const SizedBox(height: 20), ..._details(read, parts, at), const SizedBox(height: 20), note],
      ],
      front: (beside) => [if (beside) ..._details(read, parts, at)],
    );
  }

  List<Widget> _details(FeedbackRead read, List<_Show> parts, _Show? at) => [
    if (parts.length > 1)
      CareTabs(
        labels: [
          for (final p in parts)
            switch (p) {
              _Show.concerns => read.waiting > 0 ? tr('Concerns {0}', [read.waiting]) : tr('Concerns'),
              _Show.doctors => tr('Doctors'),
              _Show.comments => tr('Comments'),
            },
        ],
        at: parts.indexOf(at!),
        onPick: (i) => setState(() => show = parts[i]),
      )
    else if (at != null)
      CarePart(tr('Comments')),
    const SizedBox(height: 14),
    ...switch (at) {
      _Show.concerns => _concerns(read),
      _Show.doctors => _apart([for (final d in read.doctors!) _DoctorCard(d, read.least)]),
      _Show.comments => _comments(read),
      null => const <Widget>[],
    },
  ];

  static List<Widget> _apart(List<Widget> cards) => [
    for (final (i, card) in cards.indexed) ...[
      if (i > 0) const SizedBox(height: 10),
      Rise(index: i < 6 ? i : 6, child: card),
    ],
  ];

  List<Widget> _comments(FeedbackRead read) {
    final said = read.comments!;
    if (said.isEmpty) {
      return [
        CareEmpty(
          icon: 'star',
          title: tr('No comments yet'),
          line: read.total.enough || !read.own
              ? tr('What patients write after a visit appears here, without their name or the day.')
              : tr('Comments appear once {0} patients have answered, so that nobody can tell who wrote one.', [
                  read.least,
                ]),
        ),
      ];
    }
    final look = context.look;
    return [
      ..._apart([
        for (final words in said)
          CareCard(
            radius: 24,
            padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
            child: SizedBox(
              width: double.infinity,
              child: Text(words, style: Words.body(look.title)),
            ),
          ),
      ]),
      const SizedBox(height: 12),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Text(tr('In no particular order, and without names or days.'), style: Words.detail(look.detail)),
      ),
    ];
  }

  List<Widget> _concerns(FeedbackRead read) {
    final concerns = read.concerns!;
    if (concerns.isEmpty) {
      return [
        CareEmpty(
          icon: 'check',
          title: tr('No concerns'),
          line: tr(
            'When a patient marks something about safety or behaviour, it appears here with its visit, '
            'for you to look into.',
          ),
        ),
      ];
    }
    return [
      if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 12)],
      ..._apart([
        for (final c in concerns)
          _ConcernCard(
            c,
            doctor: read.doctors?.where((d) => d.id == c.clinicianId).firstOrNull?.name,
            busy: busy,
            onOpen: () => unawaited(context.push('/console/visits/${Uri.encodeComponent(c.visitId)}')),
            onHandled: () => unawaited(_handled(c)),
          ),
      ]),
    ];
  }
}

/// The page's one result: who would come back, or how many have answered so far.
class _Result extends StatelessWidget {
  const _Result(this.read);
  final FeedbackRead read;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final total = read.total;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 4, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            total.enough ? '${total.percent}%' : '${total.answers}',
            style: Words.title(look.nextInk).copyWith(fontSize: 56, height: 1.05, letterSpacing: -2.2),
          ),
          const SizedBox(height: 4),
          Text(
            total.enough
                ? tr('of the {0} who answered would come back', [count(total.answers, 'patient')])
                : tr(
                    '{0} answered. '
                    'Averages appear from {1} answers.',
                    [total.answers == 1 ? tr('patient has') : tr('patients have'), read.least],
                  ),
            style: Words.body(look.detail),
          ),
          if (total.enough) ...[
            const SizedBox(height: 8),
            WavyShare(total.percent / 100, label: tr('Would come back')),
          ],
        ],
      ),
    );
  }
}

class _Averages extends StatelessWidget {
  const _Averages(this.total);
  final FeedbackFigures total;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return ChartCard(
      title: tr('Average scores'),
      line: tr('Out of 5, 5 being very good'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, s) in feedbackScores.indexed) ...[
            if (i > 0) const SizedBox(height: 18),
            Row(
              children: [
                Expanded(child: Text(s.label, style: Words.body(look.title, weight: 600))),
                const SizedBox(width: 12),
                Text(total.score(s.key).toStringAsFixed(1), style: Words.name(look.title, weight: 700)),
              ],
            ),
            const SizedBox(height: 8),
            ShareBar(total.score(s.key) / 5, label: s.label),
          ],
        ],
      ),
    );
  }
}

/// One doctor's figures, or how many answered while they are few.
class _DoctorCard extends StatelessWidget {
  const _DoctorCard(this.d, this.least);
  final FeedbackFigures d;
  final int least;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      radius: 24,
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(d.name, style: Words.name(look.title, weight: 700)),
          const SizedBox(height: 2),
          Text(d.said(least), style: Words.detail(look.detail)),
          if (d.enough) ...[
            const SizedBox(height: 12),
            Wrap(
              spacing: 22,
              runSpacing: 8,
              children: [
                for (final s in feedbackScores)
                  MergeSemantics(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(s.short, style: Words.detail(look.detail)),
                        Text(d.score(s.key).toStringAsFixed(1), style: Words.name(look.title, weight: 700)),
                      ],
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// What was said, of which visit, and whether somebody looked into it.
class _ConcernCard extends StatelessWidget {
  const _ConcernCard(this.c, {required this.doctor, required this.busy, required this.onOpen, required this.onHandled});
  final FeedbackConcern c;
  final String? doctor;
  final String? busy;
  final VoidCallback onOpen;
  final VoidCallback onHandled;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      radius: 24,
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(c.comment, style: Words.name(look.title, weight: 600)),
          const SizedBox(height: 4),
          Text([ClinicClock.long(ClinicClock.onDate(c.day)), ?doctor].join(', '), style: Words.detail(look.detail)),
          if (c.handled) Text(tr('Looked into'), style: Words.detail(look.good, weight: 700)),
          const SizedBox(height: 14),
          CarePills(
            least: 130,
            pills: [
              CarePill(tr('Open the visit'), kind: PillKind.soft, onTap: onOpen),
              if (!c.handled)
                CarePill(
                  busy == c.visitId ? tr('Saving') : tr('I looked into it'),
                  busy: busy == c.visitId,
                  onTap: busy == null ? onHandled : null,
                ),
            ],
          ),
        ],
      ),
    );
  }
}
