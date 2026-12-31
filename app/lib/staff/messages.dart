import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_chart.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart' show Pressable;
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'message_rules.dart';
import 'register.dart';
import 'shown_top.dart';

/// How far back the log is offered.
const _backDays = 730;

/// The unit's messages of one day (FR-MSG-05; web: Messages.tsx): what went
/// out and what became of it, the failed ones first, each on its own card with
/// the number on file now, so the desk can phone who a reminder did not reach.
/// What became of the day as a whole is drawn beside the list where there is
/// room, and is the last tab elsewhere.
class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key, required this.store, this.failed = false});
  final StaffStore store;

  /// Opened from a line that says some have failed.
  final bool failed;

  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

class _MessagesScreenState extends State<MessagesScreen> {
  StaffStore get store => widget.store;
  String date = todayIso();
  late final LiveRead<List<LoggedMessage>> live = LiveRead(store.api, _read)..addListener(_drawn);

  /// SMS or EMAIL, or both.
  String? channel;

  /// What the list is narrowed to; null for all of them.
  late Went? show = widget.failed ? Went.failed : null;
  bool charts = false;
  int page = 0;

  Future<List<LoggedMessage>> _read() async {
    final found = await store.api.get('/clinics/${Uri.encodeComponent(store.clinicId ?? '')}/messages?day=$date');
    return [for (final m in (found['messages'] as List? ?? const [])) LoggedMessage((m as Map).cast())];
  }

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    live;
  }

  @override
  void didUpdateWidget(MessagesScreen old) {
    super.didUpdateWidget(old);
    if (widget.failed && !old.failed) show = Went.failed;
  }

  @override
  void dispose() {
    live.dispose();
    super.dispose();
  }

  bool get today => date == todayIso();

  void _go(String to) {
    if (to == date) return;
    setState(() {
      date = to;
      show = null;
      page = 0;
    });
    live.again();
  }

  void _show(Went? which, {bool drawn = false}) => setState(() {
    show = which;
    charts = drawn;
    page = 0;
  });

  Future<void> _change() async {
    final asked = await showCareSheet<_Asked>(context, builder: (_) => _Ask((date: date, channel: channel)));
    if (asked == null || !mounted) return;
    setState(() {
      channel = asked.channel;
      page = 0;
    });
    _go(asked.date);
  }

  void _call(LoggedMessage m) => unawaited(launchUrl(Uri(scheme: 'tel', path: m.phone)));

  Future<void> _open(LoggedMessage m) async {
    final act = await showCareSheet<VoidCallback>(
      context,
      builder: (sheet) => CareSheet(
        icon: 'mail',
        title: m.who,
        line: tr('{0}, by {1} at {2}', [m.kind, m.by.toLowerCase(), ClinicClock.time(m.at)]),
        pills: [
          if (m.visitAt != null)
            CarePill(
              tr('See the visit'),
              kind: m.phone == null ? PillKind.main : PillKind.soft,
              onTap: () => Navigator.of(sheet).pop(() => unawaited(context.push('/console/visits/${m.visitId}'))),
            ),
          if (m.phone != null)
            CarePill(tr('Call'), icon: 'phone', onTap: () => Navigator.of(sheet).pop(() => _call(m)))
          else if (m.visitAt == null)
            CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop()),
        ],
        children: [
          CareFacts(
            title: m.went.label,
            facts: [
              (tr('Why'), m.why ?? ''),
              if (m.why != null) (tr('What the service said'), m.reason ?? ''),
              (tr('Phone'), m.phone == null ? tr('No phone on file') : phoneShown(m.phone)),
              if (m.visitAt case final at?)
                (tr('Visit'), tr('{0} at {1}', [ClinicClock.day(at), ClinicClock.time(at)])),
            ],
          ),
        ],
      ),
    );
    if (mounted) act?.call();
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final all = live.value;
    final when = today ? tr('Today') : ClinicClock.day(ClinicClock.onDate(date));
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          ShownTop(
            tr('Messages'),
            words: [
              when,
              switch (channel) {
                'SMS' => tr('texts'),
                'EMAIL' => tr('emails'),
                _ => tr('text and email'),
              },
            ].join(', '),
            hint: tr('Change what is shown'),
            onChange: () => unawaited(_change()),
            back: tr('Previous day'),
            next: tr('Next day'),
            onBack: () => _go(ClinicClock.shiftDate(date, -1)),
            onNext: today ? null : () => _go(ClinicClock.shiftDate(date, 1)),
          ),
          const SizedBox(height: 10),
          if (all == null)
            live.failure == null
                ? CareLoading(tr('Loading the messages'), height: 300)
                : CareEmpty(
                    icon: 'mail',
                    title: tr('The messages could not be loaded'),
                    line: tr('Check your connection and try again.'),
                    action: tr('Try again'),
                    onAction: live.again,
                  )
          else if (all.isEmpty)
            CareEmpty(
              icon: 'mail',
              title: today ? tr('Nothing has gone out yet today') : tr('Nothing went out on {0}', [when]),
              line: tr('Confirmations, reminders and changes are listed here as they go out, the failed ones first.'),
              action: today ? tr('See yesterday') : tr('Go to today'),
              onAction: () => _go(today ? ClinicClock.shiftDate(date, -1) : todayIso()),
            )
          else
            _day([...all.where((m) => channel == null || m.channel == channel)]),
        ],
      ),
    );
  }

  Widget _day(List<LoggedMessage> listed) {
    if (listed.isEmpty) return _none();
    final counts = countsOf(listed);
    return DayColumns(
      front: (beside) => beside ? _charts(listed, counts) : const [],
      list: (beside) {
        final drawn = charts && !beside;
        final offered = [
          for (final went in Went.values)
            if (went != Went.held || counts[went]! > 0) went,
        ];
        final chosen = listed.where((m) => show == null || m.went == show).toList();
        final pages = Pages(chosen, phonePage, page);
        return [
          _line(counts),
          const SizedBox(height: 4),
          CareTabs(
            labels: [
              tr('All {0}', [listed.length]),
              for (final went in offered) '${went.label} ${counts[went]}',
              if (!beside) tr('Charts'),
            ],
            at: drawn ? offered.length + 1 : (show == null ? 0 : offered.indexOf(show!) + 1),
            onPick: (i) => i > offered.length ? _show(null, drawn: true) : _show(i == 0 ? null : offered[i - 1]),
          ),
          const SizedBox(height: 14),
          if (drawn)
            ..._charts(listed, counts)
          else if (chosen.isEmpty)
            _none()
          else ...[
            for (final (i, m) in pages.shown.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              Rise(
                key: ValueKey(m.id),
                index: i < 6 ? i : 6,
                child: _MessageCard(m, first: i == 0, onOpen: () => unawaited(_open(m)), onCall: () => _call(m)),
              ),
            ],
            if (pages.pages > 1)
              Pager.of(
                pages,
                noun: tr('messages'),
                onPrevious: () => setState(() => page = pages.page - 1),
                onNext: () => setState(() => page = pages.page + 1),
              ),
          ],
        ];
      },
    );
  }

  Widget _line(MessageCounts counts) {
    final look = context.look;
    final said = dayLine(counts);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: said.strong,
              style: Words.body(said.tone == Tone.neutral ? look.title : toneInk(look, said.tone), weight: 700),
            ),
            if (said.rest != null) TextSpan(text: ', ${said.rest}'),
          ],
        ),
        style: Words.body(look.detail),
      ),
    );
  }

  Widget _none() {
    final failed = show == Went.failed;
    return CareEmpty(
      icon: 'mail',
      title: failed ? tr('No message has failed') : tr('No message matches'),
      line: failed
          ? tr('One that does not reach its patient appears here with the number to phone.')
          : tr('Others went out that day.'),
      action: tr('Show them all'),
      onAction: () {
        channel = null;
        _show(null);
      },
    );
  }

  List<Widget> _charts(List<LoggedMessage> listed, MessageCounts counts) => [
    CareRing(title: tr('What became of them'), parts: _parts(context, counts), whole: 'messages'),
    const SizedBox(height: 14),
    CareBars(
      title: tr('By kind of message'),
      rows: [for (final k in kindsOf(listed)) (id: k.id, label: k.label, parts: _parts(context, k.counts))],
    ),
  ];

  static List<ChartPart> _parts(BuildContext context, MessageCounts counts) {
    final look = context.look;
    return [
      (label: Went.delivered.label, color: look.next, value: counts[Went.delivered]!),
      (label: Went.sent.label, color: Color.lerp(look.card, look.light, .48)!, value: counts[Went.sent]!),
      (label: Went.failed.label, color: look.badMark, value: counts[Went.failed]!),
      (label: Went.held.label, color: const Color(0xFF94A3B8), value: counts[Went.held]!),
    ];
  }
}

