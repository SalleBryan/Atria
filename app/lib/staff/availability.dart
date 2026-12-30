import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/care_switch.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_lane.dart';
import 'day_rules.dart' show count;
import 'doctor_day.dart' show HoursNews;
import 'hours_rules.dart';
import 'refusals.dart';
import 'time_off.dart';
import 'visit_changes.dart' show askStaff;

const _rows = 50;

/// A clinician's working week and time off (FR-DIR-03 to FR-DIR-05,
/// FR-STF-10; web: Availability.tsx). What a role may do decides what is offered:
///
///   a unit manager  the hours, blocks and leave of every clinician in the unit
///   a clinician     reads theirs and who set them, and reports themselves away today
///   the front desk  reads the unit's, and reports a clinician away today
///
/// The manager decides because closing a day moves patients (ADR 0032). Today
/// is the exception: somebody who falls ill cannot wait for the manager.
class AvailabilityScreen extends StatefulWidget {
  const AvailabilityScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<AvailabilityScreen> createState() => _AvailabilityScreenState();
}

class _AvailabilityScreenState extends State<AvailabilityScreen> {
  StaffStore get store => widget.store;
  bool get own => store.ownCalendar;
  bool get writes => store.role == StaffRole.manager;

  String? chosen;
  LiveRead<HoursFound>? live;

  /// Whose hours [live] reads.
  String? _of;

  /// The list open on a phone: the week, or the time off.
  int tab = 0;
  int offPage = 0;

  /// A week being changed, by clinician: looking at a colleague does not lose it.
  final drafts = <String, WeekHours>{};
  bool busy = false;
  String? refused;

  List<Clinician> get colleagues => [
    for (final c in store.clinicians)
      if (own ? c.id == store.me.staffId : c.clinicId == store.me.clinicId) c,
  ]..sort((a, b) => a.name.compareTo(b.name));

  Clinician? get clinician => colleagues.where((c) => c.id == chosen).firstOrNull ?? colleagues.firstOrNull;
  String? get id => own ? store.me.staffId : clinician?.id;

  void _drawn() {
    if (!mounted) return;
    setState(_follow);
  }

