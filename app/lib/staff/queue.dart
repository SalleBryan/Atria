import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'queue_rules.dart';
import 'queue_sheets.dart';
import 'refusals.dart';
import 'visit_changes.dart';

/// The outpatient queue, for the desk, the doctors and the unit manager
/// (web: Queue.tsx, FR-BKG-10, FR-BKG-13, ADR 0022).
///
/// One card is solid blue and says what to do next: call this patient, wait
/// for that one, invite someone, or finish with the patient in the room. What
/// a call costs is on it before the press. Everyone still to be called is a
/// card each, in the order their places were taken, with one button; what is
/// done less often is behind the three dots. The session's own figures and
/// rules are a tab, and on a wide screen stay open.
class StaffQueueScreen extends StatefulWidget {
  const StaffQueueScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<StaffQueueScreen> createState() => _StaffQueueScreenState();
}

class _StaffQueueScreenState extends State<StaffQueueScreen> {
  StaffStore get store => widget.store;
  Api get api => store.api;
  QueueActs get acts => QueueActs(store.role);

  late final sessions = LiveRead<List<QueueSessionInfo>>(api, () async {
    final r = await api.get('/clinics/${Uri.encodeComponent(store.clinicId ?? '')}/sessions');
    return [for (final s in (r['sessions'] as List? ?? const [])) QueueSessionInfo(s as Map<String, dynamic>)];
  })..addListener(_drawn);

  /// The session chosen, or the first of the day that is not over.
  String? chosen;

  /// Every session of the fortnight, in place of one as it runs.
  bool planning = false;
  bool searching = false;
  final words = TextEditingController();
  final scroll = ScrollController();

  void _drawn() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    sessions;
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    sessions.dispose();
    words.dispose();
    scroll.dispose();
    super.dispose();
  }

  List<QueueSessionInfo> get todays => [
    for (final s in sessions.value ?? const <QueueSessionInfo>[])
      if (s.date == todayIso()) s,
  ];

  QueueSessionInfo? get session {
    final all = todays;
    return all.where((s) => s.id == chosen).firstOrNull ?? all.where((s) => !s.closed).firstOrNull ?? all.firstOrNull;
  }

  /// A sheet that changed something says what, and everything is read again.
  Future<void> done(Future<String?> open) async {
    final said = await open;
    if (said == null || !mounted) return;
    unawaited(HapticFeedback.mediumImpact());
    say(context, said);
    unawaited(sessions.read());
    store.changed();
  }

  Future<void> _which() async {
    final now = session;
    final picked = await pickCare<String>(
      context,
      title: 'Which session',
      line: 'One of today, or everything published for the next two weeks.',
      icon: 'calendar',
      value: planning ? '' : now?.id,
      options: [
        for (final s in todays)
          (value: s.id, label: 'This ${s.part.toLowerCase()}', hint: '${s.hours}, ${s.says.toLowerCase()}'),
        (value: '', label: 'All sessions', hint: 'Hours, doctors and places taken'),
      ],
    );
    if (picked == null) return;
    setState(() {
      planning = picked.value.isEmpty;
      if (!planning) chosen = picked.value;
      _quiet();
    });
    // Another session is read from its top.
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  void _quiet() {
    searching = false;
    words.clear();
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final shown = session;
    final live = !planning && shown != null;
    final adds = live && !shown.closed && acts.adds;
    return RefreshIndicator(
      color: look.next,
      onRefresh: () async {
        await sessions.read();
        store.changed();
      },
      child: ListView(
        controller: scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          StaffTop(
            'Queue',
            tools: [
              if (live)
                CareIconButton(
                  searching ? 'close' : 'search',
                  label: searching ? 'Close the search' : 'Search',
                  fill: look.card,
                  onTap: () => setState(() {
                    final open = !searching;
                    _quiet();
                    searching = open;
                  }),
                ),
              if (planning && acts.publishes)
                AddButton('Publish a session', onTap: () => unawaited(done(publishSession(context, store))))
              else if (adds)
                AddButton('Add a walk-in', onTap: () => unawaited(done(giveAPlace(context, store, shown, fee: _fee)))),
            ],
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: CarePicked(
              hint: 'Choose another session',
              words: planning
                  ? 'All sessions'
                  : shown == null
                  ? 'Today'
                  : 'This ${shown.part.toLowerCase()}, ${shown.hours}',
              onTap: () => unawaited(_which()),
            ),
          ),
          if (searching)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: SearchSuggest(
                controller: words,
                autofocus: true,
                placeholder: 'Name, place or reference',
                onChanged: (_) => setState(() {}),
                groups: const [],
              ),
            ),
          const SizedBox(height: 14),
          if (sessions.value == null)
            sessions.failure == null
                ? const CareLoading('Loading the queue', height: 300)
                : CareEmpty(
                    icon: 'calendar',
                    title: 'The sessions could not be loaded',
                    line: 'Check your connection and try again.',
                    action: 'Try again',
                    onAction: sessions.again,
                  )
          else if (planning)
            _Sessions(page: this)
          else if (shown == null)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                CareEmpty(
                  icon: 'calendar',
                  title: 'No session today',
                  line: acts.publishes
                      ? 'Publish one and patients can take a place in its queue, online or at the desk.'
                      : "The queue opens here once the unit's manager publishes a session.",
                  action: acts.publishes
                      ? 'Publish a session'
                      : sessions.value!.isEmpty
                      ? null
                      : 'See coming sessions',
                  onAction: () => acts.publishes
                      ? unawaited(done(publishSession(context, store)))
                      : setState(() => planning = true),
                ),
                if (acts.publishes && sessions.value!.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  CarePill('See coming sessions', kind: PillKind.soft, onTap: () => setState(() => planning = true)),
                ],
              ],
            )
          else
            _Live(
              key: ValueKey(shown.id),
              store: store,
              session: shown,
              words: words.text.trim(),
              onFee: (fee) => _fee = fee,
              onAdd: adds ? () => unawaited(done(giveAPlace(context, store, shown, fee: _fee))) : null,
            ),
        ],
      ),
    );
  }

  /// What a walk-in will be asked for, as the live queue last said.
  String? _fee;
}