/// One message: when, who it was for, and what became of it. One that failed
/// is answered with a call; the rest is behind the card.
class _MessageCard extends StatelessWidget {
  const _MessageCard(this.m, {required this.first, required this.onOpen, required this.onCall});
  final LoggedMessage m;

  /// The first on the page, whose call is the one thing to do.
  final bool first;
  final VoidCallback onOpen;
  final VoidCallback onCall;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final tone = switch (m.went) {
      Went.failed => Tone.cancelled,
      Went.delivered => Tone.confirmed,
      _ => Tone.neutral,
    };
    final why = m.why;
    return CareCard(
      padding: EdgeInsets.zero,
      radius: 24,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Pressable(
            onTap: onOpen,
            radius: 24,
            scale: .985,
            ink: look.next,
            semanticLabel: [ClinicClock.time(m.at), m.who, m.went.label, m.kind, m.by, ?why].join(', '),
            builder: (context, _) => Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: MediaQuery.textScalerOf(context).scale(50),
                    child: Text(
                      ClinicClock.time(m.at),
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
                        Text(m.who, style: Words.name(look.title, weight: 700)),
                        Wrap(
                          spacing: 12,
                          runSpacing: 1,
                          children: [
                            Text(m.went.label, style: Words.detail(toneInk(look, tone), weight: 700)),
                            Text(m.kind, style: Words.detail(look.detail)),
                            Text(m.by, style: Words.detail(look.detail)),
                          ],
                        ),
                        if (why != null) ...[const SizedBox(height: 4), Text(why, style: Words.detail(look.detail))],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (m.toCall)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
              child: Semantics(
                label: m.who,
                child: CarePill(
                  tr('Call {0}', [phoneShown(m.phone)]),
                  icon: 'phone',
                  kind: first ? PillKind.main : PillKind.soft,
                  onTap: onCall,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

typedef _Asked = ({String date, String? channel});

/// Which day, and whether texts, emails or both.
class _Ask extends StatefulWidget {
  const _Ask(this.now);
  final _Asked now;

  @override
  State<_Ask> createState() => _AskState();
}

class _AskState extends State<_Ask> {
  late var asked = widget.now;

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'mail',
    title: tr('What to show'),
    line: tr('A day of messages, and how they were sent.'),
    pills: [
      CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(context).pop()),
      CarePill(tr('Show them'), onTap: () => Navigator.of(context).pop(asked)),
    ],
    children: [
      CarePressField(
        label: tr('Day'),
        icon: 'calendar',
        words: asked.date == todayIso() ? tr('Today') : ClinicClock.long(ClinicClock.onDate(asked.date)),
        onTap: () async {
          final picked = await pickCareDate(
            context,
            value: asked.date,
            first: ClinicClock.shiftDate(todayIso(), -_backDays),
            last: todayIso(),
            title: tr('Pick a day'),
          );
          if (picked != null) setState(() => asked = (date: picked, channel: asked.channel));
        },
      ),
      const SizedBox(height: 18),
      ChoiceLine(
        tr('Sent by'),
        options: [(null, tr('Text and email')), ('SMS', tr('Text')), ('EMAIL', tr('Email'))],
        value: asked.channel,
        onPick: (channel) => setState(() => asked = (date: asked.date, channel: channel)),
      ),
    ],
  );
}