  /// Reads the hours of whoever is shown now.
  void _follow() {
    final now = id;
    if (now == null || now == _of) return;
    _of = now;
    live?.dispose();
    live = LiveRead(
      store.api,
      () async => HoursFound(await store.api.get('/clinicians/${Uri.encodeComponent(now)}/availability')),
    )..addListener(_drawn);
  }

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    _follow();
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    live?.dispose();
    super.dispose();
  }

  HoursFound? get found => live?.value;
  WeekHours? get saved => found == null ? null : weekFrom(found!.inForce);
  WeekHours? get draft => drafts[id];
  List<String> get changed => saved == null || draft == null ? const [] : changedDays(saved!, draft!);

  void _change(WeekHours? week) => setState(() {
    refused = null;
    if (week == null) {
      drafts.remove(id);
    } else {
      drafts[id!] = week;
    }
  });

  void _set(String day, DayHours hours, {bool everywhere = false}) {
    final week = draft ?? saved!;
    _change({
      for (final MapEntry(:key, :value) in week.entries)
        key: key == day
            ? hours
            : everywhere && value.on
            ? (on: true, start: hours.start, end: hours.end)
            : value,
    });
  }

  Future<String?> _put(Map<String, dynamic> days) async {
    final whose = id!;
    try {
      await store.api.send('PUT', '/clinicians/${Uri.encodeComponent(whose)}/hours', {'days': days});
    } on ApiError catch (e) {
      // Saving the same week twice changes nothing more, so it can be sent again.
      return e.outcomeUnknown
          ? tr('The answer did not arrive, so the hours may have been saved. Saving again is safe.')
          : tr('{0} Nothing was changed.', [staffFailure(e)]);
    }
    // The draft stays on screen until the saved week is there to take its place.
    await live?.read();
    drafts.remove(whose);
    return null;
  }

  Future<void> _save() async {
    final week = draft;
    if (week == null || busy) return;
    final wrong = wrongWith(week);
    if (wrong != null) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => refused = wrong);
    }
    setState(() {
      busy = true;
      refused = null;
    });
    final failure = await _put(daysOf(week));
    if (!mounted) return;
    setState(() {
      busy = false;
      refused = failure;
    });
    if (failure == null) _said(tr('Hours saved. Visits already booked stay as they are.'));
  }

  void _said(String words) {
    unawaited(HapticFeedback.mediumImpact());
    say(context, words);
  }

  /// A sheet that changed something says what; the hours are read again either
  /// way, since one that was closed unsure may have changed them too.
  Future<void> _done(Future<String?> asked) async {
    final said = await asked;
    if (!mounted) return;
    if (said != null) _said(said);
    await live?.read();
  }

  void _take() => unawaited(
    _done(takeTimeOff(context, store.api, clinicianId: id!, name: own ? null : clinician?.name, manager: writes)),
  );

  void _give(TimeOff off) => unawaited(
    _done(
      askStaff(
        context,
        icon: 'calendar',
        title: tr('Give this time back?'),
        line: tr(
          '{0}, {1}, {2}. '
          'Patients can book it again at once.'
          '{3}',
          [
            offName(off.kind),
            off.dates(todayIso()),
            off.times.toLowerCase(),
            off.kind == 'BLOCK' ? '' : tr(' Those already asked to choose a new time keep their new choice.'),
          ],
        ),
        go: tr('Give back'),
        said: tr('Time given back. It can be booked again.'),
        act: (_) async {
          try {
            await store.api.send(
              'DELETE',
              '/clinicians/${Uri.encodeComponent(id!)}/time-off/${Uri.encodeComponent(off.id)}',
            );
            return null;
          } on ApiError catch (e) {
            return e.outcomeUnknown
                ? tr('The answer did not arrive, so it may have been given back. Close this and look under Time off.')
                : tr('{0} Nothing was changed.', [staffFailure(e)]);
          }
        },
      ),
    ),
  );

  void _useUnits() => unawaited(
    _done(
      askStaff(
        context,
        icon: 'clock',
        title: tr("Use the unit's hours?"),
        line: tr("These hours are replaced by the unit's opening hours, now and whenever they change."),
        go: tr('Use them'),
        said: tr("The unit's hours apply from now."),
        act: (_) => _put(const {}),
      ),
    ),
  );

  Future<void> _pick() async {
    final picked = await pickCare<String>(
      context,
      title: tr('Choose a doctor'),
      line: store.directory?.clinic(store.me.clinicId)?.name ?? tr('Your unit'),
      icon: 'stethoscope',
      value: id,
      options: [for (final c in colleagues) (value: c.id, label: c.name, hint: c.specialty)],
    );
    if (picked == null || !mounted) return;
    setState(() {
      chosen = picked.value;
      refused = null;
      offPage = 0;
      _follow();
    });
  }

  Future<void> _editDay(String day) async {
    final week = draft ?? saved!;
    final made = await showCareSheet<({DayHours hours, bool everywhere})>(
      context,
      builder: (_) => _DaySheet(name: weekdayNames[int.parse(day)], hours: week[day]!),
    );
    if (made != null && mounted) _set(day, made.hours, everywhere: made.everywhere);
  }

  // -------------------------------------------------------------- the page

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final waiting = changed.isNotEmpty;
    return Stack(
      children: [
        RefreshIndicator(
          color: context.look.next,
          onRefresh: () async => live?.read(),
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.fromLTRB(
              side,
              tablet ? 20 : 14,
              side,
              (tablet ? 40 : 124) + (waiting ? ((refused ?? wrongWith(draft!)) == null ? 96 : 190) : 0),
            ),
            children: [
              StaffTop(tr('Availability')),
              if (own) HoursNews(store: store, here: true),
              const SizedBox(height: 10),
              ..._page(),
            ],
          ),
        ),
        Positioned(
          left: side,
          right: side,
          bottom: tablet ? 24 : MediaQuery.paddingOf(context).bottom - 8,
          child: AnimatedSwitcher(
            duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : AtriaMotion.spatialDefaultDuration,
            // The spring runs past its end, which only the place may do.
            transitionBuilder: (child, at) => SlideTransition(
              position: Tween(
                begin: const Offset(0, 1.2),
                end: Offset.zero,
              ).animate(CurvedAnimation(parent: at, curve: AtriaMotion.spatialDefault, reverseCurve: Curves.easeIn)),
              child: FadeTransition(
                opacity: CurvedAnimation(parent: at, curve: Curves.easeOut),
                child: child,
              ),
            ),
            child: waiting
                ? Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 560),
                      child: _SaveBar(
                        days: changed.length,
                        failure: refused ?? wrongWith(draft!),
                        busy: busy,
                        onUndo: () => _change(null),
                        onSave: () => unawaited(_save()),
                      ),
                    ),
                  )
                : const SizedBox.shrink(),
          ),
        ),
      ],
    );
  }

  List<Widget> _page() {
    CareEmpty broken(VoidCallback again) => CareEmpty(
      icon: 'clock',
      title: tr('The hours could not be loaded'),
      line: tr('Check your connection and try again.'),
      action: tr('Try again'),
      onAction: again,
    );
    final loading = CareLoading(tr('Loading hours and time off'), height: 300);
    if (!own && store.directory == null) {
      return [store.failure == null ? loading : broken(() => unawaited(store.load()))];
    }
    if (id == null) {
      return [
        own
            ? CareEmpty(
                icon: 'stethoscope',
                title: tr('No schedule on this account'),
                line: tr('An administrator links your account to your unit. Your hours and time off then appear here.'),
              )
            : CareEmpty(
                icon: 'stethoscope',
                title: tr('No doctors in this unit yet'),
                line: tr('An administrator adds them in Staff accounts. Their hours and time off then appear here.'),
              ),
      ];
    }
    final shown = found;
    final whose = !own && clinician != null
        ? _Whose(clinician!, onTap: colleagues.length > 1 ? () => unawaited(_pick()) : null)
        : null;
    if (shown == null) {
      return [
        if (whose != null) ...[whose, const SizedBox(height: 10)],
        live?.failure == null ? loading : broken(live!.again),
      ];
    }
    return [
      DayColumns(
        front: (beside) => [
          if (whose != null) ...[whose, const SizedBox(height: 10)],
          _now(shown),
          if (beside) ...[
            const SizedBox(height: 22),
            CarePart(tr('Time off')),
            const SizedBox(height: 10),
            ..._offs(shown),
          ] else ...[
            const SizedBox(height: 10),
            CareTabs(
              labels: [
                tr('Week'),
                tr('Time off {0}', [shown.timeOff.length]),
              ],
              at: tab,
              onPick: (i) => setState(() => tab = i),
            ),
          ],
        ],
        list: (beside) => beside || tab == 0 ? _week(shown) : _offs(shown),
      ),
    ];
  }

  /// How today stands, the week in a line, and the way to be away.
  Widget _now(HoursFound shown) {
    final today = todayOf(shown, DateTime.now());
    final total = totalOf(saved!);
    final standing = today.away ? Standing.ask : (today.works ? Standing.on : Standing.off);
    final quiet = switch (standing) {
      Standing.on => quietOnStatement,
      Standing.ask => context.look.wait,
      Standing.off => context.look.detail,
    };
    return CareStatement(
      compact: true,
      eyebrow: tr('Today'),
      title: today.said,
      standing: standing,
      facts: [
        Text(
          total.days == 0
              ? tr('No working hours yet')
              : tr(
                  '{0}: '
                  '{1}, {2} a week',
                  [
                    shown.usesUnitHours ? tr("The unit's hours") : tr('Own hours'),
                    count(total.days, 'day'),
                    spell(total.minutes),
                  ],
                ),
          style: Words.body(quiet),
        ),
      ],
      actions: [
        Expanded(
          child: CarePill(
            writes ? tr('Take time off') : tr('Report absence today'),
            kind: standing == Standing.on ? PillKind.onStatement : PillKind.main,
            icon: 'clock',
            onTap: _take,
          ),
        ),
      ],
    );
  }

  List<Widget> _week(HoursFound shown) {
    final week = draft ?? saved!;
    if (totalOf(saved!).days == 0 && draft == null) {
      return [
        if (!writes) ...[_SetBy(shown, own: own), const SizedBox(height: 12)],
        CareEmpty(
          icon: 'clock',
          title: tr('No working hours yet'),
          line: writes
              ? tr('Patients can book once there are hours. Start from Monday to Friday and change what you need.')
              : tr('The unit manager sets them. They then appear here day by day.'),
          action: writes ? tr('Set the hours') : null,
          onAction: () => _change(plainWeek()),
        ),
      ];
    }
    final span =
        spanOver([
          for (final d in week.values)
            if (d.on) (start: d.start, end: d.end),
        ]) ??
        plainDay;
    final alone = shown.managers.isEmpty;
    return [
      if (shown.outside.isNotEmpty) ...[_Outside(shown.outside), const SizedBox(height: 14)],
      if (!writes && alone) ...[_SetBy(shown, own: own), const SizedBox(height: 12)],
      for (var d = 0; d < 7; d++) ...[
        if (d > 0) const SizedBox(height: 8),
        Rise(
          index: d,
          child: _Day(
            name: weekdayNames[d],
            hours: week['$d']!,
            span: span,
            changed: changed.contains('$d'),
            onOpen: writes && !busy ? () => unawaited(_editDay('$d')) : null,
            onTurn: writes && !busy
                ? (on) => _set('$d', (on: on, start: week['$d']!.start, end: week['$d']!.end))
                : null,
          ),
        ),
      ],
      if (writes && !shown.usesUnitHours && draft == null && shown.unitHours.isNotEmpty) ...[
        const SizedBox(height: 14),
        CarePill(tr("Use the unit's hours"), kind: PillKind.soft, onTap: _useUnits),
      ],
      if (!writes && !alone) ...[const SizedBox(height: 14), _SetBy(shown, own: own)],
    ];
  }

  List<Widget> _offs(HoursFound shown) {
    if (shown.timeOff.isEmpty) {
      return [
        CareEmpty(
          icon: 'calendar',
          title: tr('No time off ahead'),
          line: own
              ? tr('Leave and blocked hours will be listed here, soonest first.')
              : tr('Leave and blocked hours of {0} will be listed here, soonest first.', [
                  clinician?.name ?? tr('this doctor'),
                ]),
        ),
      ];
    }
    final pages = Pages(shown.timeOff, _rows, offPage);
    return [
      for (final (i, off) in pages.shown.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        Rise(
          key: ValueKey(off.id),
          index: i < 6 ? i : 6,
          child: _Off(
            off,
            onGive: mayGive(off, writes: writes, today: todayIso()) ? () => _give(off) : null,
          ),
        ),
      ],
      if (pages.pages > 1)
        Pager.of(
          pages,
          onPrevious: () => setState(() => offPage = pages.page - 1),
          onNext: () => setState(() => offPage = pages.page + 1),
        ),
    ];
  }
}

