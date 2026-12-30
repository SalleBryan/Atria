import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/forms.dart' show isMobile, normalisePhone;
import '../patient/data.dart';
import '../patient/week_times.dart' show CareAsk;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import 'data.dart';
import 'day.dart' show todayIso;
import 'new_patient.dart';
import 'queue_rules.dart';
import 'register.dart';
import 'sends.dart';

/// The queue's forms (web: QueueSheets.tsx and QueueRules.tsx): a place for
/// somebody at the desk or on the phone, a session published, staffed or
/// closed, and the rules by which patients are called. Each returns what to say.

/// The most doctors one session may be given (core/queue.py, MAX_ROSTERED).
const _maxDoctors = 20;

/// How many of the register's matches are listed: the desk types until it is one of them.
const _matches = 5;

/// Half past every hour and the hour itself, the whole day.
final halfHours = [
  for (var h = 0; h < 24; h++)
    for (final m in const ['00', '30']) '${h.toString().padLeft(2, '0')}:$m',
];

// ---------------------------------------------------------------- a walk-in

Future<String?> giveAPlace(BuildContext context, StaffStore store, QueueSessionInfo session, {String? fee}) =>
    showCareSheet(
      context,
      builder: (_) => _WalkIn(store: store, session: session, fee: fee),
    );

class _WalkIn extends StatefulWidget {
  const _WalkIn({required this.store, required this.session, required this.fee});
  final StaffStore store;
  final QueueSessionInfo session;

  /// What they will be asked for at the hospital, if anything is set.
  final String? fee;

  @override
  State<_WalkIn> createState() => _WalkInState();
}

class _WalkInState extends State<_WalkIn> with Sends {
  Api get api => widget.store.api;

  /// Only today's queue takes someone who is here now; a later one takes a phone call.
  late final bool today = widget.session.date.compareTo(todayIso()) <= 0;
  late bool byPhone = !today;
  final phone = TextEditingController();
  RegisterEntry? patient;
  bool phoneSeen = false;

  @override
  void dispose() {
    phone.dispose();
    super.dispose();
  }

  void _pick(RegisterEntry entry) => setState(() {
    patient = entry;
    failure = null;
    phone.text = phoneTyped(entry.phone);
  });

  Future<void> _register(String words) async {
    final made = await newPatient(context, api, start: words, books: false);
    if (made != null && mounted) _pick(made.patient);
  }

  String get _number => normalisePhone(phone.text);
  String? get _phoneWrong => byPhone && !isMobile(_number) ? tr('Enter the whole number.') : null;

  Future<void> _add() async {
    final chosen = patient!;
    if (_phoneWrong != null) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => phoneSeen = true);
    }
    await send(
      () async {
        final made = await api.send('POST', '/sessions/${Uri.encodeComponent(widget.session.id)}/tickets', {
          'patientProfileId': chosen.id,
          'channel': byPhone ? 'PHONE' : 'WALK_IN',
          if (byPhone) 'callbackPhone': _number,
        });
        return tr('{0} has place {1}{2}.', [chosen.name, made['position'], byPhone ? '' : tr(' and can be called')]);
      },
      nothing: tr('No place was taken.'),
      lost: tr(
        'We did not hear back, so the place may have been given. '
        'Close this and look for them in the queue before you try again.',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final chosen = patient;
    final fee = switch (widget.fee) {
      null => '',
      final free when free == tr('Free', const [], 'fee') => tr(' This visit is free.'),
      final String amount => tr(' Fee {0}, asked for at the hospital.', [amount]),
    };
    return CareSheet(
      icon: 'users',
      title: tr('Add to the queue'),
      line: tr('They take the next number, in the same line as online bookings.'),
      held: busy,
      pills: [
        cancel(),
        CarePill(tr('Give a place'), busy: busy, onTap: chosen == null || busy ? null : () => unawaited(_add())),
      ],
      children: [
        if (chosen == null)
          RegisterFinder(
            api: api,
            most: _matches,
            onPick: _pick,
            onNew: (words) => unawaited(_register(words)),
            noMatch: tr('New here? Register them first, then give them a place.'),
          )
        else
          PersonChosen.patient(chosen, onChange: busy ? null : () => setState(() => patient = null)),
        const SizedBox(height: 18),
        CareAsk(tr('How they reached you')),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (today)
              CareChoice(tr('At the desk'), on: !byPhone, onTap: busy ? null : () => setState(() => byPhone = false)),
            CareChoice(tr('By phone'), on: byPhone, onTap: busy ? null : () => setState(() => byPhone = true)),
          ],
        ),
        const SizedBox(height: 10),
        Text(
          '${byPhone ? tr('They are not here yet, so the desk needs a number to call back.') : tr('They are marked as here and can be called.')}$fee',
          style: Words.body(look.detail),
        ),
        if (byPhone) ...[
          const SizedBox(height: 14),
          CarePhoneField(
            controller: phone,
            enabled: !busy,
            wrong: phoneSeen ? _phoneWrong : null,
            onChanged: (_) => setState(() {}),
          ),
        ],
        ...wrong,
      ],
    );
  }
}

