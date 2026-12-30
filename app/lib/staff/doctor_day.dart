import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../patient/intake.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';

/// A doctor's day: one patient at a time, and who comes after (web: DoctorDay.tsx).
///
/// The patient of the moment is large, with the one button that moves the
/// visit on (start, then complete); the others are a list under or beside it.
/// A general practitioner is given patients by the queue, not a timetable, so
/// between patients the page leads to the queue instead of to an empty list.
class DoctorDay extends StatelessWidget {
  const DoctorDay({super.key, required this.day});
  final StaffDay day;

  static List<(String, String)> get _tabs => [
    ('see', tr('To see')),
    ('check', tr('Did they come?')),
    ('seen', tr('Seen')),
    ('all', tr('All')),
  ];

  @override
  Widget build(BuildContext context) {
    final store = day.store;
    final view = DoctorDayView(day.visits);
    final callsNext = store.runsQueue && day.today && view.now == null;
    return DayPage(
      day: day,
      head: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DayHead(day: day),
          HoursNews(store: store),
        ],
      ),
      children: [
        if (view.day.all.isEmpty && !callsNext)
          CareEmpty(
            icon: 'calendar',
            title: day.today
                ? tr('Your patients for today will be here')
                : tr('Nobody is booked with you on {0}', [ClinicClock.day(ClinicClock.onDate(day.date))]),
            line: store.runsQueue
                ? tr('Patients you call from the queue are listed on the day you see them.')
                : tr(
                    'Each visit booked with you appears here, with a button to start the consultation. '
                    'Patients can book only in the hours you are available.',
                  ),
            action: store.runsQueue ? null : tr('See your hours'),
            onAction: () => context.go('/console/availability'),
          )
        else
          DayColumns(
            front: (beside) => _front(context, view, beside: beside, callsNext: callsNext),
            list: (beside) => _list(context, view, beside: beside),
          ),
      ],
    );
  }

  /// With nobody left to see, the list opens on who was seen: two empty
  /// places would say one thing twice.
  String _show(DoctorDayView view) =>
      !day.today ? 'all' : day.show ?? (view.see.isNotEmpty || view.seen.isEmpty ? 'see' : 'seen');

  Appointment? _of(DoctorDayView view, {required bool beside}) {
    final chosen = beside ? view.day.all.where((v) => v.id == day.open).firstOrNull : null;
    return chosen ?? (day.today ? view.now?.visit : (beside ? view.day.all.firstOrNull : null));
  }

  List<Widget> _front(BuildContext context, DoctorDayView view, {required bool beside, required bool callsNext}) {
    final visit = _of(view, beside: beside);
    if (visit == null) {
      if (callsNext) return [const Rise(child: _CallNext())];
      if (!day.today) return const [];
      final check = view.day.check.length;
      return [
        Rise(
          child: CareEmpty(
            icon: 'check',
            title: tr('You have seen everyone booked today'),
            line: check == 0
                ? tr('New visits booked for today will appear here.')
                : tr('{0} ended with no arrival recorded. Say whether they came.', [count(check, 'visit')]),
            action: tr('See tomorrow'),
            onAction: () => day.go(date: ClinicClock.shiftDate(todayIso(), 1)),
          ),
        ),
      ];
    }
    CarePill pill(String label, DayAction action) => recordPill(context, day, visit, label, action);
    return [
      Rise(
        key: ValueKey(visit.id),
        child: NowCard(
          day: day,
          visit: visit,
          own: true,
          what: _what(view, visit),
          pills: switch (visit.state) {
            'IN_CONSULTATION' => [pill(tr('Complete visit'), DayAction.complete)],
            // A place in the queue is started by calling it, on the queue itself.
            'ARRIVED' => visit.sessionId == null ? [pill(tr('Start consultation'), DayAction.start)] : const [],
            'DISRUPTED' => const [],
            _ => switch (groupOf(visit)) {
              DeskGroup.check => cameOrNot(context, day, visit),
              DeskGroup.due when day.today => [pill(tr('They are here'), DayAction.arrive)],
              _ => const [],
            },
          },
        ),
      ),
      if (day.store.directory?.type(visit.typeId)?.intakeForm != null) ...[
        const SizedBox(height: 12),
        PatientAnswers(key: ValueKey('answers-${visit.id}'), api: day.store.api, visitId: visit.id),
      ],
      if (beside) ...[const SizedBox(height: 14), DayFacts(day: day, visit: visit)],
    ];
  }

  /// Why this patient is on the card, and when they are booked.
  String _what(DoctorDayView view, Appointment visit) {
    final time = ClinicClock.time(visit.startAt);
    if (groupOf(visit) == DeskGroup.check) return tr('No arrival recorded, {0}', [time]);
    final now = day.today && visit == view.now?.visit ? view.now?.stage : null;
    if (now == Stage.next) {
      final late = minutesLate(visit);
      return late > 0 ? tr('Next, {0}, {1} min late', [time, late]) : tr('Next, not here yet, {0}', [time]);
    }
    final what = switch (now) {
      Stage.seeing => tr('With you now'),
      Stage.ready => tr('Ready for you'),
      _ => standingOf(visit, today: day.today, own: true)?.text ?? tr('Expected'),
    };
    return '$what, $time';
  }

  List<Widget> _list(BuildContext context, DoctorDayView view, {required bool beside}) {
    final show = _show(view);
    final front = _of(view, beside: beside);
    // The patient of the moment is the card on top, so "To see" lists the others.
    final see = beside ? view.see : view.see.where((v) => v != view.now?.visit).toList();
    List<Appointment> of(String id) => switch (id) {
      'see' => see,
      'seen' => view.seen,
      'check' => view.day.check,
      _ => view.day.all,
    };
    final tabs = [
      for (final t in _tabs)
        if (t.$1 != 'check' || show == 'check') t,
    ];
    final listed = of(show);
    return [
      if (day.today && view.day.check.isNotEmpty && show != 'check') ...[
        SettleLine(tr('{0} to settle', [count(view.day.check.length, 'arrival')]), onTap: () => day.go(show: 'check')),
        const SizedBox(height: 8),
      ],
      if (day.today) ...[
        CareTabs(
          labels: [for (final (id, label) in tabs) '$label ${of(id).length}'],
          at: tabs.indexWhere((t) => t.$1 == show),
          onPick: (i) => day.go(show: tabs[i].$1),
        ),
        const SizedBox(height: 8),
      ],
      if (listed.isNotEmpty)
        PagedDay(
          key: ValueKey((day.date, show)),
          visits: listed,
          card: (visit) => DayVisit(
            visit: visit,
            name: day.nameOf(visit),
            detail: [
              placeOrDoctor(day.store, visit, own: true),
              day.store.directory?.type(visit.typeId)?.name ?? tr('Visit'),
            ],
            standing: groupOf(visit) == DeskGroup.check ? null : standingOf(visit, today: day.today, own: true),
            on: beside && visit == front,
            busy: day.busy,
            onOpen: () => beside ? day.pick(visit) : openVisit(context, visit),
            onAnswer: groupOf(visit) == DeskGroup.check
                ? (came) => unawaited(day.record(context, visit, came ? DayAction.arrive : DayAction.missed))
                : null,
          ),
        )
      else
        switch (show) {
          'seen' => CareEmpty(
            icon: 'check',
            title: tr('Nobody seen yet today'),
            line: tr('Visits you complete are kept here.'),
          ),
          'check' => CareEmpty(
            icon: 'check',
            title: tr('Nothing left to check'),
            line: tr('Visits that end with no arrival recorded are asked about here.'),
          ),
          _ => CareEmpty(
            icon: 'users',
            title: view.now != null ? tr('Nobody after this patient') : tr('Nobody is left to see'),
            line: day.store.runsQueue
                ? tr('The next patient comes from the queue.')
                : tr('New visits booked for today will appear here.'),
          ),
        },
    ];
  }
}