/// Whose hours these are, and the way to a colleague's.
class _Whose extends StatelessWidget {
  const _Whose(this.clinician, {required this.onTap});
  final Clinician clinician;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => CareRow(
    leading: CareFace(words: initials(clinician.givenName, clinician.familyName), size: 46),
    title: clinician.name,
    detail: clinician.specialty,
    semanticLabel: onTap == null ? null : tr('{0}. Choose another doctor', [clinician.name]),
    onTap: onTap,
  );
}

/// One weekday, drawn to the same hours as the others.
class _Day extends StatelessWidget {
  const _Day({
    required this.name,
    required this.hours,
    required this.span,
    required this.changed,
    required this.onOpen,
    required this.onTurn,
  });
  final String name;
  final DayHours hours;
  final Span span;
  final bool changed;
  final VoidCallback? onOpen;
  final ValueChanged<bool>? onTurn;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final backwards = hours.on && hours.end.compareTo(hours.start) <= 0;
    final said = hours.on ? tr('{0} to {1}', [hours.start, hours.end]) : tr('Day off');
    Widget words({bool opens = false}) => Container(
      constraints: BoxConstraints(minHeight: opens ? 48 : 32),
      alignment: Alignment.centerLeft,
      // In larger words the hours go under the day's name.
      child: SizedBox(
        width: double.infinity,
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          children: [
            Text(name, softWrap: false, style: Words.name(hours.on ? look.title : look.detail)),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  said,
                  softWrap: false,
                  style: Words.detail(
                    backwards ? look.bad : (hours.on ? (opens ? look.nextInk : look.title) : look.detail),
                    weight: hours.on ? 700 : 500,
                  ),
                ),
                if (opens) ...[const SizedBox(width: 4), AtriaIcon('chevronRight', size: 16, color: look.nextInk)],
              ],
            ),
          ],
        ),
      ),
    );
    return CareCard(
      radius: 22,
      padding: EdgeInsets.fromLTRB(16, onTurn == null ? 10 : 4, onTurn == null ? 16 : 14, 12),
      on: backwards ? look.badMark : (changed ? look.nextInk : null),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: onOpen != null && hours.on
                    ? Pressable(
                        onTap: onOpen,
                        radius: 14,
                        scale: .985,
                        ink: look.next,
                        semanticLabel: tr('{0}, {1}. Change the hours', [name, said]),
                        builder: (context, _) => words(opens: true),
                      )
                    : words(),
              ),
              if (onTurn != null) ...[
                const SizedBox(width: 12),
                CareSwitch(label: tr('Works on {0}', [name]), on: hours.on, onChanged: onTurn),
              ],
            ],
          ),
          SizedBox(height: onTurn == null ? 6 : 2),
          DayLane(span: span, start: hours.on ? hours.start : null, end: hours.on ? hours.end : null),
        ],
      ),
    );
  }
}