// ------------------------------------------------------- how many doctors

/// A number of doctors, one more or one less at a press.
class CareCount extends StatelessWidget {
  const CareCount({
    super.key,
    required this.label,
    required this.value,
    required this.onPick,
    this.least = 1,
    this.most = _maxDoctors,
  });
  final String label;
  final int value;
  final ValueChanged<int> onPick;
  final int least;
  final int most;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget step(String icon, String says, int to) => CareIconButton(
      icon,
      label: says,
      size: 48,
      fill: look.soft,
      color: look.onSoft,
      onTap: to < least || to > most ? null : () => onPick(to),
    );
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 10, 10, 10),
      decoration: BoxDecoration(color: look.ground, borderRadius: BorderRadius.circular(24)),
      child: Row(
        children: [
          Expanded(child: Text(label, style: Words.name(look.title))),
          step('minus', tr('One fewer'), value - 1),
          SizedBox(
            width: MediaQuery.textScalerOf(context).scale(46),
            child: Semantics(
              liveRegion: true,
              child: Text('$value', textAlign: TextAlign.center, style: Words.heading(look.title)),
            ),
          ),
          step('plus', tr('One more'), value + 1),
        ],
      ),
    );
  }
}

/// How many doctors run it now: its places and everyone's arrival time follow.
Future<String?> changeDoctors(BuildContext context, Api api, QueueSessionInfo session) => showCareSheet(
  context,
  builder: (_) => _Doctors(api: api, session: session),
);

class _Doctors extends StatefulWidget {
  const _Doctors({required this.api, required this.session});
  final Api api;
  final QueueSessionInfo session;

  @override
  State<_Doctors> createState() => _DoctorsState();
}

class _DoctorsState extends State<_Doctors> with Sends {
  late int count = widget.session.doctors;

  Future<void> _save() => send(() async {
    final made = await widget.api.send('PATCH', '/sessions/${Uri.encodeComponent(widget.session.id)}', {
      'rosteredClinicianCount': count,
    });
    final moved = (made['moved'] as num?)?.toInt() ?? 0;
    return moved == 0
        ? tr('The number of doctors is saved.')
        : tr('Saved. {0} arrival {1} moved.', [moved, moved == 1 ? tr('time') : tr('times')]);
  });

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'users',
    title: tr('How many doctors?'),
    line: tr('Places and arrival times follow from it. Anyone whose time moves a lot is told. Nobody loses a place.'),
    held: busy,
    pills: [
      cancel(),
      CarePill(
        tr('Save'),
        busy: busy,
        onTap: busy || count == widget.session.doctors ? null : () => unawaited(_save()),
      ),
    ],
    children: [
      CareCount(label: tr('Doctors'), value: count, onPick: (n) => setState(() => count = n)),
      const SizedBox(height: 14),
      Text(
        tr('No doctor left? Close the session instead, so everyone waiting is told.'),
        style: Words.body(context.look.detail),
      ),
      ...wrong,
    ],
  );
}

// -------------------------------------------------------------- publishing

/// Publishes a session. Its places are worked out by the server from the
/// hours, the doctors and the pace kept.
Future<String?> publishSession(BuildContext context, StaffStore store) =>
    showCareSheet(context, builder: (_) => _Publish(store: store));

class _Publish extends StatefulWidget {
  const _Publish({required this.store});
  final StaffStore store;

  @override
  State<_Publish> createState() => _PublishState();
}

class _PublishState extends State<_Publish> with Sends {
  String date = todayIso();
  String start = '07:30';
  String end = '12:00';
  int doctors = 2;

  bool get backwards => end.compareTo(start) <= 0;

  Future<void> _day() async {
    final picked = await pickCareDate(
      context,
      value: date,
      first: todayIso(),
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: tr('Day of the session'),
    );
    if (picked != null && mounted) setState(() => date = picked);
  }