/// Nobody is with the doctor, and the queue decides who is next.
class _CallNext extends StatelessWidget {
  const _CallNext();

  @override
  Widget build(BuildContext context) => CareStatement(
    eyebrow: tr('The queue'),
    title: tr('Call your next patient'),
    facts: [
      Text(
        tr('The queue shows who has arrived and whose turn it is. The patient you call opens here.'),
        style: Words.body(quietOnStatement),
      ),
    ],
    actions: [
      Expanded(
        child: CarePills(
          pills: [
            CarePill(
              tr('Open the queue'),
              icon: 'listOrdered',
              kind: PillKind.onStatement,
              onTap: () => context.go('/console/queue'),
            ),
          ],
        ),
      ),
    ],
  );
}

/// What the patient answered before the visit. Closed until it is asked for:
/// the screen may be in sight of others, and each reading is recorded.
class PatientAnswers extends StatefulWidget {
  const PatientAnswers({super.key, required this.api, required this.visitId});
  final Api api;
  final String visitId;

  @override
  State<PatientAnswers> createState() => _PatientAnswersState();
}

class _PatientAnswersState extends State<PatientAnswers> {
  bool open = false;
  Map<String, dynamic>? care;
  bool failed = false;

  Future<void> _toggle() async {
    setState(() {
      open = !open;
      failed = false;
    });
    if (!open || care != null) return;
    try {
      final found = await widget.api.get('/appointments/${Uri.encodeComponent(widget.visitId)}/care-context');
      if (mounted) setState(() => care = found);
    } on ApiError {
      if (mounted) setState(() => failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      padding: EdgeInsets.zero,
      radius: 24,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Pressable(
            onTap: () => unawaited(_toggle()),
            radius: 24,
            ink: look.next,
            semanticLabel: tr('{0} the answers before the visit. Only you and the patient read these', [
              open ? tr('Hide') : tr('Show'),
            ]),
            builder: (context, _) => Padding(
              padding: const EdgeInsets.fromLTRB(18, 14, 18, 14),
              child: Row(
                children: [
                  AtriaIcon('lock', size: 20, color: look.nextInk),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(tr('Answers before the visit'), style: Words.body(look.title, weight: 700)),
                        Text(tr('Only you and the patient read these'), style: Words.detail(look.detail)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(open ? tr('Hide') : tr('Show'), style: Words.detail(look.nextInk, weight: 700)),
                ],
              ),
            ),
          ),
          AnimatedSize(
            duration: AtriaMotion.spatialDefaultDuration,
            curve: AtriaMotion.spatialDefault,
            alignment: Alignment.topCenter,
            child: open
                ? Padding(padding: const EdgeInsets.fromLTRB(20, 2, 20, 18), child: _said(look))
                : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }

  Widget _said(Look look) {
    if (failed) return Text(tr('The answers could not be read. Try again.'), style: Words.body(look.bad));
    if (care == null) return CareLoading(tr('Reading the answers'), height: 72);
    final form = IntakeForm.of(care?['form']);
    final answers = (care?['answers'] as Map?)?.cast<String, Object?>();
    if (form == null || answers == null) {
      return Text(
        tr('The patient has not answered yet. They can until the visit starts.'),
        style: Words.body(look.detail),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (i, f) in form.fields.indexed) ...[
          if (i > 0) const SizedBox(height: 12),
          Text(f.label, style: Words.detail(look.detail)),
          const SizedBox(height: 2),
          Text(answerText(f, answers[f.id]), style: Words.body(look.title, weight: 600)),
        ],
      ],
    );
  }
}

/// What somebody else changed in a doctor's hours and time off (ADR 0040),
/// told to that doctor until they say they have read it. They were emailed
/// too, so a reading that fails here says nothing.
class HoursNews extends StatefulWidget {
  const HoursNews({super.key, required this.store, this.here = false});
  final StaffStore store;

  /// Said on the page of the hours themselves, so nothing leads there.
  final bool here;

  @override
  State<HoursNews> createState() => _HoursNewsState();
}

class _HoursNewsState extends State<HoursNews> {
  static const _spelled = 3;
  static List<String> get _days => [
    tr('Monday'),
    tr('Tuesday'),
    tr('Wednesday'),
    tr('Thursday'),
    tr('Friday'),
    tr('Saturday'),
    tr('Sunday'),
  ];
  List<Map<String, dynamic>> changes = const [];
  String? upTo;
  bool failed = false;

  String get _path => '/clinicians/${Uri.encodeComponent(widget.store.me.staffId ?? '')}/changes';

  @override
  void initState() {
    super.initState();
    unawaited(_read());
  }

  Future<void> _read() async {
    try {
      final found = await widget.store.api.get(_path);
      if (!mounted) return;
      setState(() {
        changes = (found['changes'] as List? ?? const []).cast<Map<String, dynamic>>();
        upTo = found['upTo'] as String?;
      });
    } on ApiError {
      // News, not a state to repair.
    }
  }

  Future<void> _dismiss() async {
    final (was, to) = (changes, upTo);
    setState(() {
      changes = const [];
      failed = false;
    });
    try {
      await widget.store.api.send('POST', '$_path/seen', {'upTo': to});
    } on ApiError {
      if (mounted) {
        setState(() {
          changes = was;
          failed = true;
        });
      }
    }
  }

  static String _span(Object? hours) => hours is Map ? tr('{0} to {1}', [hours['start'], hours['end']]) : tr('Day off');

  static String _what(Map<String, dynamic> c) => c['what'] == 'HOURS'
      ? tr('Working hours:')
      : switch ((c['kind'], c['givenBack'] == true)) {
          ('LEAVE', false) => tr('Leave added:'),
          ('LEAVE', true) => tr('Leave removed:'),
          ('BLOCK', false) => tr('Time blocked:'),
          ('BLOCK', true) => tr('Time no longer blocked:'),
          (_, false) => tr('Marked unavailable:'),
          (_, true) => tr('Available again:'),
        };

  static String _said(Map<String, dynamic> c) {
    if (c['what'] == 'HOURS') {
      return [
        for (final d in (c['days'] as List? ?? const []).cast<Map<String, dynamic>>())
          tr('{0}, {1} (was {2})', [_days[(d['weekday'] as num).toInt()], _span(d['after']), _span(d['before'])]),
      ].join('. ');
    }
    String day(Object? date) => ClinicClock.day(ClinicClock.onDate('$date'));
    final when = c['from'] == c['to'] ? day(c['from']) : tr('{0} to {1}', [day(c['from']), day(c['to'])]);
    return c['startTime'] == null ? when : tr('{0}, {1} to {2}', [when, c['startTime'], c['endTime']]);
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    if (changes.isEmpty || upTo == null) return const SizedBox.shrink();
    final last = DateTime.parse('${changes.last['at']}');
    final names = {for (final c in changes) c['by'] as String?}.nonNulls.join(tr(' and '));
    final moment = '${ClinicClock.day(last)}, ${ClinicClock.time(last)}';
    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Rise(
        child: CareCard(
          color: look.soft,
          lifted: false,
          radius: 24,
          padding: const EdgeInsets.fromLTRB(18, 16, 14, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Text(tr('Your schedule changed'), style: Words.name(look.onSoft, weight: 700)),
              ),
              for (final c in changes.take(_spelled)) ...[
                const SizedBox(height: 4),
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: '${_what(c)} ',
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontVariations: [FontVariation.weight(700)],
                        ),
                      ),
                      TextSpan(text: _said(c)),
                    ],
                  ),
                  style: Words.detail(look.onSoft),
                ),
              ],
              if (changes.length > _spelled) ...[
                const SizedBox(height: 4),
                Text(
                  tr('And {0}', [count(changes.length - _spelled, 'more change')]),
                  style: Words.detail(look.onSoft),
                ),
              ],
              const SizedBox(height: 6),
              Text(
                names.isEmpty ? moment : tr('Changed by {0}, {1}', [names, moment]),
                style: Words.small(look.onSoft),
              ),
              if (failed) ...[
                const SizedBox(height: 6),
                Text(tr('That did not go through. Try again.'), style: Words.detail(look.bad, weight: 700)),
              ],
              Transform.translate(
                offset: const Offset(-6, 0),
                child: Wrap(
                  spacing: 14,
                  children: [
                    if (!widget.here) CareLink(tr('See my hours'), onTap: () => context.go('/console/availability')),
                    CareLink(tr('Got it'), onTap: () => unawaited(_dismiss())),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