/// A day's hours: when it starts and ends, for it alone or for every working day.
class _DaySheet extends StatefulWidget {
  const _DaySheet({required this.name, required this.hours});
  final String name;
  final DayHours hours;

  @override
  State<_DaySheet> createState() => _DaySheetState();
}

class _DaySheetState extends State<_DaySheet> {
  late String start = widget.hours.start;
  late String end = widget.hours.end;
  bool everywhere = false;

  @override
  Widget build(BuildContext context) {
    final backwards = end.compareTo(start) <= 0;
    return CareSheet(
      icon: 'clock',
      title: widget.name,
      line: tr('Hours patients can book'),
      pills: [
        CarePill(tr('Cancel'), kind: PillKind.soft, onTap: () => Navigator.of(context).pop()),
        CarePill(
          tr('Use these hours'),
          onTap: backwards
              ? null
              : () => Navigator.of(context).pop((hours: (on: true, start: start, end: end), everywhere: everywhere)),
        ),
      ],
      children: [
        TimePair(
          labels: (tr('Starts'), tr('Ends')),
          start: start,
          end: end,
          onStart: (at) => setState(() => start = at),
          onEnd: (at) => setState(() => end = at),
        ),
        const SizedBox(height: 14),
        CareTick(
          title: tr('Same hours on every working day'),
          on: everywhere,
          onChanged: (on) => setState(() => everywhere = on),
        ),
      ],
    );
  }
}