// ------------------------------------------------------- one session as it runs

enum _Show { line, here, inside, done, session }

const _showing = {
  _Show.line: 'To call',
  _Show.here: 'Here',
  _Show.inside: 'With a doctor',
  _Show.done: 'Finished',
  _Show.session: 'Session',
};

/// Places on one page before the rest are paged.
const _rows = 50;

class _Live extends StatefulWidget {
  const _Live({
    super.key,
    required this.store,
    required this.session,
    required this.words,
    required this.onFee,
    required this.onAdd,
  });
  final StaffStore store;
  final QueueSessionInfo session;
  final String words;
  final ValueChanged<String?> onFee;
  final VoidCallback? onAdd;

  @override
  State<_Live> createState() => _LiveState();
}

class _LiveState extends State<_Live> {
  /// How often the queue is read again while it is on screen: more than one person works it.
  static const _every = Duration(seconds: 30);

  /// How often the time left of a hold is worked out again.
  static const _tick = Duration(seconds: 15);

  StaffStore get store => widget.store;
  Api get api => store.api;
  QueueActs get acts => QueueActs(store.role);
  String get _path => '/sessions/${Uri.encodeComponent(widget.session.id)}';

  late final live = LiveRead<LiveQueue>(api, () async => LiveQueue(await api.get('$_path/queue')), every: _every)
    ..addListener(_read);
  late final Timer _clock;
  _Show show = _Show.line;
  int page = 0;
  String? busy;
  String? failure;
  String? doctorId;

  /// The whole of who a call goes ahead of, asked for on a phone.
  bool why = false;

  @override
  void initState() {
    super.initState();
    store.addListener(live.read);
    _clock = Timer.periodic(_tick, (_) => setState(() {}));
  }

  void _read() {
    widget.onFee(live.value?.walkInFee);
    if (mounted) setState(() {});
  }

  @override
  void didUpdateWidget(_Live old) {
    super.didUpdateWidget(old);
    if (old.words != widget.words) page = 0;
  }

  @override
  void dispose() {
    _clock.cancel();
    store.removeListener(live.read);
    live.dispose();
    super.dispose();
  }

  bool get open => !widget.session.closed;
  String? get mineId => store.me.staffId;

  List<Clinician> get doctors => [
    for (final c in store.directory?.clinicians ?? const <Clinician>[])
      if (c.clinicId == store.clinicId) c,
  ];

  /// Whom a call is for: the doctor themselves, the one chosen, or the only one there is.
  String? get callsFor {
    if (acts.isDoctor) return mineId;
    final all = doctors;
    return all.any((d) => d.id == doctorId) ? doctorId : (all.length == 1 ? all.first.id : null);
  }

