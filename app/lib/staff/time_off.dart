import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../theme/look.dart';
import 'day.dart' show todayIso;
import 'hours_rules.dart';
import 'queue_sheets.dart' show halfHours;
import 'sends.dart';

/// The most the API keeps of a reason (core/booking.py, require_reason).
const _reasonMax = 500;

/// Time taken out of a clinician's days (web: Availability.tsx's TakeSheet).
/// The [manager] blocks time, gives leave or marks somebody unavailable; an
/// absence reported without them covers today and nothing else. [name] is left
/// out where it is the reader's own time.
Future<String?> takeTimeOff(
  BuildContext context,
  Api api, {
  required String clinicianId,
  required String? name,
  required bool manager,
}) => showCareSheet(
  context,
  builder: (_) => _Take(api: api, clinicianId: clinicianId, name: name, manager: manager, router: GoRouter.of(context)),
);

Map<String, (String, String)> get _choices => {
  'BLOCK': (tr('Block time'), tr('Free time only. Refused if a visit is booked inside.')),
  'LEAVE': (tr('Take leave'), tr('Whole days. Patients booked inside are asked to choose a new time.')),
  'UNAVAILABLE': (tr('Mark unavailable'), tr('Short notice. Patients booked inside are asked to choose a new time.')),
};

class _Take extends StatefulWidget {
  const _Take({
    required this.api,
    required this.clinicianId,
    required this.name,
    required this.manager,
    required this.router,
  });
  final Api api;
  final String clinicianId;
  final String? name;
  final bool manager;
  final GoRouter router;

  @override
  State<_Take> createState() => _TakeState();
}

class _TakeState extends State<_Take> with Sends {
  late String kind = widget.manager ? 'BLOCK' : 'UNAVAILABLE';
  String from = todayIso();
  late String to = from;
  bool whole = false;
  String start = '08:00';
  String end = '12:00';
  final reason = TextEditingController();
  late final form = CareForm({'reason': () => reason.text.trim().isEmpty ? tr('Say why.') : null})..addListener(_drawn);

  /// How many visits the time asked about holds, and how many patients are here already.
  ({String asked, int visits, int here})? inside;
  String? _asking;