/// A stretch of time off, with the way to give it back where that is the reader's.
class _Off extends StatelessWidget {
  const _Off(this.off, {required this.onGive});
  final TimeOff off;
  final VoidCallback? onGive;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final now = DateTime.now();
    final under = off.under(ClinicClock.isoDate(now), ClinicClock.time(now));
    final dates = off.dates(todayIso());
    return CareCard(
      radius: 24,
      padding: const EdgeInsets.fromLTRB(18, 14, 12, 14),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(dates, style: Words.name(look.title, weight: 700)),
                const SizedBox(height: 2),
                Wrap(
                  spacing: 10,
                  children: [
                    Text(
                      offName(off.kind),
                      style: Words.detail(switch (off.kind) {
                        'BLOCK' => look.detail,
                        'LEAVE' => look.wait,
                        _ => look.bad,
                      }, weight: 700),
                    ),
                    Text('${off.times}${under ? tr(', now') : ''}', style: Words.detail(look.detail)),
                  ],
                ),
                if (off.reason != null) ...[
                  const SizedBox(height: 4),
                  Text(off.reason!, style: Words.detail(look.detail)),
                ],
              ],
            ),
          ),
          if (onGive != null) ...[
            const SizedBox(width: 10),
            CareLink(tr('Give back'), semanticLabel: tr('Give back: {0}', [dates]), onTap: onGive),
          ],
        ],
      ),
    );
  }
}