  /// Does one thing and reads the queue again: refused or not, it is not what the page thought.
  Future<void> step(String path, String said, [Object? body]) async {
    setState(() {
      busy = path;
      failure = null;
    });
    try {
      await api.send('POST', path, body);
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) say(context, said);
      why = false;
    } on ApiError catch (e) {
      unawaited(HapticFeedback.heavyImpact());
      failure = staffFailure(e);
    }
    await live.read();
    if (mounted) setState(() => busy = null);
  }

  Future<void> record(Ticket ticket, String what, String said, [Object? body]) =>
      step('/appointments/${Uri.encodeComponent(ticket.id)}/$what', said, body);

  Future<void> done(Future<String?> open) async {
    final said = await open;
    if (said == null || !mounted) return;
    unawaited(HapticFeedback.mediumImpact());
    say(context, said);
    setState(() => failure = null);
    store.changed();
    await live.read();
  }

  /// Sent from a question's own sheet, which stays open to say why it did not go through.
  Future<String?> _sent(String path, Object? body) async {
    try {
      await api.send('POST', path, body);
      return null;
    } on ApiError catch (e) {
      return staffFailure(e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final queue = live.value;
    if (queue == null) {
      return live.failure == null
          ? const CareLoading('Loading the queue', height: 300)
          : CareEmpty(
              icon: 'users',
              title: 'The queue could not be loaded',
              line: 'Check your connection and try again.',
              action: 'Try again',
              onAction: live.again,
            );
    }
    final next = queue.next;
    final wrong = [
      if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 14)],
    ];
    if (next is NoPlaces) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...wrong,
          CareEmpty(
            icon: 'users',
            title: 'Nobody has a place yet',
            line: open
                ? 'Online bookings and walk-ins line up here, in the order they take their places.'
                : 'This session closed with no places taken.',
            action: widget.onAdd == null ? null : 'Add a walk-in',
            onAction: widget.onAdd,
          ),
          if (open && acts.tunes && queue.policy != null) ...[
            const SizedBox(height: 12),
            CarePill('Rules for today', kind: PillKind.soft, icon: 'sliders', onTap: () => _rules(queue)),
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ...wrong,
        DayColumns(
          front: (beside) => [
            // Looking for someone on a phone, the matches come first.
            if (beside || widget.words.isEmpty) ..._strong(context, queue, next, brief: !beside),
            if (beside) ...[..._panels(queue)],
          ],
          list: (beside) => _list(context, queue, next, beside: beside),
        ),
      ],
    );
  }

  // ------------------------------------------------------------- what is next

  List<Widget> _strong(BuildContext context, LiveQueue queue, NextStep next, {required bool brief}) {
    // A doctor finishes with the patient in the room before the next is called, so that is the step shown.
    final mine = acts.isDoctor
        ? queue.of(Group.inside).where((t) => t.clinicianId == mineId).toList()
        : const <Ticket>[];
    if (mine.isNotEmpty) {
      final then = switch (next) {
        CallThem(:final ticket) || NobodyHere(:final ticket) => (queue.nameOf(ticket), ticket.position ?? 0),
        HeldFor(:final id, :final place) => (queue.named(id), place),
        _ => null,
      };
      return [
        for (final ticket in mine) ...[
          Rise(
            key: ValueKey(ticket.id),
            child: CareStatement(
              eyebrow: 'With you now, place ${ticket.position}',
              title: queue.nameOf(ticket),
              actions: _pills([
                CarePill(
                  'Done',
                  icon: 'checkMark',
                  kind: PillKind.onStatement,
                  busy: busy?.endsWith('${ticket.id}/complete') ?? false,
                  onTap: busy == null ? () => finish(queue, ticket) : null,
                ),
                CarePill('Open visit', kind: PillKind.quietOnStatement, onTap: () => openVisit(context, ticket)),
              ]),
            ),
          ),
          const SizedBox(height: 14),
        ],
        if (then != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
            child: Text('After this, ${then.$1}, place ${then.$2}', style: Words.body(context.look.detail)),
          ),
      ];
    }
    final card = switch (next) {
      CallThem() => _call(queue, next, brief: brief),
      HeldFor() => _held(queue, next),
      NobodyHere(:final ticket) => _absent(queue, ticket),
      _ => null,
    };
    return [
      if (card != null) ...[Rise(key: ValueKey(card.title), child: card), if (!brief) const SizedBox(height: 14)],
    ];
  }

  List<Widget> _pills(List<CarePill> pills) => [if (pills.isNotEmpty) Expanded(child: CarePills(pills: pills))];

  CareStatement _call(LiveQueue queue, CallThem next, {required bool brief}) {
    final ticket = next.ticket;
    final passes = next.passes;
    // A call that would run past someone's time says so without being asked.
    final full = !brief || why || next.breach || passes.isEmpty;
    String passed(({String id, int place, DateTime? until}) p) =>
        '${queue.named(p.id)} (place ${p.place}${p.until == null ? '' : ', window ends ${ClinicClock.time(p.until!)}'})';
    final String line;
    if (passes.isEmpty) {
      line = 'Here now.';
    } else if (full) {
      line = [
        'Goes ahead of ${passes.map(passed).join(', ')}, who ',
        passes.length == 1
            ? 'is not here yet and is called next on arrival.'
            : 'are not here yet and are called next as they arrive.',
        if (next.breach) ' A consultation takes about ${next.minutes} min, longer than their window has left.',
      ].join();
    } else {
      final more = passes.length - 1;
      line = 'Ahead of ${queue.named(passes.first.id)}${more == 0 ? '' : ' and $more more'}, not here yet.';
    }
    return CareStatement(
      eyebrow: '${ticket.urgent ? 'Urgent, call now' : 'Next to call'}, place ${ticket.position}',
      title: queue.nameOf(ticket),
      facts: [
        Text(line, style: Words.body(quietOnStatement)),
        if (!full)
          Pressable(
            onTap: () => setState(() => why = true),
            radius: 12,
            ink: onStatement,
            semanticLabel: 'Why',
            builder: (context, _) => Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(
                'Why',
                style: Words.body(onStatement, weight: 700).copyWith(decoration: TextDecoration.underline),
              ),
            ),
          ),
      ],
      actions: _pills([
        if (acts.calls && open) ...[
          CarePill(
            acts.isDoctor ? 'Call my next patient' : 'Call',
            icon: 'bell',
            kind: PillKind.onStatement,
            busy: busy == '$_path/next',
            onTap: busy == null ? () => unawaited(_callNext(queue, next)) : null,
          ),
          ?_doctorPill(queue),
        ],
      ]),
    );
  }

  CareStatement _held(LiveQueue queue, HeldFor next) {
    final left = minutesLeft(next.until, DateTime.now());
    final phone = queue.heldPhone;
    return CareStatement(
      eyebrow: !next.running
          ? 'The next free doctor waits'
          : left > 0
          ? 'Doctor held, $left min left'
          : 'The hold is ending',
      title: queue.named(next.id),
      facts: [
        Text(
          [
            'Place ${next.place}, booked and not here yet.',
            next.running ? 'Phone them before calling someone else.' : 'Phone them now, before a doctor is free.',
            if (phone == null) 'No number is on record.',
          ].join(' '),
          style: Words.body(quietOnStatement),
        ),
      ],
      actions: _pills([
        if (phone != null)
          CarePill(
            phone,
            icon: 'phone',
            kind: PillKind.onStatement,
            onTap: () => unawaited(launchUrl(Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'\s'), '')))),
          ),
        if (acts.calls && open && next.canCall) ...[
          CarePill(
            'Call anyway',
            kind: PillKind.quietOnStatement,
            onTap: busy == null ? () => unawaited(_callAnyway(queue)) : null,
          ),
          ?_doctorPill(queue),
        ],
      ]),
    );
  }

  /// Nobody is here: those expected can be asked to come sooner. Nobody loses a place by it.
  CareStatement _absent(LiveQueue queue, Ticket ticket) {
    final outlook = queue.invites;
    final can = open && acts.invites && outlook != null;
    final count = can ? (outlook['eligible'] as List? ?? const []).length : 0;
    final out = can ? (outlook['open'] as num?)?.toInt() ?? 0 : 0;
    return CareStatement(
      eyebrow: 'Next expected, place ${ticket.position}',
      title: queue.nameOf(ticket),
      facts: [
        Text('Expected ${ticket.from} to ${ticket.until}.', style: Words.body(quietOnStatement)),
        if (can)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              count > 0
                  ? 'Nobody is here. $count ${count == 1 ? 'patient' : 'patients'} can be asked to arrive within '
                        '${outlook['openMinutes']} min; saying no costs them nothing.'
                  : out > 0
                  ? '${out == 1 ? '1 invitation is' : '$out invitations are'} out. Whoever arrives can be called.'
                  : 'Nobody can be invited now: every doctor is busy, everyone was asked already, or invitations are off.',
              style: Words.body(quietOnStatement),
            ),
          ),
      ],
      actions: _pills([
        if (count > 0)
          CarePill(
            'Invite to come earlier',
            icon: 'bell',
            kind: PillKind.onStatement,
            busy: busy == '$_path/invites',
            onTap: busy == null
                ? () => unawaited(
                    step(
                      '$_path/invites',
                      count == 1
                          ? '1 patient is invited to come earlier.'
                          : '$count patients are invited to come earlier.',
                      const <String, dynamic>{},
                    ),
                  )
                : null,
          ),
      ]),
    );
  }

  /// Whom the desk calls for, pressed to choose another.
  CarePill? _doctorPill(LiveQueue queue) => acts.isDoctor || doctors.length < 2
      ? null
      : CarePill(
          store.directory?.clinician(callsFor)?.name ?? 'Which doctor?',
          icon: 'stethoscope',
          kind: PillKind.quietOnStatement,
          onTap: busy == null ? () => unawaited(_pickDoctor(queue)) : null,
        );

  Future<String?> _pickDoctor(LiveQueue queue) async {
    final inside = queue.of(Group.inside);
    final picked = await pickCare<String>(
      context,
      title: 'Which doctor?',
      line: 'The patient is called in for the one you choose.',
      icon: 'stethoscope',
      value: callsFor,
      options: [
        for (final d in doctors)
          (
            value: d.id,
            label: d.name,
            hint: switch (inside.where((t) => t.clinicianId == d.id).firstOrNull) {
              null => 'Free',
              final Ticket seeing => 'With ${queue.nameOf(seeing)}',
            },
          ),
      ],
    );
    if (picked != null && mounted) setState(() => doctorId = picked.value);
    return picked?.value;
  }

  Object? _callBody(String? doctor, [Map<String, dynamic> extra = const {}]) =>
      acts.isDoctor ? (extra.isEmpty ? null : extra) : {'clinicianProfileId': doctor, ...extra};

  /// Pressed with no doctor chosen, it asks for one and stops there: the call is a press of its own.
  Future<bool> _hasDoctor(LiveQueue queue) async {
    if (callsFor != null) return true;
    if (doctors.isEmpty) {
      setState(() => failure = 'No doctor works in this unit.');
      return false;
    }
    await _pickDoctor(queue);
    return false;
  }

  Future<void> _callNext(LiveQueue queue, CallThem next) async {
    if (!await _hasDoctor(queue) || !mounted) return;
    final body = _callBody(callsFor);
    if (!next.breach) return step('$_path/next', 'The next patient is called in.', body);
    return done(
      askStaff(
        context,
        icon: 'alert',
        title: 'Call now, and risk making them wait?',
        line:
            "A consultation takes about ${next.minutes} min, longer than the booked patient's window has left. "
            'They are called next when they arrive.',
        go: 'Call now',
        said: 'The next patient is called in.',
        act: (_) => _sent('$_path/next', body),
      ),
    );
  }

  Future<void> _callAnyway(LiveQueue queue) async {
    if (!await _hasDoctor(queue) || !mounted) return;
    return done(
      askStaff(
        context,
        icon: 'alert',
        title: 'Call someone else anyway',
        line: 'The doctor is held for a booked patient who has not arrived. The reason is kept on the consultation.',
        go: 'Call anyway',
        reason: true,
        said: 'The next patient is called in.',
        act: (reason) => _sent('$_path/next', _callBody(callsFor, {'overrideHold': true, 'reason': reason})),
      ),
    );
  }

  void finish(LiveQueue queue, Ticket ticket) =>
      unawaited(record(ticket, 'complete', '${queue.nameOf(ticket)} has been seen.'));

  // ---------------------------------------------------------------- the places

  List<Widget> _list(BuildContext context, LiveQueue queue, NextStep next, {required bool beside}) {
    final words = widget.words;
    final tabs = [
      for (final s in _Show.values)
        if (!beside || s != _Show.session) s,
    ];
    final at = tabs.contains(show) ? show : _Show.line;
    List<Ticket> of(_Show s) => switch (s) {
      _Show.line => queue.line,
      _Show.here => queue.of(Group.here),
      _Show.inside => queue.of(Group.inside),
      _Show.done => queue.of(Group.done),
      _Show.session => const [],
    };
    final listed = words.isEmpty
        ? of(at)
        : [
            for (final t in queue.all)
              if (rank('${queue.nameOf(t)} ${t.reference} ${t.position ?? ''}', words) > 0) t,
          ];
    final pages = Pages(listed, _rows, page);
    return [
      if (words.isEmpty) ...[
        CareTabs(
          labels: [for (final s in tabs) s == _Show.session ? _showing[s]! : '${_showing[s]} ${of(s).length}'],
          at: tabs.indexOf(at),
          onPick: (i) => setState(() {
            show = tabs[i];
            page = 0;
          }),
        ),
        const SizedBox(height: 10),
      ],
      if (words.isEmpty && at == _Show.session)
        ..._panels(queue)
      else if (listed.isNotEmpty) ...[
        for (final (i, ticket) in pages.shown.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(key: ValueKey(ticket.id), index: i < 8 ? 1 + i ~/ 2 : 4, child: _place(context, queue, ticket, next)),
        ],
        if (pages.pages > 1)
          Pager.of(
            pages,
            onPrevious: () => setState(() => page = pages.page - 1),
            onNext: () => setState(() => page = pages.page + 1),
          ),
      ] else if (words.isNotEmpty)
        CareEmpty(
          icon: 'search',
          title: 'No one here matches "$words"',
          line: 'Only this session is searched. Someone without a place can be added as a walk-in.',
          action: widget.onAdd == null ? null : 'Add a walk-in',
          onAction: widget.onAdd,
        )
      else
        switch (at) {
          _Show.line when next is EveryoneCalled => CareEmpty(
            icon: 'users',
            title: 'Everyone has been called',
            line: open ? 'Someone who takes a place now goes straight to the top.' : 'This session is closed.',
            action: widget.onAdd == null ? null : 'Add a walk-in',
            onAction: widget.onAdd,
          ),
          _Show.here => const CareEmpty(
            icon: 'users',
            title: 'Nobody is waiting here',
            line: 'Press Arrived when a patient reaches the desk, and they can be called.',
          ),
          _Show.inside => const CareEmpty(
            icon: 'users',
            title: 'Nobody is with a doctor',
            line: 'Whoever is called next shows here until their consultation is done.',
          ),
          _Show.done => const CareEmpty(
            icon: 'check',
            title: 'Nobody has been seen yet',
            line: 'Finished consultations collect here through the session.',
          ),
          _ => const CareEmpty(
            icon: 'users',
            title: 'Nobody left to call',
            line: 'New bookings and walk-ins will show up here.',
          ),
        },
    ];
  }

  Widget _place(BuildContext context, LiveQueue queue, Ticket ticket, NextStep next) {
    final name = queue.nameOf(ticket);
    final group = ticket.group;
    final seenBy = store.directory?.clinician(ticket.clinicianId)?.name;
    final first = next is CallThem && next.ticket.id == ticket.id;
    // A clinician reads their own patients' visits only (appointment.read), so the
    // others' cards open nothing rather than a page that says no.
    final readable = !acts.isDoctor || ticket.clinicianId == mineId;
    final closes = acts.closesVisits && group == Group.inside && readable;
    final about = switch (group) {
      Group.waiting || Group.here => 'until ${ticket.until}',
      Group.inside => seenBy == null ? 'until ${ticket.until}' : 'With $seenBy',
      Group.done => ticket.attended && seenBy != null ? 'Seen by $seenBy' : overText(ticket),
    };
    final more = _more(queue, ticket, name, leaves: closes);
    return DayVisit(
      visit: ticket,
      name: name,
      lead: '${ticket.position ?? ''}',
      detail: [about, if (group == Group.here) ticket.fee],
      marks: [
        if (first) ('Next', Tone.neutral) else if (group == Group.here) ('Here', Tone.confirmed),
        ...marksOf(ticket),
      ],
      busy: busy == null ? null : (busy!.contains('/${ticket.id}/') ? ticket.id : busy),
      onOpen: readable ? () => openVisit(context, ticket) : null,
      act: ticket.toArrive
          ? 'Arrived'
          : closes
          ? 'Done'
          : null,
      onAct: () =>
          closes ? finish(queue, ticket) : unawaited(record(ticket, 'arrive', '$name is here and can be called.')),
      onMore: more.isEmpty ? null : () => unawaited(_pickMore(name, more)),
    );
  }

  /// What is done less often about a place, each with what it does.
  List<({String icon, String label, VoidCallback run})> _more(
    LiveQueue queue,
    Ticket ticket,
    String name, {
    required bool leaves,
  }) {
    final waits = ticket.toArrive;
    // A missed place is not put back in a closed session: there is no line left to wait in.
    final undo = open ? undoOf(ticket, records: acts.calls) : null;
    return [
      if (open && acts.answersInvites && ticket.invited == 'open' && waits) ...[
        (
          icon: 'check',
          label: 'Coming earlier',
          run: () => record(ticket, 'invite-reply', '$name is coming earlier.', const {'answer': 'YES'}),
        ),
        (
          icon: 'clock',
          label: 'Not coming earlier',
          run: () => record(ticket, 'invite-reply', '$name keeps the time they had.', const {'answer': 'NO'}),
        ),
      ],
      if (acts.marksUrgent && (waits || ticket.group == Group.here))
        (
          icon: 'alert',
          label: ticket.urgent ? 'No longer urgent' : 'Mark as urgent',
          run: () => ticket.urgent
              ? unawaited(record(ticket, 'urgent', '$name is no longer urgent.', const {'urgent': false}))
              : unawaited(
                  done(
                    askStaff(
                      context,
                      icon: 'alert',
                      title: 'Mark $name urgent',
                      line:
                          'An urgent patient is called before anyone else who is here. '
                          'The reason is kept with your name and the time.',
                      go: 'Mark urgent',
                      reason: true,
                      said: '$name is marked urgent.',
                      act: (reason) =>
                          _sent('/appointments/${Uri.encodeComponent(ticket.id)}/urgent', {'reason': reason}),
                    ),
                  ),
                ),
        ),
      if (acts.calls && noShowDue(ticket))
        (
          icon: 'close',
          label: 'Did not come',
          run: () => record(ticket, 'no-show', '$name is recorded as not having come.'),
        ),
      if (undo != null) (icon: 'undo', label: undo.open, run: () => done(putRight(context, api, ticket, name, undo))),
      if (leaves || (ticket.group == Group.here && acts.calls))
        (
          icon: 'signOut',
          label: 'Left before being seen',
          run: () => done(putRight(context, api, ticket, name, Fix.left)),
        ),
    ];
  }

  Future<void> _pickMore(String name, List<({String icon, String label, VoidCallback run})> more) async {
    final run = await showCareSheet<VoidCallback>(
      context,
      builder: (sheet) => CareSheet(
        icon: 'user',
        title: name,
        line: 'What happened, or what should change.',
        pills: [CarePill('Close', kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
        children: [
          for (final (i, action) in more.indexed) ...[
            if (i > 0) const SizedBox(height: 10),
            CareRow(
              icon: action.icon,
              title: action.label,
              fill: sheet.look.ground,
              onTap: () => Navigator.of(sheet).pop(action.run),
            ),
          ],
        ],
      ),
    );
    if (mounted) run?.call();
  }

  // --------------------------------------------------------- the session itself

  List<Widget> _panels(LiveQueue queue) => [
    _Progress(
      queue: queue,
      onDoctors: open && acts.staffs ? () => done(changeDoctors(context, api, queue.session)) : null,
    ),
    if (open && acts.tunes && queue.policy != null) ...[
      const SizedBox(height: 12),
      CareCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, rule) in queueRuleGroups.first.$2.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              Builder(
                builder: (context) => Row(
                  children: [
                    Expanded(child: Text(rule.short, style: Words.body(context.look.detail))),
                    const SizedBox(width: 12),
                    Text(
                      ruleText(rule.name, queue.policy![rule.name]),
                      style: Words.body(context.look.title, weight: 700),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 16),
            CarePill('Rules for today', kind: PillKind.soft, onTap: () => _rules(queue)),
          ],
        ),
      ),
    ],
  ];

  void _rules(LiveQueue queue) => unawaited(
    done(
      changeQueueRules(
        context,
        api,
        path: '$_path/policy',
        title: 'Queue rules for this session',
        session: queue.policy,
      ),
    ),
  );
}