  Future<void> _publish() => send(() async {
    final made = await widget.store.api.send(
      'POST',
      '/clinics/${Uri.encodeComponent(widget.store.clinicId ?? '')}/sessions',
      {'date': date, 'startTime': start, 'endTime': end, 'rosteredClinicianCount': doctors},
    );
    final places = QueueSessionInfo(made).capacity;
    return tr('The session is published with {0} {1}.', [places, places == 1 ? tr('place') : tr('places')]);
  }, nothing: tr('Nothing was published.'));

  @override
  Widget build(BuildContext context) {
    final times = [for (final t in halfHours) (value: t, label: t, hint: null)];
    return CareSheet(
      icon: 'calendar',
      title: tr('Publish a session'),
      line: tr('How many places it has is worked out from the hours, the doctors and the pace earlier sessions kept.'),
      held: busy,
      pills: [
        cancel(),
        CarePill(tr('Publish'), busy: busy, onTap: busy || backwards ? null : () => unawaited(_publish())),
      ],
      children: [
        CarePressField(
          label: tr('Day'),
          words: ClinicClock.day(ClinicClock.onDate(date)),
          icon: 'calendar',
          onTap: busy ? null : () => unawaited(_day()),
        ),
        const SizedBox(height: 14),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: CareSelect(
                label: tr('From'),
                value: start,
                options: times,
                icon: 'clock',
                enabled: !busy,
                onPick: (t) => setState(() => start = t),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: CareSelect(
                label: tr('Until'),
                value: end,
                options: times,
                icon: 'clock',
                enabled: !busy,
                wrong: backwards ? tr('This is not after the start.') : null,
                onPick: (t) => setState(() => end = t),
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),
        CareCount(label: tr('Doctors'), value: doctors, onPick: (n) => setState(() => doctors = n)),
        ...wrong,
      ],
    );
  }
}

// ----------------------------------------------------------------- closing

/// Closing ends a session for good and calls off whoever still waits, so who
/// that is comes first.
Future<String?> closeSession(BuildContext context, Api api, QueueSessionInfo session, String name) => showCareSheet(
  context,
  builder: (_) => _Close(api: api, session: session, name: name),
);

class _Close extends StatefulWidget {
  const _Close({required this.api, required this.session, required this.name});
  final Api api;
  final QueueSessionInfo session;
  final String name;

  @override
  State<_Close> createState() => _CloseState();
}

class _CloseState extends State<_Close> with Sends {
  ({int waiting, int here})? who;
  bool unread = false;
  String get _path => '/sessions/${Uri.encodeComponent(widget.session.id)}';

  @override
  void initState() {
    super.initState();
    unawaited(_read());
  }

  Future<void> _read() async {
    try {
      final queue = LiveQueue(await widget.api.get('$_path/queue'));
      if (!mounted) return;
      setState(() {
        who = (
          // Someone already late did not come: they are not called off (services/booking/queue.py).
          waiting: queue.of(Group.waiting).where((t) => !t.late).length,
          here: queue.of(Group.here).length + queue.of(Group.inside).length,
        );
      });
    } on ApiError {
      if (mounted) setState(() => unread = true);
    }
  }

  Future<void> _close() => send(() async {
    final made = await widget.api.send('POST', '$_path/close');
    final told = (made['cancelled'] as num?)?.toInt() ?? 0;
    return told == 0
        ? tr('The session is closed.')
        : tr('The session is closed. {0} {1} cancelled and told.', [
            told,
            told == 1 ? tr('patient was') : tr('patients were'),
          ]);
  });