  bool get leave => kind == 'LEAVE';
  bool get part => !leave && !whole;
  bool get backwards => part && end.compareTo(start) <= 0;
  bool get tooLong => leave && daysBetween(from, to) > maxLeaveDays;

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    unawaited(_look());
  }

  @override
  void dispose() {
    form.dispose();
    reason.dispose();
    super.dispose();
  }

  void _set(VoidCallback change) {
    setState(() {
      change();
      failure = null;
    });
    unawaited(_look());
  }

  /// Said before it is taken (FR-STF-08): marking the wrong doctor away sends
  /// its messages at once. Unread, nothing is said: the time can still be taken.
  Future<void> _look() async {
    final asked = backwards || tooLong
        ? null
        : Uri(
            queryParameters: {
              'from': from,
              'to': leave ? to : from,
              if (part) ...{'startTime': start, 'endTime': end},
            },
          ).query;
    if (asked == _asking) return;
    _asking = asked;
    if (asked == null) return;
    try {
      final found = await widget.api.get('/clinicians/${Uri.encodeComponent(widget.clinicianId)}/availability?$asked');
      if (!mounted || asked != _asking) return;
      final visits = (found['visitsInside'] as num?)?.toInt();
      setState(
        () => inside = visits == null
            ? null
            : (asked: asked, visits: visits, here: (found['patientsHere'] as num?)?.toInt() ?? 0),
      );
    } on ApiError {
      if (mounted && asked == _asking) setState(() => inside = null);
    }
  }

  @override
  String? inOurWords(ApiError e) {
    if (e.detail?['rule'] == 'ALREADY_OFF') return tr('This time is already taken off.');
    if (e.status == 409 && kind == 'BLOCK') {
      return tr('Visits are booked in that time. Move or cancel them first, so each patient is told.');
    }
    return null;
  }

  Future<void> _save() async {
    if (!form.ready() || backwards || tooLong) return;
    await send(
      () async {
        final done = await widget.api.send('POST', '/clinicians/${Uri.encodeComponent(widget.clinicianId)}/time-off', {
          'kind': kind,
          'reason': reason.text.trim(),
          if (leave) ...{'from': from, 'to': to} else 'date': from,
          if (part) ...{'startTime': start, 'endTime': end},
        });
        final told = (done['disrupted'] as List? ?? const []).length;
        final left = (done['unchanged'] as List? ?? const []).length;
        return [
          if (told > 0)
            tr('Time off recorded. {0} asked to choose a new time.', [
              told == 1 ? tr('1 patient is') : tr('{0} patients are', [told]),
            ])
          else if (left == 0)
            tr('Time off recorded. No visits were affected.'),
          if (left > 0)
            tr(
              '{0} already here or '
              '{1} just changed. Tell them yourself.',
              [
                left == 1 ? tr('1 patient is') : tr('{0} patients are', [left]),
                left == 1 ? tr('has') : tr('have'),
              ],
            ),
        ].join(' ');
      },
      nothing: tr('Nothing was changed.'),
      // Sending it again would record it twice.
      lost: tr(
        'The answer did not arrive, so it may have been recorded. '
        'Close this and look under Time off before trying again.',
      ),
    );
  }

  void _seeDay() {
    final router = widget.router;
    Navigator.of(context).pop();
    router.go(
      Uri(
        path: '/console',
        queryParameters: {'date': from, if (widget.name != null) 'clinician': widget.clinicianId},
      ).toString(),
    );
  }

  Future<void> _pick(String title, String value, String first, ValueChanged<String> set) async {
    final picked = await pickCareDate(
      context,
      value: value,
      first: first,
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: title,
    );
    if (picked != null && mounted) _set(() => set(picked));
  }

  Widget _date(String label, String value, String first, ValueChanged<String> set, {bool wrong = false}) =>
      CarePressField(
        label: label,
        words: value == todayIso() ? tr('Today') : ClinicClock.long(ClinicClock.onDate(value)),
        icon: 'calendar',
        wrong: wrong,
        onTap: busy ? null : () => unawaited(_pick(label, value, first, set)),
      );

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final held = inside != null && inside!.asked == _asking && !backwards && !tooLong ? inside : null;
    return CareSheet(
      icon: 'clock',
      title: widget.manager ? tr('Take time off') : tr('Report absence today'),
      line: widget.name ?? tr('Patients cannot book this time.'),
      held: busy,
      pills: [
        cancel(),
        CarePill(
          widget.manager ? tr('Take the time') : tr('Report absence'),
          busy: busy,
          onTap: busy || backwards || tooLong ? null : () => unawaited(_save()),
        ),
      ],
      children: [
        if (widget.manager)
          for (final (i, MapEntry(:key, value: (label, hint))) in _choices.entries.indexed) ...[
            if (i > 0) const SizedBox(height: 8),
            CareOption(
              on: kind == key,
              label: '$label. $hint',
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              onTap: busy ? null : () => _set(() => kind = key),
              child: (ink, quiet) => Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(label, style: Words.body(ink, weight: 700)),
                  const SizedBox(height: 2),
                  Text(hint, style: Words.detail(quiet)),
                ],
              ),
            ),
          ]
        else
          Text(
            tr(
              'Today only. For any other day, ask the unit manager. '
              'Patients booked inside are asked to choose a new time.',
            ),
            style: Words.body(look.detail),
          ),
        if (widget.manager) ...[
          const SizedBox(height: 14),
          _date(leave ? tr('First day') : tr('Day'), from, todayIso(), (date) {
            from = date;
            if (to.compareTo(date) < 0) to = date;
          }),
          if (leave) ...[
            const SizedBox(height: 8),
            _date(tr('Last day'), to, from, (date) => to = date, wrong: tooLong),
            if (tooLong)
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 6, 18, 0),
                child: Text(
                  tr('Leave is {0} days at most. Record the rest after.', [maxLeaveDays]),
                  style: Words.detail(look.bad, weight: 600),
                ),
              ),
          ],
        ],
        if (!leave) ...[
          const SizedBox(height: 14),
          CareTick(title: tr('The whole day'), on: whole, onChanged: busy ? null : (on) => _set(() => whole = on)),
        ],
        if (part) ...[
          const SizedBox(height: 10),
          TimePair(
            labels: (tr('From'), tr('Until')),
            start: start,
            end: end,
            enabled: !busy,
            onStart: (at) => _set(() => start = at),
            onEnd: (at) => _set(() => end = at),
          ),
        ],
        if (held != null) ...[const SizedBox(height: 14), _inside(held.visits, held.here)],
        const SizedBox(height: 14),
        CareShake(
          times: form.refusals,
          child: KeyedSubtree(
            key: form.place('reason'),
            child: CareField(
              label: tr('Reason'),
              controller: reason,
              focus: form.node('reason'),
              lines: 2,
              max: _reasonMax,
              enabled: !busy,
              capitals: TextCapitalization.sentences,
              wrong: form.said('reason'),
              help: tr('Kept in the audit log. Patients are told in general terms.'),
              onChanged: (_) => setState(() => failure = null),
            ),
          ),
        ),
        ...wrong,
      ],
    );
  }

  Widget _inside(int visits, int here) {
    if (visits == 0 && here == 0) return CareSaid('check', tr('No visits are booked in this time.'));
    final one = visits == 1;
    return CareNotice(
      [
        if (here > 0)
          here == 1
              ? tr('1 patient is here already and waits for them.')
              : tr('{0} patients are here already and wait for them.', [here]),
        if (visits > 0)
          tr(
            '{0} booked in this time. '
            '{1}',
            [
              one ? tr('1 visit is') : tr('{0} visits are', [visits]),
              kind == 'BLOCK'
                  ? tr('Move or cancel {0} first.', [one ? tr('it') : tr('them')])
                  : tr('{0} will be asked to choose a new time.', [one ? tr('That patient') : tr('Those patients')]),
            ],
          ),
      ].join(' '),
      action: tr('See that day'),
      onAction: busy ? null : _seeDay,
    );
  }
}

/// When something starts and when it ends, beside each other.
class TimePair extends StatelessWidget {
  const TimePair({
    super.key,
    required this.labels,
    required this.start,
    required this.end,
    required this.onStart,
    required this.onEnd,
    this.enabled = true,
  });
  final (String, String) labels;
  final String start;
  final String end;
  final ValueChanged<String> onStart;
  final ValueChanged<String> onEnd;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final backwards = end.compareTo(start) <= 0;
    // A time kept from before that is not on the half hour is still one to choose.
    CareSelect<String> field(String label, String value, ValueChanged<String> set, {String? wrong}) => CareSelect(
      label: label,
      value: value,
      icon: 'clock',
      enabled: enabled,
      wrong: wrong,
      options: [
        for (final at in {...halfHours, value}.toList()..sort()) (value: at, label: at, hint: null),
      ],
      onPick: set,
    );
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(child: field(labels.$1, start, onStart)),
        const SizedBox(width: 10),
        Expanded(child: field(labels.$2, end, onEnd, wrong: backwards ? tr('It ends before it starts.') : null)),
      ],
    );
  }
}