/// How far the session is, everyone in it one bar, and its pace beside the plan.
class _Progress extends StatelessWidget {
  const _Progress({required this.queue, required this.onDoctors});
  final LiveQueue queue;
  final VoidCallback? onDoctors;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final parts = [
      ('Seen', queue.seen, look.navy),
      ('With a doctor', queue.of(Group.inside).length, look.next),
      ('Here', queue.of(Group.here).length, look.goodMark),
      ('Not here yet', queue.of(Group.waiting).length, look.off),
    ];
    final total = parts.fold(0, (sum, p) => sum + p.$2);
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text('${queue.seen} of $total seen', style: Words.heading(look.title))),
          const SizedBox(height: 12),
          ExcludeSemantics(
            child: Row(
              children: [
                for (final (i, (_, count, color)) in parts.where((p) => p.$2 > 0).indexed) ...[
                  if (i > 0) const SizedBox(width: 3),
                  Expanded(
                    flex: count,
                    child: Container(
                      height: 10,
                      decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(5)),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 14),
          for (final (i, (label, count, color)) in parts.indexed) ...[
            if (i > 0) const SizedBox(height: 8),
            Row(
              children: [
                Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(5)),
                ),
                const SizedBox(width: 10),
                Expanded(child: Text(label, style: Words.body(look.detail))),
                Text('$count', style: Words.body(look.title, weight: 700)),
              ],
            ),
          ],
          const SizedBox(height: 14),
          Text(queue.pace, style: Words.detail(look.detail)),
          if (onDoctors != null) ...[
            const SizedBox(height: 14),
            CarePill('${doctorsText(queue.session.doctors)}. Change', kind: PillKind.soft, onTap: onDoctors),
          ],
        ],
      ),
    );
  }
}