  @override
  Widget build(BuildContext context) {
    final counted = who;
    // Nobody who is here is closed on, at any hour: they could no longer be called.
    final held = (counted?.here ?? 0) > 0;
    return CareSheet(
      icon: 'alert',
      title: tr('Close {0}?', [widget.name]),
      line: tr('Its pace is used to size the next sessions. It cannot be opened again.'),
      held: busy,
      pills: [
        cancel(tr('Keep it open')),
        CarePill(
          tr('Close the session'),
          kind: PillKind.danger,
          busy: busy,
          onTap: busy || held || (counted == null && !unread) ? null : () => unawaited(_close()),
        ),
      ],
      children: [
        CareNotice(switch (counted) {
          _ when unread => tr('We could not read who still waits. Anyone who does is cancelled and told.'),
          null => tr('Looking at who still waits.'),
          (waiting: _, :final here) when here > 0 =>
            here == 1
                ? tr('1 patient is here. See them before closing.')
                : tr('{0} patients are here. See them before closing.', [here]),
          (:final waiting, here: _) when waiting > 0 =>
            waiting == 1
                ? tr('1 patient still waits. Closing cancels their place, keeps their full entitlement and tells them.')
                : tr(
                    '{0} patients still wait. Closing cancels their places, keeps their full entitlement and tells them.',
                    [waiting],
                  ),
          _ => tr('Nobody is waiting for this session.'),
        }, tone: held ? CareTone.bad : CareTone.told),
        ...wrong,
      ],
    );
  }
}

// --------------------------------------------------------------- the rules

/// The queue's rules, set by level (ADR 0022): each either uses what the level
/// above says or is set here. [session] is null for the unit's own.
Future<String?> changeQueueRules(
  BuildContext context,
  Api api, {
  required String path,
  required String title,
  Map<String, dynamic>? session,
}) => showCareSheet(
  context,
  builder: (_) => _Rules(api: api, path: path, title: title, initial: session),
);

class _Rules extends StatefulWidget {
  const _Rules({required this.api, required this.path, required this.title, required this.initial});
  final Api api;
  final String path;
  final String title;

  /// The session's rules as the live queue gave them; a unit's are read from the server.
  final Map<String, dynamic>? initial;

  @override
  State<_Rules> createState() => _RulesState();
}

class _RulesState extends State<_Rules> with Sends {
  static const _inherit = '';
  late final String level = widget.initial == null ? 'unit' : 'session';
  late Map<String, dynamic>? policy = widget.initial;

  /// What was changed here: a value, or [_inherit] for the level above's.
  final chosen = <String, Object>{};
  bool unread = false;

  @override
  void initState() {
    super.initState();
    if (policy == null) unawaited(_read());
  }

  Future<void> _read() async {
    try {
      final found = await widget.api.get(widget.path);
      if (mounted) setState(() => policy = found);
    } on ApiError {
      if (mounted) setState(() => unread = true);
    }
  }

  String? _source(String name) => (policy!['source'] as Map?)?[name] as String?;

  /// What a rule is set to at this level: its own value, or the one above's.
  Object _own(String name) => _source(name) == level ? policy![name] as Object : _inherit;

  Future<void> _save() => send(() async {
    await widget.api.send('PATCH', widget.path, {
      for (final MapEntry(:key, :value) in chosen.entries) key: value == _inherit ? null : value,
    });
    return level == 'session' ? tr('The rules for this session are saved.') : tr("The unit's queue rules are saved.");
  }, nothing: tr('Nothing was changed.'));

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareSheet(
      icon: 'sliders',
      title: widget.title,
      line: level == 'session'
          ? tr("They apply to this session only. A rule left alone follows the unit's.")
          : tr('They apply to every session of the unit, unless one is set differently for the day.'),
      held: busy,
      pills: [
        cancel(),
        CarePill(tr('Save the rules'), busy: busy, onTap: busy || chosen.isEmpty ? null : () => unawaited(_save())),
      ],
      children: policy == null
          ? [
              if (unread) ...[
                CareNotice(tr('The rules could not be loaded.'), tone: CareTone.bad),
                const SizedBox(height: 14),
                CarePill(
                  tr('Try again'),
                  kind: PillKind.soft,
                  onTap: () {
                    setState(() => unread = false);
                    unawaited(_read());
                  },
                ),
              ] else
                CareLoading(tr('Loading the rules')),
            ]
          : [
              for (final (i, (group, rules)) in queueRuleGroups.indexed) ...[
                if (i > 0) const SizedBox(height: 26),
                CarePart(group),
                for (final rule in rules) ...[const SizedBox(height: 14), _rule(look, rule)],
              ],
              ...wrong,
            ],
    );
  }

  Widget _rule(Look look, QueueRule rule) {
    final own = _own(rule.name);
    final at = chosen[rule.name] ?? own;
    return CareSelect<Object>(
      label: rule.title,
      value: at,
      icon: 'sliders',
      enabled: !busy,
      options: [
        (value: _inherit, label: tr('Use the default'), hint: null),
        for (final value in rule.values) (value: value, label: ruleText(rule.name, value), hint: null),
      ],
      help: [
        rule.help,
        if (at == _inherit)
          tr('Now: {0}, set by {1}.', [ruleText(rule.name, policy![rule.name]), setBy(_source(rule.name), level)]),
      ].join(' '),
      onPick: (value) => setState(() {
        value == own ? chosen.remove(rule.name) : chosen[rule.name] = value;
      }),
    );
  }
}