/// Who to ask for a change. A unit with no manager says so: until it has one,
/// nobody can make it.
class _SetBy extends StatelessWidget {
  const _SetBy(this.found, {required this.own});
  final HoursFound found;
  final bool own;

  @override
  Widget build(BuildContext context) {
    final names = found.managers;
    if (names.isEmpty) {
      return CareNotice(
        tr(
          'This unit has no manager. Its hours and leave cannot be changed until an administrator gives it one '
          'in Staff accounts.',
        ),
      );
    }
    final who = names.length == 1
        ? names.single
        : tr('{0} or {1}', [names.take(names.length - 1).join(', '), names.last]);
    final changed = found.changedAt;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: CareSaid(
        'user',
        tr(
          'Unit manager: {0}. '
          '{1}'
          '{2}',
          [
            who,
            own
                ? tr('Ask them to change your hours or give you leave.')
                : tr('Only the unit manager changes hours and leave.'),
            changed == null ? '' : tr(' Hours last changed on {0}.', [ClinicClock.day(changed)]),
          ],
        ),
        small: true,
      ),
    );
  }
}

/// Visits booked before the hours changed, which nobody is there for now.
class _Outside extends StatefulWidget {
  const _Outside(this.visits);
  final List<Map<String, dynamic>> visits;

  @override
  State<_Outside> createState() => _OutsideState();
}

class _OutsideState extends State<_Outside> {
  /// Those first in view; the rest wait behind a button, over a week still to be read.
  static const _few = 3;
  bool all = false;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final visits = widget.visits;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CareNotice(
          tr(
            '{0} outside these hours. Booked before the hours changed, and still booked. '
            'Move or cancel each one, so the patient is told.',
            [count(visits.length, 'visit')],
          ),
        ),
        for (final visit in all ? visits : visits.take(_few)) ...[
          const SizedBox(height: 8),
          CareRow(
            icon: 'calendar',
            title: switch (DateTime.tryParse('${visit['startAt']}')) {
              final DateTime at => '${ClinicClock.day(at)}, ${ClinicClock.time(at)}',
              _ => tr('Visit'),
            },
            detail: visit['reference'] as String?,
            fill: look.card,
            onTap: () => unawaited(context.push('/console/visits/${Uri.encodeComponent('${visit['appointmentId']}')}')),
          ),
        ],
        if (!all && visits.length > _few) ...[
          const SizedBox(height: 8),
          CarePill(tr('See all {0}', [visits.length]), kind: PillKind.soft, onTap: () => setState(() => all = true)),
        ],
      ],
    );
  }
}

/// What was changed and is not saved yet, over the page until it is.
class _SaveBar extends StatelessWidget {
  const _SaveBar({
    required this.days,
    required this.failure,
    required this.busy,
    required this.onUndo,
    required this.onSave,
  });
  final int days;
  final String? failure;
  final bool busy;
  final VoidCallback onUndo;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    // On the page's strong blue, so it is not taken for one of the days it lies over.
    return CareCard(
      radius: 28,
      gradient: context.look.statement,
      padding: const EdgeInsets.fromLTRB(20, 12, 12, 12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 10)],
          Row(
            children: [
              Expanded(
                child: Semantics(
                  liveRegion: true,
                  child: Text(tr('{0} changed', [count(days, 'day')]), style: Words.body(onStatement, weight: 700)),
                ),
              ),
              CarePill(tr('Undo'), kind: PillKind.quietOnStatement, expand: false, onTap: busy ? null : onUndo),
              const SizedBox(width: 8),
              CarePill(tr('Save'), kind: PillKind.onStatement, expand: false, busy: busy, onTap: busy ? null : onSave),
            ],
          ),
        ],
      ),
    );
  }
}