// ------------------------------------------------- the fortnight's sessions

/// What is published for the fortnight, a card for each session under its day
/// (web: QueueSessions.tsx): its hours, its doctors, how full it is and the
/// pace it kept. A unit manager publishes and closes them here.
class _Sessions extends StatefulWidget {
  const _Sessions({required this.page});
  final _StaffQueueScreenState page;

  @override
  State<_Sessions> createState() => _SessionsState();
}

class _SessionsState extends State<_Sessions> {
  int at = 0;

  @override
  Widget build(BuildContext context) {
    final page = widget.page;
    final (store, acts) = (page.store, page.acts);
    final all = page.sessions.value ?? const <QueueSessionInfo>[];
    final pages = Pages([for (final (_, day) in sessionsByDay(all)) ...day], _rows, at);
    final unit = store.directory?.clinic(store.clinicId)?.name ?? 'this unit';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (acts.setsRules) ...[
          OpenRow(
            icon: 'sliders',
            plain: true,
            title: 'Queue rules',
            line: 'Holding, lateness and invitations, for every session',
            onTap: () => unawaited(
              page.done(
                changeQueueRules(
                  context,
                  store.api,
                  path: '/clinics/${Uri.encodeComponent(store.clinicId ?? '')}/queue-policy',
                  title: 'Queue rules for $unit',
                ),
              ),
            ),
          ),
          const SizedBox(height: 14),
        ],
        if (all.isEmpty)
          CareEmpty(
            icon: 'calendar',
            title: 'No sessions in the next two weeks',
            line: acts.publishes
                ? 'Publish one and patients can take a place in its queue, online or at the desk.'
                : "The queue opens here once the unit's manager publishes a session.",
            action: acts.publishes ? 'Publish a session' : null,
            onAction: () => unawaited(page.done(publishSession(context, store))),
          )
        else
          for (final (i, (date, day)) in sessionsByDay(pages.shown).indexed) ...[
            if (i > 0) const SizedBox(height: 24),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: CarePart(
                date == todayIso()
                    ? 'Today, ${ClinicClock.day(ClinicClock.onDate(date))}'
                    : ClinicClock.day(ClinicClock.onDate(date)),
              ),
            ),
            const SizedBox(height: 10),
            CareGrid(least: 300, children: [for (final s in day) _card(context, s)]),
          ],
        if (pages.pages > 1)
          Pager.of(
            pages,
            onPrevious: () => setState(() => at = pages.page - 1),
            onNext: () => setState(() => at = pages.page + 1),
          ),
      ],
    );
  }

  Widget _card(BuildContext context, QueueSessionInfo s) {
    final look = context.look;
    final page = widget.page;
    final share = s.capacity == 0 ? 0.0 : s.taken / s.capacity;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 10,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(s.part, style: Words.name(look.title, weight: 700)),
                    Text(s.hours, style: Words.body(look.detail)),
                  ],
                ),
              ),
              Text(s.says, style: Words.detail(toneInk(look, s.tone), weight: 700)),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(child: Text(doctorsText(s.doctors), style: Words.detail(look.detail))),
              Text('${s.taken} of ${s.capacity} places taken', style: Words.detail(look.title, weight: 700)),
            ],
          ),
          const SizedBox(height: 8),
          LoadBar(share, label: 'Places taken'),
          const SizedBox(height: 10),
          Text(s.pace, style: Words.detail(look.detail)),
          if (!s.closed && (page.acts.staffs || page.acts.publishes)) ...[
            const SizedBox(height: 14),
            // Side by side: a grid measures its cards first, which pills that
            // measure themselves cannot be part of.
            Row(
              children: [
                if (page.acts.staffs)
                  Expanded(
                    child: CarePill(
                      'Change doctors',
                      kind: PillKind.soft,
                      onTap: () => unawaited(page.done(changeDoctors(context, page.api, s))),
                    ),
                  ),
                if (page.acts.staffs && page.acts.publishes) const SizedBox(width: 8),
                if (page.acts.publishes)
                  Expanded(
                    child: CarePill(
                      'Close',
                      kind: PillKind.soft,
                      onTap: () => unawaited(
                        page.done(
                          closeSession(
                            context,
                            page.api,
                            s,
                            '${s.part}, ${ClinicClock.day(ClinicClock.onDate(s.date))}',
                          ),
                        ),
                      ),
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
